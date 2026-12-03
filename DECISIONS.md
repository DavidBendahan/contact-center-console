# DECISIONS

Eight engineering decisions: the problem, the options weighed, the choice, why, and what
it costs. Each names the code that implements it and the test that holds it in place.

1. [Pagination: keyset, not offset](#1-pagination-keyset-not-offset)
2. [Sorting by most recent interaction: a denormalised column](#2-sorting-by-most-recent-interaction-a-denormalised-column)
3. [Interaction creation: idempotency keys enforced by the database](#3-interaction-creation-idempotency-keys-enforced-by-the-database)
4. [Concurrent editing: optimistic locking, saved under a short row lock](#4-concurrent-editing-optimistic-locking-saved-under-a-short-row-lock)
5. [Authorization: policies, a query scope, and re-checks on the locked row](#5-authorization-policies-a-query-scope-and-re-checks-on-the-locked-row)
6. [Redis: what it is used for, and what happens without it](#6-redis-what-it-is-used-for-and-what-happens-without-it)
7. [Authentication: Sanctum SPA cookies, not tokens](#7-authentication-sanctum-spa-cookies-not-tokens)
8. [Frontend state: RTK Query for server state, slices for UI state](#8-frontend-state-rtk-query-for-server-state-slices-for-ui-state)

---

## 1. Pagination: keyset, not offset

**Problem.** The contacts list filters, sorts and paginates on the server over a table
expected to reach 250,000 rows.

**Options.**
1. `LIMIT`/`OFFSET` (Laravel's `paginate()`): numbered pages, simple, and every page after
   the first makes MySQL read and discard all earlier rows. It also adds a `COUNT(*)`.
2. Keyset ("seek") pagination: continue after the sort value and id of the last row seen.
3. Laravel's `cursorPaginate()`: keyset underneath, but it does not handle a nullable sort
   column, and "most recent interaction" is nullable (never-contacted contacts).

**Choice.** Keyset pagination with an opaque cursor (`app/Support/KeysetPaginator.php`,
`KeysetCursor.php`). The list fetches `per_page + 1` rows to know whether a next page
exists, so there is no `COUNT(*)` on the list request.

**Why.**
- For the list query shapes this application issues, each page is an index range scan
  that starts at the cursor, so its cost does not grow with depth. Measured at depth
  200,000: 0.19 ms keyset vs 295–400 ms `OFFSET` (ARCHITECTURE 4). It depends on the
  `(…, sort column, id)` indexes; a query MySQL cannot serve from those (an archived-only
  list, for example) falls back to a sort, which is acceptable because that set is small.
- NULL handling is explicit. MySQL orders `NULL` as the smallest value; the seek
  predicates follow exactly that rule in both directions.
- The cursor records the sort it was issued for and is validated on the way in (the value
  must be a real `Y-m-d H:i:s` datetime, the id a positive integer). Reusing it under a
  different sort is a 422, not silently skipped or repeated rows.

**Trade-offs.**
- **Pages follow the live order; they are not a snapshot.** If a contact on page two gets
  a new interaction while page one is on screen, it moves above the cursor and is not
  shown on page two. No row is ever shown twice. The UI has a Refresh button that restarts
  from the top, and logging an interaction returns the list to page one. A test pins this
  behaviour (`test_pages_follow_the_live_order_without_ever_repeating_a_row`). Snapshot
  pagination would need a point-in-time read view held across requests; not worth it for
  a working queue.
- Previous/Next instead of numbered pages; no total page count (per-status totals come
  from the cached stats endpoint).

**Tests.** `test_keyset_pagination_visits_every_row_exactly_once` walks every page for
both sorts and both directions over ties and the NULL block; `KeysetCursorTest` covers
malformed and mismatched cursors.

---

## 2. Sorting by most recent interaction: a denormalised column

**Problem.** "Sort by most recent interaction" needs a value that lives in a table forty
times larger than contacts.

**Options.**
1. `JOIN` + `GROUP BY` + `MAX(occurred_at)` at query time. Always correct; reads all
   2,005,995 interaction rows to return 26 (measured: 1.5 s to 12 s depending on plan).
2. A correlated subquery per row: the same work, harder to see.
3. A denormalised, indexed `contacts.last_interaction_at`, maintained on write.
4. A separate summary table: option 3 plus a join.

**Choice.** Option 3, maintained **inside the interaction-insert transaction** by
`InteractionRecorder`:

```
BEGIN
  SELECT … FROM contacts WHERE id = ? FOR UPDATE      -- lock the contact first
  (re-authorize against that row)
  INSERT INTO interactions …
  UPDATE contacts SET last_interaction_at = :t
   WHERE id = ? AND (last_interaction_at IS NULL OR last_interaction_at < :t)
COMMIT
```

**Why.**
- The list never touches `interactions`: 0.20 ms for the first page at 250k contacts.
- Same transaction, not a queue: an agent who logs a call and then sees the old order
  would rightly report a bug.
- "Only move forward" makes back-dated interactions correct without reading the row.
- **Lock order matters.** Without the `FOR UPDATE` first, the `INSERT`'s foreign-key
  check takes a shared lock on the contact and the `UPDATE` then needs an exclusive one,
  so two concurrent inserts for one contact deadlock. Measured before the fix: 8 parallel
  writers, **859 deadlocks in 1,200 inserts**; after: **0 in 1,200**. Taking the exclusive
  lock first makes writers to the same contact queue for milliseconds; writers to different
  contacts never interact. The transaction also retries transient lock errors (3 attempts).
- It does not bump the contact's `version` (DECISION 4): logging a call is not an edit.

**Trade-offs.** Duplicated state can drift if something writes interactions outside the
API (a bulk import, a manual fix). `php artisan contacts:reconcile-last-interaction`
recomputes it for explicit id batches (500 by default) on the queue, or inline with
`--sync`. It is run on demand, not scheduled: the API path is already transactional, so a
schedule would only re-check correct data. Interactions are append-only; if deletion were
ever allowed, delete would need its own recompute. Each interaction now also updates three
`contacts` index entries that contain `last_interaction_at`, a cost that is negligible at
30 requests per second.

**Tests.** `ConcurrencyTest` runs six OS processes, each with its own MySQL connection, on
committed data: zero deadlocks, and the column equals `MAX(occurred_at)` afterwards. With
the lock removed, the same test fails with 104 deadlocks. Also
`test_a_backdated_interaction_does_not_move_last_interaction_at_backwards` and
`ReconcileLastInteractionTest`.

---

## 3. Interaction creation: idempotency keys enforced by the database

**Problem.** An accidental HTTP retry (double click, a client or proxy retrying after a
timeout) must not create a second interaction.

**Options.**
1. Do nothing: duplicates erode trust in the timeline.
2. Content-based dedup ("same note within N seconds"): guesses, and wrongly blocks a
   genuine second "No answer" call.
3. Disable the button while saving: necessary, and does nothing about network retries.
4. A client-generated `Idempotency-Key` stored on the row, unique per contact.

**Choice.** Option 4, plus option 3 in the UI.
- `Idempotency-Key: <uuid>` header, required (missing or malformed is a normal 422).
- `UNIQUE (contact_id, idempotency_key)` on `interactions`.
- The row also stores a `request_fingerprint`: SHA-256 of author, type, note and timestamp
  (an omitted timestamp is its own value, "server time").
- First request: **201**. A retry with the same key **and the same fingerprint**: **200**
  with the original interaction and `Idempotent-Replayed: true`. The same key with any
  other request (different body, a dropped or added timestamp, another user): **422**
  `idempotency_key_reused`, nothing written.
- The frontend creates one key per draft, reuses it on every retry, and **locks the draft
  after an unconfirmed failure** (network error, timeout, 5xx), offering Retry (safe) or
  Discard. Editing it would be a new request with a new key and could log the call twice.

**Why.** Only the client knows whether it is retrying; the key carries that. The guarantee
lives in the database: if copies of a request race past the "already exists?" check, the
unique index lets exactly one commit and the others return it. No application-level or
Redis lock is needed (InnoDB's own row and index locks do the work).

**Trade-offs.** Clients must hold a key per draft. The key and fingerprint are stored
forever (36 + 64 characters per row); an expiry policy could clear them later. Keys are
scoped per contact.

**Tests.** `ConcurrencyTest`: six processes send the same key at once, exactly one
interaction exists and every process gets the same id back. `InteractionTest` covers
replay, mismatched fingerprints, another user's key and missing keys. The frontend test
simulates a request that **commits but whose response is lost**, then a retry answered
with the original (200), and asserts one interaction.

---

## 4. Concurrent editing: optimistic locking, saved under a short row lock

**Problem.** Two people open the same contact and both save. The second save must not
silently erase the first.

**Options.**
1. Last write wins: silent data loss, ruled out by the brief.
2. Pessimistic locking while the form is open: an agent who opens a contact and goes to
   lunch blocks everyone; needs expiry, heartbeats, overrides.
3. Optimistic locking: the client sends back the `version` it loaded.
4. Automatic field-level merge: more automatic, much harder to reason about and explain.

**Choice.** Option 3, with two refinements.
- `ContactUpdater` does every contact write (edit, reassignment, archive, restore) in one
  short transaction: lock the row (`FOR UPDATE`), **re-authorize against that locked row**,
  compare `version`, write, bump `version`. The lock lasts milliseconds and only while
  saving; nothing is locked while someone looks at a form.
- **The client sends only the fields the agent changed** (diffed against the values the
  form opened with). Saving "status" never rewrites "company" with a stale copy.

A stale `version` is **409** `edit_conflict` with the record as it is now. The UI shows, per
field, what it was when the agent opened the form, what the other person saved, and what
the agent typed, marking fields both changed. "Keep mine" merges the agent's own edits on
top of the saved record, so the other person's untouched edits survive the second save.
"Discard mine" loads theirs.

**Why.** Conflicts are rare (agents mostly work their own contacts), so the common path
costs one version compare. An integer rather than `updated_at`, because two saves in the
same second share a timestamp.

**Version and access are separate questions.** A version is a concurrency token, not a
permission. If a contact is reassigned away from an agent, the agent's next save is
answered by authorization (404: it is no longer theirs), not by a 409 that would carry the
record's new contents to someone who may no longer see it.

**Trade-offs.**
- Edits to the *same* field still conflict and need a person to choose. Edits to different
  fields no longer clobber each other but still produce a 409 for the second writer, so
  they confirm with full information.
- `version` is required on edit and on reassignment. Archive and restore bump the version
  (so a stale form open elsewhere conflicts) but do not require one, because they
  overwrite no field anyone edited.

**Tests.** `ContactWriteTest`: stale version → 409 with the current record; reassignment
and archive bump the version; an edit racing an archive is refused; an agent who lost the
contact gets 404, not the record. Frontend: a mock server that applies real PATCH bodies
proves the other agent's company change survives "Keep mine".

---

## 5. Authorization: policies, a query scope, and re-checks on the locked row

**Problem.** Agents see and change only their own contacts; team leads see everything,
reassign and archive. Enforced by the backend, not only the UI.

**Options.** Role checks in controllers (scattered), route middleware (cannot express
"this agent, this record"), or Laravel Policies plus a query scope.

**Choice.** Three layers that answer different questions.
1. **`Contact::visibleTo($user)`** scopes every list and count query. An agent's
   `agent_id=<someone else>` filter is ANDed with their own scope and returns nothing.
2. **`ContactPolicy`** decides record actions, and every action first asks "may this user
   see this contact at all?": if not, **404** (`denyAsNotFound()`), for every verb. Only on
   a contact the user can see does a forbidden action get a 403 with a reason.
3. **Authorization runs before validation** (Form Requests' `authorize()`), so a malformed
   body sent to someone else's contact is a 404, not a 422 that would confirm the id
   exists. Then the write itself re-checks on the locked row (DECISIONS 2 and 4), closing
   the window between the request's check and the write (a reassignment or archive in
   between).

**Why.** A policy per row cannot protect a list (slow, and pagination and counts would be
wrong); a scope alone cannot protect `GET /contacts/{id}`; a check at request time alone
can be outdated by the time the write happens.

**Trade-offs.** Three places to keep consistent (they share `isTeamLead()` and the same
policy methods, and are tested together). A third role should become a permission model.

**Tests.** `AuthorizationTest`, including `test_ids_cannot_be_probed_through_any_endpoint`
(PATCH, PUT, DELETE, restore and POST, each with malformed bodies, against an existing
foreign contact and a missing one: identical 404s), plus the race tests above.

---

## 6. Redis: what it is used for, and what happens without it

**Problem.** Use Redis where it removes real work, without making it a single point of
failure for an application whose source of truth is MySQL.

**Rejected uses.** Caching contact rows (agents would save and then see the old value);
sessions in Redis (an outage would sign everyone out, so sessions stay in MySQL); locks
for idempotency or editing (MySQL already provides stronger guarantees).

**Choice.**

| Use | What | Expiry / invalidation |
|---|---|---|
| Cache | Agent directory (assignment dropdown, agent filter) | 10 min TTL, **and** invalidated from `User` `saved`/`deleted` events |
| Cache | Per-status counts for the filter badges, per scope + agent filter (not per search term: each distinct string would be its own uncacheable aggregation) | 30 s TTL, no explicit invalidation by design |
| Rate limiting | Login: 5/min per email+IP and 20/min per email from any IP. API: 240/min per user | Fixed windows |
| Queue | `contacts:reconcile-last-interaction` batches | 3 tries with backoff |

**When Redis is unavailable** (Laravel's `failover` cache driver):
- `CACHE_STORE=redis_or_compute`: Redis, else a per-request array store. Cached reads are
  recomputed from MySQL: slower, correct. Every failover logs `cache.failed_over`.
- The Redis cache connection has a **0.5 s timeout and no retries** (`config/database.php`,
  `redis.cache`). Tested against both a refused connection and a server that accepts but
  never answers: the request still completes in well under 3 s.
- `CACHE_LIMITER_STORE=redis_or_database`: rate limiting fails over to MySQL, so throttling
  stays **enforced** (tested). It is **not continuous**: counts held in Redis are not
  carried over, so at the moment of failover each key's window restarts in MySQL (an
  attacker could get up to one extra window of attempts, 5 per email+IP, 20 per email).
  For an internal tool I judged that acceptable versus doing a MySQL write on every API
  request for rate limiting alone.
- Queue dispatch fails while Redis is down; the reconcile command says so and `--sync`
  runs it inline. The interactive path never uses the queue.
- Measured on the Docker stack with the Redis container stopped: list, stats and agent
  directory returned 200 in about 50 ms.

**Trade-offs.** A missed invalidation during an outage is bounded by the TTL. Badge counts
can be up to 30 s stale server-side, plus however long the page has been open (the
frontend refetches on window focus and reconnect, not on a timer).

**Tests.** `RedisFailureTest`: real Redis caching and invalidation, refused connection,
unresponsive server, and throttling enforced through failover. Tests use their own Redis
databases and key prefix, so they never read or overwrite a running app's cache.

---

## 7. Authentication: Sanctum SPA cookies, not tokens

**Problem.** Authenticate a first-party React SPA against the Laravel API.

**Options.** Sanctum tokens in `localStorage` (any XSS can steal and reuse them); JWTs
(same storage problem, hard revocation); Sanctum's SPA mode: a normal Laravel session in
an HttpOnly cookie, with CSRF protection.

**Choice.** SPA mode. `/sanctum/csrf-cookie`, then `/api/auth/login`. The session is
regenerated on login and invalidated on logout. Unknown email and wrong password get the
same answer. Login is throttled per email+IP and per email.

**Why.** It is Laravel's recommended mechanism for a first-party SPA and keeps credentials
out of JavaScript. Vite (development) and nginx proxy `/api`, so the browser sees one
origin: no CORS, no third-party cookies.

**Trade-offs.** SPA and API must share a site and `SANCTUM_STATEFUL_DOMAINS` must list the
frontend origin (otherwise 401/419). A mobile app or integration would need tokens as a
separate guard. nginx overwrites `X-Forwarded-For` with the real peer address, so a client
cannot pick its own IP and sidestep the per-IP throttle; behind a production load balancer
the trusted-proxy list must be set to that balancer only.

On the client: the CSRF refresh is checked (a failed refresh is an error, not a silent
success) and shared between concurrent requests; a 419 refreshes and retries once; a 401
ends the session; an unreachable `/auth/me` is shown as "could not check your session"
with Retry, not as signed out.

---

## 8. Frontend state: RTK Query for server state, slices for UI state

**Problem.** Structure Redux for a data-heavy CRUD app without hand-written loading flags,
error flags and cache invalidation per endpoint.

**Options.** Slices and thunks for everything (explicit, mostly boilerplate that drifts);
React Query plus Redux (two state libraries); Redux Toolkit with RTK Query for server data
and small slices for client state.

**Choice.** The third.
- **Server state** lives only in the RTK Query cache, with tag invalidation (logging an
  interaction invalidates that contact, its timeline and the list). Argument-sensitive
  screens use `currentData`, so a previous contact's record is never shown or acted on
  while the next one loads, and the detail page is keyed by id so no form state carries
  across contacts. Data on screen is revalidated on window focus and reconnect.
- **Client state**: `auth` (who is signed in, mirrored from the server, including an
  "unavailable" state) and `contactFilters` (search, filters, sort and the keyset cursor
  stack).
- **Session boundaries**: a listener middleware clears every cached response and the
  filters whenever the identity changes (session expired, logout, login), so the next
  person at a shared desk never sees the previous agent's data, even briefly. A logout the
  server did not confirm is reported, not faked.
- **Errors** are normalised once (`api/errors.ts`) and rendered by one `ErrorBanner`. 401,
  403 and 404 on a timeline hide the cached history instead of continuing to show it.

**Why.** It removes the boilerplate where bugs hide; the slices that remain hold genuinely
client-side decisions.

**Trade-offs.** RTK Query's tag and cache rules are a concept to learn. The interaction
timeline uses one cached query per keyset page and resets to page one after a new
interaction, because cursors computed before an insert can skip a row at a page boundary.

**Tests.** Retry with the same key after a committed-but-lost save; a new key after a
definite rejection; the 409 flow end to end against a mock that applies real PATCH bodies;
404 without a pointless retry; session expiry clearing cached contacts; a failed logout
not pretending; the cursor stack resetting on filter changes.
