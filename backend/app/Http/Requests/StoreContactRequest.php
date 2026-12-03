<?php

namespace App\Http\Requests;

use App\Enums\ContactStatus;
use App\Enums\Role;
use App\Rules\PhoneNumber;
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
            'phone' => ['nullable', 'string', 'max:40', new PhoneNumber],
            'company' => ['nullable', 'string', 'max:255'],
            'status' => ['sometimes', Rule::enum(ContactStatus::class)],
            // Only a team lead chooses the owner (an agent's contact is always their own, see
            // ContactController::store), so an agent sending the field is a 422, as on PATCH.
            'assigned_agent_id' => $this->user()?->isTeamLead()
                ? ['nullable', 'integer', Rule::exists('users', 'id')->where('role', Role::Agent->value)]
                : ['missing'],
        ];
    }

    /** @return array<string, string> */
    public function messages(): array
    {
        return ['assigned_agent_id.missing' => 'Only team leads can choose who owns a contact.'];
    }
}
