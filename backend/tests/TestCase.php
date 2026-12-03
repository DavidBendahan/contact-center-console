<?php

namespace Tests;

use App\Cache\CircuitBreakingFailoverStore;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Tests\Concerns\GuardsTestDatabase;

abstract class TestCase extends BaseTestCase
{
    use GuardsTestDatabase;
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        CircuitBreakingFailoverStore::reset(); // breaker state is per process; tests must not share it
    }

    /** RefreshDatabase drops every table: refuse unless the live connection is a test database. */
    protected function beforeRefreshingDatabase(): void
    {
        $this->assertSafeTestDatabase();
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
