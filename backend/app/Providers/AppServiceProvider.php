<?php

namespace App\Providers;

use App\Models\Contact;
use App\Models\User;
use App\Policies\ContactPolicy;
use App\Policies\UserPolicy;
use Illuminate\Cache\Events\CacheFailedOver;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        //
    }

    public function boot(): void
    {
        Gate::policy(Contact::class, ContactPolicy::class);
        Gate::policy(User::class, UserPolicy::class);

        // Outside production, lazy loading throws instead of silently issuing one query per
        // row. That turns an N+1 on the contacts list into a failing test, not a slow page.
        Model::shouldBeStrict(! $this->app->isProduction());

        // Login: 5 attempts a minute per email+IP pair, to slow password guessing.
        RateLimiter::for('login', fn (Request $request) => Limit::perMinute(5)->by(
            strtolower((string) $request->input('email')).'|'.$request->ip()
        ));

        // API: generous for a human agent, but stops a runaway script or a retry loop.
        RateLimiter::for('api', fn (Request $request) => Limit::perMinute(240)->by(
            (string) ($request->user()?->getAuthIdentifier() ?? $request->ip())
        ));

        // Redis degrading to the fallback store must be visible, even though it is not an error.
        Event::listen(CacheFailedOver::class, function (CacheFailedOver $event): void {
            Log::warning('cache.failed_over', ['store' => $event->storeName, 'error' => $event->exception->getMessage()]);
        });
    }
}
