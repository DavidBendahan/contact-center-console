<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Interaction;
use App\Models\User;
use App\Services\InteractionRecorder;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class InteractionTest extends TestCase
{
    private User $agent;

    private Contact $contact;

    protected function setUp(): void
    {
        parent::setUp();
        $this->agent = User::factory()->create();
        $this->contact = Contact::factory()->create(['assigned_agent_id' => $this->agent->id]);
        $this->actingAsAgent($this->agent);
    }

    private function postInteraction(array $body, ?string $key): TestResponse
    {
        return $this->postJson("/api/contacts/{$this->contact->id}/interactions", $body, $key ? ['Idempotency-Key' => $key] : []);
    }

    public function test_an_agent_adds_an_interaction_and_the_contact_list_order_follows(): void
    {
        Carbon::setTestNow('2026-12-03 10:00:00');
        $older = Contact::factory()->create(['assigned_agent_id' => $this->agent->id]);
        $this->contact->forceFill(['last_interaction_at' => '2026-12-01 09:00:00'])->save();
        $older->forceFill(['last_interaction_at' => '2026-11-01 09:00:00'])->save();
        $order = fn () => collect($this->getJson('/api/contacts?sort=last_interaction_at&direction=desc')->json('data'))->pluck('id')->all();
        $this->assertSame([$this->contact->id, $older->id], $order());

        $this->postJson("/api/contacts/{$older->id}/interactions", ['type' => 'phone', 'note' => 'Called about invoice'], ['Idempotency-Key' => (string) Str::uuid()])
            ->assertCreated()
            ->assertHeader('Idempotent-Replayed', 'false')
            ->assertJsonPath('data.created_by.id', $this->agent->id)
            ->assertJsonPath('data.timestamp', '2026-12-03T10:00:00Z');

        // The list itself, not just the column, now puts the contact just called first.
        $this->assertSame([$older->id, $this->contact->id], $order());
    }

    public function test_a_retried_request_with_the_same_key_does_not_create_a_duplicate(): void
    {
        $key = (string) Str::uuid();
        $body = ['type' => 'email', 'note' => 'Sent the quote'];

        $first = $this->postInteraction($body, $key)->assertCreated();
        $retry = $this->postInteraction($body, $key)->assertOk()->assertHeader('Idempotent-Replayed', 'true');

        $this->assertSame($first->json('data.id'), $retry->json('data.id'));
        $this->assertSame(1, Interaction::where('contact_id', $this->contact->id)->count());
    }

    public function test_two_genuinely_identical_interactions_with_different_keys_are_both_kept(): void
    {
        $body = ['type' => 'phone', 'note' => 'No answer'];
        $this->postInteraction($body, (string) Str::uuid())->assertCreated();
        $this->postInteraction($body, (string) Str::uuid())->assertCreated();

        $this->assertSame(2, Interaction::where('contact_id', $this->contact->id)->count());
    }

    public function test_reusing_a_key_for_a_different_interaction_is_refused(): void
    {
        $key = (string) Str::uuid();
        $this->postInteraction(['type' => 'phone', 'note' => 'First'], $key)->assertCreated();

        $this->postInteraction(['type' => 'phone', 'note' => 'Something else'], $key)
            ->assertStatus(422)->assertJsonPath('code', 'idempotency_key_reused');
        $this->assertSame(1, Interaction::count());
    }

    public function test_a_replay_must_be_the_same_request_from_the_same_author(): void
    {
        $key = (string) Str::uuid();
        $this->postInteraction(['type' => 'phone', 'note' => 'Called', 'timestamp' => '2026-11-30T09:00:00Z'], $key)->assertCreated();

        // Dropping the explicit timestamp is a different request, not a retry.
        $this->postInteraction(['type' => 'phone', 'note' => 'Called'], $key)->assertStatus(422)->assertJsonPath('code', 'idempotency_key_reused');

        // Another user replaying someone else's key is refused too.
        $this->actingAsTeamLead();
        $this->postInteraction(['type' => 'phone', 'note' => 'Called', 'timestamp' => '2026-11-30T09:00:00Z'], $key)->assertStatus(422);

        $this->assertSame(1, Interaction::count());
    }

    public function test_the_key_is_required_and_must_be_a_uuid(): void
    {
        $this->postInteraction(['type' => 'phone', 'note' => 'x'], null)->assertStatus(422)->assertJsonValidationErrors('idempotency_key');
        $this->postInteraction(['type' => 'phone', 'note' => 'x'], 'not-a-uuid')->assertStatus(422)->assertJsonValidationErrors('idempotency_key');
        $this->postInteraction(['type' => 'fax', 'note' => ''], (string) Str::uuid())->assertStatus(422)->assertJsonValidationErrors(['type', 'note']);
        $this->assertSame(0, Interaction::count());
    }

    /** The guarantee holds even if two copies of a request race past the application check. */
    public function test_the_database_enforces_one_interaction_per_key(): void
    {
        $key = (string) Str::uuid();
        Interaction::factory()->create(['contact_id' => $this->contact->id, 'idempotency_key' => $key, 'created_by' => $this->agent->id]);

        $this->expectException(UniqueConstraintViolationException::class);
        Interaction::factory()->create(['contact_id' => $this->contact->id, 'idempotency_key' => $key, 'created_by' => $this->agent->id]);
    }

    public function test_a_backdated_interaction_does_not_move_last_interaction_at_backwards(): void
    {
        $this->postInteraction(['type' => 'chat', 'note' => 'Recent', 'timestamp' => '2026-11-30T09:00:00Z'], (string) Str::uuid())->assertCreated();
        $this->postInteraction(['type' => 'phone', 'note' => 'Logged late', 'timestamp' => '2026-11-01T09:00:00Z'], (string) Str::uuid())->assertCreated();

        $this->assertSame('2026-11-30 09:00:00', $this->contact->fresh()->last_interaction_at?->toDateTimeString());
    }

    public function test_logging_an_interaction_does_not_cause_an_edit_conflict(): void
    {
        $this->postInteraction(['type' => 'sms', 'note' => 'Reminder'], (string) Str::uuid())->assertCreated();

        // The agent's open edit form still holds version 1 and must still save.
        $this->patchJson("/api/contacts/{$this->contact->id}", ['version' => 1, 'status' => 'active'])->assertOk();
    }

    public function test_the_timeline_is_newest_first_and_paginates(): void
    {
        foreach (['2026-10-01', '2026-12-01', '2026-11-01'] as $i => $day) {
            Interaction::factory()->create(['contact_id' => $this->contact->id, 'occurred_at' => $day, 'note' => "n{$i}", 'created_by' => $this->agent->id]);
        }

        $first = $this->getJson("/api/contacts/{$this->contact->id}/interactions?per_page=2")->assertOk();
        $this->assertSame(['n1', 'n2'], collect($first->json('data'))->pluck('note')->all());

        $second = $this->getJson("/api/contacts/{$this->contact->id}/interactions?per_page=2&cursor=".urlencode($first->json('meta.next_cursor')));
        $this->assertSame(['n0'], collect($second->json('data'))->pluck('note')->all());
        $this->assertNull($second->json('meta.next_cursor'));
    }

    /** Permission is re-checked on the locked row, not only on the model the controller loaded. */
    public function test_an_interaction_is_refused_if_the_contact_was_reassigned_after_the_policy_check(): void
    {
        $stale = $this->contact->replicate();
        $stale->id = $this->contact->id; // the copy the controller authorized
        $this->contact->forceFill(['assigned_agent_id' => User::factory()->create()->id])->save(); // reassigned meanwhile

        $this->expectException(AuthorizationException::class);
        app(InteractionRecorder::class)->record($stale, $this->agent, ['type' => 'phone', 'note' => 'late'], (string) Str::uuid());
    }

    /** A replay is authorized exactly like a first attempt: losing the contact means no replay either. */
    public function test_a_replay_is_refused_once_the_agent_has_lost_the_contact(): void
    {
        $key = (string) Str::uuid();
        $body = ['type' => 'phone', 'note' => 'Called'];
        app(InteractionRecorder::class)->record($this->contact, $this->agent, $body, $key);

        $stale = $this->contact->replicate();
        $stale->id = $this->contact->id;
        $this->contact->forceFill(['assigned_agent_id' => User::factory()->create()->id])->save();

        try {
            app(InteractionRecorder::class)->record($stale, $this->agent, $body, $key);
            $this->fail('The replay must be refused, not answered with the stored interaction.');
        } catch (AuthorizationException) {
            // expected
        }

        // And over HTTP the agent's retry is the same 404 as any request for a foreign contact.
        $this->postInteraction($body, $key)->assertNotFound()->assertJsonMissingPath('data');
        $this->assertSame(1, Interaction::count());
    }

    public function test_a_request_for_a_user_who_is_no_longer_signed_in_is_refused(): void
    {
        // Another tab of the same browser signed in as someone else: the session cookie now
        // belongs to $other, but this tab still acts for $this->agent and says so.
        $other = User::factory()->create();
        Contact::query()->whereKey($this->contact->id)->update(['assigned_agent_id' => $other->id]);
        $this->actingAsAgent($other);

        $body = ['type' => 'phone', 'note' => 'Called about invoice'];
        $this->postJson("/api/contacts/{$this->contact->id}/interactions", $body, [
            'Idempotency-Key' => (string) Str::uuid(),
            'X-Expected-User' => (string) $this->agent->id,
        ])->assertStatus(409)->assertJsonPath('code', 'session_user_changed');
        $this->assertSame(0, Interaction::query()->count());

        // Reads are refused too (they would show the other person's data in this tab), before
        // route-model binding: a missing contact gives the same 409, not a 404.
        $this->getJson("/api/contacts/{$this->contact->id}", ['X-Expected-User' => (string) $this->agent->id])
            ->assertStatus(409)->assertJsonPath('code', 'session_user_changed');
        $this->getJson('/api/contacts/999999', ['X-Expected-User' => (string) $this->agent->id])->assertStatus(409);
        $this->getJson("/api/contacts/{$this->contact->id}", ['X-Expected-User' => (string) $other->id])->assertOk();
        $this->postJson("/api/contacts/{$this->contact->id}/interactions", $body, [
            'Idempotency-Key' => (string) Str::uuid(),
            'X-Expected-User' => (string) $other->id,
        ])->assertCreated();
    }
}
