<?php

namespace App\Jobs;

use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;

/**
 * Recomputes contacts.last_interaction_at from the interactions table for one id range.
 *
 * The normal write path keeps the column correct inside the insert transaction. This job
 * exists for everything outside that path: the one-off backfill when the column is first
 * introduced on a table that already has millions of interactions (the operational
 * incident in ARCHITECTURE 11), bulk imports that bypass the API, and a periodic
 * safety net against drift.
 *
 * Work is split into small id ranges so each UPDATE holds row locks on a few hundred
 * contacts for milliseconds, instead of one statement locking the table for minutes.
 * Each per-contact MAX() is served by the (contact_id, occurred_at, id) index.
 */
class ReconcileLastInteraction implements ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    /** @var list<int> */
    public array $backoff = [5, 30];

    public function __construct(public readonly int $fromId, public readonly int $toId) {}

    public function handle(): void
    {
        DB::update(
            'UPDATE contacts c
                SET c.last_interaction_at = (
                    SELECT MAX(i.occurred_at) FROM interactions i WHERE i.contact_id = c.id
                )
              WHERE c.id BETWEEN ? AND ?',
            [$this->fromId, $this->toId],
        );
    }
}
