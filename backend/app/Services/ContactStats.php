<?php

namespace App\Services;

use App\Enums\ContactStatus;
use App\Models\User;
use Illuminate\Support\Facades\Cache;

/**
 * Per-status counts for the filter badges on the contacts list.
 *
 * Cached in Redis for 30 seconds and never explicitly invalidated: a badge that is half
 * a minute stale is not a defect, and making every write path know about every badge
 * would couple unrelated code. The cache key includes the caller's scope, so an agent
 * can never be served a team lead's numbers. (DECISIONS 6)
 */
final class ContactStats
{
    public const TTL_SECONDS = 30;

    public function __construct(
        private readonly ContactListQuery $listQuery,
    ) {}

    /**
     * @param  array{search?: string|null, agent_id?: int|string|null, archived?: bool}  $filters
     * @return array<string, int>
     */
    public function forUser(User $user, array $filters): array
    {
        $scope = $user->isTeamLead() ? 'all' : "agent:{$user->id}";
        ksort($filters);
        $key = 'contacts:stats:'.$scope.':'.sha1((string) json_encode($filters));

        return Cache::remember($key, self::TTL_SECONDS, function () use ($user, $filters): array {
            $rows = $this->listQuery->build($user, $filters, includeStatus: false)
                ->toBase()
                ->select('status')
                ->selectRaw('COUNT(*) as aggregate')
                ->groupBy('status')
                ->pluck('aggregate', 'status');

            $counts = [];
            foreach (ContactStatus::values() as $status) {
                $counts[$status] = (int) ($rows[$status] ?? 0);
            }
            $counts['total'] = array_sum($counts);

            return $counts;
        });
    }
}
