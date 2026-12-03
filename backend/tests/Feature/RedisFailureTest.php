<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\User;
use App\Providers\AppServiceProvider;
use App\Services\AgentDirectory;
use Illuminate\Cache\RateLimiter;
use Illuminate\Support\Facades\Cache;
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

    /** With Redis healthy, cached reads really live in Redis, and invalidation really removes them. */
    public function test_the_agent_directory_is_cached_in_redis_and_invalidated_there(): void
    {
        config(['cache.default' => 'redis']);
        $redis = Cache::store('redis');
        $redis->forget(AgentDirectory::KEY);
        $this->actingAsTeamLead();
        User::factory()->create(['name' => 'Cached Agent']);

        $this->getJson('/api/agents')->assertOk();
        $this->assertNotNull($redis->get(AgentDirectory::KEY), 'the directory was not stored in Redis');

        User::factory()->create(['name' => 'New Hire']);
        $this->assertNull($redis->get(AgentDirectory::KEY), 'a staff change did not invalidate the Redis entry');
        $this->getJson('/api/agents')->assertJsonCount(2, 'data');
    }

    /**
     * A Redis that accepts connections but never answers (overloaded, network partition) is
     * worse than one that refuses: without a timeout every request would hang. The cache
     * connection's 0.5 s read timeout and zero retries bound the damage.
     */
    public function test_an_unresponsive_redis_costs_bounded_time_not_a_hung_request(): void
    {
        $server = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
        $this->assertNotFalse($server, $errstr);
        $port = (int) substr((string) strrchr((string) stream_socket_get_name($server, false), ':'), 1);
        config([
            'database.redis.cache.host' => '127.0.0.1',
            'database.redis.cache.port' => $port, // listens, never replies
            'cache.default' => 'redis_or_compute',
        ]);
        $this->actingAsTeamLead();

        $started = microtime(true);
        $this->getJson('/api/agents')->assertOk();
        $elapsed = microtime(true) - $started;

        fclose($server);
        $this->assertLessThan(3.0, $elapsed, "a silent Redis made the request take {$elapsed}s");
    }
}
