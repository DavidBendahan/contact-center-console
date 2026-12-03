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

        // Fast path for the common retry: the first attempt already committed.
        $existing = $this->findByKey($contact, $idempotencyKey);
        if ($existing !== null) {
            $this->assertSameRequest($existing, $fingerprint);

            return [$existing, false];
        }

        $occurredAt = isset($data['timestamp'])
            ? CarbonImmutable::parse($data['timestamp'])->utc()
            : CarbonImmutable::now('UTC');

        try {
            $interaction = DB::transaction(function () use ($contact, $author, $data, $occurredAt, $idempotencyKey, $fingerprint): Interaction {
                // Lock the contact row FIRST. Without this, the interaction INSERT takes a
                // shared lock on the contact (foreign-key check) and the UPDATE below then
                // needs an exclusive one: two concurrent inserts for the same contact each
                // hold the shared lock and wait for the other, a classic deadlock. Measured
                // before this fix: 8 parallel writers on one contact, 859 deadlocks in 1,200
                // inserts. With the lock taken up front, writers to the same contact queue
                // for milliseconds instead; writers to different contacts never interact.
                $locked = Contact::withTrashed()->whereKey($contact->id)->lockForUpdate()->firstOrFail();

                // Re-check permission on the locked, current row: the contact may have been
                // reassigned or archived between the controller's policy check and now.
                Gate::forUser($author)->authorize('addInteraction', $locked);

                $interaction = Interaction::create([
                    'contact_id' => $contact->id,
                    'type' => $data['type'],
                    'note' => $data['note'],
                    'occurred_at' => $occurredAt,
                    'created_by' => $author->id,
                    'idempotency_key' => $idempotencyKey,
                    'request_fingerprint' => $fingerprint,
                ]);

                // Advance, never rewind. A back-dated interaction (logged after a newer one)
                // must not move the contact's "most recent interaction" backwards. Deliberately
                // does not bump `version`: logging a call is not an edit of the contact's
                // fields and must not cause edit conflicts.
                DB::table('contacts')
                    ->where('id', $contact->id)
                    ->where(fn ($q) => $q->whereNull('last_interaction_at')->orWhere('last_interaction_at', '<', $occurredAt))
                    ->update(['last_interaction_at' => $occurredAt]);

                return $interaction;
            }, attempts: 3); // retries a transient deadlock/lock-wait error instead of failing the request
        } catch (UniqueConstraintViolationException) {
            // Two copies of the same request raced past the fast path. The unique index on
            // (contact_id, idempotency_key) let exactly one of them commit; return that one.
            $winner = $this->findByKey($contact, $idempotencyKey);
            if ($winner === null) {
                throw new \LogicException('Unique violation without a matching interaction.');
            }
            $this->assertSameRequest($winner, $fingerprint);

            return [$winner, false];
        }

        return [$interaction->load('author'), true];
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
