<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\User;
use Illuminate\Support\Carbon;
use Tests\TestCase;

class CompanySuggestionsTest extends TestCase
{
    public function test_a_team_lead_gets_distinct_names_alphabetically_without_archived_or_empty_ones(): void
    {
        $this->actingAsTeamLead();
        Contact::factory()->create(['company' => 'Orchard Lane Grocers']);
        Contact::factory()->create(['company' => 'Orchard Lane Grocers']); // listed once
        Contact::factory()->create(['company' => 'Acme Logistics']);
        Contact::factory()->create(['company' => null]);
        Contact::factory()->create(['company' => '']);
        Contact::factory()->create(['company' => 'Hidden Archive Co', 'archived_at' => Carbon::now()]);

        $this->getJson('/api/companies')->assertOk()->assertExactJson(['data' => ['Acme Logistics', 'Orchard Lane Grocers']]);
    }

    public function test_matches_the_start_of_the_name_case_insensitively(): void
    {
        $this->actingAsTeamLead();
        foreach (['Orchard Lane Grocers', 'Laneway Studio', 'Planet Fitness', 'Acme'] as $company) {
            Contact::factory()->create(['company' => $company]);
        }

        $this->getJson('/api/companies?search=lane')->assertExactJson(['data' => ['Laneway Studio']]); // a prefix, not "Planet" or "Orchard Lane"
        $this->getJson('/api/companies?search=ORCH')->assertExactJson(['data' => ['Orchard Lane Grocers']]);
        $this->getJson('/api/companies?search=%25')->assertExactJson(['data' => []]); // "%" is a character, not a wildcard
    }

    public function test_an_agent_only_sees_companies_of_their_own_customers(): void
    {
        $other = User::factory()->create();
        $agent = $this->actingAsAgent();
        Contact::factory()->create(['company' => 'Mine Ltd', 'assigned_agent_id' => $agent->id]);
        Contact::factory()->create(['company' => 'Their Secret Client', 'assigned_agent_id' => $other->id]);
        Contact::factory()->create(['company' => 'Nobody Owns Me', 'assigned_agent_id' => null]);

        $this->getJson('/api/companies')->assertExactJson(['data' => ['Mine Ltd']]);
        $this->getJson('/api/companies?search=their')->assertExactJson(['data' => []]);
    }

    public function test_at_most_eight_names_and_the_search_is_validated(): void
    {
        $this->actingAsTeamLead();
        foreach (range(1, 12) as $n) {
            Contact::factory()->create(['company' => sprintf('Company %02d', $n)]);
        }

        $this->assertCount(8, $this->getJson('/api/companies')->json('data'));
        $this->getJson('/api/companies?search='.str_repeat('a', 101))->assertStatus(422)->assertJsonValidationErrors('search');
    }

    public function test_requires_a_session(): void
    {
        $this->getJson('/api/companies')->assertUnauthorized();
    }
}
