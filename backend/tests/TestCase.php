<?php

namespace Tests;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    use RefreshDatabase;

    /**
     * RefreshDatabase drops every table. Refuse to run unless the connection points at a
     * database whose name ends in "_test", so a misconfigured environment can never wipe
     * real or demo data.
     */
    protected function beforeRefreshingDatabase(): void
    {
        $database = (string) config('database.connections.'.config('database.default').'.database');

        if (! str_ends_with($database, '_test')) {
            throw new \RuntimeException("Refusing to run tests against database \"{$database}\": its name must end in _test.");
        }
    }

    protected function actingAsAgent(?User $agent = null): User
    {
        $agent ??= User::factory()->create();
        $this->forgetResolvedUser();
        // Cookie (session) auth is the only mechanism the SPA uses, so tests use it too.
        $this->actingAs($agent, 'web');

        return $agent;
    }

    protected function actingAsTeamLead(): User
    {
        $lead = User::factory()->teamLead()->create();
        $this->forgetResolvedUser();
        $this->actingAs($lead, 'web');

        return $lead;
    }

    /**
     * Sanctum's guard caches the user it resolved on the first request. Tests that switch
     * user mid-test must drop it, or the second user silently acts as the first.
     */
    private function forgetResolvedUser(): void
    {
        $this->app['auth']->forgetGuards();
    }
}
