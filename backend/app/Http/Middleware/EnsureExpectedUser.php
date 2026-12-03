<?php

namespace App\Http\Middleware;

use App\Exceptions\SessionUserChangedException;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * All tabs of a browser share one session cookie. If another tab signs in as someone else,
 * a request this tab started (or retries) is sent with the new user's cookie: a write would
 * be saved under the wrong name, and a read would put the other person's data on this
 * tab's screen. The SPA sends, on every request except "who am I" and sign-in, the id of
 * the user it acts for; when that no longer matches the session, the request is refused
 * (409) and the tab re-checks who is signed in. Runs before route-model binding (see
 * bootstrap/app.php), so the answer does not depend on whether the contact exists.
 * Without the header (curl, other clients) nothing changes: this guards against mixing
 * identities by accident, it is not an access control.
 */
class EnsureExpectedUser
{
    public function handle(Request $request, Closure $next): Response
    {
        $expected = $request->headers->get('X-Expected-User');

        if ($expected !== null && (string) $request->user()?->getAuthIdentifier() !== $expected) {
            throw new SessionUserChangedException;
        }

        return $next($request);
    }
}
