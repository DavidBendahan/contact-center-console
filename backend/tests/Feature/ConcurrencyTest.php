<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Interaction;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;
use Tests\Concerns\GuardsTestDatabase;

/**
 * Real concurrency: separate OS processes, each with its own MySQL connection, against
 * committed data. (The usual RefreshDatabase transaction would hide the rows from the
 * other processes and serialize everything, proving nothing.)
 *
 * Two kinds of evidence are checked, because they answer different questions:
 * - what the application saw: every operation succeeded, no deadlock error escaped the
 *   transaction's retries, and the data is right afterwards;
 * - what the database did: InnoDB's own deadlock counter did not move. Laravel retries a
 *   deadlocked transaction, so "no errors" alone would not prove "no deadlocks".
 */
class ConcurrencyTest extends BaseTestCase
{
    use DatabaseTruncation;
    use GuardsTestDatabase;

    private const PROCESSES = 6;

    protected function beforeTruncatingDatabase(): void
    {
        $this->assertSafeTestDatabase();
    }

    /** These tests commit real rows; leave the database empty for the transactional tests. */
    protected function tearDown(): void
    {
        try {
            $this->assertSafeTestDatabase(); // guards this cleanup too, not only setUp
            DB::statement('SET FOREIGN_KEY_CHECKS=0');
            try {
                foreach (['interactions', 'contacts', 'users', 'cache', 'cache_locks', 'sessions'] as $table) {
                    DB::table($table)->truncate();
                }
            } finally {
                DB::statement('SET FOREIGN_KEY_CHECKS=1');
            }
        } finally {
            parent::tearDown();
        }
    }

    public function test_simultaneous_interactions_on_one_contact_never_deadlock_and_keep_the_latest_timestamp(): void
    {
        $contact = $this->fixture();
        $deadlocksBefore = $this->innodbDeadlocks();

        $results = $this->runInParallel(array_fill(0, self::PROCESSES, [(string) $contact->id, '40']));

        $this->assertSame(0, $this->innodbDeadlocks() - $deadlocksBefore, 'InnoDB recorded deadlocks during the run');
        $this->assertSame(0, array_sum(array_column($results, 'deadlocks')), 'deadlock errors reached the caller');
        $this->assertSame(0, array_sum(array_column($results, 'errors')));
        $this->assertSame(self::PROCESSES * 40, Interaction::where('contact_id', $contact->id)->count());
        $this->assertLastInteractionIsTheMaximum($contact);
    }

    public function test_simultaneous_retries_with_one_key_create_exactly_one_interaction(): void
    {
        $contact = $this->fixture();
        $key = (string) Str::uuid();

        $results = $this->runInParallel(array_fill(0, self::PROCESSES, [(string) $contact->id, '1', $key]));

        $ids = array_unique(array_merge(...array_column($results, 'ids')));
        $this->assertSame(self::PROCESSES, array_sum(array_column($results, 'ok')), 'every retry must succeed');
        $this->assertCount(1, $ids, 'every retry must get the same interaction back');
        $this->assertSame(1, Interaction::where('contact_id', $contact->id)->count());
    }

    /** Optimistic locking under real simultaneity: six saves based on the same version, one wins. */
    public function test_simultaneous_edits_based_on_the_same_version_let_exactly_one_win(): void
    {
        $contact = $this->fixture();
        $version = $contact->version;

        $results = $this->runInParallel(array_fill(0, self::PROCESSES, ['edit', (string) $contact->id, (string) $version]));

        $this->assertSame(1, array_sum(array_column($results, 'ok')), 'exactly one save may succeed');
        $this->assertSame(self::PROCESSES - 1, array_sum(array_column($results, 'conflicts')), 'every other save is a 409');
        $this->assertSame(0, array_sum(array_column($results, 'errors')) + array_sum(array_column($results, 'deadlocks')));
        $this->assertSame($version + 1, $contact->fresh()?->version);
    }

    /** The repair job and live writers on the same contact: no deadlock, and the column ends correct. */
    public function test_reconciliation_running_alongside_writers_leaves_the_column_correct(): void
    {
        $contact = $this->fixture();
        $deadlocksBefore = $this->innodbDeadlocks();

        $writers = array_fill(0, 4, [(string) $contact->id, '30']);
        $repairs = array_fill(0, 2, ['reconcile', (string) $contact->id, '60']);
        $results = $this->runInParallel([...$writers, ...$repairs]);

        $this->assertSame(0, $this->innodbDeadlocks() - $deadlocksBefore, 'InnoDB recorded deadlocks during the run');
        $this->assertSame(0, array_sum(array_column($results, 'deadlocks')) + array_sum(array_column($results, 'errors')));
        $this->assertSame(4 * 30, Interaction::where('contact_id', $contact->id)->count());
        $this->assertLastInteractionIsTheMaximum($contact);
    }

    private function fixture(): Contact
    {
        User::factory()->teamLead()->create();

        return Contact::factory()->create();
    }

    private function assertLastInteractionIsTheMaximum(Contact $contact): void
    {
        $this->assertSame(
            Interaction::where('contact_id', $contact->id)->max('occurred_at'),
            $contact->fresh()?->last_interaction_at?->toDateTimeString(),
        );
    }

    /** InnoDB's cumulative deadlock count for the server (needs the PROCESS privilege). */
    private function innodbDeadlocks(): int
    {
        $row = DB::selectOne("SELECT `COUNT` AS n FROM information_schema.INNODB_METRICS WHERE NAME = 'lock_deadlocks'");
        $this->assertNotNull($row, 'INNODB_METRICS is not readable; grant PROCESS to the test account (docker/mysql/init.sql)');

        return (int) $row->n;
    }

    /**
     * Starts one process per argument list, all told to begin at the same instant, each bounded
     * by a timeout, with stdout and stderr drained concurrently (no pipe can fill and block).
     *
     * @param  list<list<string>>  $argLists
     * @return list<array{ok: int, deadlocks: int, errors: int, ids: list<int>}>
     */
    private function runInParallel(array $argLists): array
    {
        DB::disconnect(); // the children must not inherit this connection
        $connection = config('database.connections.mysql');
        $env = [
            'APP_ENV' => 'testing',
            'DB_CONNECTION' => 'mysql',
            'DB_URL' => '',
            'DB_DATABASE' => (string) $connection['database'],
            'DB_USERNAME' => (string) $connection['username'],
            'DB_PASSWORD' => (string) $connection['password'],
            'STRESS_START_AT' => (string) (microtime(true) + 2.0), // synchronized start time (a slow process could still start late)
        ];

        $processes = [];
        foreach ($argLists as $args) {
            $process = new Process([PHP_BINARY, base_path('scripts/concurrency-stress.php'), ...$args], base_path(), $env, null, 120);
            $process->start();
            $processes[] = $process;
        }

        $results = [];
        foreach ($processes as $i => $process) {
            $process->wait();
            $decoded = json_decode(trim($process->getOutput()), true);
            $this->assertIsArray($decoded, "worker {$i} produced no result (exit {$process->getExitCode()}): {$process->getErrorOutput()}");
            $results[] = $decoded;
        }

        return $results;
    }
}
