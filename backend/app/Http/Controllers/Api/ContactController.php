<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\ListContactsRequest;
use App\Http\Requests\StoreContactRequest;
use App\Http\Requests\UpdateContactRequest;
use App\Http\Resources\ContactResource;
use App\Models\Contact;
use App\Models\User;
use App\Services\ContactListQuery;
use App\Services\ContactStats;
use App\Services\ContactUpdater;
use App\Support\KeysetPaginator;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;

class ContactController extends Controller
{
    public function index(ListContactsRequest $request, ContactListQuery $listQuery): AnonymousResourceCollection
    {
        /** @var User $user */
        $user = $request->user();

        $page = KeysetPaginator::paginate(
            query: $listQuery->build($user, $request->filters())->with('assignedAgent:id,name'),
            sortColumn: $request->sortColumn(),
            direction: $request->direction(),
            perPage: $request->perPage(),
            cursorToken: $request->validated('cursor'),
            cursorSortName: $request->sort(),
        );

        return ContactResource::collection($page['items'])->additional([
            'meta' => [
                'next_cursor' => $page['next_cursor'],
                'per_page' => $request->perPage(),
                'sort' => $request->sort(),
                'direction' => $request->direction(),
            ],
        ]);
    }

    public function stats(ListContactsRequest $request, ContactStats $stats): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        // Counts are per scope, agent filter and archived flag only. Free-text search is left
        // out on purpose: every distinct search string would be its own uncacheable
        // aggregation, multiplying database load while an agent types.
        $filters = $request->filters();
        unset($filters['status'], $filters['search'], $filters['contacted']);

        return response()->json(['data' => $stats->forUser($user, $filters)]);
    }

    public function store(StoreContactRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $data = $request->validated();

        // An agent's new contact is theirs (they cannot send an owner: StoreContactRequest).
        // A team lead picks one or leaves the contact unassigned.
        $data['assigned_agent_id'] = $user->isTeamLead() ? ($data['assigned_agent_id'] ?? null) : $user->id;

        $contact = Contact::create($data)->refresh()->load('assignedAgent');

        return (new ContactResource($contact))->response()->setStatusCode(201);
    }

    public function show(Request $request, Contact $contact): ContactResource
    {
        $this->authorize('view', $contact);

        return new ContactResource($contact->load('assignedAgent'));
    }

    /** Authorized in UpdateContactRequest (before validation) and again on the locked row. */
    public function update(UpdateContactRequest $request, Contact $contact, ContactUpdater $updater): ContactResource
    {
        /** @var User $user */
        $user = $request->user();

        return new ContactResource(
            $updater->update($contact, $user, 'update', $request->changes(), (int) $request->validated('version'))
        );
    }

    /** Archive. Contacts are never hard-deleted through the API (see README, Assumptions). */
    public function destroy(Request $request, Contact $contact, ContactUpdater $updater): Response
    {
        $this->authorize('archive', $contact);
        /** @var User $user */
        $user = $request->user();

        $updater->update($contact, $user, 'archive', ['archived_at' => now()], null);

        return response()->noContent();
    }

    public function restore(Request $request, Contact $contact, ContactUpdater $updater): ContactResource
    {
        $this->authorize('restore', $contact);
        /** @var User $user */
        $user = $request->user();

        return new ContactResource($updater->update($contact, $user, 'restore', ['archived_at' => null], null));
    }
}
