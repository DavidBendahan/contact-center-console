<?php

namespace Tests\Concerns;

use Illuminate\Support\Facades\DB;

/**
 * The last line of defence before anything destructive (RefreshDatabase drops every table,
 * DatabaseTruncation empties them). It checks the database the live connection is actually
 * using, not the configuration that should have selected it: a DB_URL or an environment
 * variable could make the two differ. The first lines of defence are phpunit.xml (forced
 * test settings) and MySQL itself (the app_test account cannot reach the demo database).
 */
trait GuardsTestDatabase
{
    protected function assertSafeTestDatabase(): void
    {
        if ((string) config('database.connections.'.config('database.default').'.url') !== '') {
            throw new \RuntimeException('Refusing to run tests with DB_URL set: it can override the test database.');
        }

        $actual = (string) DB::connection()->selectOne('SELECT DATABASE() AS db')->db;

        if (! str_ends_with($actual, '_test')) {
            throw new \RuntimeException("Refusing to modify database \"{$actual}\": tests only run against a database whose name ends in _test.");
        }
    }
}
