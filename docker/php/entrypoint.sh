#!/bin/sh
# First-run bootstrap so that `docker compose up` is the only command a reviewer needs.
# Every step is idempotent: restarting a container never re-seeds or rotates the key.
set -e
cd /var/www/html

# A fresh database (docker compose down -v) must not inherit the previous "ready" marker.
if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then rm -f storage/.bootstrapped; fi

if [ ! -f .env ]; then
  cp .env.example .env
fi

# php-fpm runs as www-data; the code is bind-mounted from the host. Dev-only convenience.
chmod -R a+rwX storage bootstrap/cache 2>/dev/null || true

if [ ! -f vendor/autoload.php ]; then
  echo "[entrypoint] installing composer dependencies…"
  composer install --no-interaction --prefer-dist --no-progress
fi

# Only the `app` container owns schema and seed. Worker and scheduler wait for it.
if [ "${RUN_MIGRATIONS:-false}" = "true" ]; then
  if ! grep -q '^APP_KEY=base64:' .env; then
    php artisan key:generate --force
  fi

  echo "[entrypoint] waiting for MySQL…"
  until php -r 'new PDO("mysql:host=".getenv("DB_HOST").";port=".(getenv("DB_PORT")?:3306), getenv("DB_USERNAME"), getenv("DB_PASSWORD"));' 2>/dev/null; do
    sleep 2
  done

  php artisan migrate --force

  # Seed only an empty database, so restarts keep whatever the reviewer changed.
  if [ "$(php artisan tinker --execute 'echo \App\Models\User::query()->count();' 2>/dev/null | tail -n1)" = "0" ]; then
    echo "[entrypoint] seeding demo data…"
    php artisan db:seed --force
  fi
  touch storage/.bootstrapped
else
  echo "[entrypoint] waiting for the app container to finish migrations…"
  until [ -f storage/.bootstrapped ]; do sleep 2; done
fi

exec "$@"
