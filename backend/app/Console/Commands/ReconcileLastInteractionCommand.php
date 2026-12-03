<?php

namespace App\Console\Commands;

use App\Jobs\ReconcileLastInteraction;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * On-demand repair of contacts.last_interaction_at, for data written outside the API
 * (backfill when introducing the column, bulk imports). Not scheduled: the API keeps the
 * column correct transactionally, so a periodic job would only re-check correct data.
 */
#[Signature('contacts:reconcile-last-interaction
    {--chunk=500 : Contacts per job (each job updates exactly these ids)}
    {--sync : Run in this process instead of queueing (no Redis or worker needed)}')]
#[Description('Recompute contacts.last_interaction_at in small batches (backfill and drift repair)')]
class ReconcileLastInteractionCommand extends Command
{
    public function handle(): int
    {
        $chunk = max(1, min(5000, (int) $this->option('chunk')));
        $jobs = 0;

        DB::table('contacts')->select('id')->orderBy('id')->chunkById($chunk, function ($rows) use (&$jobs): void {
            $job = new ReconcileLastInteraction(array_values($rows->pluck('id')->map(fn ($id): int => (int) $id)->all()));

            if ($this->option('sync')) {
                dispatch_sync($job);
            } else {
                try {
                    dispatch($job);
                } catch (Throwable $e) {
                    $this->error('Could not queue the job (is Redis up?). Re-run with --sync. '.$e->getMessage());
                    throw $e;
                }
            }
            $jobs++;
        });

        $this->info(($this->option('sync') ? 'Processed' : 'Queued')." {$jobs} batch(es) of up to {$chunk} contacts.");

        return self::SUCCESS;
    }
}
