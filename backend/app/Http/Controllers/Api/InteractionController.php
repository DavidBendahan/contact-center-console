<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\StoreInteractionRequest;
use App\Http\Resources\InteractionResource;
use App\Models\Contact;
use App\Models\User;
use App\Services\InteractionRecorder;
use App\Support\KeysetPaginator;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;

class InteractionController extends Controller
{
    /** Timeline, newest first, keyset-paginated on (occurred_at, id). */
    public function index(Request $request, Contact $contact): AnonymousResourceCollection
    {
        $this->authorize('view', $contact);
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'cursor' => ['nullable', 'string', 'max:500'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
        ]);
        $perPage = (int) ($validated['per_page'] ?? 20);

        $page = KeysetPaginator::paginate(
            // Visibility is part of the same SELECT, not only the policy check above: if the
            // contact is reassigned between the two, this statement returns nothing rather
            // than history the user may no longer see.
            query: $contact->interactions()->getQuery()
                ->whereIn('contact_id', Contact::withTrashed()->visibleTo($user)->whereKey($contact->id)->select('id'))
                ->with('author:id,name'),
            sortColumn: 'occurred_at',
            direction: 'desc',
            perPage: $perPage,
            cursorToken: $validated['cursor'] ?? null,
            cursorSortName: 'occurred_at',
        );

        return InteractionResource::collection($page['items'])->additional([
            'meta' => ['next_cursor' => $page['next_cursor'], 'per_page' => $perPage],
        ]);
    }

    /**
     * 201 when the interaction is created; 200 with the original interaction when the same
     * Idempotency-Key is replayed. From the caller's point of view the thing it asked for
     * is true either way, so a retry is a success, not an error. (DECISIONS 3)
     */
    public function store(StoreInteractionRequest $request, Contact $contact, InteractionRecorder $recorder): JsonResponse
    {
        // Authorized in StoreInteractionRequest (before validation) and again by the recorder
        // on the locked contact row.
        /** @var User $user */
        $user = $request->user();

        [$interaction, $created] = $recorder->record(
            $contact,
            $user,
            $request->payload(),
            (string) $request->validated('idempotency_key'),
        );

        return (new InteractionResource($interaction))
            ->response()
            ->setStatusCode($created ? 201 : 200)
            ->header('Idempotent-Replayed', $created ? 'false' : 'true');
    }
}
