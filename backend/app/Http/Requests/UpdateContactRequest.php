<?php

namespace App\Http\Requests;

use App\Enums\ContactStatus;
use App\Rules\PhoneNumber;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateContactRequest extends FormRequest
{
    use AuthorizesContactFirst;

    protected function contactAbility(): string
    {
        return 'update';
    }

    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            // The version the client loaded. Required: an update without it could not be
            // checked for conflicts, which is exactly the silent overwrite we must prevent.
            'version' => ['required', 'integer', 'min:1'],
            'name' => ['sometimes', 'required', 'string', 'max:255'],
            'email' => ['sometimes', 'nullable', 'email', 'max:255'],
            'phone' => ['sometimes', 'nullable', 'string', 'max:40', new PhoneNumber],
            'company' => ['sometimes', 'nullable', 'string', 'max:255'],
            'status' => ['sometimes', Rule::enum(ContactStatus::class)],
            // Reassignment is a separate, team-lead-only endpoint, so it is not accepted here.
            'assigned_agent_id' => ['missing'],
        ];
    }

    /** @return array<string, mixed> */
    public function changes(): array
    {
        return collect($this->validated())->except('version')->all();
    }
}
