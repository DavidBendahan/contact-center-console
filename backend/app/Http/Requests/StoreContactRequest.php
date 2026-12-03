<?php

namespace App\Http\Requests;

use App\Enums\ContactStatus;
use App\Enums\Role;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreContactRequest extends FormRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:255'],
            'email' => ['nullable', 'email', 'max:255'],
            'phone' => ['nullable', 'string', 'max:40', 'regex:/^[0-9+\-\s().]{3,40}$/', function (string $attribute, mixed $value, \Closure $fail): void {
                if (is_string($value) && strlen((string) preg_replace('/\D+/', '', $value)) < 6) {
                    $fail('The phone number must contain at least 6 digits.');
                }
            }],
            'company' => ['nullable', 'string', 'max:255'],
            'status' => ['sometimes', Rule::enum(ContactStatus::class)],
            // Only a team lead chooses the owner. For an agent the field is ignored and the
            // contact is assigned to them (see ContactController::store).
            'assigned_agent_id' => ['nullable', 'integer', Rule::exists('users', 'id')->where('role', Role::Agent->value)],
        ];
    }
}
