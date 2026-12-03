<?php

namespace App\Jobs;

use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;

/**
 * Recomputes contacts.last_interaction_at from the interactions table for an explicit,
 * bounded list of contact ids.
 *
 * The API write path keeps the column correct inside the insert transaction, so this job
 * is only for writes that bypass the API: the one-off backfill when the column is first
 * introduced on a table that already holds millions of interactions (the operational
 * incident in ARCHITECTURE 11), and bulk imports or manual data fixes.
 *
 * Each job touches at most `--chunk` contacts (500 by default), so row locks are held for
 * milliseconds rather than one statement locking the table for minutes. Each per-contact
 * MAX() is served by the (contact_id, occurred_at, id) index.
 */
class ReconcileLastInteraction implements ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    /** @var list<int> */
    public array $backoff = [5, 30];

    /** @param  list<int>  $contactIds */
    public function __construct(public readonly array $contactIds) {}

    public function handle(): void
    {
        if ($this->contactIds === []) {
            return;
        }

        $placeholders = implode(',', array_fill(0, count($this->contactIds), '?'));

        DB::update(
            "UPDATE contacts c
                SET c.last_interaction_at = (
                    SELECT MAX(i.occurred_at) FROM interactions i WHERE i.contact_id = c.id
                )
              WHERE c.id IN ({$placeholders})",
            $this->contactIds,
        );
    }
}
