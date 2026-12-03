<?php

namespace Tests\Feature;

use App\Jobs\ReconcileLastInteraction;
use App\Models\Contact;
use App\Models\Interaction;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class ReconcileLastInteractionTest extends TestCase
{
    public function test_the_command_repairs_drift_from_writes_that_bypassed_the_api(): void
    {
        $author = User::factory()->create();
        $contacts = Contact::factory()->count(5)->create();
        foreach ($contacts as $i => $contact) {
            Interaction::factory()->create(['contact_id' => $contact->id, 'created_by' => $author->id, 'occurred_at' => Carbon::parse('2026-01-01')->addDays($i)]);
        }
        DB::table('contacts')->update(['last_interaction_at' => null]); // e.g. a bulk import

        $this->artisan('contacts:reconcile-last-interaction', ['--sync' => true, '--chunk' => 2])->assertSuccessful();

        foreach ($contacts as $i => $contact) {
            $this->assertSame(Carbon::parse('2026-01-01')->addDays($i)->toDateTimeString(), $contact->fresh()?->last_interaction_at?->toDateTimeString());
        }
    }

    /** A job updates exactly the ids it was given, however far apart they are. */
    public function test_a_job_touches_only_its_own_ids(): void
    {
        [$a, $b, $untouched] = Contact::factory()->count(3)->create();
        DB::table('contacts')->update(['last_interaction_at' => '2020-01-01 00:00:00']);

        (new ReconcileLastInteraction([$a->id, $untouched->id + 1000]))->handle();

        $this->assertNull($a->fresh()?->last_interaction_at);
        $this->assertSame('2020-01-01 00:00:00', $b->fresh()?->last_interaction_at?->toDateTimeString());
        $this->assertSame('2020-01-01 00:00:00', $untouched->fresh()?->last_interaction_at?->toDateTimeString());
    }
}
