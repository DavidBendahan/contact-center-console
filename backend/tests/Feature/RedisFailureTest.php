<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\User;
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
}
