<?php

namespace App\Services;

use App\Enums\Role;
use App\Models\User;
use Illuminate\Support\Facades\Cache;

/**
 * The list of agents shown in the assignment dropdown and the agent filter.
 *
 * Read on nearly every page a team lead opens, changed only when staff change: the ideal
 * cache entry. Ten minute TTL as a safety net, and explicitly invalidated whenever a user
 * is created, updated or deleted (see User::booted). (DECISIONS 6)
 */
final class AgentDirectory
{
    public const KEY = 'agents:directory:v1';

    public const TTL_SECONDS = 600;

    /** @return list<array{id: int, name: string}> */
    public function all(): array
    {
        return Cache::remember(self::KEY, self::TTL_SECONDS, fn (): array => array_values(User::query()
            ->where('role', Role::Agent->value)
            ->orderBy('name')
            ->get(['id', 'name'])
            ->map(fn (User $u): array => ['id' => $u->id, 'name' => $u->name])
            ->all()));
    }

    public function invalidate(): void
    {
        Cache::forget(self::KEY);
    }
}
