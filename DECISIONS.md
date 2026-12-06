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

**At a glance**

| # | Problem | Choice | Main cost |
|---|---|---|---|
| 1 | Paging a 250k-row list | Keyset cursor over `(sort column, id)` | Next/Previous only; pages follow the live order |
| 2 | Sorting by last interaction over 10M rows | Indexed `last_interaction_at`, kept current on write | One extra row update per interaction |
| 3 | An HTTP retry must not log twice | Client `Idempotency-Key`, unique per contact in MySQL | Clients keep a key per draft; keys are stored |
| 4 | Two editors, no silent overwrite | Version check under a short row lock, 409 with the current record | Same-field edits need a person to choose |
| 5 | Agents only touch their own customers | Policies, a query scope, re-check on the locked row | Every write re-reads the row it locks |
| 6 | A meaningful use of Redis | Cache and API rate limits, failing over to MySQL | Counters reset if Redis fails over |
| 7 | SPA authentication | Sanctum session cookie (HttpOnly) with CSRF | Same-site deployment; CSRF handling |
| 8 | Frontend state | RTK Query for server data, slices for UI state | Cache invalidation is declared by tags |

---

## 1. Pagination: keyset, not offset

**Problem.** The contacts list filters, sorts and paginates on the server over a table
expected to reach 250,000 rows.

**Options.**
1. `LIMIT`/`OFFSET` (Laravel's `paginate()`): numbered pages, simple, and every page after
   the first makes MySQL read and discard all earlier rows. It also adds a `COUNT(*)`.
2. Keyset ("seek") pagination: continue after the sort value and id of the last row seen.
   The list offers four sorts, each with its own seek column: `created_at`,
   `last_interaction_at`, `status_rank` (workflow order) and `name`.
3. Laravel's `cursorPaginate()`: keyset underneath, but it does not handle a nullable sort
   column, and "most recent interaction" is nullable (never-contacted contacts).

**Choice.** Keyset pagination with an opaque cursor (`app/Support/KeysetPaginator.php`,
`KeysetCursor.php`). The list fetches `per_page + 1` rows to know whether a next page
exists, so there is no `COUNT(*)` on the list request.

**Why.**
- For the list query shapes this application issues, each page is an index range scan
  that starts at the cursor, so its cost does not grow with depth. Measured at depth
  200,000: 0.49 ms keyset vs 394 ms `OFFSET` (`benchmarks/`, ARCHITECTURE 4). It depends on the
  `(…, sort column, id)` indexes; a query MySQL cannot serve from those (an archived-only
  list, for example) falls back to a sort, which is acceptable because that set is small.
- NULL handling is explicit. MySQL orders `NULL` as the smallest value; the seek
  predicates follow exactly that rule in both directions.
- The cursor records the sort it was issued for and is validated on the way in, by sort:
  a real `Y-m-d H:i:s` datetime for the two date sorts, a rank of 1 to 4 for status, a
  name of at most 255 characters with no NUL byte for name; the id must be a positive
  integer. Reusing a cursor under a different sort is a 422, not silently skipped or
  repeated rows. Names are encoded as UTF-8, so a 255-letter Hebrew name still fits the
  1,500-character cursor limit.

**Trade-offs.**
- **Pages follow the live order; they are not a snapshot.** If a contact's sort key
  changes between page requests, it can be skipped (it moved above the cursor) or shown
  again (it moved past the cursor, as in "least recently contacted first" when that
  contact gets a new interaction). Both cases are pinned by tests
  (`test_descending_pages_skip_a_row_that_moved_above_the_cursor`,
  `test_ascending_pages_can_show_a_row_again_when_it_moves_past_the_cursor`). The UI's
  Refresh button refetches from the top, and logging an interaction returns the list to
  page one. Snapshot pagination would need a point-in-time read view held across
  requests; not worth it for a working queue.
- Previous/Next instead of numbered pages; no total page count (per-status totals come
  from the cached stats endpoint).

**Tests.** `test_keyset_pagination_visits_every_row_exactly_once` walks every page for
all four sorts and both directions over ties and the NULL block; forged cursor values are
422 per sort; `KeysetCursorTest` covers
malformed and mismatched cursors.

---

## 2. Sorting by most recent interaction: a denormalised column

**Problem.** "Sort by most recent interaction" needs a value that lives in a table forty
times larger than contacts.

**Options.**
1. `JOIN` + `GROUP BY` + `MAX(occurred_at)` at query time. Always correct; reads all
   2,005,995 interaction rows to return 26 (measured: 12.4 s; 1.5 s with other plans).
2. A correlated subquery per row (`SELECT MAX(occurred_at) … WHERE contact_id = c.id`):
   with the `(contact_id, occurred_at)` index each lookup is cheap, but sorting by it still
   needs the value for every candidate contact before the first 26 can be chosen, so it
   grows with the number of contacts. Not measured here; I would expect it between
   options 1 and 3.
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
- The list never touches `interactions`: 0.36 ms for the first page at 250k contacts,
  against 12.4 s for the aggregate (`benchmarks/results`).
- Same transaction, not a queue: an agent who logs a call and then sees the old order
  would rightly report a bug.
- "Only move forward" makes back-dated interactions correct without reading the row.
- **Lock order matters.** Without the `FOR UPDATE` first, the `INSERT`'s foreign-key
  check takes a shared lock on the contact and the `UPDATE` then needs an exclusive one,
  so two concurrent inserts for one contact deadlock. Measured with 8 processes × 150
  inserts on one contact (`benchmarks/concurrency.php`): without the lock InnoDB counted
  **2,034 deadlocks** and **503 of 1,200 saves failed** even after 3 retries; with it,
  **0 deadlocks and 0 failures**. Taking the exclusive lock first makes writers to the same
  contact queue for milliseconds; writers to different contacts do not wait on each other's
  row locks (they still share indexes, I/O and connections).
- It does not bump the contact's `version` (DECISION 4): logging a call is not an edit.

**Trade-offs.** Duplicated state can drift if something writes interactions outside the
API (a bulk import, a manual fix). `php artisan contacts:reconcile-last-interaction`
recomputes it for explicit id batches (500 by default) on the queue, or inline with
`--sync`. It is run on demand, not scheduled: the API path is already transactional, so a
schedule would only re-check correct data. Interactions are append-only; if deletion were
ever allowed, delete would need its own recompute. Each interaction now also updates three
`contacts` index entries that contain `last_interaction_at`, a cost that is negligible at
30 requests per second.

**Tests.** `ConcurrencyTest` runs six OS processes with a synchronized start time (not a
strict barrier: a very slow process could start late), each with its own
MySQL connection, on committed data. It checks what the application saw (no errors) and
what InnoDB did (its `lock_deadlocks` counter does not move: Laravel retries deadlocked
transactions, so "no errors" alone would not prove "no deadlocks"), and that the column
equals `MAX(occurred_at)` afterwards. With the lock removed it fails (InnoDB: 305
deadlocks). Another case runs the reconciliation job in parallel with writers on the same
contact. Also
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
  The lock is sticky: a later attempt that is rejected (a 429, an expired CSRF token)
  proves nothing about the first one, so only a confirmed save or an explicit discard
  releases it. The draft lives in the Redux store per user and contact, so it survives
  the form unmounting; it is deliberately not written to browser storage, so a full page
  reload loses it.
- A retry is recognised only by its key. Two separate interactions with identical notes
  and different keys are both kept (no content-based deduplication), and a new submission
  the agent makes by hand gets a new key: it is a new interaction, not a retry.

**Why.** Only the client knows whether it is retrying; the key carries that. The lookup
happens **inside** the interaction transaction, after the contact row is locked and the
author re-authorized against it (DECISION 2). So copies of one request queue on the
contact lock and the second finds the first's row, and a replay gets exactly the same
permission check as a first attempt: an agent who has lost the contact gets a 404 for a
retry too, never the stored interaction. The unique index stays as the final guarantee.
No application-level or Redis lock is needed.

**Trade-offs.** Clients must hold a key per draft. The key and fingerprint are stored
forever (36 + 64 characters per row); an expiry policy could clear them later. Keys are
scoped per contact.

**Tests.** `ConcurrencyTest`: six processes send the same key at once, exactly one
interaction exists and every process gets the same id back. `InteractionTest` covers
replay, mismatched fingerprints, another user's key, missing keys, and a replay after the
agent lost the contact (refused). The frontend test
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
"Use theirs" loads theirs and drops the agent's edits; it is never chosen automatically, and
a save is never silently retried with the newer version.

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
- Saves to the same contact queue on its row lock for the milliseconds of the transaction;
  saves to different contacts do not wait for each other.

**Tests.** `ContactWriteTest`: stale version → 409 with the current record; reassignment
and archive bump the version; an edit racing an archive is refused; an agent who lost the
contact gets 404, not the record. `ConcurrencyTest`: six OS processes save edits based on
the same version at the same moment; exactly one succeeds and five get a 409. Why the row
lock matters: with `lockForUpdate()` removed, all six "succeeded" in 2 of 3 runs, because a
version check followed by a plain UPDATE is a check-then-act race. Frontend: a mock server
that applies real PATCH bodies proves the other agent's company change survives "Keep mine";
a second test shows a same-field conflict waits for an explicit choice with the draft kept,
and that a save which is stale again after "Keep mine" conflicts again instead of
overwriting.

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
   exists. Then every write, and every idempotent replay, re-checks on the locked row
   (DECISIONS 2, 3 and 4), closing the window between the request's check and the write
   (a reassignment or archive in between).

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
| Rate limiting | API: 240/min per user (Redis, MySQL failover). Login is **not** here: it has its own MySQL store (below) | Fixed windows |
| Queue | `contacts:reconcile-last-interaction` batches | 3 tries with backoff |

**When Redis is unavailable** (Laravel's `failover` cache driver):
- `CACHE_STORE=redis_or_compute`: Redis, else a per-request array store. Cached reads are
  recomputed from MySQL: slower, correct. Every failover logs `cache.failed_over`.
- The Redis cache connection has a **0.5 s timeout and no retries** (`config/database.php`,
  `redis.cache`). That bounds one call, not a request: a request makes several Redis calls
  (rate limiter read and write, cached reads), and with Redis hung a whole authenticated
  request measured **3.5 s**. So the failover stores have a **circuit breaker**
  (`App\Cache\CircuitBreakingFailoverStore`, driver `failover_breaker`): after a failure,
  every failover store in the PHP process skips Redis for 10 s, then tries it once again.
  Under PHP-FPM that process state lasts one request, so in practice each request pays at
  most one Redis timeout and then goes straight to MySQL or the array store; the 10 s window
  matters only in long-lived processes (queue workers). Measured with Redis hung: **about
  0.5 s per request** instead of 3.5 s. That is a measured result for this request, not a
  latency guarantee (connect and read timeouts are separate). Tested with a refused
  connection, a server that accepts but never answers, and Redis coming back.
- **API throttling** (`CACHE_LIMITER_STORE=redis_or_database`) fails over to MySQL, so it
  stays **enforced** (tested). It is not continuous: counts held in Redis are not carried
  over, and while Redis is flapping one counter can be split across the two stores. For a
  240/min limit on authenticated users that is acceptable, versus a MySQL write on every
  API request.
- **Login throttling** guards passwords, so it does not use Redis at all: `ThrottleLogin`
  keeps its counters in **MySQL only** (`CACHE_LOGIN_LIMITER_STORE=database`), so a Redis
  outage cannot reset or split them. Limits: 5/min per email+IP (a person mistyping),
  20/min per email from any address (rotating IPs), 50/min per IP across all emails
  (password spraying). Login requests are rare, so the MySQL write costs nothing.
  It is not a strict cap under concurrency: Laravel's throttle middleware checks the
  counter, then increments it, so simultaneous requests can slip a few attempts past the
  limit. For an internal tool that small overshoot is accepted; a strict cap would admit
  requests on the result of an atomic increment.
- Queue dispatch fails while Redis is down; the reconcile command says so and `--sync`
  runs it inline. The interactive path never uses the queue.
- Measured on the Docker stack with the Redis container stopped (connection refused, so
  each call fails immediately): list, stats and agent directory returned 200 in about 50 ms.

**Trade-offs.** A missed invalidation during an outage is bounded by the TTL. Badge counts
can be up to 30 s stale server-side, plus however long the page has been open (the
frontend refetches on window focus and reconnect, not on a timer).

**Tests.** `RedisFailureTest`: real Redis caching and invalidation, refused connection,
unresponsive server (a whole authenticated request with limiter and cache stays under
1.5 s), the breaker reopening to Redis when it recovers, API throttling enforced through
failover, and login throttling unaffected by Redis. Tests use their own Redis
databases and key prefix, so they never read or overwrite a running app's cache.

---

## 7. Authentication: Sanctum SPA cookies, not tokens

**Problem.** Authenticate a first-party React SPA against the Laravel API.

**Options.** Sanctum tokens in `localStorage` (any XSS can steal and reuse them); JWTs
(the usual SPA setup keeps them where JavaScript can read them, the same risk; kept in an
HttpOnly cookie they work, but then revocation needs a server-side list anyway); Sanctum's SPA mode: a normal Laravel session in
an HttpOnly cookie, with CSRF protection.

**Choice.** SPA mode. `/sanctum/csrf-cookie`, then `/api/auth/login`. The session is
regenerated on login and invalidated on logout. Unknown email and wrong password get the
same answer. Login is throttled per email+IP, per email and per IP, in MySQL (DECISION 6).

**Why.** It is Laravel's recommended mechanism for a first-party SPA and keeps credentials
out of JavaScript. Vite (development) and nginx proxy `/api`, so the browser sees one
origin: no CORS, no third-party cookies.

**Trade-offs.** SPA and API must share a site and `SANCTUM_STATEFUL_DOMAINS` must list the
frontend origin (otherwise 401/419). A mobile app or integration would need tokens as a
separate guard. nginx overwrites `X-Forwarded-For` with the real peer address, so a client
cannot pick its own IP and sidestep the per-IP throttle; behind a production load balancer
the trusted-proxy list must be set to that balancer only.

On the client: the CSRF refresh is checked (a failed refresh is an error, not a silent
success), shared between concurrent requests, and aborted after 10 s; a 419 refreshes and
retries once; a 401 ends the session; an unreachable `/auth/me` on first load is shown as
"could not check your session" with Retry, not as signed out. A failed focus or reconnect
revalidation keeps the current session; a failed check started by an identity change
(another tab, or a refused request below) does not, and offers Retry.

One rule ties the client together: **a request belongs to the identity it started for, and
its answer never leaves that identity's lifetime.** Each request captures, once, the user
the tab acts for and an identity epoch (`auth.epoch`, moved in the same reducer step as
every sign-in, sign-out, expiry, identity check and confirmed change of user or role).
Every request except "who am I" and sign-in sends that user as `X-Expected-User`; the
epoch is checked again after a CSRF refresh, so a 419 is never retried across a change.
If the shared session cookie now belongs to someone else, the server refuses the request
with 409 `session_user_changed` (before route-model binding, so nothing about the contact
leaks) and the tab re-checks who is signed in. An answer that arrives after the epoch
moved is dropped before it reaches the cache or can end a session; an `/auth/me` answer is
also checked against its request's epoch inside the reducer that would accept it; mutation
follow-ups check the epoch they started in. Dropping an answer does not undo what the
server did: an interaction's draft therefore stays "unconfirmed" on its key, and a dropped
sign-in or sign-out triggers a fresh identity check. A failed identity check keeps the
previous user (screens hidden) so unconfirmed drafts survive until the server answers. The
header is a safeguard against mixing identities by accident, not an access control.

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
  "unavailable" state), `contactFilters` (search, filters, sort and the keyset cursor
  stack) and `interactionDrafts` (unsent or unconfirmed notes, per user and contact).
- **Session boundaries**: a listener clears every cached response, the filters and the
  drafts whenever the signed-in identity (user id and role) changes, whatever caused it: expiry, logout, a
  login as someone else, or an `/auth/me` revalidation answering with another user. The
  `/auth/me` query stays subscribed, so it revalidates on window focus and reconnect, and
  a tab that logs in or out tells the others over a `BroadcastChannel`, because all tabs
  share one session cookie. An identity check moves the epoch, so an `/auth/me` answer to
  a request sent before it is dropped (RTK Query joins a running request even when asked
  to force a refetch, so the listener waits for it and sends a new one); a second check
  arriving during the first simply moves the epoch again. `resetApiState` also aborts
  requests in flight. A logout the server did not confirm is reported, not faked.
- **Access revocation**: a 404 for a contact (from a read or any write) marks it as no
  longer visible to this user (`contactAccessSlice`). The page then hides the record, its
  history and the draft form at once, without waiting for a refetch (which could fail for
  unrelated reasons). It comes back only through a load started after the 404 ARRIVED (RTK
  Query numbers every request it starts; the boundary is the newest number at that
  moment): the contact itself, or a list that returns it again (reassigned back). A load
  already running when the 404 arrived, or a mutation's cache write (a plain cache entry,
  not a simulated request), cannot bring it back. The contacts list skips revoked rows,
  including cached pages. A 403 is
  "visible, but you may not do that", so it only triggers a refetch. Timeline reads are
  scoped to the user's visible contacts inside the same query on the server.
- **Mutation responses and the cache**: a 409 writes the record as it is now into the cache,
  and a mutation response carrying an older `version` does not replace a newer cached one
  (an edit and a reassignment can answer out of order). This covers mutation responses
  only; ordinary refetches replace the cache as usual, and `last_interaction_at` changes
  without a version bump.
- **Errors** are normalised once (`api/errors.ts`) and rendered by one `ErrorBanner`. A 401
  ends the session and a 404 hides the record and history; a success status with an
  unreadable body counts as "may have been saved" (the interaction form keeps its key); any other failure of a background refresh keeps
  the last loaded data on screen with a warning, so forms and drafts are not torn down.

**Why.** It removes the boilerplate where bugs hide; the slices that remain hold genuinely
client-side decisions.

**Trade-offs.** RTK Query's tag and cache rules are a concept to learn. The interaction
timeline uses one cached query per keyset page. Pages refetch independently (focus,
invalidation), so when a refreshed page's `next_cursor` no longer matches the page after
it, the later pages are dropped and rebuilt from the new cursor instead of leaving a
silent gap; after a locally created interaction the timeline returns to page one.

**Tests (38 in total).** Retry with the same key after a committed-but-lost save; still locked
after a following 429; a draft surviving its form unmounting, including while its save is
still in flight; a late answer after logout not recreating a draft; protected screens
hidden while another tab's identity change is verified; a role change clearing cached
data; a 404 followed by a failed refetch not bringing the record back; a new key after a definite
rejection; the 409 flow end to end against a mock that applies real PATCH bodies; a save
answered 404 removing the record from the page; a transient refresh failure keeping it;
404 without a pointless retry; session expiry and an identity switch via `/auth/me`
clearing cached data and drafts; a failed revalidation not signing out; a hung CSRF
refresh aborted; an older version never overwriting a newer one; Refresh really
refetching page one; timeline pages rebuilt after the boundary moves; a failed logout not
pretending; the cursor stack resetting on filter changes. Each of the new ones was checked
to fail against the previous code.
