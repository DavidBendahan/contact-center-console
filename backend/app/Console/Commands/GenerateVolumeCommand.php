<?php

namespace App\Console\Commands;

use App\Enums\Role;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Loads production-sized synthetic data so the query plans in ARCHITECTURE.md can be
 * reproduced (EXPLAIN ANALYZE against 250k contacts / millions of interactions).
 * Not part of the normal seed: it takes minutes and a few GB.
 */
#[Signature('demo:generate-volume {--contacts=250000} {--interactions=2000000} {--batch=5000}')]
#[Description('Insert large synthetic volumes of contacts and interactions for performance testing')]
class GenerateVolumeCommand extends Command
{
    public function handle(): int
    {
        if (app()->isProduction()) {
            $this->error('Refusing to generate synthetic data in production.');

            return self::FAILURE;
        }

        $agentIds = DB::table('users')->where('role', Role::Agent->value)->pluck('id')->all();
        if ($agentIds === []) {
            $this->error('Seed the database first (php artisan db:seed).');

            return self::FAILURE;
        }

        $contacts = (int) $this->option('contacts');
        $interactions = (int) $this->option('interactions');
        $batch = (int) $this->option('batch');
        if ($contacts < 1 || $interactions < 0 || $batch < 1 || $batch > 20000) {
            $this->error('--contacts must be >= 1, --interactions >= 0, and --batch between 1 and 20000.');

            return self::FAILURE;
        }
        $statuses = ['new', 'active', 'pending', 'resolved'];
        $types = ['phone', 'email', 'sms', 'chat'];
        $now = time();

        $before = (int) DB::table('contacts')->max('id');
        $bar = $this->output->createProgressBar($contacts + $interactions);

        for ($done = 0; $done < $contacts; $done += $batch) {
            $rows = [];
            for ($i = 0; $i < min($batch, $contacts - $done); $i++) {
                $n = $done + $i;
                $created = date('Y-m-d H:i:s', $now - random_int(0, 3 * 365 * 86400));
                $phone = '05'.random_int(10000000, 99999999);
                $rows[] = [
                    'name' => "Load Contact {$n}", 'email' => "load{$n}@example.test",
                    'phone' => $phone, 'phone_normalized' => $phone, 'company' => 'Company '.($n % 5000),
                    'assigned_agent_id' => $agentIds[$n % count($agentIds)], 'status' => $statuses[$n % 4],
                    'version' => 1, 'created_at' => $created, 'updated_at' => $created,
                ];
            }
            DB::table('contacts')->insert($rows);
            $bar->advance(count($rows));
        }

        // The ids actually inserted (not assumed contiguous from max+1: auto-increment gaps exist).
        $startId = (int) DB::table('contacts')->where('id', '>', $before)->min('id');
        $endId = (int) DB::table('contacts')->max('id');
        for ($done = 0; $done < $interactions; $done += $batch) {
            $rows = [];
            for ($i = 0; $i < min($batch, $interactions - $done); $i++) {
                $at = date('Y-m-d H:i:s', $now - random_int(0, 365 * 86400));
                $rows[] = [
                    'contact_id' => random_int($startId, $endId), 'type' => $types[$i % 4], 'occurred_at' => $at,
                    'note' => 'Synthetic interaction', 'created_by' => $agentIds[$i % count($agentIds)],
                    'created_at' => $at, 'updated_at' => $at,
                ];
            }
            DB::table('interactions')->insert($rows);
            $bar->advance(count($rows));
        }
        $bar->finish();
        $this->newLine();
        $this->info('Now run: php artisan contacts:reconcile-last-interaction --sync');

        return self::SUCCESS;
    }
}
