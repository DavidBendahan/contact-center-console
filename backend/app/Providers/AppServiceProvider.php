<?php

namespace App\Providers;

use App\Cache\CircuitBreakingFailoverStore;
use App\Models\Contact;
use App\Models\User;
use App\Policies\ContactPolicy;
use App\Policies\UserPolicy;
use Illuminate\Cache\CacheManager;
use Illuminate\Cache\Events\CacheFailedOver;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Contracts\Events\Dispatcher;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // 'failover_breaker' (config/cache.php): Laravel's failover driver, but a store that just
        // failed is skipped instead of waiting for its timeout on every call. A separate driver
        // name, so Laravel's own 'failover' driver keeps its stock behaviour.
        $this->app->booting(function (): void {
            Cache::extend('failover_breaker', function ($app, array $config) {
                $manager = $this->app->make(CacheManager::class);

                return $manager->repository(
                    new CircuitBreakingFailoverStore($manager, $this->app->make(Dispatcher::class), $config['stores']),
                    ['events' => false, ...$config],
                );
            });
        });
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

    /**
     * Login limits (applied by ThrottleLogin, on the login store):
     * - 5 a minute per email+IP: a person mistyping their password;
     * - 20 a minute per email from any address: rotating IPs cannot multiply guesses on one account;
     * - 50 a minute per IP across all emails: one address cannot spray many accounts.
     *
     * @return list<Limit>
     */
    public static function loginLimits(Request $request): array
    {
        $email = $request->input('email');
        $email = is_string($email) ? strtolower(trim($email)) : '';

        return [
            Limit::perMinute(5)->by('ip:'.$email.'|'.$request->ip()),
            Limit::perMinute(20)->by('email:'.$email),
            Limit::perMinute(50)->by('ip-any:'.$request->ip()),
        ];
    }

    public static function defineRateLimiters(): void
    {
        // API: generous for a human agent, but stops a runaway script or a retry loop.
        RateLimiter::for('api', fn (Request $request) => Limit::perMinute(240)->by(
            (string) ($request->user()?->getAuthIdentifier() ?? $request->ip())
        ));
    }
}
