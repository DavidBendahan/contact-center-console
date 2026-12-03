<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\User;
use Illuminate\Support\Carbon;
use Tests\TestCase;

class ContactListTest extends TestCase
{
    public function test_search_matches_name_email_company_and_phone_regardless_of_formatting(): void
    {
        $this->actingAsTeamLead();
        $byName = Contact::factory()->create(['name' => 'Avigail Rosen', 'email' => 'a@x.test', 'company' => 'Zeta']);
        $byEmail = Contact::factory()->create(['name' => 'B', 'email' => 'billing@rosenberg.test', 'company' => 'Zeta']);
        $byCompany = Contact::factory()->create(['name' => 'C', 'email' => 'c@x.test', 'company' => 'Rosen Logistics']);
        $byPhone = Contact::factory()->create(['name' => 'D', 'email' => 'd@x.test', 'company' => 'Zeta', 'phone' => '+972-54-558-1234']);
        Contact::factory()->create(['name' => 'Nobody', 'email' => 'n@x.test', 'company' => 'Zeta', 'phone' => '+1 212 000 0000']);

        $this->assertListIds('/api/contacts?search=rosen', [$byName->id, $byEmail->id, $byCompany->id]);
        $this->assertListIds('/api/contacts?search=ROSEN', [$byName->id, $byEmail->id, $byCompany->id]); // case-insensitive
        $this->assertListIds('/api/contacts?search='.urlencode('54 558-12'), [$byPhone->id]); // formatting ignored
    }

    public function test_search_treats_like_wildcards_as_literal_characters(): void
    {
        $this->actingAsTeamLead();
        Contact::factory()->count(3)->create(['name' => 'Plain']);
        $match = Contact::factory()->create(['name' => '100% Coffee']);

        $this->assertListIds('/api/contacts?search=%25', [$match->id]); // "%" must not match everything
    }

    public function test_filters_by_status_agent_and_unassigned_combine(): void
    {
        $agentA = User::factory()->create();
        $agentB = User::factory()->create();
        $target = Contact::factory()->create(['assigned_agent_id' => $agentA->id, 'status' => 'pending']);
        Contact::factory()->create(['assigned_agent_id' => $agentA->id, 'status' => 'active']);
        Contact::factory()->create(['assigned_agent_id' => $agentB->id, 'status' => 'pending']);
        $unassigned = Contact::factory()->create(['assigned_agent_id' => null, 'status' => 'new']);
        $this->actingAsTeamLead();

        $this->assertListIds("/api/contacts?status=pending&agent_id={$agentA->id}", [$target->id]);
        $this->assertListIds('/api/contacts?agent_id=unassigned', [$unassigned->id]);
        $this->getJson('/api/contacts?status=archived')->assertStatus(422)->assertJsonValidationErrors('status');
    }

    public function test_sort_by_most_recent_interaction_puts_never_contacted_last(): void
    {
        $this->actingAsTeamLead();
        $old = Contact::factory()->create();
        $old->forceFill(['last_interaction_at' => Carbon::parse('2026-01-01')])->save();
        $recent = Contact::factory()->create();
        $recent->forceFill(['last_interaction_at' => Carbon::parse('2026-11-01')])->save();
        $never = Contact::factory()->create();

        $ids = collect($this->getJson('/api/contacts?sort=last_interaction_at&direction=desc')->json('data'))->pluck('id')->all();

        $this->assertSame([$recent->id, $old->id, $never->id], $ids);
    }

    /**
     * The property that matters for keyset pagination: walking every page visits every row
     * exactly once, in order, for every sort and direction, including across ties in the
     * sort value and across the block of contacts that have never had an interaction.
     */
    public function test_keyset_pagination_visits_every_row_exactly_once(): void
    {
        $this->actingAsTeamLead();
        $tie = Carbon::parse('2026-06-01 12:00:00');
        for ($i = 0; $i < 23; $i++) {
            $c = Contact::factory()->create(['created_at' => $i % 4 === 0 ? $tie : Carbon::parse('2026-01-01')->addDays($i)]);
            if ($i % 3 !== 0) { // a third never contacted
                $c->forceFill(['last_interaction_at' => $i % 5 === 0 ? $tie : Carbon::parse('2026-02-01')->addHours($i)])->save();
            }
        }

        foreach (['created_at', 'last_interaction_at'] as $sort) {
            foreach (['asc', 'desc'] as $direction) {
                $expected = collect($this->getJson("/api/contacts?sort={$sort}&direction={$direction}&per_page=100")->json('data'))->pluck('id')->all();

                $seen = [];
                $cursor = null;
                $pages = 0;
                do {
                    $url = "/api/contacts?sort={$sort}&direction={$direction}&per_page=4".($cursor ? '&cursor='.urlencode($cursor) : '');
                    $response = $this->getJson($url)->assertOk();
                    $seen = [...$seen, ...collect($response->json('data'))->pluck('id')->all()];
                    $cursor = $response->json('meta.next_cursor');
                    $pages++;
                } while ($cursor !== null && $pages < 50);

                $this->assertCount(23, $expected);
                $this->assertSame($expected, $seen, "Paging {$sort} {$direction} skipped, repeated or reordered rows");
            }
        }
    }

    public function test_a_cursor_cannot_be_reused_under_a_different_sort(): void
    {
        $this->actingAsTeamLead();
        Contact::factory()->count(3)->create();
        $cursor = $this->getJson('/api/contacts?sort=created_at&per_page=1')->json('meta.next_cursor');

        $this->getJson('/api/contacts?sort=last_interaction_at&per_page=1&cursor='.urlencode($cursor))
            ->assertStatus(422)->assertJsonValidationErrors('cursor');
        $this->getJson('/api/contacts?cursor=garbage')->assertStatus(422)->assertJsonValidationErrors('cursor');
    }

    public function test_status_counts_respect_scope_and_filters(): void
    {
        $agent = User::factory()->create();
        Contact::factory()->count(2)->create(['assigned_agent_id' => $agent->id, 'status' => 'active']);
        Contact::factory()->create(['assigned_agent_id' => $agent->id, 'status' => 'resolved']);
        Contact::factory()->count(5)->create(['status' => 'active']); // not theirs
        $this->actingAsAgent($agent);

        $this->getJson('/api/contacts/stats')->assertOk()->assertExactJson(['data' => [
            'new' => 0, 'active' => 2, 'pending' => 0, 'resolved' => 1, 'total' => 3,
        ]]);
    }

    /** @param list<int> $expected */
    private function assertListIds(string $url, array $expected): void
    {
        $ids = collect($this->getJson($url)->assertOk()->json('data'))->pluck('id')->sort()->values()->all();
        sort($expected);
        $this->assertSame($expected, $ids, "Unexpected result for {$url}");
    }
}
