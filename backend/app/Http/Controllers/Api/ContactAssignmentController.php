<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\AssignContactRequest;
use App\Http\Resources\ContactResource;
use App\Models\Contact;
use App\Models\User;
use App\Services\ContactUpdater;

class ContactAssignmentController extends Controller
{
    public function update(AssignContactRequest $request, Contact $contact, ContactUpdater $updater): ContactResource
    {
        /** @var User $user */
        $user = $request->user();

        // Authorized in AssignContactRequest (before validation) and again on the locked row.
        // Same versioned path as an edit, so reassignment bumps the version. The previous
        // owner loses access: their next request for this contact is a 404, not a 409.
        $fresh = $updater->update(
            $contact,
            $user,
            'assign',
            ['assigned_agent_id' => $request->validated('agent_id')],
            (int) $request->validated('version'),
        );

        return new ContactResource($fresh);
    }
}
