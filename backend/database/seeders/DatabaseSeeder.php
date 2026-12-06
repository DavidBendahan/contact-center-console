<?php

namespace Database\Seeders;

use App\Enums\Role;
use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

/**
 * Demo data: 1 team lead, 5 agents, 600 contacts, ~7,000 interactions spread over the
 * last year, so that both sort orders, every filter and the "never contacted" case
 * (contacts with no interactions) are visibly exercised.
 *
 * Bulk inserts rather than factories-per-row: it seeds in a couple of seconds.
 * For production-sized data use `php artisan demo:generate-volume`.
 */
class DatabaseSeeder extends Seeder
{
    public const PASSWORD = 'password';

    public function run(): void
    {
        // All or nothing: a seed that fails halfway must not leave users behind, because the
        // container bootstrap treats "users exist" as "already seeded".
        DB::transaction(fn () => $this->seed());
    }

    private function seed(): void
    {
        $faker = fake();
        $faker->seed(20261203); // deterministic, so screenshots and demo steps are repeatable
        $password = Hash::make(self::PASSWORD);

        User::query()->create(['name' => 'Tamar Levi', 'email' => 'lead@example.com', 'password' => $password, 'role' => Role::TeamLead]);

        $agents = collect([
            ['Noa Cohen', 'agent@example.com'],
            ['Yossi Mizrahi', 'agent2@example.com'],
            ['Dana Peretz', 'agent3@example.com'],
            ['Omer Biton', 'agent4@example.com'],
            ['Shira Avraham', 'agent5@example.com'],
        ])->map(fn (array $a) => User::query()->create(['name' => $a[0], 'email' => $a[1], 'password' => $password, 'role' => Role::Agent]));

        $agentIds = $agents->pluck('id')->all();
        $statuses = ['new', 'active', 'active', 'pending', 'resolved'];
        $now = now();

        // Invented, plausible small-business names (not real companies), so the demo reads naturally.
        $companies = [
            'Blue Cedar Insurance', 'Harbor Street Dental', 'Northgate Logistics', 'Olive Tree Catering',
            'Summit Peak Fitness', 'Brightline Solar', 'Copperfield Accounting', 'Redwood Home Care',
            'Lakeside Veterinary', 'Silverleaf Realty', 'Granite Works Construction', 'Maple Court Pharmacy',
            'Seaview Travel', 'Iron Bridge Security', 'Golden Fields Bakery', 'Clearwater Plumbing',
            'Westwind Auto Repair', 'Starling Education', 'Pinecrest Legal', 'Riverbend Clinic',
            'Bluebird Florist', 'Crescent Moon Studio', 'Highland Outdoor Gear', 'Amber Light Electric',
            'Fairway Print Shop', 'Orchard Lane Grocers', 'Tidewater Marine', 'Cobalt Cloud Hosting',
            'Willow Creek Nursery', 'Kestrel Courier',
        ];
        $contacts = [];
        $usedEmails = [];
        for ($i = 0; $i < 600; $i++) {
            $created = $now->copy()->subDays($faker->numberBetween(0, 400))->subMinutes($faker->numberBetween(0, 1440));
            $phone = $faker->numerify('+972-5#-###-####');
            [$first, $last] = [$faker->firstName(), $faker->lastName()];
            // The address matches the person, so the demo list reads like real data.
            $local = strtolower(preg_replace('/[^A-Za-z]+/', '', $first).'.'.preg_replace('/[^A-Za-z]+/', '', $last));
            $email = $local.(isset($usedEmails[$local]) ? $usedEmails[$local] + 1 : '').'@example.com';
            $usedEmails[$local] = ($usedEmails[$local] ?? 0) + 1;
            $contacts[] = [
                'name' => $first.' '.$last,
                'email' => $email,
                'phone' => $phone,
                'phone_normalized' => preg_replace('/\D+/', '', $phone),
                'company' => $faker->optional(0.85)->randomElement($companies),
                // ~8% unassigned: only team leads see those (README, Assumptions)
                'assigned_agent_id' => $faker->boolean(92) ? $faker->randomElement($agentIds) : null,
                'status' => $faker->randomElement($statuses),
                'version' => 1,
                'created_at' => $created,
                'updated_at' => $created,
            ];
        }
        foreach (array_chunk($contacts, 500) as $chunk) {
            DB::table('contacts')->insert($chunk);
        }

        $types = ['phone', 'phone', 'email', 'sms', 'chat'];
        // Notes written for their channel, so a timeline reads like a real one.
        $notes = [
            'phone' => [
                'Called about an invoice discrepancy; promised a callback tomorrow.',
                'Left a voicemail, no answer.',
                'Walked the customer through a password reset; login works now.',
                'Billing dispute: escalated to finance with the invoice number.',
                'Confirmed the new delivery date by phone.',
            ],
            'email' => [
                'Sent pricing for the upgraded plan.',
                'Emailed the export guide after a question about reports.',
                'Replied with the refund confirmation number.',
            ],
            'sms' => [
                'SMS reminder about tomorrow\'s installation window.',
                'Texted the courier tracking link.',
            ],
            'chat' => [
                'Asked how to export reports; shared the docs link.',
                'Reported a delivery delay; shared the new ETA.',
                'Asked to change the billing address; updated it.',
            ],
        ];

        $contactRows = DB::table('contacts')->select('id', 'assigned_agent_id', 'status', 'created_at')->get();
        $batch = [];
        foreach ($contactRows as $contact) {
            // ~10% never contacted: exercises NULL last_interaction_at in sort and pagination.
            // "New" means not contacted yet (the status menu says so), so new contacts get no history.
            if ($contact->status === 'new' || $faker->boolean(10)) {
                continue;
            }
            $count = $faker->numberBetween(1, 22);
            for ($j = 0; $j < $count; $j++) {
                $at = $faker->dateTimeBetween($contact->created_at, $now);
                $type = $faker->randomElement($types);
                $batch[] = [
                    'contact_id' => $contact->id,
                    'type' => $type,
                    'occurred_at' => $at,
                    'note' => $faker->randomElement($notes[$type]),
                    'created_by' => $contact->assigned_agent_id ?? $faker->randomElement($agentIds),
                    'created_at' => $at,
                    'updated_at' => $at,
                ];
                if (count($batch) >= 1000) {
                    DB::table('interactions')->insert($batch);
                    $batch = [];
                }
            }
        }
        if ($batch !== []) {
            DB::table('interactions')->insert($batch);
        }

        // Same statement the reconciliation job runs, over the whole (small) table.
        DB::statement('UPDATE contacts c SET last_interaction_at = (SELECT MAX(i.occurred_at) FROM interactions i WHERE i.contact_id = c.id)');
        // Never contacted means New, whatever status was drawn above (Active means "conversation in progress").
        DB::table('contacts')->whereNull('last_interaction_at')->update(['status' => 'new']);
    }
}
