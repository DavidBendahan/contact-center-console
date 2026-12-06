<?php

namespace App\Http\Requests;

use App\Enums\ContactStatus;
use App\Models\Contact;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class ListContactsRequest extends FormRequest
{
    public const SORTS = ['created_at', 'last_interaction_at', 'status', 'name'];

    /** The column each sort seeks on. "status" uses the workflow order, not the alphabet. */
    public const SORT_COLUMNS = ['created_at' => 'created_at', 'last_interaction_at' => 'last_interaction_at', 'status' => 'status_rank', 'name' => 'name'];

    /** Last-contact filter: today, within a week, quiet for two weeks or more, never. */
    public const CONTACTED = ['today', 'week', 'quiet', 'never'];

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
            'cursor' => ['nullable', 'string', 'max:1500'], // see KeysetCursor::encode()
            'archived' => ['nullable', 'boolean'],
            'contacted' => ['nullable', Rule::in(self::CONTACTED)],
        ];
    }

    /** @return array{search: string|null, status: string|null, agent_id: string|null, archived: bool, contacted: string|null} */
    public function filters(): array
    {
        return [
            'search' => $this->validated('search'),
            'status' => $this->validated('status'),
            'agent_id' => $this->validated('agent_id') === null ? null : (string) $this->validated('agent_id'),
            'archived' => $this->boolean('archived'),
            'contacted' => $this->validated('contacted'),
        ];
    }

    public function sort(): string
    {
        return $this->validated('sort') ?? 'last_interaction_at';
    }

    public function sortColumn(): string
    {
        return self::SORT_COLUMNS[$this->sort()];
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
