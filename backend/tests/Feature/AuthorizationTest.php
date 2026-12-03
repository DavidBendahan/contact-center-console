<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\User;
use Tests\TestCase;

/**
 * The brief: "Authorization must be enforced by the backend, not only by the frontend."
 * Every test here calls the API directly, the way a user with dev tools open could.
 */
class AuthorizationTest extends TestCase
{
    public function test_an_agent_lists_only_their_own_contacts(): void
    {
        $agent = User::factory()->create();
        $other = User::factory()->create();
        $mine = Contact::factory()->count(3)->create(['assigned_agent_id' => $agent->id]);
        Contact::factory()->count(4)->create(['assigned_agent_id' => $other->id]);
        Contact::factory()->create(['assigned_agent_id' => null]);
        $this->actingAsAgent($agent);

        $ids = collect($this->getJson('/api/contacts')->assertOk()->json('data'))->pluck('id')->sort()->values();

        $this->assertEquals($mine->pluck('id')->sort()->values(), $ids);
    }

    public function test_an_agent_cannot_widen_their_scope_with_the_agent_filter(): void
    {
        $agent = User::factory()->create();
        $other = User::factory()->create();
        Contact::factory()->count(2)->create(['assigned_agent_id' => $other->id]);
        $this->actingAsAgent($agent);

        $this->getJson("/api/contacts?agent_id={$other->id}")->assertOk()->assertJsonCount(0, 'data');
        $this->getJson('/api/contacts/stats?agent_id='.$other->id)->assertOk()->assertJsonPath('data.total', 0);
    }

    public function test_another_agents_contact_is_answered_as_not_found_not_forbidden(): void
    {
        $other = User::factory()->create();
        $contact = Contact::factory()->create(['assigned_agent_id' => $other->id]);
        $this->actingAsAgent();

        // 404, so ids cannot be probed to discover which contacts exist.
        $this->getJson("/api/contacts/{$contact->id}")->assertNotFound()->assertJsonPath('code', 'not_found');
        $this->patchJson("/api/contacts/{$contact->id}", ['version' => 1, 'name' => 'x'])->assertNotFound();
        $this->getJson("/api/contacts/{$contact->id}/interactions")->assertNotFound();
        $this->postJson("/api/contacts/{$contact->id}/interactions", ['type' => 'phone', 'note' => 'x'], ['Idempotency-Key' => fake()->uuid()])
            ->assertNotFound();
    }

    public function test_agents_cannot_use_team_lead_actions(): void
    {
        $agent = User::factory()->create();
        $contact = Contact::factory()->create(['assigned_agent_id' => $agent->id]);
        $this->actingAsAgent($agent);

        $this->putJson("/api/contacts/{$contact->id}/assignment", ['agent_id' => null])->assertForbidden()->assertJsonPath('code', 'forbidden');
        $this->deleteJson("/api/contacts/{$contact->id}")->assertForbidden();
        $this->getJson('/api/contacts?archived=1')->assertForbidden();
        $this->getJson('/api/agents')->assertForbidden();

        $this->assertNotSoftDeleted($contact);
        $this->assertSame($agent->id, $contact->fresh()->assigned_agent_id);
    }

    public function test_a_team_lead_sees_everything_and_can_reassign_and_archive(): void
    {
        $agentA = User::factory()->create();
        $agentB = User::factory()->create();
        Contact::factory()->count(2)->create(['assigned_agent_id' => $agentA->id]);
        $contact = Contact::factory()->create(['assigned_agent_id' => $agentB->id]);
        Contact::factory()->create(['assigned_agent_id' => null]);
        $this->actingAsTeamLead();

        $this->getJson('/api/contacts')->assertOk()->assertJsonCount(4, 'data');

        $this->putJson("/api/contacts/{$contact->id}/assignment", ['agent_id' => $agentA->id, 'version' => 1])
            ->assertOk()
            ->assertJsonPath('data.assigned_agent.id', $agentA->id);

        $this->deleteJson("/api/contacts/{$contact->id}")->assertNoContent();
        $this->assertSoftDeleted($contact);
        $this->getJson('/api/contacts')->assertJsonCount(3, 'data');
        $this->getJson('/api/contacts?archived=1')->assertJsonCount(1, 'data');

        $this->postJson("/api/contacts/{$contact->id}/restore")->assertOk()->assertJsonPath('data.archived_at', null);
    }

    public function test_a_contact_can_only_be_assigned_to_an_agent(): void
    {
        $contact = Contact::factory()->create();
        $otherLead = User::factory()->teamLead()->create();
        $this->actingAsTeamLead();

        $this->putJson("/api/contacts/{$contact->id}/assignment", ['agent_id' => $otherLead->id, 'version' => 1])
            ->assertStatus(422)
            ->assertJsonValidationErrors('agent_id');
    }

    public function test_an_archived_contact_is_hidden_from_its_agent_and_read_only_for_a_lead(): void
    {
        $agent = User::factory()->create();
        $contact = Contact::factory()->create(['assigned_agent_id' => $agent->id]);
        $contact->delete();

        $this->actingAsAgent($agent);
        $this->getJson("/api/contacts/{$contact->id}")->assertNotFound();

        $this->actingAsTeamLead();
        $this->getJson("/api/contacts/{$contact->id}")->assertOk();
        $this->patchJson("/api/contacts/{$contact->id}", ['version' => 1, 'name' => 'Edited'])
            ->assertForbidden()
            ->assertJsonPath('message', 'Archived contacts are read-only. Restore the contact first.');
    }

    /**
     * An existing-but-not-yours contact must be indistinguishable from a missing one, for
     * every verb and even with a malformed body (authorization runs before validation).
     */
    public function test_ids_cannot_be_probed_through_any_endpoint(): void
    {
        $theirs = Contact::factory()->create(['assigned_agent_id' => User::factory()->create()->id]);
        $missing = $theirs->id + 1000;
        $this->actingAsAgent();

        foreach ([$theirs->id, $missing] as $id) {
            $this->patchJson("/api/contacts/{$id}", ['email' => 'not-an-email'])->assertNotFound();
            $this->putJson("/api/contacts/{$id}/assignment", ['agent_id' => 'x'])->assertNotFound();
            $this->deleteJson("/api/contacts/{$id}")->assertNotFound();
            $this->postJson("/api/contacts/{$id}/restore")->assertNotFound();
            $this->postJson("/api/contacts/{$id}/interactions", ['type' => 'fax'])->assertNotFound();
        }
    }
}
