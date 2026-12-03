# Contact Center Operations Console

An internal tool for customer-support agents to manage contacts and their interaction
history. Agents work their own contacts; team leads see everything, reassign and archive.

| Layer | Stack |
|---|---|
| API | Laravel 13 · PHP 8.3 · Sanctum (SPA cookie auth) · Eloquent · Policies · Form Requests · API Resources |
| Data | MySQL 8.4 · Redis 7 (cache, rate limiting, queue) |
| UI | React 19 · Redux Toolkit + RTK Query · TypeScript · React Router · Vite |
| Tooling | PHPUnit · PHPStan/Larastan (level 7) · Pint · Vitest + Testing Library + MSW · oxlint |
| Delivery | Docker Compose · GitLab CI |

Further reading: [ARCHITECTURE.md](ARCHITECTURE.md) (production scale and the incident
scenario), [DECISIONS.md](DECISIONS.md) (eight engineering decisions and their trade-offs),
[AI_USAGE.md](AI_USAGE.md).

---

## Prerequisites

- Docker with Docker Compose v2 (Docker Desktop, or Docker Engine 24+)
- Free host ports **5173, 8080, 3307, 6380** (bound to `127.0.0.1` only)

Nothing else. PHP, Composer, Node and MySQL all run in containers.

---

## Quick start

```bash
git clone <this repository>
cd <repository>
docker compose up --build
```

Then open **http://localhost:5173** and sign in with a seed account (below).

The first start takes a few minutes (image build, `composer install`, `npm ci`). The `app`
container then bootstraps itself, in this order, on every start:

1. creates `backend/.env` from `.env.example` if it does not exist
2. runs `composer install` if `vendor/` is missing
3. generates `APP_KEY` if it is empty
4. waits for MySQL (up to 2 minutes, then exits with a clear message), then runs
   `php artisan migrate --force`
5. seeds demo data **only if there are no users yet**, in one transaction, so a restart
   never wipes your changes and a failed seed leaves nothing half-written
6. marks itself ready; nginx and the queue worker wait for that

### Services and ports

| Service | URL / port | Purpose |
|---|---|---|
| `frontend` | http://localhost:5173 | Vite dev server with hot reload. Proxies `/api` and `/sanctum` to nginx, so the browser only ever talks to one origin |
| `nginx` | http://localhost:8080 | Serves the Laravel API (`/api/*`, health check at `/up`) |
| `app` | (internal, 9000) | PHP-FPM. Owns migrations and seeding |
| `worker` | (internal) | `php artisan queue:work redis` (runs reconciliation batches) |
| `mysql` | 127.0.0.1:**3307** | `contact_center` (app) and `contact_center_test` (tests). User `app` / `secret` |
| `redis` | 127.0.0.1:**6380** | Cache, rate limiting, queue |

Host ports avoid 3306/6379 so a locally installed MySQL or Redis does not stop the stack
from starting, and every port is bound to `127.0.0.1` so the database and an
unauthenticated Redis are not reachable from the rest of your network.

There is no scheduler container: nothing needs to run on a timer (DECISIONS 2).

---

## Seed credentials

All seed accounts use the password **`password`** (local development only).

| Role | Email | Name |
|---|---|---|
| Team lead | `lead@example.com` | Tamar Levi |
| Agent | `agent@example.com` | Noa Cohen |
| Agent | `agent2@example.com` … `agent5@example.com` | Yossi, Dana, Omer, Shira |

The seeder creates 600 contacts and about 6,000 interactions spread over the last year.
About 8% of contacts are unassigned (visible to the team lead only) and about 10% have
never been contacted, so the "most recent interaction" sort and its empty case are both
visible. The random generator is seeded, so names, owners and counts are the same on every
machine; dates are generated relative to the moment you seed, so they shift with the day.

---

## Things worth trying in the UI

| To see | Do this |
|---|---|
| Server-side search, filters, keyset pagination | Contacts list: type in search (debounced), change status / agent / sort, page with Next / Previous. **Refresh** restarts from the top |
| Agent scoping | Sign in as `agent@example.com`: only Noa's contacts. Open another agent's contact by URL: "Not found" |
| Concurrent-edit protection | Open the same contact in two browsers (e.g. one normal, one private window). Change *different* fields in each and save both. The second save shows what the other person changed; "Keep mine" keeps both people's edits. Change the *same* field and you choose |
| Retry-safe interaction creation | In dev tools, block the request URL `*/interactions` (Network → Block request URL) or throttle to "Offline", add an interaction, then unblock and press **Retry**. The draft is locked while unconfirmed and one interaction is created, not two, because the same `Idempotency-Key` is resent. (Going offline in dev tools stops the request before it reaches the server; to see a save that *did* commit but whose answer was lost, see the concurrency script below) |
| Team lead tools | Sign in as `lead@example.com`: agent filter, "Unassigned", reassignment (with confirmation), archive and restore, "Archived" filter |
| Session boundaries | Sign out and sign in as someone else in the same tab: no previous agent's contact or filter is shown, even briefly |

---

## Environment configuration

`backend/.env.example` is the complete configuration with working local defaults. Docker
Compose additionally injects `DB_HOST`, `DB_*` and `REDIS_HOST` for the container network.

| Variable | Default | Notes |
|---|---|---|
| `DB_HOST` / `DB_PORT` | `mysql` / `3306` | Compose service name, not `localhost` |
| `DB_DATABASE` | `contact_center` | Tests always use `contact_center_test` (see "Tests") |
| `SESSION_DRIVER` | `database` | Sessions in MySQL so a Redis outage does not log everyone out |
| `SANCTUM_STATEFUL_DOMAINS` | `localhost:5173,…` | Origins that get cookie auth. If the SPA is served from anywhere else, add it here or login returns 401/419 |
| `SESSION_DOMAIN` | `localhost` | Must match the host the browser uses |
| `CACHE_STORE` | `redis_or_compute` | Redis, failing over to "no cache" (compute from MySQL). DECISIONS 6 |
| `CACHE_LIMITER_STORE` | `redis_or_database` | Rate limits in Redis, failing over to MySQL so throttling stays on |
| `QUEUE_CONNECTION` | `redis` | Used by the `last_interaction_at` reconciliation jobs |
| `VITE_PROXY_TARGET` | `http://nginx` (Compose) | Where the Vite dev server proxies `/api` |

No secrets are committed. `backend/.env` is gitignored, and every value in
`.env.example` is a throwaway local-development value.

---

## Commands

```bash
docker compose up --build -d            # start everything in the background
docker compose logs -f app worker       # follow API and queue logs
docker compose down                     # stop
docker compose down -v                  # stop and delete the database and node_modules volumes

docker compose exec app php artisan migrate                 # run new migrations
docker compose exec app php artisan migrate:fresh --seed    # reset to the demo data
docker compose exec app php artisan db:seed                 # seed an empty database

# Recompute contacts.last_interaction_at for every contact, in batches of 500 ids
# (queued on Redis for the worker; --sync runs inline without Redis; --chunk changes the size)
docker compose exec app php artisan contacts:reconcile-last-interaction
docker compose exec app php artisan contacts:reconcile-last-interaction --sync --chunk=2000

# Production-sized data to reproduce the query plans in ARCHITECTURE.md (takes minutes).
# It inserts interactions directly, so reconcile afterwards to fill last_interaction_at.
docker compose exec app php artisan demo:generate-volume --contacts=250000 --interactions=2000000
docker compose exec app php artisan contacts:reconcile-last-interaction --sync --chunk=2000

# Many processes logging interactions on one contact at once (writes real rows: dev only)
docker compose exec app sh -c 'for i in $(seq 8); do php scripts/concurrency-stress.php 7 150 & done; wait'
```

---

## Tests and checks

```bash
# Backend: 66 tests (57 feature + 9 unit) against MySQL and Redis
docker compose exec app php artisan test
docker compose exec app ./vendor/bin/phpstan analyse --memory-limit=1G   # static analysis, level 7
docker compose exec app ./vendor/bin/pint --test                         # code style

# Frontend: 7 tests
docker compose exec frontend npm test            # Vitest (component tests with MSW)
docker compose exec frontend npm run typecheck   # tsc
docker compose exec frontend npm run lint        # oxlint
docker compose exec frontend npm run build       # production build
```

**The tests never touch your demo data.** `phpunit.xml` forces the test database
(`contact_center_test`), its own Redis databases (14 and 15) and key prefix, overriding the
values Docker injects; and the base `TestCase` refuses to run if the database name does not
end in `_test`. Running the suite on the live stack leaves the 600 demo contacts and the
app's cache untouched.

The same checks run in GitLab CI (`.gitlab-ci.yml`): install → quality (Pint, PHPStan, tsc,
lint) → test (PHPUnit against MySQL 8.4 and Redis 7 services, Vitest; JUnit reports) →
build. Downloads in CI are verified (Composer installer signature, phpredis checksum).

What the tests cover, in short:

- **Backend.**
  - Login, wrong password vs unknown email, both login throttles, logout.
  - Agent scoping on list, stats and detail; ids cannot be probed through any endpoint
    (identical 404s for a foreign contact and a missing one, even with malformed bodies).
  - Team-lead-only actions; the agent-cannot-assign rule (including `null`).
  - Optimistic locking: 409 with the current record; reassignment and archive bump the
    version; an agent who lost a contact gets 404, not its contents.
  - Search (case, phone formatting, literal `%`), filters, and a property test that walking
    every keyset page visits every row exactly once for every sort and direction; pages
    follow the live order without repeating a row; malformed and mismatched cursors (unit).
  - Idempotent interaction creation: replay, different payload, another user's key, missing
    key, database-level uniqueness; back-dated interactions.
  - **Real concurrency**: six OS processes with their own MySQL connections logging on one
    contact (no deadlocks, correct `last_interaction_at`) and sending one key at once (one
    row, same id everywhere).
  - Redis: real caching and invalidation, a refused connection, a server that never
    answers (bounded by the 0.5 s timeout), and throttling still enforced through failover.
  - Reconciliation; the error envelope (401, 403, 404, 405 with `Allow`, 422, a sanitised
    500) and the request id round trip.
- **Frontend.**
  - A save that commits but whose response is lost, retried with the same key, answered
    200, one interaction; a new key after a definite rejection.
  - The 409 conflict flow end to end against a mock that applies real PATCH bodies: the
    other agent's change survives "Keep mine".
  - Session expiry clearing cached contacts; a failed sign-out not pretending; the keyset
    cursor stack resetting when filters change.

---

## API overview

All endpoints are under `/api`, JSON only, and authenticated by session cookie unless
noted. Errors always have the same shape:

```json
{ "message": "Human readable", "code": "machine_readable", "errors": { "field": ["…"] }, "request_id": "uuid" }
```

A 409 also carries `current` (the record as it is now). Every response has `X-Request-Id`.

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/auth/login` | anyone | After `GET /sanctum/csrf-cookie`. 5/min per email+IP, 20/min per email |
| GET | `/auth/me` | signed in | |
| POST | `/auth/logout` | signed in | 204 |
| GET | `/contacts` | all | `search`, `status`, `agent_id` (id or `unassigned`), `sort` (`last_interaction_at`/`created_at`), `direction`, `per_page` ≤ 100, `cursor`, `archived` (team lead) |
| GET | `/contacts/stats` | all | Per-status counts for the same scope and agent filter; ignores `search` and `status` (cached 30 s) |
| POST | `/contacts` | all | Agents' contacts are always assigned to themselves |
| GET | `/contacts/{id}` | owner / lead | 404 for anyone else |
| PATCH | `/contacts/{id}` | owner / lead | Send only changed fields plus `version`. 409 + `current` on conflict |
| DELETE | `/contacts/{id}` | lead | Archive (soft delete). 204 |
| POST | `/contacts/{id}/restore` | lead | |
| PUT | `/contacts/{id}/assignment` | lead | `{ agent_id: number \| null, version: number }` |
| GET | `/contacts/{id}/interactions` | owner / lead | Newest first, keyset `cursor` |
| POST | `/contacts/{id}/interactions` | owner / lead | Header `Idempotency-Key: <uuid>` required. 201 created; 200 + `Idempotent-Replayed: true` on a retry; 422 `idempotency_key_reused` if the key comes back with a different request |
| GET | `/agents` | lead | Agent directory (cached) |

All authenticated endpoints are limited to 240 requests per minute per user.

---

## Project layout

```
backend/                     Laravel API
  app/Http/Controllers/Api/  thin controllers: delegate to a service, return a Resource
  app/Http/Requests/         authorization (first) and validation
  app/Http/Resources/        response shapes
  app/Policies/              record-level authorization
  app/Services/              ContactUpdater (locked, versioned writes), InteractionRecorder
                             (idempotent insert), list query, cached stats and directory
  app/Support/               keyset pagination and cursor
  app/Jobs, Console/         last_interaction_at reconciliation (queue) and the volume generator
  bootstrap/app.php          middleware and the centralized error envelope
  database/                  migrations (with index rationale inline), factories, seeder
  scripts/                   concurrency-stress.php (used by the concurrency tests)
  tests/Feature, tests/Unit  the backend test suite
frontend/src/
  api/                       base API (CSRF, 401/419 handling), shared types, error normalisation
  app/                       store factory, session listener, typed hooks
  features/auth|contacts|interactions|agents   one folder per feature: API slice, state, components, tests
  components/                shared UI (error banner, spinner, confirm dialog, layout)
docker/                      PHP image, entrypoint, nginx and MySQL init
```

---

## Assumptions

Decisions the brief left open. Each one is a choice, not an oversight.

- **Two roles.** A team lead can do everything an agent can, on every contact.
- **Archive is the delete.** `DELETE /contacts/{id}` sets `archived_at` (Laravel soft
  delete). Archived contacts disappear from lists, stay reachable by the team lead,
  are read-only until restored, and keep their full interaction history. There is no
  hard delete through the API.
- **Unassigned contacts are visible only to team leads.** The stricter reading of
  "contacts assigned to them". A shared pool for agents is a product decision.
- **Agents can create contacts**, which are always assigned to themselves. Only a team
  lead chooses or changes the owner, and only through the assignment endpoint.
- **Interactions are append-only.** No edit or delete endpoint: a support timeline that
  can be rewritten is not a record of what happened.
- **An interaction may be back-dated** (logging a call after it ended), from 2000 up to now
  plus five minutes of clock-skew tolerance. A back-dated interaction never moves the
  contact's "last interaction" backwards.
- **Edits, reassignment, archive and restore change the contact's `version`**; logging an
  interaction does not, so it never causes an edit conflict.
- **Search** is a case-insensitive substring match on name, email and company. A term that
  looks like a phone number (digits and `+ - ( ) . space`, at least 3 digits) also matches
  the phone ignoring formatting (`054-558 1234` vs `0545581234`).
- **Times are stored in UTC** and shown in the browser's timezone.

---

## Known limitations

Named here rather than left to be found.

- **Search is a scan for team leads at full scale.** `LIKE '%term%'` cannot use a B-tree
  index: about 600 ms worst case over 250k contacts. Inside one agent's scope it is bounded
  by their contacts. ARCHITECTURE 2 has the measurement and the FULLTEXT plan.
- **Phone matching is formatting-insensitive but not country-code aware.** `054…` does
  not match a number stored as `+972-54…`. Production would store numbers in E.164
  (e.g. with libphonenumber) and normalise the query the same way.
- **Pagination follows the live order, not a snapshot.** A contact that gets a new
  interaction while you are on page one moves above the cursor and will not appear on page
  two; **Refresh** shows it. No contact is ever shown twice. Next/previous, no numbered
  pages (DECISIONS 1).
- **Status badge counts can be up to 30 seconds stale** by design (DECISIONS 6).
- **Rate-limit counters restart if Redis fails over to MySQL** (throttling stays on).
- **No user management UI.** Staff are created by the seeder or `php artisan tinker`.
- **Development containers only.** Code is bind-mounted, `APP_DEBUG=true`, and Vite
  serves the frontend. A production image would bake in the code, run `config:cache` /
  `route:cache`, serve the built SPA from nginx and turn debug off (ARCHITECTURE 7).
- **No deployment.** The pipeline installs, checks, tests and builds; it does not deploy,
  as the brief allows.
