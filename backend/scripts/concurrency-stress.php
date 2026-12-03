<?php

use App\Models\Contact;
use App\Models\User;
use App\Services\InteractionRecorder;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Str;

/**
 * Many processes logging interactions on the SAME contact at the same time, each with its
 * own database connection. Used by tests/Feature/ConcurrencyTest.php and runnable by hand:
 *
 *   for i in $(seq 8); do php scripts/concurrency-stress.php 7 150 & done; wait
 *   php scripts/concurrency-stress.php 7 1 <uuid>     # same key from every process
 *
 * Before the contact row was locked first (InteractionRecorder), 8 processes produced 859
 * deadlocks in 1,200 inserts. Prints one JSON line: {"ok":n,"deadlocks":n,"errors":n,"ids":[...]}.
 * Writes real rows into the configured database: development and tests only.
 */
require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$contact = Contact::findOrFail((int) ($argv[1] ?? 1));
$user = User::where('role', 'team_lead')->firstOrFail();
$recorder = app(InteractionRecorder::class);
$sharedKey = $argv[3] ?? null;

$result = ['ok' => 0, 'deadlocks' => 0, 'errors' => 0, 'ids' => []];
for ($i = 0; $i < (int) ($argv[2] ?? 100); $i++) {
    try {
        [$interaction] = $recorder->record($contact, $user, [
            'type' => 'phone',
            'note' => $sharedKey ? 'same request' : 'concurrency stress',
            'timestamp' => $sharedKey ? '2026-12-01T10:00:00Z' : now()->subSeconds(random_int(0, 100000))->toIso8601String(),
        ], $sharedKey ?? (string) Str::uuid());
        $result['ok']++;
        $result['ids'][] = $interaction->id;
    } catch (Throwable $e) {
        str_contains($e->getMessage(), 'Deadlock') ? $result['deadlocks']++ : $result['errors']++;
        fwrite(STDERR, get_class($e).': '.$e->getMessage()."\n");
    }
}
echo json_encode($result), "\n";
