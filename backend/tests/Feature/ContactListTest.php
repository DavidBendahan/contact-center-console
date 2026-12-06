<?php

namespace Tests\Feature;

use App\Enums\ContactStatus;
use App\Models\Contact;
use App\Models\Interaction;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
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
            $c = Contact::factory()->create([
                'created_at' => $i % 4 === 0 ? $tie : Carbon::parse('2026-01-01')->addDays($i),
                'status' => ['new', 'active', 'pending', 'resolved'][$i % 4], // many ties per status
                'name' => $i % 6 === 0 ? 'Same Name' : "Person {$i}", // ties on name too
            ]);
            if ($i % 3 !== 0) { // a third never contacted
                $c->forceFill(['last_interaction_at' => $i % 5 === 0 ? $tie : Carbon::parse('2026-02-01')->addHours($i)])->save();
            }
        }

        foreach (['created_at', 'last_interaction_at', 'status', 'name'] as $sort) {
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

    public function test_sort_by_status_follows_the_workflow_order_not_the_alphabet(): void
    {
        $this->actingAsTeamLead();
        $resolved = Contact::factory()->create(['status' => 'resolved']);
        $active = Contact::factory()->create(['status' => 'active']);
        $new = Contact::factory()->create(['status' => 'new']);
        $pending = Contact::factory()->create(['status' => 'pending']);

        $asc = collect($this->getJson('/api/contacts?sort=status&direction=asc')->json('data'))->pluck('id')->all();
        $this->assertSame([$new->id, $active->id, $pending->id, $resolved->id], $asc);

        // The rank follows a status change made through the API.
        $this->patchJson("/api/contacts/{$resolved->id}", ['status' => 'new', 'version' => $resolved->version])->assertOk();
        $asc = collect($this->getJson('/api/contacts?sort=status&direction=asc')->json('data'))->pluck('id')->all();
        $this->assertSame([$resolved->id, $new->id, $active->id, $pending->id], $asc); // same rank: id breaks the tie
    }

    /** status_rank comes from a CASE in a migration: a new status would silently sort as the last one. */
    public function test_every_status_has_its_own_rank(): void
    {
        $ranks = [];
        foreach (ContactStatus::cases() as $status) {
            $contact = Contact::factory()->create(['status' => $status]);
            $ranks[$status->value] = (int) DB::table('contacts')->where('id', $contact->id)->value('status_rank');
        }
        $this->assertSame(['new' => 1, 'active' => 2, 'pending' => 3, 'resolved' => 4], $ranks);
    }

    public function test_sort_by_name_is_alphabetical(): void
    {
        $this->actingAsTeamLead();
        $c = Contact::factory()->create(['name' => 'Carmel']);
        $a = Contact::factory()->create(['name' => 'Amit']);
        $b = Contact::factory()->create(['name' => 'Batya']);

        $ids = collect($this->getJson('/api/contacts?sort=name&direction=asc')->json('data'))->pluck('id')->all();
        $this->assertSame([$a->id, $b->id, $c->id], $ids);
    }

    public function test_last_contact_filter_and_counts_that_ignore_it(): void
    {
        $this->actingAsTeamLead();
        $make = function (?string $ago): Contact {
            $c = Contact::factory()->create(['status' => 'active']);
            $c->forceFill(['last_interaction_at' => $ago === null ? null : now()->sub($ago)])->save();

            return $c;
        };
        $today = $make('2 hours');
        $thisWeek = $make('3 days');
        $tenDays = $make('10 days');
        $quiet = $make('20 days');
        $quietButResolved = $make('30 days');
        $quietButResolved->forceFill(['status' => 'resolved'])->save();
        $never = $make(null);

        $this->assertListIds('/api/contacts?contacted=today', [$today->id]);
        $this->assertListIds('/api/contacts?contacted=week', [$today->id, $thisWeek->id]);
        $this->assertListIds('/api/contacts?contacted=quiet', [$quiet->id]);
        $this->assertListIds('/api/contacts?contacted=never', [$never->id]);
        $this->getJson('/api/contacts?contacted=yesterday')->assertStatus(422)->assertJsonValidationErrors('contacted');
        // The status counts describe the scope, not the last-contact filter.
        $this->getJson('/api/contacts/stats?contacted=today')->assertOk()->assertJsonPath('data.active', 5);
        unset($tenDays, $quietButResolved);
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

    /**
     * Sort by name puts the customer's name in the cursor. A 255-letter Hebrew name (the
     * column maximum, 2 bytes a letter in UTF-8) must still produce a cursor the API accepts.
     */
    public function test_sort_by_name_pages_past_a_maximum_length_non_latin_name(): void
    {
        $this->actingAsTeamLead();
        $long = Contact::factory()->create(['name' => str_repeat('ש', 255)]);
        $after = Contact::factory()->create(['name' => str_repeat('ת', 10)]);

        $first = $this->getJson('/api/contacts?sort=name&direction=asc&per_page=1&search='.urlencode('ש'))->assertOk();
        $this->assertSame([$long->id], array_column($first->json('data'), 'id'));

        $all = $this->getJson('/api/contacts?sort=name&direction=asc&per_page=1')->assertOk();
        $cursor = (string) $all->json('meta.next_cursor');
        $seen = array_column($all->json('data'), 'id');
        while ($cursor !== '') {
            $page = $this->getJson('/api/contacts?sort=name&direction=asc&per_page=1&cursor='.urlencode($cursor))->assertOk();
            $seen = [...$seen, ...array_column($page->json('data'), 'id')];
            $cursor = (string) $page->json('meta.next_cursor');
        }
        $this->assertSame([$long->id, $after->id], $seen);
    }

    public function test_a_cursor_whose_value_does_not_fit_its_sort_is_rejected(): void
    {
        $this->actingAsTeamLead();
        Contact::factory()->count(2)->create();
        $forge = fn (string $sort, ?string $value) => rtrim(strtr(base64_encode((string) json_encode(['s' => $sort, 'd' => 'asc', 'v' => $value, 'id' => 1])), '+/', '-_'), '=');

        foreach ([['status', '9'], ['status', '1 OR 1=1'], ['name', str_repeat('a', 256)], ['name', "a\0b"], ['created_at', '2026-13-40 00:00:00']] as [$sort, $value]) {
            $this->getJson("/api/contacts?sort={$sort}&direction=asc&cursor=".urlencode($forge($sort, $value)))
                ->assertStatus(422)->assertJsonValidationErrors('cursor');
        }
        // The same forge with a valid value is accepted, so the rejections above are about the value.
        $this->getJson('/api/contacts?sort=status&direction=asc&cursor='.urlencode($forge('status', '2')))->assertOk();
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

    /**
     * The documented contract of live keyset pagination (DECISIONS 1): pages follow the
     * current order, not a snapshot. A contact whose sort key changes between page requests
     * can be skipped, or, when it moves past the cursor, shown again. Refresh restarts.
     */
    public function test_descending_pages_skip_a_row_that_moved_above_the_cursor(): void
    {
        $this->actingAsTeamLead();
        for ($i = 1; $i <= 6; $i++) {
            Contact::factory()->create()->forceFill(['last_interaction_at' => Carbon::parse('2026-11-01')->addDays(10 - $i)])->save();
        }
        $all = Contact::orderByDesc('last_interaction_at')->pluck('id')->all();

        $first = $this->getJson('/api/contacts?per_page=3');
        $moved = $all[4]; // on page two; gets a new interaction while page one is on screen
        Contact::whereKey($moved)->update(['last_interaction_at' => '2026-12-01 00:00:00']);
        $second = $this->getJson('/api/contacts?per_page=3&cursor='.urlencode((string) $first->json('meta.next_cursor')));

        $seen = [...collect($first->json('data'))->pluck('id'), ...collect($second->json('data'))->pluck('id')];
        $this->assertNotContains($moved, $seen, 'the moved row is now above the cursor');
        $this->assertSame($moved, $this->getJson('/api/contacts?per_page=3')->json('data.0.id'), 'Refresh shows it first');
    }

    public function test_ascending_pages_can_show_a_row_again_when_it_moves_past_the_cursor(): void
    {
        $this->actingAsTeamLead();
        for ($i = 1; $i <= 5; $i++) {
            Contact::factory()->create()->forceFill(['last_interaction_at' => Carbon::parse('2026-11-01')->addDays($i)])->save();
        }
        $all = Contact::orderBy('last_interaction_at')->pluck('id')->all();

        $first = $this->getJson('/api/contacts?per_page=3&direction=asc');
        $moved = $all[0]; // on page one ("least recently contacted"); gets a new interaction now
        Contact::whereKey($moved)->update(['last_interaction_at' => '2026-12-01 00:00:00']);
        $second = $this->getJson('/api/contacts?per_page=3&direction=asc&cursor='.urlencode((string) $first->json('meta.next_cursor')));

        $this->assertContains($moved, collect($first->json('data'))->pluck('id')->all());
        $this->assertContains($moved, collect($second->json('data'))->pluck('id')->all(), 'live order: it is now among the most recent');
    }

    /**
     * No N+1: the number of SQL statements for a page must not depend on how many rows it
     * shows (each row's agent and each interaction's author are eager-loaded).
     */
    public function test_list_and_timeline_query_counts_do_not_grow_with_the_number_of_rows(): void
    {
        $lead = $this->actingAsTeamLead();
        $countQueries = function (string $url): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->getJson($url)->assertOk();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };

        $contact = Contact::factory()->for(User::factory(), 'assignedAgent')->create();
        Interaction::factory()->for($contact)->count(2)->create();
        $listSmall = $countQueries('/api/contacts?per_page=50');
        $timelineSmall = $countQueries("/api/contacts/{$contact->id}/interactions");

        Contact::factory()->count(20)->sequence(fn () => ['assigned_agent_id' => User::factory()->create()->id])->create();
        Interaction::factory()->for($contact)->count(15)->sequence(fn () => ['created_by' => User::factory()->create()->id])->create();

        $this->assertSame($listSmall, $countQueries('/api/contacts?per_page=50'), 'list');
        $this->assertSame($timelineSmall, $countQueries("/api/contacts/{$contact->id}/interactions"), 'timeline');
        $this->assertLessThanOrEqual(4, $listSmall, 'list: session/user, contacts, agents');
        // Lazy loading is off (Model::shouldBeStrict) and resources use whenLoaded(), so a
        // missing eager load would not add queries: it would drop the field. Check both.
        $this->getJson('/api/contacts?per_page=50')->assertJsonStructure(['data' => [['assigned_agent' => ['id', 'name']]]]);
        $this->getJson("/api/contacts/{$contact->id}/interactions")->assertJsonStructure(['data' => [['created_by' => ['id', 'name']]]]);
    }
}
