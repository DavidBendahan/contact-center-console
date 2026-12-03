<?php

namespace App\Rules;

use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/** Phone characters only (digits, + - ( ) . space) and at least 6 digits. */
class PhoneNumber implements ValidationRule
{
    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if (! is_string($value) || preg_match('/^[0-9+\-\s().]{3,40}$/', $value) !== 1) {
            $fail('The phone number may contain only digits, spaces and + - ( ) .');

            return;
        }
        if (strlen((string) preg_replace('/\D+/', '', $value)) < 6) {
            $fail('The phone number must contain at least 6 digits.');
        }
    }
}
