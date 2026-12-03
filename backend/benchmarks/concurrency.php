<?php

/**
 * Concurrency benchmark: N processes logging interactions on ONE contact at the same time,
 * through the real InteractionRecorder, each with its own MySQL connection. Reports what
 * the application saw (errors that reached the caller) and what InnoDB did (its own
 * deadlock counter, before and after), plus whether last_interaction_at is still correct.
 *
 * Uses the TEST database (it truncates its tables), from backend/:
 *
 *   php benchmarks/concurrency.php [processes=8] [per_process=150]
 *
 * Needs the app_test account with PROCESS (docker/mysql/init.sql). Results are printed
 * as Markdown; benchmarks/results/<mysql version>/concurrency.md holds a recorded run.
 */

use App\Models\Contact;
use App\Models\User;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;

putenv('APP_ENV=testing');
putenv('DB_DATABASE=contact_center_test');
putenv('DB_USERNAME=app_test');
putenv('DB_PASSWORD=secret_test');
putenv('DB_URL=');
$_ENV = array_merge($_ENV, ['APP_ENV' => 'testing', 'DB_DATABASE' => 'contact_center_test', 'DB_USERNAME' => 'app_test', 'DB_PASSWORD' => 'secret_test', 'DB_URL' => '']);
$_SERVER = array_merge($_SERVER, $_ENV);

require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

if ((string) DB::selectOne('SELECT DATABASE() AS db')->db !== 'contact_center_test') {
    fwrite(STDERR, "Refusing: this benchmark only runs against contact_center_test.\n");
    exit(2);
}

$processes = (int) ($argv[1] ?? 8);
$perProcess = (int) ($argv[2] ?? 150);

Artisan::call('migrate:fresh', ['--force' => true]);
User::factory()->teamLead()->create();
$contact = Contact::factory()->create();
$deadlocks = fn (): int => (int) DB::selectOne("SELECT `COUNT` AS n FROM information_schema.INNODB_METRICS WHERE NAME = 'lock_deadlocks'")->n;

$before = $deadlocks();
DB::disconnect();
$env = ['APP_ENV' => 'testing', 'DB_DATABASE' => 'contact_center_test', 'DB_USERNAME' => 'app_test', 'DB_PASSWORD' => 'secret_test', 'DB_URL' => '', 'STRESS_START_AT' => (string) (microtime(true) + 2.0)];
$started = microtime(true);
$running = [];
for ($i = 0; $i < $processes; $i++) {
    $p = new Process([PHP_BINARY, __DIR__.'/../scripts/concurrency-stress.php', (string) $contact->id, (string) $perProcess], dirname(__DIR__), $env, null, 600);
    $p->start();
    $running[] = $p;
}
$totals = ['ok' => 0, 'deadlocks' => 0, 'errors' => 0];
foreach ($running as $p) {
    $p->wait();
    $r = json_decode(trim($p->getOutput()), true) ?: ['ok' => 0, 'deadlocks' => 0, 'errors' => 1];
    foreach ($totals as $k => $_) {
        $totals[$k] += $r[$k];
    }
}
$elapsed = microtime(true) - $started - 2.0;

$innodb = $deadlocks() - $before;
$stored = DB::table('interactions')->where('contact_id', $contact->id)->count();
$max = DB::table('interactions')->where('contact_id', $contact->id)->max('occurred_at');
$column = DB::table('contacts')->where('id', $contact->id)->value('last_interaction_at');

printf(
    "| %d × %d | %d | %d | %d | %d | %d | %s | %.1f s |\n",
    $processes, $perProcess, $totals['ok'], $stored, $totals['deadlocks'], $totals['errors'], $innodb,
    $max === $column ? 'yes' : "NO ({$column} vs {$max})", $elapsed,
);
