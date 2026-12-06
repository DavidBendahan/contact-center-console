# Reference

The details that make the [README](../README.md) long: the full test and check list with
what each layer protects, the API table, the project layout, and the longer notes on
assumptions and limits.

## Tests and checks in detail

```bash
# Backend: 87 tests (77 feature + 10 unit) against MySQL and Redis
docker compose exec app php artisan test
docker compose exec app ./vendor/bin/phpstan analyse --memory-limit=1G   # static analysis, level 7
docker compose exec app ./vendor/bin/pint --test                         # code style

# Frontend: 51 tests
docker compose exec frontend npm test            # Vitest (component tests with MSW)
docker compose exec frontend npm run typecheck   # tsc
docker compose exec frontend npm run lint        # oxlint
docker compose exec frontend npm run build       # production build

# The running stack, over real HTTP (sessions, CSRF, nginx, Redis): 19 checks, bash + curl only
./scripts/smoke-test.sh
```

**Keeping tests away from your demo data** takes three independent layers:
1. `phpunit.xml` forces the test database, a test-only MySQL account and its own Redis
   databases (14 and 15) and key prefix, overriding what Docker injects, and blanks `DB_URL`.
2. That account, `app_test`, can reach **only** `contact_center_test`
   (`docker/mysql/init.sql`), so even a bug in test code cannot drop or truncate the demo
   database: MySQL refuses.
3. Before anything destructive (and in the concurrency test's cleanup too), the tests check
   the database the connection is actually using (`SELECT DATABASE()`), not just the
   configuration.

If your MySQL volume was created before the `app_test` account existed, recreate it with
`docker compose down -v` (this deletes the demo data, which is reseeded on the next start).

The same checks are defined for GitLab CI (`.gitlab-ci.yml`): install → quality (Pint,
PHPStan, tsc, lint) → test (PHPUnit against MySQL 8.4 and Redis 7 services, Vitest; JUnit
reports) → build. Downloads in CI are verified (Composer installer signature, phpredis
checksum). CI uses the same `app_test` account. The pipeline has not been run on a GitLab
runner (the repository is on GitHub): its job commands were run locally, and the backend
tests also against a fresh MySQL 8.4 configured like the CI service.

What the tests cover, in short:

- **Backend.**
  - Login, wrong password vs unknown email, all three login throttles, logout.
  - Agent scoping on list, stats and detail; ids cannot be probed through any endpoint
    (identical 404s for a foreign contact and a missing one, even with malformed bodies).
  - Team-lead-only actions; the agent-cannot-assign rule (including `null`).
  - Optimistic locking: 409 with the current record; reassignment and archive bump the
    version; an agent who lost a contact gets 404, not its contents.
  - Search (case, phone formatting, literal `%`), filters, and a property test that walking
    every keyset page visits every row exactly once for every sort and direction; the
    live-order contract in both directions (a moved row skipped, or shown again); malformed
    and mismatched cursors (unit).
  - Idempotent interaction creation: replay, different payload, another user's key, missing
    key, a replay after the agent lost the contact (refused), database-level uniqueness;
    back-dated interactions; a write sent for a user who is no longer the session's user
    (another tab signed in as someone else) refused with 409, reads included, before
    route-model binding.
  - **Real concurrency**: OS processes with their own MySQL connections, released
    together: logging on one contact (InnoDB's own deadlock counter stays at 0, correct
    `last_interaction_at`), sending one key at once (one row, same id everywhere), and
    reconciliation racing live writers. Timeline reads are scoped to visible contacts in the
    same query.
  - Redis: real caching and invalidation, a refused connection, a server that never answers
    (a whole authenticated request stays under 1.5 s thanks to the circuit breaker), the
    breaker going back to Redis when it recovers, API throttling still answering 429 over
    the limit through failover,
    login throttling unaffected by Redis.
  - Reconciliation; the error envelope (401, 403, 404, 405 with `Allow`, 422, a sanitised
    500) and the request id round trip.
- **Frontend.**
  - A save that commits but whose response is lost, retried with the same key, answered
    200, one interaction; still locked after a following 429; a draft surviving its form
    unmounting; a new key after a definite rejection.
  - The 409 conflict flow end to end against a mock that applies real PATCH bodies: the
    other agent's change survives "Keep mine". A save answered 404 removes the record from
    the page; a transient refresh failure keeps it.
  - Session expiry, an identity switch (another tab) and a role change clearing cached data
    and drafts; protected screens hidden while another tab's change is verified; a late
    answer after logout not recreating a draft; a failed background revalidation not
    signing out; a failed sign-out not pretending.
  - A draft whose save is still in flight staying locked when the form remounts; a 404
    followed by a failed refetch, an older load or a late mutation response not bringing
    the record back; a revoked contact hidden from cached list pages.
  - Cross-tab identity: an `/auth/me` answer sent before an identity check cannot end it;
    a second identity change during the first check, and a 401 from a request sent before
    it, cannot unlock or end the new identity; every request carries the acting user, kept
    across a 419 retry, and an answer that outlived its identity is dropped; a "session
    changed" refusal starts a check; a revocation not undone by a load already running when
    the 404 arrived, and undone by a later list that returns the contact;
    a reassignment confirmed against the version shown when the dialog opened; a success
    status with an unreadable body treated as "may have been saved".
  - Refresh really refetching page one; timeline pages rebuilt when a page boundary moves;
    a hung CSRF refresh aborted; an older contact version never overwriting a newer one;
    the keyset cursor stack resetting when filters change.

---

## API overview

All endpoints are under `/api`, JSON only, and authenticated by session cookie unless
noted. Every error Laravel renders (with `APP_DEBUG=false`) has the same shape; debug mode
shows Laravel's own error page, and errors nginx produces itself (502/504) are plain:

```json
{ "message": "Human readable", "code": "machine_readable", "errors": { "field": ["…"] }, "request_id": "uuid" }
```

An edit conflict (409 `edit_conflict`) also carries `current` (the record as it is now).
Every response has `X-Request-Id`. Requests may send `X-Expected-User: <user id>` (the SPA
does on every request except `/auth/me` and login); if the session now belongs to someone
else, the request is refused with 409 `session_user_changed` and nothing is read or saved.

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/auth/login` | anyone | After `GET /sanctum/csrf-cookie`. 5/min per email+IP, 20/min per email, 50/min per IP (counted in MySQL) |
| GET | `/auth/me` | signed in | |
| POST | `/auth/logout` | signed in | 204 |
| GET | `/contacts` | all | `search`, `status`, `agent_id` (id or `unassigned`), `contacted` (`today`/`week`/`quiet`/`never`), `sort` (`last_interaction_at`/`created_at`/`status`/`name`), `direction`, `per_page` ≤ 100, `cursor`, `archived` (team lead) |
| GET | `/companies` | all (own scope) | Company names already in use, for the contact form's company picker: `search` (name prefix, ≤ 100 chars), 8 at most, alphabetical. Company stays free text on the contact |
| GET | `/contacts/stats` | all | Per-status counts for the same scope and agent filter; ignores `search` and `status` (cached 30 s) |
| POST | `/contacts` | all | An agent's contact is always their own (sending `assigned_agent_id` is a 422); a team lead may assign or leave it unassigned |
| GET | `/contacts/{id}` | owner / lead | 404 for anyone else |
| PATCH | `/contacts/{id}` | owner / lead | Send only changed fields plus `version`. 409 + `current` on conflict |
| DELETE | `/contacts/{id}` | lead | Archive (soft delete). 204 |
| POST | `/contacts/{id}/restore` | lead | |
| PUT | `/contacts/{id}/assignment` | lead | `{ agent_id: number \| null, version: number }` |
| GET | `/contacts/{id}/interactions` | owner / lead | Newest first, keyset `cursor` |
| POST | `/contacts/{id}/interactions` | owner / lead | Header `Idempotency-Key: <uuid>` required. 201 created; 200 + `Idempotent-Replayed: true` on a retry; 422 `idempotency_key_reused` if the key comes back with a different request |
| GET | `/agents` | lead | Agent directory (cached) |

The contact, interaction and agent endpoints are limited to 240 requests per minute per
user. `/auth/me` and `/auth/logout` are outside that limit (they are cheap and must keep
working when a user has hit it).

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
  benchmarks/                reproducible query and concurrency measurements, with recorded results
  tests/Feature, tests/Unit  the backend test suite
frontend/src/
  api/                       base API (CSRF, 401/419 handling), shared types, error normalisation
  app/                       store factory, session listener, typed hooks
  features/auth|contacts|interactions|agents   one folder per feature: API slice, state, components, tests
  components/                shared UI (error banner, spinner, confirm dialog, layout)
docker/                      PHP image, entrypoint, nginx and MySQL init
```

---

## Assumptions in detail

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

## Known limitations in detail

Named here rather than left to be found.

- **Search is a scan for team leads at full scale.** `LIKE '%term%'` cannot use a B-tree
  index: 604 ms worst case over 250k contacts. Inside one agent's scope it is bounded
  by their contacts. ARCHITECTURE 2 has the measurement and the FULLTEXT plan.
- **Phone matching is formatting-insensitive but not country-code aware.** `054…` does
  not match a number stored as `+972-54…`. Production would store numbers in E.164
  (e.g. with libphonenumber) and normalise the query the same way.
- **Pagination follows the live order, not a snapshot.** A contact whose "last
  interaction" changes while you page can be skipped (newest-first order) or shown again
  (oldest-first order); **Refresh** restarts from the top. Next/previous, no numbered pages
  (DECISIONS 1).
- **Status badge counts are cached for 30 seconds on the server** by design (DECISIONS 6);
  the page refetches them on window focus, reconnect and Refresh, not on a timer.
- **Interaction drafts are kept in memory only.** An unconfirmed draft survives navigating
  within the app but not a full page reload (notes about customers are not written to
  browser storage). Retrying after a reload is still safe on the server side only if the
  same key is sent, which a reloaded page cannot do.
- **API rate-limit counters are not carried over if Redis fails over to MySQL** (throttling
  stays on; login throttling is unaffected because it is in MySQL anyway).
- **No user management UI.** Staff are created by the seeder or `php artisan tinker`.
- **Development containers only.** Code is bind-mounted, `APP_DEBUG=true`, and Vite
  serves the frontend. A production image would bake in the code, run `config:cache` /
  `route:cache`, serve the built SPA from nginx and turn debug off (ARCHITECTURE 7).
- **No deployment.** The pipeline installs, checks, tests and builds; it does not deploy,
  as the brief allows.
