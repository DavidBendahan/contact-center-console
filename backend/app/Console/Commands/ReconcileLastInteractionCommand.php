<?php

namespace App\Console\Commands;

use App\Jobs\ReconcileLastInteraction;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Throwable;

#[Signature('contacts:reconcile-last-interaction
    {--chunk=500 : Contacts per job}
    {--since-hours= : Only contacts with interactions created in the last N hours}
    {--sync : Run in this process instead of queueing (no Redis needed)}')]
#[Description('Recompute contacts.last_interaction_at in small batches (backfill and drift repair)')]
class ReconcileLastInteractionCommand extends Command
{
    public function handle(): int
    {
        $chunk = max(1, (int) $this->option('chunk'));

        $ids = DB::table('contacts')->orderBy('id');
        $sinceHours = $this->option('since-hours');
        if ($sinceHours !== null) {
            $ids->whereIn('id', DB::table('interactions')
                ->select('contact_id')
                ->where('created_at', '>=', now()->subHours(max(1, (int) $sinceHours))));
        }

        $jobs = 0;
        $ids->select('id')->chunkById($chunk, function ($rows) use (&$jobs): void {
            $job = new ReconcileLastInteraction((int) $rows->first()->id, (int) $rows->last()->id);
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
