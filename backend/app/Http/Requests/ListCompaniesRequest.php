<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/** Company suggestions for the contact form: anyone signed in, within their own scope. */
class ListCompaniesRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /** @return array<string, list<string>> */
    public function rules(): array
    {
        return ['search' => ['nullable', 'string', 'max:100']];
    }
}
