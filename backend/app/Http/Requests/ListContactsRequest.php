<?php

namespace App\Http\Requests;

use App\Enums\ContactStatus;
use App\Models\Contact;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class ListContactsRequest extends FormRequest
{
    public const SORTS = ['created_at', 'last_interaction_at'];

    public function authorize(): bool
    {
        // Only team leads may list archived contacts; everyone may list their own scope.
        return ! $this->boolean('archived') || (bool) $this->user()?->can('viewArchived', Contact::class);
    }

    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            'search' => ['nullable', 'string', 'max:100'],
            'status' => ['nullable', Rule::enum(ContactStatus::class)],
            'agent_id' => ['nullable', function (string $attribute, mixed $value, \Closure $fail): void {
                if ($value !== 'unassigned' && ! (is_string($value) && ctype_digit($value)) && ! (is_int($value) && $value > 0)) {
                    $fail('The agent filter must be an agent id or "unassigned".');
                }
            }],
            'sort' => ['nullable', Rule::in(self::SORTS)],
            'direction' => ['nullable', Rule::in(['asc', 'desc'])],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
            'cursor' => ['nullable', 'string', 'max:500'],
            'archived' => ['nullable', 'boolean'],
        ];
    }

    /** @return array{search: string|null, status: string|null, agent_id: string|null, archived: bool} */
    public function filters(): array
    {
        return [
            'search' => $this->validated('search'),
            'status' => $this->validated('status'),
            'agent_id' => $this->validated('agent_id') === null ? null : (string) $this->validated('agent_id'),
            'archived' => $this->boolean('archived'),
        ];
    }

    public function sort(): string
    {
        return $this->validated('sort') ?? 'last_interaction_at';
    }

    /** @return 'asc'|'desc' */
    public function direction(): string
    {
        return $this->validated('direction') === 'asc' ? 'asc' : 'desc';
    }

    public function perPage(): int
    {
        return (int) ($this->validated('per_page') ?? 25);
    }
}
