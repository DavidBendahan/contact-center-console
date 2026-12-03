<?php

namespace Tests\Feature;

use App\Models\User;
use Tests\TestCase;

class AuthenticationTest extends TestCase
{
    /** Requests from the SPA origin are what Sanctum treats as stateful (cookie) requests. */
    private function fromSpa(): static
    {
        return $this->withHeaders(['Origin' => 'http://localhost:5173', 'Referer' => 'http://localhost:5173/']);
    }

    public function test_an_agent_can_log_in_and_the_session_identifies_them(): void
    {
        $agent = User::factory()->create(['email' => 'noa@example.com']);

        $this->fromSpa()->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'password'])
            ->assertOk()
            ->assertJsonPath('data.id', $agent->id)
            ->assertJsonPath('data.role', 'agent')
            ->assertJsonMissingPath('data.password');

        $this->assertAuthenticatedAs($agent, 'web');
        $this->fromSpa()->getJson('/api/auth/me')->assertOk()->assertJsonPath('data.email', 'noa@example.com');
    }

    public function test_wrong_password_and_unknown_email_get_the_same_answer(): void
    {
        User::factory()->create(['email' => 'noa@example.com']);

        $wrongPassword = $this->fromSpa()->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'nope']);
        $unknownEmail = $this->fromSpa()->postJson('/api/auth/login', ['email' => 'ghost@example.com', 'password' => 'nope']);

        $wrongPassword->assertStatus(422)->assertJsonPath('code', 'validation_failed');
        $this->assertSame($wrongPassword->json('errors'), $unknownEmail->json('errors'));
        $this->assertGuest('web');
    }

    public function test_login_is_throttled_after_five_failed_attempts(): void
    {
        User::factory()->create(['email' => 'noa@example.com']);

        for ($i = 0; $i < 5; $i++) {
            $this->fromSpa()->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'wrong'])->assertStatus(422);
        }

        // Even the right password is refused while throttled.
        $this->fromSpa()->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'password'])
            ->assertStatus(429)
            ->assertJsonPath('code', 'too_many_requests')
            ->assertHeader('Retry-After');
    }

    public function test_protected_endpoints_reject_anonymous_requests_with_the_standard_envelope(): void
    {
        $this->getJson('/api/contacts')
            ->assertStatus(401)
            ->assertJsonPath('code', 'unauthenticated')
            ->assertJsonStructure(['message', 'code', 'request_id']);
    }

    public function test_logout_ends_the_session(): void
    {
        User::factory()->create(['email' => 'noa@example.com']);
        $this->fromSpa()->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'password'])->assertOk();

        $this->fromSpa()->postJson('/api/auth/logout')->assertNoContent();

        $this->assertGuest('web');
    }

    public function test_a_malformed_login_body_is_a_validation_error_not_a_server_error(): void
    {
        $this->fromSpa()->postJson('/api/auth/login', ['email' => ['a@b.c'], 'password' => ['x']])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['email', 'password']);
    }

    /** Rotating IPs must not multiply the guesses on one account. */
    public function test_login_attempts_on_one_email_are_capped_across_ip_addresses(): void
    {
        User::factory()->create(['email' => 'noa@example.com']);

        for ($i = 0; $i < 20; $i++) {
            $this->withServerVariables(['REMOTE_ADDR' => "10.0.0.{$i}"])
                ->fromSpa()->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'wrong'])->assertStatus(422);
        }

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.1.1'])
            ->fromSpa()->postJson('/api/auth/login', ['email' => 'noa@example.com', 'password' => 'wrong'])->assertStatus(429);
    }

    public function test_one_address_cannot_spray_many_accounts(): void
    {
        for ($i = 0; $i < 50; $i++) {
            $this->withServerVariables(['REMOTE_ADDR' => '10.9.9.9'])
                ->fromSpa()->postJson('/api/auth/login', ['email' => "user{$i}@example.com", 'password' => 'wrong'])->assertStatus(422);
        }

        $this->withServerVariables(['REMOTE_ADDR' => '10.9.9.9'])
            ->fromSpa()->postJson('/api/auth/login', ['email' => 'someone-new@example.com', 'password' => 'wrong'])->assertStatus(429);
    }
}
