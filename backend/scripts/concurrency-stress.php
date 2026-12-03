<?php

use App\Jobs\ReconcileLastInteraction;
use App\Models\Contact;
use App\Models\User;
use App\Services\InteractionRecorder;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Many processes working on the SAME contact at the same time, each with its own database
 * connection. Used by tests/Feature/ConcurrencyTest.php and runnable by hand on a dev stack:
 *
 *   for i in $(seq 8); do php scripts/concurrency-stress.php 7 150 & done; wait
 *   php scripts/concurrency-stress.php 7 1 <uuid>        # the same key from every process
 *   php scripts/concurrency-stress.php reconcile 7 50    # repair runs racing the writers
 *
 * Prints one JSON line: {"ok":n,"deadlocks":n,"errors":n,"ids":[...]} and exits non-zero if
 * anything failed. "deadlocks" counts deadlock errors that reached this script, i.e. that
 * survived the transaction's own retries; InnoDB's internal count is read by the test.
 *
 * Before the contact row was locked first (InteractionRecorder), 8 processes logging 150
 * interactions each got 859 deadlock errors in 1,200 attempts.
 *
 * Writes real rows, so it refuses to run outside local/testing or against a database that
 * is not the dev or test one.
 */
require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$database = (string) DB::connection()->selectOne('SELECT DATABASE() AS db')->db;
if (! app()->environment(['local', 'testing']) || ! in_array($database, ['contact_center', 'contact_center_test'], true)) {
    fwrite(STDERR, "Refusing to run: APP_ENV must be local or testing and the database contact_center or contact_center_test (got {$database}).\n");
    exit(2);
}

$reconcile = ($argv[1] ?? '') === 'reconcile';
$args = $reconcile ? array_slice($argv, 2) : array_slice($argv, 1);
$contact = Contact::findOrFail((int) ($args[0] ?? 1));
$iterations = (int) ($args[1] ?? 100);
$sharedKey = $args[2] ?? null;

// Start barrier: every process waits for the same wall-clock instant, so they really overlap
// instead of the first one finishing before the last one has booted.
if (($startAt = (float) getenv('STRESS_START_AT')) > 0) {
    time_sleep_until(max($startAt, microtime(true)));
}

$user = User::where('role', 'team_lead')->firstOrFail();
$recorder = app(InteractionRecorder::class);

$result = ['ok' => 0, 'deadlocks' => 0, 'errors' => 0, 'ids' => []];
for ($i = 0; $i < $iterations; $i++) {
    try {
        if ($reconcile) {
            (new ReconcileLastInteraction([$contact->id]))->handle();
        } else {
            [$interaction] = $recorder->record($contact, $user, [
                'type' => 'phone',
                'note' => $sharedKey ? 'same request' : 'concurrency stress',
                'timestamp' => $sharedKey ? '2026-12-01T10:00:00Z' : now()->subSeconds(random_int(0, 100000))->toIso8601String(),
            ], $sharedKey ?? (string) Str::uuid());
            $result['ids'][] = $interaction->id;
        }
        $result['ok']++;
    } catch (Throwable $e) {
        str_contains($e->getMessage(), 'Deadlock') ? $result['deadlocks']++ : $result['errors']++;
        fwrite(STDERR, get_class($e).': '.$e->getMessage()."\n");
    }
}

echo json_encode($result), "\n";
exit($result['deadlocks'] + $result['errors'] > 0 ? 1 : 0);
