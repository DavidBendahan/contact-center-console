#!/bin/sh
# First-run bootstrap so that `docker compose up` is the only command a reviewer needs.
# Every step is idempotent: restarting a container never re-seeds or rotates the key.
#
# Only the `app` container (RUN_MIGRATIONS=true) bootstraps. The worker shares the same
# bind-mounted code, so it waits for app to finish instead of racing it to run
# `composer install` or write .env into the same directory at the same time.
set -e
cd /var/www/html

if [ "${RUN_MIGRATIONS:-false}" != "true" ]; then
  echo "[entrypoint] waiting for the app container to finish bootstrapping…"
  until [ -f storage/.bootstrapped ]; do sleep 2; done
  exec "$@"
fi

# A fresh database (docker compose down -v) must not inherit the previous "ready" marker.
rm -f storage/.bootstrapped

# php-fpm runs as www-data; the code is bind-mounted from the host. Dev-only convenience.
chmod -R a+rwX storage bootstrap/cache 2>/dev/null || true

if [ ! -f .env ]; then
  cp .env.example .env
fi

if [ ! -f vendor/autoload.php ]; then
  echo "[entrypoint] installing composer dependencies…"
  composer install --no-interaction --prefer-dist --no-progress
fi

if ! grep -q '^APP_KEY=base64:' .env; then
  php artisan key:generate --force
fi

echo "[entrypoint] waiting for MySQL…"
tries=0
until php -r 'new PDO("mysql:host=".getenv("DB_HOST").";port=".(getenv("DB_PORT")?:3306), getenv("DB_USERNAME"), getenv("DB_PASSWORD"));' 2>/dev/null; do
  tries=$((tries + 1))
  if [ "$tries" -ge 60 ]; then
    echo "[entrypoint] MySQL at ${DB_HOST}:${DB_PORT:-3306} is still unreachable after 2 minutes. Check 'docker compose logs mysql'." >&2
    exit 1
  fi
  sleep 2
done

php artisan migrate --force

# Seed only an empty database, so restarts keep whatever the reviewer changed.
if [ "$(php artisan tinker --execute 'echo \App\Models\User::query()->count();' 2>/dev/null | tail -n1)" = "0" ]; then
  echo "[entrypoint] seeding demo data…"
  php artisan db:seed --force
fi

touch storage/.bootstrapped
exec "$@"
