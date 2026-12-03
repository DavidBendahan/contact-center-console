<?php

namespace App\Http\Requests;

use App\Models\Contact;
use Illuminate\Support\Facades\Gate;

/**
 * Laravel runs a Form Request's authorize() BEFORE its rules(). Authorizing here means
 * an agent sending a malformed body to someone else's contact gets the same 404 as for a
 * contact that does not exist, instead of a 422 that would reveal the id is real.
 * Gate::authorize() keeps the policy's own status (404 or 403) and message.
 */
trait AuthorizesContactFirst
{
    abstract protected function contactAbility(): string;

    public function authorize(): bool
    {
        $contact = $this->route('contact');
        if ($contact instanceof Contact) {
            Gate::forUser($this->user())->authorize($this->contactAbility(), $contact);
        }

        return true;
    }
}
