<?php

namespace App\Support;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Collection;

/**
 * Keyset ("seek") pagination over (sortColumn, id).
 *
 * Why not OFFSET: `LIMIT 25 OFFSET 10000` makes MySQL read and discard 10,000 rows, so
 * deep pages get slower forever. Seeking from the last row seen costs the same on every
 * page, provided an index on (…, sortColumn, id) exists. See DECISIONS 1.
 *
 * Nullable sort columns: MySQL orders NULL as the smallest value (first in ASC, last in
 * DESC). The seek predicates below follow exactly that rule, so a contact that has never
 * had an interaction is neither skipped nor repeated when paging across the NULL boundary.
 */
final class KeysetPaginator
{
    /**
     * @template TModel of Model
     *
     * @param  Builder<TModel>  $query
     * @param  'asc'|'desc'  $direction
     * @return array{items: Collection<int, TModel>, next_cursor: string|null}
     */
    public static function paginate(
        Builder $query,
        string $sortColumn,
        string $direction,
        int $perPage,
        ?string $cursorToken,
        string $cursorSortName,
    ): array {
        $table = $query->getModel()->getTable();
        $col = "{$table}.{$sortColumn}";
        $idCol = "{$table}.id";
        $desc = $direction === 'desc';

        if ($cursorToken !== null) {
            $cursor = KeysetCursor::decode($cursorToken, $cursorSortName, $direction);
            self::applySeek($query, $col, $idCol, $desc, $cursor->value, $cursor->id);
        }

        $rows = $query
            ->orderBy($col, $direction)
            ->orderBy($idCol, $direction)
            ->limit($perPage + 1) // one extra row tells us whether a next page exists
            ->get();

        $hasMore = $rows->count() > $perPage;
        $items = $rows->take($perPage)->values();

        $next = null;
        if ($hasMore) {
            /** @var Model $last */
            $last = $items->last();
            $raw = $last->getRawOriginal($sortColumn);
            $next = (new KeysetCursor($cursorSortName, $direction, $raw === null ? null : (string) $raw, (int) $last->getKey()))->encode();
        }

        return ['items' => $items, 'next_cursor' => $next];
    }

    /**
     * @template TModel of Model
     *
     * @param  Builder<TModel>  $query
     */
    private static function applySeek(Builder $query, string $col, string $idCol, bool $desc, ?string $value, int $id): void
    {
        $query->where(function (Builder $q) use ($col, $idCol, $desc, $value, $id): void {
            if ($desc) {
                if ($value === null) {
                    // Already inside the trailing NULL block: only NULLs with a smaller id remain.
                    $q->whereNull($col)->where($idCol, '<', $id);
                } else {
                    $q->where($col, '<', $value)
                        ->orWhere(fn (Builder $q) => $q->where($col, '=', $value)->where($idCol, '<', $id))
                        ->orWhereNull($col);
                }
            } else {
                if ($value === null) {
                    // Inside the leading NULL block: the rest of the NULLs, then every non-NULL.
                    $q->where(fn (Builder $q) => $q->whereNull($col)->where($idCol, '>', $id))
                        ->orWhereNotNull($col);
                } else {
                    $q->where($col, '>', $value)
                        ->orWhere(fn (Builder $q) => $q->where($col, '=', $value)->where($idCol, '>', $id));
                }
            }
        });
    }
}
