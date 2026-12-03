# DECISIONS

Eight engineering decisions, each with the problem, the options I weighed, what I chose,
why, and what it costs. File references point at the code that implements each one.

1. [Pagination: keyset, not offset](#1-pagination-keyset-not-offset)
2. [Sorting by most recent interaction: a denormalised column](#2-sorting-by-most-recent-interaction-a-denormalised-column)
3. [Interaction creation: idempotency keys enforced by a unique index](#3-interaction-creation-idempotency-keys-enforced-by-a-unique-index)
4. [Concurrent editing: optimistic locking with a version column](#4-concurrent-editing-optimistic-locking-with-a-version-column)
5. [Authorization: policies plus a query scope](#5-authorization-policies-plus-a-query-scope)
6. [Redis: what it is used for, and what happens without it](#6-redis-what-it-is-used-for-and-what-happens-without-it)
7. [Authentication: Sanctum SPA cookies, not tokens](#7-authentication-sanctum-spa-cookies-not-tokens)
8. [Frontend state: RTK Query for server state, slices for UI state](#8-frontend-state-rtk-query-for-server-state-slices-for-ui-state)

---

## 1. Pagination: keyset, not offset

**Problem.** The contacts list filters, sorts and paginates on the server over a table
expected to reach 250,000 rows.

**Options.**
1. `LIMIT`/`OFFSET` (Laravel's `paginate()`). Numbered pages, simple, and every page after
   the first makes MySQL read and throw away all the rows before it. It also runs a
   `COUNT(*)` on every request.
2. Keyset ("seek") pagination: continue after the sort value and id of the last row seen.
3. Laravel's built-in `cursorPaginate()`. Keyset under the hood, but it does not handle
   a nullable sort column, and "most recent interaction" is nullable (a contact may
   never have been contacted).

**Choice.** Keyset pagination with an opaque cursor, implemented in
`app/Support/KeysetPaginator.php` and `KeysetCursor.php`. The list fetches `per_page + 1`
rows to know whether a next page exists, so there is no `COUNT(*)` on the list request.

**Why.**
- Page 400 costs the same as page 1. Every list index ends in `id` (see the contacts
  migration), so the `(sort column, id)` order is read straight off the index with no
  filesort.
- **NULL handling is explicit.** MySQL orders `NULL` as the smallest value. The seek
  predicates follow that exact rule in both directions, so never-contacted contacts are
  neither skipped nor repeated when a page boundary falls on them. A test walks every
  page for every sort and direction (including ties and the NULL block) and asserts each
  row appears exactly once, in order.
- The cursor is base64url JSON that also records the sort it was issued for. Reusing it
  under a different sort would silently skip or repeat rows, so the API rejects that with
  a 422 instead. The client never builds a cursor, so the sort implementation can change
  without touching the frontend.

**Trade-offs.** No "jump to page 17", and no total page count, so the UI is Previous /
Next with a page number (the frontend keeps a stack of cursors it came through). Total
counts are still available per status, from the cached stats endpoint. Changing a filter
or the sort returns to page one, because old cursors no longer apply.

---

## 2. Sorting by most recent interaction: a denormalised column

**Problem.** "Sort by most recent interaction" needs a value that lives in the
interactions table, which is forty times larger than contacts (10M vs 250k rows).

**Options.**
1. `JOIN` + `GROUP BY` + `MAX(occurred_at)` at query time. Always correct; reads a large
   part of 10 million rows to return 25.
2. A correlated subquery per row. Same problem, harder to see in a plan.
3. A denormalised, indexed `contacts.last_interaction_at`, maintained on write.
4. A separate summary table. Same idea as 3 with an extra join.

**Choice.** Option 3. `InteractionRecorder` updates the column **in the same transaction**
as the interaction insert, with a conditional update that only ever moves it forward:

```sql
UPDATE contacts SET last_interaction_at = :occurred_at
 WHERE id = :id AND (last_interaction_at IS NULL OR last_interaction_at < :occurred_at)
```

**Why.**
- The most expensive query in the application becomes an index range scan over
  `contacts` alone; the list never touches `interactions`. ARCHITECTURE 3 shows the
  measured difference at 250k contacts / 2M interactions (0.20 ms vs 1.5 s or more).
- Same transaction, not a queue, because an agent who logs a call and then sees the list
  in the old order will (rightly) report a bug.
- The conditional form makes it correct for **back-dated** interactions (they cannot move
  the value backwards) and for **concurrent** inserts (two transactions cannot race the
  column to the older value), without reading the row first.
- It deliberately does **not** bump the contact's `version` (DECISION 4): logging a call is
  not an edit of the contact, and must never cause an edit conflict for someone with the
  form open.

**Trade-offs.** It is duplicated state, so it can drift if anything writes interactions
outside the API (a bulk import, a manual fix). For that there is
`contacts:reconcile-last-interaction`, which recomputes the column in small id-range
batches as queued jobs (DECISION 6), scheduled nightly for recently active contacts and
runnable on demand for a full backfill. Interactions are append-only in this application,
which is what keeps the write path this simple; if deletion were ever allowed, delete
would need its own recompute path.

---

## 3. Interaction creation: idempotency keys enforced by a unique index

**Problem.** An accidental HTTP retry (double click, a proxy or client retrying after a
timeout) must not create a duplicate interaction.

**Options.**
1. Do nothing. Agents see the same call twice and stop trusting the timeline.
2. Server-side dedup on content (same contact, type and note within N seconds). Guesses at
   intent, and wrongly blocks a genuine second "No answer" call.
3. Disable the button while saving. Necessary, and does nothing about network retries.
4. A client-generated `Idempotency-Key`, stored on the row, unique per contact.

**Choice.** Option 4, plus option 3 as a UX nicety.
- The client sends `Idempotency-Key: <uuid v4>` (the same header convention Stripe and the
  IETF draft use). It is required; a missing or malformed key is a normal 422.
- `interactions` has `UNIQUE (contact_id, idempotency_key)`.
- First request: **201**. A replay of the same key: **200** with the original interaction
  and `Idempotent-Replayed: true`. From the caller's point of view the thing it asked for
  is true, so a retry is a success, not an error.
- The same key with a **different** body is a client bug, not a retry: **422**
  `idempotency_key_reused`, and nothing is written.
- The frontend creates one key per *draft*: reused on every retry of that draft,
  replaced when the agent edits it, cleared after success (`AddInteractionForm.tsx`).

**Why.** Only the client knows whether it is retrying or deliberately logging a second
identical call; the key carries that knowledge. The guarantee lives in the database, not
in application code: if two copies of a request race past the "already exists?" check,
the unique index lets exactly one commit, and the loser catches
`UniqueConstraintViolationException` and returns the winner. No lock, no Redis.

**Trade-offs.** Clients must generate and hold a key per submission (real frontend work,
and tested). The key is stored forever on the row (a 36-character UUID plus an index entry); at
10M rows that is acceptable, and an expiry policy could null old keys later. Keys are
scoped per contact, which is enough for retry safety and keeps the unique index narrow.

---

## 4. Concurrent editing: optimistic locking with a version column

**Problem.** Two agents (or a team lead and an agent) open the same contact and both save.
The second save must not silently erase the first.

**Options.**
1. Last write wins. Simplest; silently loses work, which is what the brief rules out.
2. Pessimistic locking (lock on open). Correct, but an agent who opens a contact and goes
   to lunch blocks everyone, so it needs lock expiry, heartbeats and an override.
3. Optimistic locking: the client sends back the version it loaded; the update applies
   only if it still matches.
4. Field-level merge. Resolves more cases automatically, much harder to reason about,
   test and explain to an agent.

**Choice.** Option 3 with an integer `version` column (`ContactUpdater.php`). The check and
the write are **one statement**:

```sql
UPDATE contacts SET ..., version = version + 1 WHERE id = :id AND version = :loaded_version
```

Zero affected rows means someone else saved first: the API returns **409**
`edit_conflict` with the record **as it is now**. The UI then shows the agent, field by
field, what the other person changed and offers two explicit choices: load theirs, or keep
mine and save again (which sends the new version, so the overwrite is a conscious one).

**Why.** Conflicts are rare (agents mostly work their own contacts), so the common path
costs nothing: no lock, no extra read, no Redis. Doing the check inside the `UPDATE` means
there is no read-then-write window. An integer rather than `updated_at` because two saves
in the same second share a timestamp and would slip through.

**Trade-offs.**
- The losing agent redoes or re-confirms their edit. That is the price of never losing a
  write silently, and the diff view keeps it cheap.
- Edits to *different* fields still conflict (field merge would avoid that). Accepted for
  simplicity at this scale.
- `version` is required on `PATCH`; an update without it could not be checked.
- Reassignment goes through the same versioned update, so an agent's stale form conflicts
  after a reassignment. Logging an interaction does not bump the version (DECISION 2).

---

## 5. Authorization: policies plus a query scope

**Problem.** Agents see and change only their own contacts; team leads see everything and
can reassign and archive. The brief requires this to be enforced by the backend.

**Options.**
1. Role checks inside controllers. Scattered, and easy to forget on the next endpoint.
2. Route middleware per role. Covers whole routes but cannot say "this agent, this
   record".
3. Laravel Policies for "may this user do X to *this* record", plus a query scope for
   "which records may this user see at all".

**Choice.** Option 3.
- `ContactPolicy` decides every record-level action (view, update, add interaction,
  assign, archive, restore, view archived).
- `Contact::visibleTo($user)` scopes **every** list and count query. An agent's
  `agent_id=<someone else>` filter is ANDed with their own scope, so it returns nothing
  rather than widening access.
- A contact an agent may not see is answered with **404, not 403**
  (`Response::denyAsNotFound()`), so ids cannot be probed to learn which contacts exist.
  Team-lead-only actions on the agent's *own* contact are a 403 with a reason.

**Why.** The two halves answer different questions and both are needed: a policy per row
on a list would be slow and would break pagination and counts, and a scope alone cannot
protect `GET /contacts/{id}`. The UI hides team-lead controls from agents, but every
authorization test in `AuthorizationTest.php` calls the API directly, the way a user
with dev tools open could.

**Trade-offs.** Two mechanisms to keep consistent (they share `isTeamLead()` and are
tested together). Archived contacts use explicit `withTrashed()` route bindings; the
policy, not the route, decides who may see them. With a third role this should become a
permission model instead of two branches.

---

## 6. Redis: what it is used for, and what happens without it

**Problem.** Use Redis for something meaningful, and do not make it a single point of
failure for an app whose source of truth is MySQL.

**Options considered and rejected.**
- **A read-through cache of contacts.** Contacts are written by the people reading them;
  caching rows means an agent saves and then sees the old value. Rejected.
- **Sessions in Redis.** Faster, but a Redis outage would log every agent out. Sessions
  stay in MySQL.
- **Distributed locks** for idempotency or editing. Not needed: both guarantees live in
  MySQL (unique index, conditional `UPDATE`), which is the stronger place for them.

**Choice: three uses, each removing real work.**

| Use | What | Why this one | Expiry / invalidation |
|---|---|---|---|
| **Cache** | Agent directory (assignment dropdown and agent filter) | Read on nearly every team-lead page, changes only when staff change | 10 min TTL **and** explicit invalidation from `User` model `saved`/`deleted` events |
| **Cache** | Per-status counts for the filter badges | A `GROUP BY` per filter change; tolerates being slightly stale | 30 s TTL, no explicit invalidation (by design: the write path should not know about every badge). Key includes the user's scope, so an agent never sees a lead's counts |
| **Rate limiting** | Login (5/min per email+IP) and API (240/min per user) | Brute-force protection and a stop for runaway retry loops | Fixed windows, expire on their own |
| **Queue** | `contacts:reconcile-last-interaction` batches | A full backfill over millions of rows must not run inside a request or one long transaction | Jobs retried 3 times with backoff |

**What happens when Redis is unavailable.** Laravel's `failover` cache driver is
configured so nothing user-facing depends on Redis:

- `CACHE_STORE=redis_or_compute`: Redis, then a per-request array store. Cached reads
  simply recompute from MySQL. Pages are a little slower and correct. Each failover logs
  `cache.failed_over` with the request id, so the degradation is visible.
- `CACHE_LIMITER_STORE=redis_or_database`: rate limiting fails over to MySQL, so login
  throttling is never silently switched off.
- The Redis cache connection uses a 0.5 s timeout and no retries, so a dead Redis costs
  one fast failure, not seconds per request.
- Queued reconciliation cannot be dispatched; the command says so and offers `--sync`.
  The normal write path does not use the queue, so agents are unaffected.

This is tested (`RedisFailureTest` points the cache at a port with nothing listening) and
was verified on the Docker stack by stopping the Redis container: list, stats and agent
directory kept returning 200 in about 50 ms.

**Trade-offs.** A missed invalidation while Redis is down is bounded by the TTL, not
guaranteed. The 30 s badge cache can briefly disagree with the list beneath it; I judged
that acceptable and would revisit it if agents found it confusing.

---

## 7. Authentication: Sanctum SPA cookies, not tokens

**Problem.** Authenticate a first-party React SPA against the Laravel API.

**Options.**
1. Sanctum API tokens in `localStorage`, sent as a Bearer header. Simple, and any XSS
   bug can read the token and use it from anywhere until it is revoked.
2. JWTs. The same storage problem, plus revocation is hard.
3. **Sanctum SPA authentication:** a normal Laravel session in an HttpOnly cookie, with
   CSRF protection.

**Choice.** Option 3. The SPA calls `/sanctum/csrf-cookie`, then `/api/auth/login`; the
session id is never readable by JavaScript. The session is regenerated on login (session
fixation) and invalidated on logout. Login errors are identical for unknown email and
wrong password (no account enumeration) and throttled.

**Why.** It is the mechanism Laravel recommends for a first-party SPA, and it removes a
whole class of token-theft risk for an internal tool. Vite (in development) and nginx
proxy `/api` so the browser sees a single origin: no CORS, no third-party cookies.

**Trade-offs.** It requires the SPA and API to share a site, and the stateful domains
must be configured (`SANCTUM_STATEFUL_DOMAINS`); a misconfiguration shows up as 401/419,
which the README calls out. A mobile app or third-party integration would need tokens,
which Sanctum also supports, as a separate guard. The frontend refreshes the CSRF cookie
and retries once on a 419, and treats any 401 as "session over".

---

## 8. Frontend state: RTK Query for server state, slices for UI state

**Problem.** Structure Redux for a data-heavy CRUD app without hand-writing loading flags,
error flags and cache invalidation for every endpoint.

**Options.**
1. Classic slices + thunks for everything. Very explicit, and most of it is boilerplate
   that tends to drift (a forgotten `isLoading = false` in one branch).
2. React Query + Redux for the rest. Two state libraries.
3. **Redux Toolkit with RTK Query** for server data, plus small slices for client state.

**Choice.** Option 3.
- **Server state** (contacts, interactions, agents, counts) lives only in the RTK Query
  cache, with tag-based invalidation: creating an interaction invalidates that contact,
  its timeline and the list, so the list re-sorts without any manual refetch. A
  successful update writes the server's response (with the new `version`) straight into
  the detail cache. A 409 on reassignment refetches the contact.
- **Client state** has two slices: `auth` (who is signed in, mirrored from the server)
  and `contactFilters` (search, filters, sort and the keyset cursor stack, so returning
  from a contact restores the same list).
- **Errors** are normalised once (`api/errors.ts`) into one `AppError` shape and rendered
  by one `ErrorBanner`; components never inspect raw fetch errors. Network failures,
  4xx with field errors, 404s and 5xx with a request id each render appropriately.
- `makeStore()` is a factory, so every test gets a clean store; tests use the real store
  and real components with MSW mocking only the network.

**Why.** It removes the boilerplate where bugs hide, without hiding the architecture:
the slices that remain are the ones that hold genuinely client-side decisions.

**Trade-offs.** RTK Query's cache rules (tags, `onQueryStarted`) are another concept to
learn. Two edge cases needed deliberate handling: the interaction timeline uses one cached
query per keyset page and resets to page one after a new interaction (otherwise an
expanded timeline could skip a row at a page boundary), and logout resets the whole API
cache so the next person at the desk never sees the previous agent's data.
