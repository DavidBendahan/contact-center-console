<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Interaction;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTruncation;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Real concurrency: separate OS processes, each with its own MySQL connection, against
 * committed data. (The usual RefreshDatabase transaction would hide the rows from the
 * other processes and serialize everything, proving nothing.)
 */
class ConcurrencyTest extends BaseTestCase
{
    use DatabaseTruncation;

    private const PROCESSES = 6;

    protected function beforeTruncatingDatabase(): void
    {
        $database = (string) config('database.connections.'.config('database.default').'.database');
        if (! str_ends_with($database, '_test')) {
            throw new \RuntimeException("Refusing to truncate database \"{$database}\": its name must end in _test.");
        }
    }

    /** These tests commit real rows; leave the database empty for the transactional tests. */
    protected function tearDown(): void
    {
        DB::statement('SET FOREIGN_KEY_CHECKS=0');
        foreach (['interactions', 'contacts', 'users', 'cache', 'cache_locks', 'sessions'] as $table) {
            DB::table($table)->truncate();
        }
        DB::statement('SET FOREIGN_KEY_CHECKS=1');
        parent::tearDown();
    }

    public function test_simultaneous_interactions_on_one_contact_never_deadlock_and_keep_the_latest_timestamp(): void
    {
        $contact = $this->fixture();

        $results = $this->runInParallel(fn () => [(string) $contact->id, '40']);

        $this->assertSame(0, array_sum(array_column($results, 'deadlocks')), 'deadlocks under concurrency');
        $this->assertSame(0, array_sum(array_column($results, 'errors')));
        $this->assertSame(self::PROCESSES * 40, Interaction::where('contact_id', $contact->id)->count());
        $this->assertSame(
            Interaction::where('contact_id', $contact->id)->max('occurred_at'),
            $contact->fresh()?->last_interaction_at?->toDateTimeString(),
        );
    }

    public function test_simultaneous_retries_with_one_key_create_exactly_one_interaction(): void
    {
        $contact = $this->fixture();
        $key = (string) Str::uuid();

        $results = $this->runInParallel(fn () => [(string) $contact->id, '1', $key]);

        $ids = array_unique(array_merge(...array_column($results, 'ids')));
        $this->assertSame(self::PROCESSES, array_sum(array_column($results, 'ok')), 'every retry must succeed');
        $this->assertCount(1, $ids, 'every retry must get the same interaction back');
        $this->assertSame(1, Interaction::where('contact_id', $contact->id)->count());
    }

    private function fixture(): Contact
    {
        User::factory()->teamLead()->create();

        return Contact::factory()->create();
    }

    /**
     * @param  \Closure(): list<string>  $args
     * @return list<array{ok: int, deadlocks: int, errors: int, ids: list<int>}>
     */
    private function runInParallel(\Closure $args): array
    {
        DB::disconnect(); // the children must not inherit this connection
        $env = array_merge(getenv(), ['DB_DATABASE' => (string) config('database.connections.mysql.database'), 'APP_ENV' => 'testing']);
        $script = base_path('scripts/concurrency-stress.php');

        $procs = [];
        for ($i = 0; $i < self::PROCESSES; $i++) {
            $cmd = array_merge([PHP_BINARY, $script], $args());
            $procs[] = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, base_path(), $env);
            $outputs[$i] = $pipes;
        }

        $results = [];
        foreach ($procs as $i => $proc) {
            $stdout = stream_get_contents($outputs[$i][1]);
            $stderr = stream_get_contents($outputs[$i][2]);
            proc_close($proc);
            $decoded = json_decode(trim((string) $stdout), true);
            $this->assertIsArray($decoded, "worker {$i} failed: {$stderr}");
            $results[] = $decoded;
        }

        return $results;
    }
}
