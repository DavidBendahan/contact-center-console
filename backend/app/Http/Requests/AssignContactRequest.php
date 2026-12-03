<?php

namespace App\Http\Requests;

use App\Enums\Role;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class AssignContactRequest extends FormRequest
{
    use AuthorizesContactFirst;

    protected function contactAbility(): string
    {
        return 'assign';
    }

    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            // null = unassign. Only users with the agent role can own contacts.
            'agent_id' => ['present', 'nullable', 'integer', Rule::exists('users', 'id')->where('role', Role::Agent->value)],
            // Required, like every contact mutation: a reassignment decided on a stale view of
            // the contact (someone else just reassigned or edited it) is a 409, not a silent win.
            'version' => ['required', 'integer', 'min:1'],
        ];
    }
}
