<?php

namespace Tests\Feature;

use App\Models\Contact;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

/** The error contract the frontend branches on: same shape, stable codes, right headers. */
class ErrorEnvelopeTest extends TestCase
{
    public function test_every_error_uses_the_same_envelope_with_a_stable_code(): void
    {
        $this->getJson('/api/contacts')->assertStatus(401)->assertJsonPath('code', 'unauthenticated');

        $this->actingAsAgent();
        $this->getJson('/api/agents')->assertStatus(403)->assertJsonPath('code', 'forbidden');
        $this->getJson('/api/contacts/999999')->assertStatus(404)->assertJsonPath('code', 'not_found');
        $this->getJson('/api/no-such-route')->assertStatus(404)->assertJsonPath('code', 'not_found');
        $this->postJson('/api/contacts', [])->assertStatus(422)->assertJsonPath('code', 'validation_failed');

        $response = $this->putJson('/api/contacts')->assertStatus(405)->assertJsonPath('code', 'method_not_allowed');
        $this->assertNotEmpty($response->headers->get('Allow'), 'the Allow header must survive the envelope');
        $response->assertJsonStructure(['message', 'code', 'request_id']);
    }

    public function test_an_unexpected_exception_is_a_sanitised_500_with_a_request_id(): void
    {
        config(['app.debug' => false]);
        Route::middleware('api')->get('/api/_test/boom', fn () => throw new \RuntimeException('SQLSTATE secret table detail'));

        $response = $this->getJson('/api/_test/boom', ['X-Request-Id' => 'boom-request-1'])
            ->assertStatus(500)
            ->assertJsonPath('code', 'server_error')
            ->assertJsonPath('request_id', 'boom-request-1');

        $this->assertStringNotContainsString('SQLSTATE', $response->getContent() ?: '');
    }

    public function test_the_request_id_is_echoed_and_attached_to_errors(): void
    {
        $this->getJson('/api/contacts', ['X-Request-Id' => 'agent-report-12345'])
            ->assertHeader('X-Request-Id', 'agent-report-12345')
            ->assertJsonPath('request_id', 'agent-report-12345');
    }

    public function test_semantically_invalid_input_is_rejected(): void
    {
        $agent = $this->actingAsAgent();
        $this->postJson('/api/contacts', ['name' => 'X', 'phone' => '+++ ---'])->assertStatus(422)->assertJsonValidationErrors('phone');

        $contact = Contact::factory()->create(['assigned_agent_id' => $agent->id]);
        $this->postJson("/api/contacts/{$contact->id}/interactions", ['type' => 'phone', 'note' => 'x', 'timestamp' => 'yesterday'], ['Idempotency-Key' => fake()->uuid()])
            ->assertStatus(422)->assertJsonValidationErrors('timestamp');
        $this->getJson('/api/contacts?agent_id[]=1')->assertStatus(422)->assertJsonValidationErrors('agent_id');
    }
}
