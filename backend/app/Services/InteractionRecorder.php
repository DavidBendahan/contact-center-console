<?php

namespace App\Services;

use App\Exceptions\IdempotencyKeyReusedException;
use App\Models\Contact;
use App\Models\Interaction;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * Records an interaction exactly once per Idempotency-Key (DECISIONS 3) and keeps the
 * contact's denormalised `last_interaction_at` correct (DECISIONS 2).
 */
final class InteractionRecorder
{
    /**
     * @param  array{type: string, note: string, timestamp?: string|null}  $data
     * @return array{0: Interaction, 1: bool} the interaction, and whether it was created now
     */
    public function record(Contact $contact, User $author, array $data, string $idempotencyKey): array
    {
        $fingerprint = $this->fingerprint($author, $data);
        $occurredAt = isset($data['timestamp'])
            ? CarbonImmutable::parse($data['timestamp'])->utc()
            : CarbonImmutable::now('UTC');

        try {
            return $this->recordLocked($contact, $author, $data, $occurredAt, $idempotencyKey, $fingerprint);
        } catch (UniqueConstraintViolationException) {
            // Only reachable if something inserted this key without taking the contact lock
            // (every path through this class takes it first, so copies of one request queue
            // on the lock and the second one finds the first's row). Run once more: the
            // replay is then found, and authorized, under the lock like any other.
            return $this->recordLocked($contact, $author, $data, $occurredAt, $idempotencyKey, $fingerprint);
        }
    }

    /**
     * Everything happens inside one transaction, in this order: lock the contact, authorize
     * against the locked row, look up the key, then insert. A replay therefore gets exactly
     * the same permission check as a first attempt: an agent who has lost the contact gets
     * a 404 for a retry too, not the stored interaction.
     *
     * @param  array{type: string, note: string, timestamp?: string|null}  $data
     * @return array{0: Interaction, 1: bool}
     */
    private function recordLocked(Contact $contact, User $author, array $data, CarbonImmutable $occurredAt, string $idempotencyKey, string $fingerprint): array
    {
        return DB::transaction(function () use ($contact, $author, $data, $occurredAt, $idempotencyKey, $fingerprint): array {
            // Lock the contact row FIRST. Without this, the interaction INSERT takes a shared
            // lock on the contact (foreign-key check) and the UPDATE below then needs an
            // exclusive one: two concurrent inserts for the same contact each hold the shared
            // lock and wait for the other, a classic deadlock. Measured (benchmarks/concurrency.php,
            // 8 processes x 150 on one contact): without this lock InnoDB counted 2,034 deadlocks
            // and 503 saves failed even after retries; with it, 0 and 0. Writers to the same
            // contact now queue for milliseconds; writers to different contacts never interact.
            $locked = Contact::withTrashed()->whereKey($contact->id)->lockForUpdate()->firstOrFail();

            // Re-check permission on the locked, current row: the contact may have been
            // reassigned or archived since the request's policy check. Applies to replays too.
            Gate::forUser($author)->authorize('addInteraction', $locked);

            // A retry of a request that already committed: return the original. Under the
            // contact lock, so no other writer for this contact can be between check and insert.
            $existing = $this->findByKey($contact, $idempotencyKey);
            if ($existing !== null) {
                $this->assertSameRequest($existing, $fingerprint);

                return [$existing, false];
            }

            $interaction = Interaction::create([
                'contact_id' => $contact->id,
                'type' => $data['type'],
                'note' => $data['note'],
                'occurred_at' => $occurredAt,
                'created_by' => $author->id,
                'idempotency_key' => $idempotencyKey,
                'request_fingerprint' => $fingerprint,
            ]);

            // Advance, never rewind. A back-dated interaction (logged after a newer one) must
            // not move the contact's "most recent interaction" backwards. Deliberately does not
            // bump `version`: logging a call is not an edit of the contact's fields and must
            // not cause edit conflicts.
            DB::table('contacts')
                ->where('id', $contact->id)
                ->where(fn ($q) => $q->whereNull('last_interaction_at')->orWhere('last_interaction_at', '<', $occurredAt))
                ->update(['last_interaction_at' => $occurredAt]);

            return [$interaction->load('author'), true];
        }, attempts: 3); // retries a transient deadlock/lock-wait error instead of failing the request
    }

    private function findByKey(Contact $contact, string $key): ?Interaction
    {
        return Interaction::query()
            ->with('author')
            ->where('contact_id', $contact->id)
            ->where('idempotency_key', $key)
            ->first();
    }

    /**
     * What "the same request" means for a replay: the same author asking for the same
     * type, note and timestamp. An omitted timestamp is its own value ("server time"), so a
     * retry that drops or adds the timestamp is a different request, not a replay.
     *
     * @param  array{type: string, note: string, timestamp?: string|null}  $data
     */
    private function fingerprint(User $author, array $data): string
    {
        $timestamp = isset($data['timestamp'])
            ? CarbonImmutable::parse($data['timestamp'])->utc()->format('Y-m-d\TH:i:s.u\Z')
            : 'server-time';

        return hash('sha256', (string) json_encode([$author->id, $data['type'], $data['note'], $timestamp]));
    }

    private function assertSameRequest(Interaction $existing, string $fingerprint): void
    {
        if ($existing->request_fingerprint === null || ! hash_equals($existing->request_fingerprint, $fingerprint)) {
            throw new IdempotencyKeyReusedException;
        }
    }
}
