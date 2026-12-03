<?php

use App\Exceptions\EditConflictException;
use App\Exceptions\IdempotencyKeyReusedException;
use App\Exceptions\SessionUserChangedException;
use App\Http\Middleware\AssignRequestId;
use App\Http\Middleware\EnsureExpectedUser;
use App\Http\Resources\ContactResource;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Routing\Middleware\SubstituteBindings;
use Illuminate\Session\TokenMismatchException;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;

/**
 * One error envelope for every API failure:
 *
 *   { "message": "...", "code": "machine_readable", "errors"?: {...}, "request_id": "..." }
 *
 * `code` is what the frontend branches on; `message` is safe to show a user; `request_id`
 * ties a user's report to the server logs. Internal exception messages are never sent in
 * production (APP_DEBUG=false).
 */
$errorResponse = function (Request $request, int $status, string $code, string $message, array $extra = []): JsonResponse {
    return response()->json([
        'message' => $message,
        'code' => $code,
        ...$extra,
        'request_id' => $request->attributes->get('request_id'),
    ], $status);
};

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // Sanctum SPA auth: requests from the configured frontend origin get session cookies.
        $middleware->statefulApi();
        $middleware->prepend(AssignRequestId::class);
        // A request for the wrong user is refused before route-model binding looks anything up.
        $middleware->prependToPriorityList(before: SubstituteBindings::class, prepend: EnsureExpectedUser::class);
        // Behind the nginx/Vite proxy in Docker. Trust only the private network ranges.
        $middleware->trustProxies(at: ['127.0.0.1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']);
    })
    ->withExceptions(function (Exceptions $exceptions) use ($errorResponse): void {
        $exceptions->shouldRenderJsonWhen(fn (Request $request) => $request->is('api/*') || $request->expectsJson());

        // Expected outcomes of normal use, not bugs: keep them out of the error log.
        $exceptions->dontReport([EditConflictException::class, IdempotencyKeyReusedException::class, SessionUserChangedException::class]);

        $exceptions->render(function (EditConflictException $e, Request $request) use ($errorResponse) {
            return $errorResponse($request, 409, 'edit_conflict', $e->getMessage(), [
                'current' => (new ContactResource($e->current))->resolve($request),
            ]);
        });

        $exceptions->render(function (SessionUserChangedException $e, Request $request) use ($errorResponse) {
            return $errorResponse($request, 409, 'session_user_changed', $e->getMessage());
        });

        $exceptions->render(function (IdempotencyKeyReusedException $e, Request $request) use ($errorResponse) {
            return $errorResponse($request, 422, 'idempotency_key_reused', $e->getMessage());
        });

        $exceptions->render(function (ValidationException $e, Request $request) use ($errorResponse) {
            return $errorResponse($request, $e->status, 'validation_failed', $e->getMessage(), ['errors' => $e->errors()]);
        });

        $exceptions->render(function (AuthenticationException $e, Request $request) use ($errorResponse) {
            return $errorResponse($request, 401, 'unauthenticated', 'You are not signed in.');
        });

        $exceptions->render(function (AuthorizationException|AccessDeniedHttpException $e, Request $request) use ($errorResponse) {
            $previous = $e instanceof AccessDeniedHttpException ? $e->getPrevious() : $e;
            // Policies that use denyAsNotFound() surface here as a 404 status.
            if ($previous instanceof AuthorizationException && $previous->status() === 404) {
                return $errorResponse($request, 404, 'not_found', 'Not found.');
            }
            $message = $e->getMessage() !== '' && $e->getMessage() !== 'This action is unauthorized.'
                ? $e->getMessage()
                : 'You do not have permission to do that.';

            return $errorResponse($request, 403, 'forbidden', $message);
        });

        $exceptions->render(function (NotFoundHttpException|ModelNotFoundException $e, Request $request) use ($errorResponse) {
            return $errorResponse($request, 404, 'not_found', 'Not found.');
        });

        $exceptions->render(function (TooManyRequestsHttpException $e, Request $request) use ($errorResponse) {
            return $errorResponse($request, 429, 'too_many_requests', 'Too many requests. Please wait and try again.')
                ->withHeaders($e->getHeaders());
        });

        $exceptions->render(function (TokenMismatchException $e, Request $request) use ($errorResponse) {
            return $errorResponse($request, 419, 'csrf_token_mismatch', 'Your session expired. Please refresh and try again.');
        });

        // Framework HTTP exceptions (Laravel turns some of the above into these before the
        // renderers run, e.g. an expired CSRF token arrives as a plain 419). Same envelope,
        // stable codes, original headers kept (Allow on a 405, Retry-After on a 429).
        $exceptions->render(function (HttpExceptionInterface $e, Request $request) use ($errorResponse) {
            if (! $request->is('api/*')) {
                return null;
            }
            $status = $e->getStatusCode();
            [$code, $message] = match ($status) {
                // denyAsNotFound() policies arrive here as a plain 404 HttpException.
                404 => ['not_found', 'Not found.'],
                403 => ['forbidden', $e->getMessage() ?: 'You do not have permission to do that.'],
                405 => ['method_not_allowed', 'This endpoint does not support that HTTP method.'],
                419 => ['csrf_token_mismatch', 'Your session expired. Please refresh and try again.'],
                429 => ['too_many_requests', 'Too many requests. Please wait and try again.'],
                // Never echo an internal message on a server error.
                default => $status >= 500
                    ? ['http_'.$status, 'The server could not complete the request.']
                    : ['http_'.$status, $e->getMessage() ?: 'The request could not be completed.'],
            };

            return $errorResponse($request, $status, $code, $message)->withHeaders($e->getHeaders());
        });

        // Anything else is a bug or an outage: generic message, full detail only in the logs.
        $exceptions->render(function (Throwable $e, Request $request) use ($errorResponse) {
            if (! $request->is('api/*') || config('app.debug')) {
                return null;
            }

            return $errorResponse($request, 500, 'server_error', 'Something went wrong on our side. Please try again.');
        });
    })->create();
