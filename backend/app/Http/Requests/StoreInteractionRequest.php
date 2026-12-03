<?php

namespace App\Http\Requests;

use App\Enums\InteractionType;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreInteractionRequest extends FormRequest
{
    protected function prepareForValidation(): void
    {
        // The key travels as a header (the convention used by Stripe and the IETF draft),
        // and is validated here like any other input so a bad key gets a normal 422.
        $this->merge(['idempotency_key' => $this->header('Idempotency-Key')]);
    }

    /** @return array<string, mixed> */
    public function rules(): array
    {
        return [
            'idempotency_key' => ['required', 'uuid'],
            'type' => ['required', Rule::enum(InteractionType::class)],
            'note' => ['required', 'string', 'max:5000'],
            // Optional, for logging a call after it happened. A few minutes of future
            // tolerance absorbs clock skew between the agent's machine and the server.
            'timestamp' => ['nullable', 'date', 'before_or_equal:'.now()->addMinutes(5)->toIso8601String()],
        ];
    }

    /** @return array<string, string> */
    public function messages(): array
    {
        return ['idempotency_key.required' => 'The Idempotency-Key header is required so retries cannot create duplicates.'];
    }

    /** @return array{type: string, note: string, timestamp?: string|null} */
    public function payload(): array
    {
        /** @var array{type: string, note: string, timestamp?: string|null} */
        return $this->safe()->only(['type', 'note', 'timestamp']);
    }
}
