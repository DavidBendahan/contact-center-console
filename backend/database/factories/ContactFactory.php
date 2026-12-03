<?php

namespace Database\Factories;

use App\Enums\ContactStatus;
use App\Models\Contact;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<Contact> */
class ContactFactory extends Factory
{
    public function definition(): array
    {
        return [
            'name' => fake()->name(),
            'email' => fake()->safeEmail(),
            'phone' => fake()->numerify('+972-5#-###-####'),
            'company' => fake()->company(),
            'status' => fake()->randomElement(ContactStatus::cases()),
            'assigned_agent_id' => null,
        ];
    }
}
