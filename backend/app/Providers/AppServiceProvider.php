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

        self::defineRateLimiters();

        // Redis degrading to the fallback store must be visible, even though it is not an error.
        Event::listen(CacheFailedOver::class, function (CacheFailedOver $event): void {
            Log::warning('cache.failed_over', ['store' => $event->storeName, 'error' => $event->exception->getMessage()]);
        });
    }

    public static function defineRateLimiters(): void
    {
        // Login: 5 attempts a minute per email+IP pair, plus 20 a minute per email from
        // anywhere, so rotating source addresses cannot multiply the guesses on one account.
        RateLimiter::for('login', function (Request $request): array {
            $email = $request->input('email');
            $email = is_string($email) ? strtolower(trim($email)) : '';

            return [
                Limit::perMinute(5)->by('ip:'.$email.'|'.$request->ip()),
                Limit::perMinute(20)->by('email:'.$email),
            ];
        });

        // API: generous for a human agent, but stops a runaway script or a retry loop.
        RateLimiter::for('api', fn (Request $request) => Limit::perMinute(240)->by(
            (string) ($request->user()?->getAuthIdentifier() ?? $request->ip())
        ));
    }
}
