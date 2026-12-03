<?php

namespace App\Cache;

use Illuminate\Cache\Events\CacheFailedOver;
use Illuminate\Cache\FailoverStore;
use Illuminate\Support\Facades\Date;
use RuntimeException;
use Throwable;

/**
 * Laravel's failover store with a circuit breaker.
 *
 * The stock store tries Redis first on every single call. With Redis hung, each call waits
 * for the 0.5 s timeout before falling back, and one authenticated request makes several
 * calls (rate limiter read and write, cached reads): measured at about 3.5 s per request.
 *
 * Here, a store that fails is skipped for OPEN_SECONDS by every failover store in this PHP
 * process (the state is static and keyed by store name, so the API limiter and the cache
 * share it). After the window one call tries Redis again ("half-open"); success closes it.
 *
 * Scope, stated precisely: under PHP-FPM static state lives for ONE request, so in practice
 * this is a per-request breaker: each request pays at most one Redis timeout, then goes
 * straight to the fallback (measured: about 0.5 s instead of 3.5 s per request with Redis
 * hung). The 10 s window only matters in long-lived processes (queue workers, Octane).
 * It is not a latency guarantee: connect and read timeouts are separate, and a request that
 * touches two different failing stores pays for each.
 */
class CircuitBreakingFailoverStore extends FailoverStore
{
    public const OPEN_SECONDS = 10.0;

    /** @var array<string, float> store name => microtime until which it is skipped */
    private static array $openUntil = [];

    public static function reset(): void
    {
        self::$openUntil = [];
    }

    /** @param  array<int, mixed>  $arguments */
    protected function attemptOnAllStores(string $method, array $arguments)
    {
        $lastException = null;
        $failed = [];
        $now = Date::now()->getPreciseTimestamp(6) / 1_000_000; // Date, not microtime(): testable

        try {
            foreach ($this->stores as $index => $store) {
                $isLast = $index === array_key_last($this->stores);

                // Skip an open (recently failed) store, but never the last one: something
                // has to answer.
                if (! $isLast && (self::$openUntil[$store] ?? 0.0) > $now) {
                    continue;
                }

                try {
                    $result = $this->store($store)->{$method}(...$arguments);
                    unset(self::$openUntil[$store]);

                    return $result;
                } catch (Throwable $e) {
                    $lastException = $e;
                    $failed[] = $store;
                    self::$openUntil[$store] = $now + self::OPEN_SECONDS;

                    if (! in_array($store, $this->failingCaches, true)) {
                        $this->events->dispatch(new CacheFailedOver($store, $e));
                    }
                }
            }
        } finally {
            $this->failingCaches = $failed;
        }

        throw $lastException ?? new RuntimeException('All failover cache stores failed.');
    }
}
