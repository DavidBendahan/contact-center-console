<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\User;
use Tests\TestCase;

class ContactWriteTest extends TestCase
{
    public function test_an_agent_creates_a_contact_that_is_assigned_to_them_whatever_they_send(): void
    {
        $agent = User::factory()->create();
        $someoneElse = User::factory()->create();
        $this->actingAsAgent($agent);

        $response = $this->postJson('/api/contacts', [
            'name' => 'Dana Levi',
            'email' => 'dana@example.com',
            'phone' => '+972 54-555 1234',
            'company' => 'Acme',
            'assigned_agent_id' => $someoneElse->id, // ignored for agents
        ]);

        $response->assertCreated()
            ->assertJsonPath('data.assigned_agent_id', $agent->id)
            ->assertJsonPath('data.status', 'new')
            ->assertJsonPath('data.version', 1);
        $this->assertDatabaseHas('contacts', ['email' => 'dana@example.com', 'phone_normalized' => '972545551234']);
    }

    public function test_a_team_lead_can_create_an_unassigned_or_assigned_contact(): void
    {
        $agent = User::factory()->create();
        $this->actingAsTeamLead();

        $this->postJson('/api/contacts', ['name' => 'Pool contact'])->assertCreated()->assertJsonPath('data.assigned_agent_id', null);
        $this->postJson('/api/contacts', ['name' => 'Owned', 'assigned_agent_id' => $agent->id])
            ->assertCreated()
            ->assertJsonPath('data.assigned_agent.name', $agent->name);
    }

    public function test_invalid_input_is_rejected_with_field_errors(): void
    {
        $this->actingAsAgent();

        $this->postJson('/api/contacts', ['email' => 'not-an-email', 'status' => 'archived', 'phone' => 'call me'])
            ->assertStatus(422)
            ->assertJsonPath('code', 'validation_failed')
            ->assertJsonValidationErrors(['name', 'email', 'status', 'phone']);
    }

    public function test_an_update_with_the_current_version_succeeds_and_bumps_the_version(): void
    {
        $agent = User::factory()->create();
        $contact = Contact::factory()->create(['assigned_agent_id' => $agent->id, 'status' => 'new']);
        $this->actingAsAgent($agent);

        $this->patchJson("/api/contacts/{$contact->id}", ['version' => 1, 'status' => 'active', 'phone' => '050-123 4567'])
            ->assertOk()
            ->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.version', 2);

        $this->assertDatabaseHas('contacts', ['id' => $contact->id, 'version' => 2, 'phone_normalized' => '0501234567']);
    }

    public function test_a_stale_version_is_rejected_with_409_and_the_current_record(): void
    {
        $agent = User::factory()->create();
        $contact = Contact::factory()->create(['assigned_agent_id' => $agent->id, 'name' => 'Original']);
        $this->actingAsAgent($agent);

        // Two agents (or two tabs) open version 1. The first save wins...
        $this->patchJson("/api/contacts/{$contact->id}", ['version' => 1, 'name' => 'First save'])->assertOk();

        // ...and the second, still holding version 1, is told instead of silently overwriting.
        $this->patchJson("/api/contacts/{$contact->id}", ['version' => 1, 'name' => 'Second save'])
            ->assertStatus(409)
            ->assertJsonPath('code', 'edit_conflict')
            ->assertJsonPath('current.name', 'First save')
            ->assertJsonPath('current.version', 2);

        $this->assertSame('First save', $contact->fresh()->name);
    }

    public function test_reassignment_bumps_the_version_so_a_stale_edit_conflicts(): void
    {
        $agentA = User::factory()->create();
        $agentB = User::factory()->create();
        $contact = Contact::factory()->create(['assigned_agent_id' => $agentA->id]);

        $this->actingAsTeamLead();
        $this->putJson("/api/contacts/{$contact->id}/assignment", ['agent_id' => $agentB->id, 'version' => 1])
            ->assertOk()->assertJsonPath('data.version', 2);

        // A second reassignment based on the version the lead no longer holds is refused.
        $this->putJson("/api/contacts/{$contact->id}/assignment", ['agent_id' => $agentA->id, 'version' => 1])
            ->assertStatus(409);
    }

    public function test_the_version_is_required_and_the_owner_cannot_be_changed_through_update(): void
    {
        $agent = User::factory()->create();
        $contact = Contact::factory()->create(['assigned_agent_id' => $agent->id]);
        $this->actingAsAgent($agent);

        $this->patchJson("/api/contacts/{$contact->id}", ['name' => 'No version'])->assertStatus(422)->assertJsonValidationErrors('version');
        $this->patchJson("/api/contacts/{$contact->id}", ['version' => 1, 'assigned_agent_id' => null])
            ->assertStatus(422)->assertJsonValidationErrors('assigned_agent_id');
    }
}
