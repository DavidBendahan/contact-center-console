<?php

namespace App\Http\Middleware;

use App\Providers\AppServiceProvider;
use Closure;
use Illuminate\Cache\RateLimiter;
use Illuminate\Contracts\Cache\Factory as CacheFactory;
use Illuminate\Http\Request;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Symfony\Component\HttpFoundation\Response;

/**
 * Login throttling on its own store (MySQL by default), separate from API throttling.
 *
 * API throttling runs on every request, so it lives in Redis (with MySQL failover). Login
 * throttling guards passwords, where consistency matters more than throughput: a failover
 * store can split one counter across Redis and MySQL during an intermittent outage, so a
 * hard bound needs a single authoritative store. Login requests are rare enough that one
 * MySQL write each costs nothing.
 */
class ThrottleLogin extends ThrottleRequests
{
    public function __construct(CacheFactory $cache)
    {
        $limiter = new RateLimiter($cache->store(config('cache.login_limiter')));
        $limiter->for('login', AppServiceProvider::loginLimits(...));

        parent::__construct($limiter);
    }

    /** @param  mixed  $maxAttempts  ignored: the limits are the named 'login' limits */
    public function handle($request, Closure $next, $maxAttempts = 'login', $decayMinutes = 1, $prefix = ''): Response
    {
        return parent::handle($request, $next, 'login');
    }
}
