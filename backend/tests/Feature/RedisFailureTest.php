<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\User;
use App\Providers\AppServiceProvider;
use Illuminate\Cache\RateLimiter;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * DECISIONS 6 claims the application keeps serving when Redis is down. This proves it
 * against a Redis that does not exist, rather than asserting it in a document.
 */
class RedisFailureTest extends TestCase
{
    public function test_cached_endpoints_still_answer_correctly_when_redis_is_unreachable(): void
    {
        config([
            'database.redis.cache.host' => '127.0.0.1',
            'database.redis.cache.port' => 1, // nothing listens here
            'cache.default' => 'redis_or_compute',
        ]);

        $agent = User::factory()->create(['name' => 'Agent Smith']);
        Contact::factory()->count(2)->create(['assigned_agent_id' => $agent->id, 'status' => 'active']);
        $this->actingAsTeamLead();

        $this->getJson('/api/contacts/stats')->assertOk()->assertJsonPath('data.active', 2);
        $this->getJson('/api/agents')->assertOk()->assertJsonPath('data.0.name', 'Agent Smith');
    }

    public function test_the_agent_directory_cache_is_invalidated_when_staff_change(): void
    {
        config(['cache.default' => 'array']);
        $this->actingAsTeamLead();
        User::factory()->create(['name' => 'First Agent']);

        $this->getJson('/api/agents')->assertJsonCount(1, 'data'); // now cached
        User::factory()->create(['name' => 'New Hire']);

        $this->getJson('/api/agents')->assertJsonCount(2, 'data');
    }

    /**
     * With Redis unreachable, the limiter fails over to MySQL and login throttling is still
     * enforced. (Counts kept in Redis before the outage are not carried over: throttling
     * restarts from zero in MySQL at the moment of failover. Documented in DECISIONS 6.)
     */
    public function test_login_is_still_throttled_when_redis_is_unreachable(): void
    {
        config([
            'database.redis.cache.host' => '127.0.0.1',
            'database.redis.cache.port' => 1,
            'cache.stores.redis.connection' => 'cache',
            'cache.limiter' => 'redis_or_database',
        ]);
        $this->app->forgetInstance(RateLimiter::class);
        \Illuminate\Support\Facades\RateLimiter::clearResolvedInstances();
        AppServiceProvider::defineRateLimiters();
        User::factory()->create(['email' => 'noa@example.com']);
        $spa = ['Origin' => 'http://localhost:5173', 'Referer' => 'http://localhost:5173/'];

        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'wrong'], $spa)->assertStatus(422);
        }
        $this->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'password'], $spa)->assertStatus(429);

        $this->assertGreaterThan(0, DB::table('cache')->count(), 'counters were not written to MySQL');
    }
}
