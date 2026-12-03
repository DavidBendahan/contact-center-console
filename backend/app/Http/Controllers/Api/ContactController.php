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
            sortColumn: $request->sort(),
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
        $filters = $request->filters();
        unset($filters['status']);

        return response()->json(['data' => $stats->forUser($user, $filters)]);
    }

    public function store(StoreContactRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $data = $request->validated();

        // An agent's new contact is theirs. Only a team lead picks (or leaves empty) the owner.
        $data['assigned_agent_id'] = $user->isTeamLead() ? ($data['assigned_agent_id'] ?? null) : $user->id;

        $contact = Contact::create($data)->refresh()->load('assignedAgent');

        return (new ContactResource($contact))->response()->setStatusCode(201);
    }

    public function show(Request $request, Contact $contact): ContactResource
    {
        $this->authorize('view', $contact);

        return new ContactResource($contact->load('assignedAgent'));
    }

    public function update(UpdateContactRequest $request, Contact $contact, ContactUpdater $updater): ContactResource
    {
        $this->authorize('update', $contact);

        $fresh = $updater->update($contact, $request->changes(), (int) $request->validated('version'));

        return new ContactResource($fresh);
    }

    /** Archive. Contacts are never hard-deleted through the API (see README, Assumptions). */
    public function destroy(Contact $contact): Response
    {
        $this->authorize('archive', $contact);

        $contact->delete();

        return response()->noContent();
    }

    public function restore(Contact $contact): ContactResource
    {
        $this->authorize('restore', $contact);

        $contact->restore();

        return new ContactResource($contact->refresh()->load('assignedAgent'));
    }
}
