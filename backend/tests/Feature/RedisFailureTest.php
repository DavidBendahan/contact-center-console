<?php

namespace Tests\Feature;

use App\Cache\CircuitBreakingFailoverStore;
use App\Models\Contact;
use App\Models\User;
use App\Providers\AppServiceProvider;
use App\Services\AgentDirectory;
use Illuminate\Cache\RateLimiter;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Date;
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
     * Login throttling does not involve Redis at all: it has its own authoritative store
     * (MySQL), so a Redis outage, or Redis flapping, cannot reset or split its counters.
     */
    public function test_login_throttling_is_unaffected_by_redis(): void
    {
        config([
            'database.redis.cache.host' => '127.0.0.1',
            'database.redis.cache.port' => 1,
            'cache.stores.redis.connection' => 'cache',
            'cache.limiter' => 'redis_or_database',
        ]);
        $this->assertSame('database', config('cache.login_limiter'));
        User::factory()->create(['email' => 'noa@example.com']);
        $spa = ['Origin' => 'http://localhost:5173', 'Referer' => 'http://localhost:5173/'];

        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'wrong'], $spa)->assertStatus(422);
        }
        $this->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'password'], $spa)->assertStatus(429);

        $this->assertGreaterThan(0, DB::table('cache')->count(), 'login counters must live in MySQL');
    }

    /** The API limiter (Redis with MySQL failover) still refuses requests over the limit when Redis is unreachable. */
    public function test_api_throttling_stays_enforced_when_redis_is_unreachable(): void
    {
        config([
            'database.redis.cache.host' => '127.0.0.1',
            'database.redis.cache.port' => 1,
            'cache.stores.redis.connection' => 'cache',
            'cache.limiter' => 'redis_or_database',
        ]);
        $this->app->forgetInstance(RateLimiter::class);
        \Illuminate\Support\Facades\RateLimiter::clearResolvedInstances();
        // The real limiter's shape with a small limit, so the test can exhaust it.
        \Illuminate\Support\Facades\RateLimiter::for('api', fn ($request) => Limit::perMinute(3)->by((string) $request->user()?->getAuthIdentifier()));
        $this->actingAsAgent();

        for ($i = 0; $i < 3; $i++) {
            $this->getJson('/api/contacts')->assertOk();
        }
        $this->getJson('/api/contacts')->assertStatus(429)->assertJsonPath('code', 'too_many_requests');
        $this->assertGreaterThan(0, DB::table('cache')->count(), 'the counters were kept in MySQL');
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
            'cache.limiter' => 'redis_or_database', // the API limiter too: the whole request path
        ]);
        $this->app->forgetInstance(RateLimiter::class);
        \Illuminate\Support\Facades\RateLimiter::clearResolvedInstances();
        AppServiceProvider::defineRateLimiters();
        $this->actingAsTeamLead();
        CircuitBreakingFailoverStore::reset(); // a fresh request: Redis not yet known to be down

        $started = microtime(true);
        $this->getJson('/api/agents')->assertOk();
        $elapsed = microtime(true) - $started;

        fclose($server);
        fwrite(STDERR, sprintf("[hung redis] authenticated request with limiter + cache: %.2fs\n", $elapsed));
        // One Redis timeout (0.5 s), then the breaker sends every later call in the request
        // straight to the fallback. Without the breaker this measured about 3.5 s.
        $this->assertLessThan(1.5, $elapsed, "a silent Redis made the request take {$elapsed}s");
    }

    /** The breaker skips Redis after a failure, then tries it again and closes once it answers. */
    public function test_the_failover_breaker_reopens_to_redis_once_it_recovers(): void
    {
        $healthy = ['host' => config('database.redis.cache.host'), 'port' => config('database.redis.cache.port')];
        config([
            'database.redis.cache.host' => '127.0.0.1',
            'database.redis.cache.port' => 1, // refused
            'cache.stores.redis.connection' => 'cache',
        ]);
        $cache = Cache::store('redis_or_compute');
        Cache::store('redis')->getStore(); // resolve with the dead address

        $cache->put('breaker-probe', 'array-copy', 60); // Redis fails, breaker opens, lands in array
        $this->assertSame('array-copy', $cache->get('breaker-probe'));

        // Redis is back, but within the open window the breaker does not try it.
        config(['database.redis.cache.host' => $healthy['host'], 'database.redis.cache.port' => $healthy['port']]);
        app()->forgetInstance('redis'); // RedisManager keeps the config it was built with
        Cache::forgetDriver('redis');
        $cache->put('breaker-probe', 'still-array', 60);
        $this->assertNull(Cache::store('redis')->get('breaker-probe'), 'an open breaker must not call Redis');

        // After the window, the next call tries Redis again and it answers.
        Date::setTestNow(now()->addSeconds((int) CircuitBreakingFailoverStore::OPEN_SECONDS + 1));
        $cache->put('breaker-probe', 'redis-copy', 60);
        $this->assertSame('redis-copy', Cache::store('redis')->get('breaker-probe'));
        Cache::store('redis')->forget('breaker-probe');
        Date::setTestNow();
    }
}
