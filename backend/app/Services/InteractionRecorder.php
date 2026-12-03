<?php

namespace App\Services;

use App\Exceptions\IdempotencyKeyReusedException;
use App\Models\Contact;
use App\Models\Interaction;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;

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
        // Fast path for the common retry: the first attempt already committed.
        $existing = $this->findByKey($contact, $idempotencyKey);
        if ($existing !== null) {
            $this->assertSamePayload($existing, $data);

            return [$existing, false];
        }

        $occurredAt = isset($data['timestamp'])
            ? CarbonImmutable::parse($data['timestamp'])->utc()
            : CarbonImmutable::now('UTC');

        try {
            $interaction = DB::transaction(function () use ($contact, $author, $data, $occurredAt, $idempotencyKey): Interaction {
                $interaction = Interaction::create([
                    'contact_id' => $contact->id,
                    'type' => $data['type'],
                    'note' => $data['note'],
                    'occurred_at' => $occurredAt,
                    'created_by' => $author->id,
                    'idempotency_key' => $idempotencyKey,
                ]);

                // Advance, never rewind. A back-dated interaction (logged after a newer one)
                // must not move the contact's "most recent interaction" backwards. Done as a
                // conditional UPDATE so two concurrent inserts cannot race each other into a
                // wrong value. Deliberately does not bump `version`: logging a call is not an
                // edit of the contact's fields and must not cause edit conflicts.
                DB::table('contacts')
                    ->where('id', $contact->id)
                    ->where(fn ($q) => $q->whereNull('last_interaction_at')->orWhere('last_interaction_at', '<', $occurredAt))
                    ->update(['last_interaction_at' => $occurredAt]);

                return $interaction;
            });
        } catch (UniqueConstraintViolationException) {
            // Two copies of the same request raced past the fast path. The unique index on
            // (contact_id, idempotency_key) let exactly one of them commit; return that one.
            $winner = $this->findByKey($contact, $idempotencyKey);
            if ($winner === null) {
                throw new \LogicException('Unique violation without a matching interaction.');
            }
            $this->assertSamePayload($winner, $data);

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
     * @param  array{type: string, note: string, timestamp?: string|null}  $data
     */
    private function assertSamePayload(Interaction $existing, array $data): void
    {
        $same = $existing->type->value === $data['type'] && $existing->note === $data['note'];

        if ($same && isset($data['timestamp'])) {
            $same = $existing->occurred_at->equalTo(CarbonImmutable::parse($data['timestamp'])->utc()->startOfSecond());
        }

        if (! $same) {
            throw new IdempotencyKeyReusedException;
        }
    }
}
