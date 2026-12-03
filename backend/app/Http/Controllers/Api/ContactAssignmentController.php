<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\AssignContactRequest;
use App\Http\Resources\ContactResource;
use App\Models\Contact;
use App\Services\ContactUpdater;

class ContactAssignmentController extends Controller
{
    public function update(AssignContactRequest $request, Contact $contact, ContactUpdater $updater): ContactResource
    {
        $this->authorize('assign', $contact);

        // Goes through the same versioned update as an edit, so reassignment also bumps the
        // version: an agent still holding the old form gets a 409, not a silent overwrite.
        $fresh = $updater->update(
            $contact,
            ['assigned_agent_id' => $request->validated('agent_id')],
            (int) ($request->validated('version') ?? $contact->version),
        );

        return new ContactResource($fresh);
    }
}
