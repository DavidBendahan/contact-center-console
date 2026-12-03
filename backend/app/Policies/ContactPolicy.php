<?php

namespace App\Policies;

use App\Models\Contact;
use App\Models\User;
use Illuminate\Auth\Access\Response;

/**
 * Record-level authorization for contacts. The list-level half is Contact::visibleTo().
 *
 * A contact an agent may not see is answered with 404, not 403: an agent should not be
 * able to probe ids to learn which contacts exist and belong to someone else.
 */
class ContactPolicy
{
    public function viewAny(User $user): bool
    {
        return true; // scoped by Contact::visibleTo()
    }

    public function viewArchived(User $user): bool
    {
        return $user->isTeamLead();
    }

    public function view(User $user, Contact $contact): Response
    {
        if ($user->isTeamLead()) {
            return Response::allow();
        }

        return $contact->assigned_agent_id === $user->id && ! $contact->trashed()
            ? Response::allow()
            : Response::denyAsNotFound();
    }

    public function create(User $user): bool
    {
        return true; // agents create contacts for themselves; see StoreContactRequest
    }

    public function update(User $user, Contact $contact): Response
    {
        $view = $this->view($user, $contact);
        if ($view->denied()) {
            return $view;
        }

        return $contact->trashed()
            ? Response::deny('Archived contacts are read-only. Restore the contact first.')
            : Response::allow();
    }

    public function addInteraction(User $user, Contact $contact): Response
    {
        return $this->update($user, $contact);
    }

    /**
     * Team-lead actions. A contact the caller cannot see is still a 404 (no probing for
     * which ids exist); only on a contact they CAN see is the answer a 403 with a reason.
     */
    public function assign(User $user, Contact $contact): Response
    {
        $view = $this->view($user, $contact);
        if ($view->denied()) {
            return $view;
        }
        if (! $user->isTeamLead()) {
            return Response::deny('Only team leads can reassign contacts.');
        }

        return $contact->trashed()
            ? Response::deny('Archived contacts are read-only. Restore the contact first.')
            : Response::allow();
    }

    public function archive(User $user, Contact $contact): Response
    {
        $view = $this->view($user, $contact);
        if ($view->denied()) {
            return $view;
        }

        return $user->isTeamLead() ? Response::allow() : Response::deny('Only team leads can archive contacts.');
    }

    public function restore(User $user, Contact $contact): Response
    {
        $view = $this->view($user, $contact);
        if ($view->denied()) {
            return $view;
        }
        if (! $user->isTeamLead()) {
            return Response::deny('Only team leads can restore contacts.');
        }

        return $contact->trashed() ? Response::allow() : Response::deny('This contact is not archived.');
    }
}
