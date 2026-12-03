<?php

namespace Database\Factories;

use App\Enums\InteractionType;
use App\Models\Contact;
use App\Models\Interaction;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Interaction> */
class InteractionFactory extends Factory
{
    public function definition(): array
    {
        return [
            'contact_id' => Contact::factory(),
            'type' => fake()->randomElement(InteractionType::cases()),
            'occurred_at' => fake()->dateTimeBetween('-1 year'),
            'note' => fake()->sentence(12),
            'created_by' => User::factory(),
            'idempotency_key' => null,
        ];
    }
}
