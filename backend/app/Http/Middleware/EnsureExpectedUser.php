<?php

namespace App\Http\Middleware;

use App\Exceptions\SessionUserChangedException;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * All tabs of a browser share one session cookie. If another tab signs in as someone else,
 * a write this tab started (or retries) would be sent with the new user's cookie and be
 * saved under the wrong name. The SPA sends the id of the user it is acting for on every
 * write; when it no longer matches the session, the write is refused (409) and the tab
 * re-checks who is signed in. Without the header (curl, other clients) nothing changes.
 */
class EnsureExpectedUser
{
    public function handle(Request $request, Closure $next): Response
    {
        $expected = $request->headers->get('X-Expected-User');

        if ($expected !== null && ! $request->isMethodSafe() && (string) $request->user()?->getAuthIdentifier() !== $expected) {
            throw new SessionUserChangedException;
        }

        return $next($request);
    }
}
