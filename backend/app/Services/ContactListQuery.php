<?php

namespace App\Services;

use App\Models\Contact;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;

/**
 * Builds the contacts list query from validated filters. Shared by the list endpoint and
 * the status-count endpoint so the two can never disagree about what "in scope" means.
 */
final class ContactListQuery
{
    /**
     * @param  array{search?: string|null, status?: string|null, agent_id?: int|string|null, archived?: bool, contacted?: string|null}  $filters
     * @return Builder<Contact>
     */
    public function build(User $user, array $filters, bool $includeStatus = true): Builder
    {
        $query = Contact::query()->visibleTo($user);

        if (! empty($filters['archived'])) {
            $query->onlyTrashed();
        }

        if ($includeStatus && ! empty($filters['status'])) {
            $query->where('status', $filters['status']);
        }

        $agent = $filters['agent_id'] ?? null;
        if ($agent === 'unassigned') {
            $query->whereNull('assigned_agent_id');
        } elseif ($agent !== null && $agent !== '') {
            $query->where('assigned_agent_id', (int) $agent);
        }

        // Last contact: a range on last_interaction_at (NULL = never contacted).
        match ($filters['contacted'] ?? null) {
            'today' => $query->where('last_interaction_at', '>=', now()->subDay()),
            'week' => $query->where('last_interaction_at', '>=', now()->subDays(7)),
            // Quiet = needs a follow-up: resolved customers need nothing, so they are left out.
            'quiet' => $query->where('last_interaction_at', '<', now()->subDays(14))->where('status', '!=', 'resolved'),
            'never' => $query->whereNull('last_interaction_at'),
            default => null,
        };

        $search = trim((string) ($filters['search'] ?? ''));
        if ($search !== '') {
            $this->applySearch($query, $search);
        }

        return $query;
    }

    /**
     * Case-insensitive substring match on name, email and company (the columns use a
     * case-insensitive collation), plus a digits-only match on the normalised phone when the
     * term is itself phone-like (only digits and phone punctuation, at least 3 digits), so
     * "054-558 1234" finds "0545581234". Country codes are not normalised: "054…" does not
     * match "+972-54…" (README, Known limitations).
     *
     * Known cost: a leading-wildcard LIKE cannot use a B-tree index. Inside an agent's
     * scope that is a few thousand rows and irrelevant; across all 250k contacts for a
     * team lead it is a scan. ARCHITECTURE 2 describes the FULLTEXT step for when it matters.
     *
     * @param  Builder<Contact>  $query
     */
    private function applySearch(Builder $query, string $search): void
    {
        $like = '%'.addcslashes($search, '%_\\').'%';
        $digits = preg_match('/^[0-9+\-\s().]+$/', $search) === 1 ? Contact::normalizePhone($search) : null;

        $query->where(function (Builder $q) use ($like, $digits): void {
            $q->where('name', 'like', $like)
                ->orWhere('email', 'like', $like)
                ->orWhere('company', 'like', $like);

            if ($digits !== null && strlen($digits) >= 3) {
                $q->orWhere('phone_normalized', 'like', '%'.$digits.'%');
            }
        });
    }
}
