<?php

namespace App\Http\Requests;

use App\Enums\Role;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class AssignContactRequest extends FormRequest
{
    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            // null = unassign. Only users with the agent role can own contacts.
            'agent_id' => ['present', 'nullable', 'integer', Rule::exists('users', 'id')->where('role', Role::Agent->value)],
            // Optional: when sent, the reassignment is rejected if the contact changed meanwhile.
            'version' => ['sometimes', 'integer', 'min:1'],
        ];
    }
}
