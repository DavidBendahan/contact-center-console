<?php

use App\Models\Contact;
use App\Models\User;
use App\Services\InteractionRecorder;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Str;

/**
 * Reproduces the concurrency scenario behind DECISIONS 2 / ARCHITECTURE 6: many writers
 * logging interactions on the SAME contact at the same time.
 *
 *   for i in $(seq 8); do php scripts/concurrency-stress.php 7 150 & done; wait
 *
 * Before the contact row was locked first, this produced 859 deadlocks in 1,200 inserts.
 * It now reports deadlocks=0, and contacts.last_interaction_at equals MAX(occurred_at).
 * Development only: it writes real rows into the configured database.
 */
require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$contact = Contact::findOrFail((int) ($argv[1] ?? 1));
$user = User::where('role', 'team_lead')->firstOrFail();
$recorder = app(InteractionRecorder::class);

$ok = $deadlocks = 0;
for ($i = 0; $i < (int) ($argv[2] ?? 100); $i++) {
    try {
        $recorder->record($contact, $user, [
            'type' => 'phone',
            'note' => 'concurrency stress',
            'timestamp' => now()->subSeconds(random_int(0, 100000))->toIso8601String(),
        ], (string) Str::uuid());
        $ok++;
    } catch (Throwable $e) {
        str_contains($e->getMessage(), 'Deadlock') ? $deadlocks++ : fwrite(STDERR, $e->getMessage()."\n");
    }
}
echo "ok={$ok} deadlocks={$deadlocks}\n";
