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
- Free host ports **5173, 8080, 3307, 6380**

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
4. waits for MySQL, then runs `php artisan migrate --force`
5. seeds demo data **only if the database is empty**, so a restart never wipes your changes
6. marks itself healthy; nginx, the queue worker and the scheduler wait for that

### Services and ports

| Service | URL / port | Purpose |
|---|---|---|
| `frontend` | http://localhost:5173 | Vite dev server with hot reload. Proxies `/api` and `/sanctum` to nginx, so the browser only ever talks to one origin |
| `nginx` | http://localhost:8080 | Serves the Laravel API (`/api/*`, health check at `/up`) |
| `app` | (internal, 9000) | PHP-FPM. Owns migrations and seeding |
| `worker` | (internal) | `php artisan queue:work redis` |
| `scheduler` | (internal) | `php artisan schedule:work` (nightly drift repair, see DECISIONS 2) |
| `mysql` | localhost:**3307** | `contact_center` (app) and `contact_center_test` (tests). User `app` / `secret` |
| `redis` | localhost:**6380** | Cache (DB 1), rate limiting, queue |

Host ports are deliberately not 3306/6379 so a locally installed MySQL or Redis does not
stop the stack from starting.

---

## Seed credentials

All seed accounts use the password **`password`**.

| Role | Email | Name |
|---|---|---|
| Team lead | `lead@example.com` | Tamar Levi |
| Agent | `agent@example.com` | Noa Cohen |
| Agent | `agent2@example.com` … `agent5@example.com` | Yossi, Dana, Omer, Shira |

The seeder creates 600 contacts and about 6,000 interactions spread over the last year.
About 8% of contacts are unassigned (visible to the team lead only) and about 10% have
never been contacted, so the "most recent interaction" sort and its empty case are both
visible. The seed is deterministic, so the same data appears on every machine.

---

## Things worth trying in the UI

| To see | Do this |
|---|---|
| Server-side search, filters, keyset pagination | Contacts list: type in search (debounced), change status / agent / sort, page with Next / Previous |
| Agent scoping | Sign in as `agent@example.com`: only Noa's contacts. Open another agent's contact by URL: "Not found" |
| Concurrent-edit protection | Open the same contact in two browsers (e.g. one normal, one private window). Edit and save in both. The second save shows exactly which fields the other person changed and lets you choose |
| Retry-safe interaction creation | Add an interaction with dev tools set to "Offline", then go back online and press **Try again**. One interaction is created, not two (the same `Idempotency-Key` is resent) |
| Team lead tools | Sign in as `lead@example.com`: agent filter, "Unassigned", reassignment (with confirmation), archive and restore, "Archived" filter |

---

## Environment configuration

`backend/.env.example` is the complete configuration with working local defaults. Docker
Compose additionally injects `DB_HOST`, `DB_*` and `REDIS_HOST` for the container network.

| Variable | Default | Notes |
|---|---|---|
| `DB_HOST` / `DB_PORT` | `mysql` / `3306` | Compose service name, not `localhost` |
| `DB_DATABASE` | `contact_center` | Tests use `contact_center_test` (set in `phpunit.xml`) |
| `SESSION_DRIVER` | `database` | Sessions in MySQL so a Redis outage does not log everyone out |
| `SANCTUM_STATEFUL_DOMAINS` | `localhost:5173,…` | Origins that get cookie auth. If the SPA is served from anywhere else, add it here or login returns 401/419 |
| `SESSION_DOMAIN` | `localhost` | Must match the host the browser uses |
| `CACHE_STORE` | `redis_or_compute` | Redis, failing over to "no cache" (compute from MySQL). DECISIONS 6 |
| `CACHE_LIMITER_STORE` | `redis_or_database` | Rate limits in Redis, failing over to MySQL so throttling is never off |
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

# Recompute contacts.last_interaction_at in small batches (queued on Redis; --sync runs inline)
docker compose exec app php artisan contacts:reconcile-last-interaction
docker compose exec app php artisan contacts:reconcile-last-interaction --since-hours=26 --sync

# Load production-sized data to reproduce the query plans in ARCHITECTURE.md (takes minutes)
docker compose exec app php artisan demo:generate-volume --contacts=250000 --interactions=2000000
```

---

## Tests and checks

```bash
# Backend: 37 feature tests against MySQL (the contact_center_test database)
docker compose exec app php artisan test
docker compose exec app ./vendor/bin/phpstan analyse --memory-limit=1G   # static analysis, level 7
docker compose exec app ./vendor/bin/pint --test                         # code style

# Frontend
docker compose exec frontend npm test            # Vitest (component tests with MSW)
docker compose exec frontend npm run typecheck   # tsc
docker compose exec frontend npm run lint        # oxlint
docker compose exec frontend npm run build       # production build
```

The same checks run in GitLab CI (`.gitlab-ci.yml`): install → quality (Pint, PHPStan,
tsc, lint) → test (PHPUnit against a MySQL service, Vitest; JUnit reports) → build.

What the tests cover, in short:

- **Backend.** Login, wrong password vs unknown email, login throttling, logout.
  Agent scoping on list, stats and detail (404, not 403, for other agents' contacts).
  Team-lead-only actions. Create and update, including the agent-cannot-assign rule.
  Optimistic-locking conflict (409 with the current record). Search (case, formatting,
  literal `%`), filters, sort with never-contacted contacts last, and a property test
  that walking every keyset page visits every row exactly once for every sort and
  direction. Idempotent interaction creation (replay, different payload, missing key,
  database-level uniqueness). Back-dated interactions. And the cache endpoints still
  answering with Redis unreachable.
- **Frontend.** A failed interaction save retried with the same idempotency key, a new
  key after the draft is edited, the 409 conflict flow end to end (diff shown, explicit
  overwrite sends the new version), a 404 rendered without a pointless retry button, and
  the keyset cursor stack resetting when filters change.

---

## API overview

All endpoints are under `/api`, JSON only, and authenticated by session cookie unless
noted. Errors always have the same shape:

```json
{ "message": "Human readable", "code": "machine_readable", "errors": { "field": ["…"] }, "request_id": "uuid" }
```

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/auth/login` | anyone | After `GET /sanctum/csrf-cookie`. Throttled to 5 per minute per email+IP |
| GET | `/auth/me` | signed in | |
| POST | `/auth/logout` | signed in | 204 |
| GET | `/contacts` | all | `search`, `status`, `agent_id` (id or `unassigned`), `sort` (`last_interaction_at`/`created_at`), `direction`, `per_page` ≤ 100, `cursor`, `archived` (team lead) |
| GET | `/contacts/stats` | all | Per-status counts for the same filters (cached 30 s) |
| POST | `/contacts` | all | Agents' contacts are always assigned to themselves |
| GET | `/contacts/{id}` | owner / lead | 404 for an agent who does not own it |
| PATCH | `/contacts/{id}` | owner / lead | Requires `version`. 409 + `current` on conflict |
| DELETE | `/contacts/{id}` | lead | Archive (soft delete). 204 |
| POST | `/contacts/{id}/restore` | lead | |
| PUT | `/contacts/{id}/assignment` | lead | `{ agent_id: number \| null, version? }` |
| GET | `/contacts/{id}/interactions` | owner / lead | Newest first, keyset `cursor` |
| POST | `/contacts/{id}/interactions` | owner / lead | Header `Idempotency-Key: <uuid>` required. 201 created, 200 + `Idempotent-Replayed: true` on retry |
| GET | `/agents` | lead | Agent directory (cached) |

---

## Project layout

```
backend/                     Laravel API
  app/Http/Controllers/Api/  thin controllers: authorize, delegate, return a Resource
  app/Http/Requests/         validation (Form Requests)
  app/Http/Resources/        response shapes
  app/Policies/              record-level authorization
  app/Services/              business rules: list query, optimistic update, idempotent recorder, caches
  app/Support/               keyset pagination and cursor
  app/Jobs, Console/         last_interaction_at reconciliation (queue) and the volume generator
  bootstrap/app.php          middleware and the centralized error envelope
  database/                  migrations (with index rationale inline), factories, seeder
  tests/Feature/             the backend test suite
frontend/src/
  api/                       base API (CSRF, 401/419 handling), shared types, error normalisation
  app/                       store factory and typed hooks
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
- **An interaction may be back-dated** (logging a call after it ended) up to now plus five
  minutes of clock-skew tolerance. A back-dated interaction never moves the contact's
  "last interaction" backwards.
- **Reassignment counts as a change to the contact** (it bumps `version`); logging an
  interaction does not, so it never causes an edit conflict.
- **Search** is a case-insensitive substring match on name, email and company, plus a
  digits-only match on phone, so formatting (`054-558 1234` vs `0545581234`) does not matter.
- **Times are stored in UTC** and shown in the browser's timezone.

---

## Known limitations

Named here rather than left to be found.

- **Search is a scan for team leads at full scale.** `LIKE '%term%'` cannot use a B-tree
  index. Inside one agent's scope it is a few thousand rows and irrelevant; across 250k
  contacts it is measurable. ARCHITECTURE 2 has the measurement and the FULLTEXT plan.
- **Phone matching is formatting-insensitive but not country-code aware.** `054…` does
  not match a number stored as `+972-54…`. Production would store numbers in E.164
  (e.g. with libphonenumber) and normalise the query the same way.
- **Pagination is next/previous, not numbered pages.** A consequence of keyset
  pagination (DECISIONS 1). Changing a filter or the sort returns to page one.
- **Status badge counts can be up to 30 seconds stale** by design (DECISIONS 6).
- **No user management UI.** Staff are created by the seeder or `php artisan tinker`.
- **Development containers only.** Code is bind-mounted, `APP_DEBUG=true`, and Vite
  serves the frontend. A production image would bake in the code, run `config:cache` /
  `route:cache`, serve the built SPA from nginx and turn debug off.
- **No deployment.** The pipeline installs, checks, tests and builds; it does not deploy,
  as the brief allows.
