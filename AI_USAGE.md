# AI USAGE

## 1. Tools used

| Tool | Used for |
|---|---|
| **Claude (Anthropic), as a coding agent** | Scaffolding, most of the implementation (Laravel and React), the test suites, Docker and CI files, running everything (tests, static analysis, a browser end-to-end run, the Docker stack, each CI job's script in its image, load tests at 250k/2M rows), and the first drafts of these documents |
| **ChatGPT (OpenAI)** | An independent adversarial review: it received the brief and every source file and was asked to review as a strict hiring manager. Section 5 lists what it raised and what was done with it |
| Laravel, Redux Toolkit, MSW and MySQL documentation | Checking behaviour the AI was unsure of (Laravel 13's `failover` cache driver, MSW v3's option names, `denyAsNotFound()` rendering, InnoDB foreign-key locking) |

## 2. How I used them

I treated the agent like a fast engineer whose work I direct and review, which is how I
already work: AI agents do a lot of my implementation and nothing they produce ships
without a person approving it.

- **The design came first.** The core decisions (keyset pagination, the denormalised
  `last_interaction_at`, database-enforced idempotency, optimistic locking, policies plus a
  scope, Redis as an optimisation only) were written down before code, and the
  implementation was built to them.
- **Claims are checked by running them, not by reading them**, as far as I could: a test
  that walks every keyset page, tests with Redis refused
  and with Redis hung, six real OS processes racing on one contact, `EXPLAIN ANALYZE` on
  250k contacts and 2M interactions rather than estimates.
- **A second AI as the adversary.** One model wrote the code; a different one, with no
  stake in it, was asked to break it. Its review was then checked against the code
  (section 5): most of it was right, some of it was not.
- **Laravel is the framework I use least**, so the backend got the most scrutiny, and
  every framework behaviour the design depends on is pinned by a test rather than assumed.

## 3. What I reviewed manually

> **To complete by David before submitting:** list the files you have personally read line
> by line and can explain in the interview.

How the work was checked, independent of who read which file:

- **Authorization**: every endpoint called directly, as the wrong user, with valid and
  malformed bodies, against an existing foreign contact and a missing one (identical 404s).
- **Queries**: every list and count shape run through `EXPLAIN ANALYZE` at production
  volume; the numbers in ARCHITECTURE.md are those runs.
- **Concurrency**: reproduced, not reasoned about. The deadlock below was observed under
  load before it was fixed, and the fix is guarded by a test that fails without it.
- **Tests themselves**: a generated test that asserts current behaviour instead of intended
  behaviour is worse than none. One was found and corrected (item 8 below), and the
  concurrency test was checked by removing the fix and watching it fail.
- **The real stack**: a cold `docker compose down -v && up` from a fresh clone, then a
  scripted browser run of the main flows: an agent's list and paging, adding an
  interaction, an edit conflict resolved with "Keep mine" (both people's edits survive),
  and the team lead's filters, reassignment and archive.

## 4. Mistakes found during the build

Each of these was produced by an AI tool and changed before it shipped.

**1. A framework version with open security advisories.** The first scaffold used Laravel
11. `composer audit` reported seven advisories (including a high-severity request-body
DoS) fixed only in 12.x/13.x. *Changed:* rebuilt on Laravel 13 before writing any code.

**2. `prohibited` to stop agents reassigning through `PATCH`.** Laravel's `prohibited`
passes when the value is `null`, so `{"assigned_agent_id": null}` would have unassigned a
contact through the agent edit endpoint. *Changed:* `missing`, which rejects the key
whatever its value. *Signal:* a test that sends `null` failed.

**3. A hand-written "resilient cache" wrapper.** A custom class with try/catch around every
cache call. *Changed:* Laravel 13's built-in `failover` driver plus a 0.5 s Redis timeout
with no retries. Less code, and it also covers the rate limiter, which the wrapper did not.

**4. An interaction timeline that merged pages into one cache entry.** After a new
interaction the refetch would have reused the last page's cursor and corrupted the list.
*Changed:* one cached query per page, reset to page one after an insert.

**5. A CI job that could never have passed.** `docker-php-ext-install` on an image without
a compiler, an unbounded wait for MySQL, a `": "` in a script line that YAML parsed as a
map, and a checksum tool Alpine does not ship. *Changed:* all fixed. *Signal:* every job's
exact script lines were run in its image before trusting the YAML.

**6. A test guard that silently did nothing.** MSW v3 renamed `onUnhandledRequest` to
`onUnhandledFrame`; with the old name an unexpected request would not have failed a test.
*Signal:* the type checker.

**7. Documentation that claimed more than the code.** An early draft said back-dated
interactions needed a queued recompute. With an append-only table and an "only move
forward" `UPDATE`, they do not. *Changed:* one statement in the write path, tested.

**8. A phone search test that asserted the wrong thing.** It searched `054 558` against
`+972-54-558-1234`, which digits-only normalisation cannot match. The test was wrong, not
the code. *Changed:* the test asserts what is guaranteed; the country-code gap is listed in
the README's limitations.

**9. Running the test suite wiped the demo database.** PHPUnit's `<env>` values do not
override variables Docker already sets, and Laravel reads `$_SERVER`, so
`docker compose exec app php artisan test` ran `RefreshDatabase` against the app database.
*Changed:* forced values plus `<server>` entries in `phpunit.xml`, and a guard in
`TestCase` that refuses any database whose name does not end in `_test`. *Signal:* the 600
demo contacts disappeared after a test run. (ChatGPT flagged the same risk independently.)

**10. A deadlock in the interaction write path.** Insert first, then update the contact:
the foreign-key check takes a shared lock on the contact row and the update then needs an
exclusive one, so two concurrent inserts for one contact deadlock each other. *Measured*
(`benchmarks/concurrency.php`, 8 processes × 150): InnoDB counted 2,034 deadlocks and 503
of 1,200 saves failed even after retries. *Changed:* lock the contact first: 0 and 0. The
multi-process test reads InnoDB's own deadlock counter and fails if the lock is removed.

**11. Fixes that covered the common path but not every path** (found by the round 2
review, each confirmed in the code before changing it):
- the idempotent replay was looked up *before* the locked, re-authorized transaction, so
  an agent who had lost a contact could still get a replay answered. Now inside it, with
  a test that fails on the old code;
- the test-database guard checked configuration, not the live connection, and the
  concurrency test's cleanup had no guard. Now a test-only MySQL account that cannot reach
  the demo database, plus `SELECT DATABASE()` checks;
- the "Refresh" button reset the cursor but did not refetch page one;
- a 429 after an unconfirmed save unlocked the draft;
- the 0.5 s Redis timeout bounded one call, not a request: 3.5 s per request with Redis
  hung. Now a circuit breaker: 0.5 s;
- "zero deadlocks" was measured as zero errors reaching the caller, which Laravel's retries
  could hide. Now InnoDB's own counter.

**12. A documentation claim that was false.** "No row is ever shown twice" during live
keyset pagination is true newest-first and false oldest-first (a contact that gets a new
interaction moves past the cursor). *Changed:* the docs state the real contract and tests
pin both directions.

**13. A new test that polluted the running app's cache.** The first real-Redis test wrote
into the same Redis database as the dev stack, which then served a stale agent directory
and broke reassignment in the browser. *Changed:* tests use their own Redis databases and
key prefix. Similarly, the concurrency test's committed rows leaked into later tests until
it truncated after itself.

## 5. ChatGPT review

ChatGPT (round 1) scored the submission **5.5/10** and was right about most of it. The
points, grouped, with what was done.

**Accepted and fixed**

| Raised | Change |
|---|---|
| Test command can wipe the app database (P0) | Item 9 above |
| An agent could add an interaction after losing access (P0) | Authorization re-checked on the locked contact row inside the write transaction |
| A 409 could carry a record to someone who may no longer see it (P0) | Authorize before comparing versions: access lost is a 404, never a conflict |
| Session expiry kept the previous user's cached contacts (P0) | Listener middleware resets the API cache and filters on any identity change |
| Deadlock risk in the interaction transaction (P1) | Reproduced first, then item 10 |
| A clean clone would fail PHPUnit (empty `Unit` suite) (P0) | Real unit tests for the cursor and phone normalisation |
| Contact ids could be probed through validation errors (P1) | Authorization runs before validation on every write; one test covers every verb |
| Reassign, archive and restore lacked a concurrency contract (P1) | All go through `ContactUpdater`; all bump `version`; reassignment requires it |
| Idempotency compared only part of the request (P1) | A request fingerprint (author, type, note, exact timestamp or "server time") |
| Dev ports exposed beyond localhost (P1) | Every published port bound to `127.0.0.1` |
| Conflict UI could hide what it overwrote; its test could hide a lost field (P1) | Only changed fields are sent; the diff is against what the form opened with; the mock applies real PATCH bodies |
| Typing during a save, timeouts shown as "not saved", failed logout, stale data under new arguments, silent agent-directory and CSRF failures (P1) | Inputs frozen while saving; unconfirmed saves lock the draft (Retry/Discard); honest logout; `currentData` and per-id remount; explicit error and retry states; checked CSRF refresh |
| Keyset pages shift when an interaction moves a row (P1) | Kept keyset, documented the live-order behaviour and added Refresh. (My first test claimed no row ever repeats; round 2 showed that is false oldest-first, see item 12) |
| Reconciliation batches larger than documented (P1) | Jobs carry the exact ids they update |
| Absolute claims in the docs (P1) | Rewritten against measured plans, with the cases the indexes do not cover |
| Cursor accepted semantically invalid values (P2) | Validated as a real datetime and positive id, bound to its sort |

**Rejected or done differently, and why**

| Suggestion | What I did instead |
|---|---|
| Move rate limiting to MySQL only, since Redis failover resets counters | Round 1: kept Redis with failover for everything. Round 2 pushed back (login security needs a hard bound) and was right: **login** throttling now uses MySQL only, with a per-IP cap added. **API** throttling stays on Redis with MySQL failover, because a MySQL write on every request is not worth it for a 240/min limit |
| Add a `(created_at, contact_id)` index for the nightly reconcile | Removed the nightly schedule instead: the write path is transactional, so the schedule only re-checked correct data. Reconcile is on demand |
| Make the scheduler's lock distributed | Same: no scheduler |
| Require a version on archive and restore | They bump the version (a stale form conflicts) but do not require one: they overwrite no field anyone edited |
| Sign the cursors | Semantic validation is enough: a forged cursor can only page through rows the user may already see |
| Blank the list while new results load | Previous rows stay visible, dimmed and inert, so the page does not jump |
| Snapshot pagination | Documented trade-off plus Refresh (DECISIONS 1). Round 2 agreed, but caught that my "no row is ever shown twice" claim was false (item 12) |
| "The 0.5 s Redis timeout is not present" | Not a code problem: `config/database.php` was missing from the review bundle |

### Round 2

The corrected code went back to the same ChatGPT conversation with the list above. Score
**7.8/10** (from 5.5; security 4 → 7.5, concurrency 4.5 → 8.5), "advance to technical
interview". It confirmed most round-1 findings fixed, withdrew the Redis-timeout finding,
and agreed with seven of the eight rejections (the eighth, rate limiting, is above).

What it still found, and what was done (items 11 and 12 above, plus):

| Raised | Change |
|---|---|
| Drafts lost when the contact page errors or the user navigates | Drafts live in the store per user and contact; a transient refresh error keeps the page |
| Another tab switching accounts was not noticed | Identity change detected from the auth state; `/auth/me` revalidates on focus; tabs notify each other |
| A 403/404 from a write left the record on screen | It now drops the cached record and history |
| CSRF refresh had no timeout | Aborted after 10 s |
| Timeline pages could leave a gap after a refetch | Later pages are rebuilt when a boundary moves |
| A 409 left the detail cache stale; out-of-order responses could overwrite newer data | 409 writes the current record; older versions are ignored |
| Worker could start on a stale readiness marker | Per-container marker and php-fpm check; Compose gates the worker |
| No reproducible benchmark evidence | `backend/benchmarks/` with scripts and recorded results; every number in the docs now comes from there or is labelled ad hoc |
| Stress script had no environment guard; generator could pick missing ids | Guarded; generator seeded and gap-safe |

Not done, on purpose: browser-storage persistence of drafts (customer notes would sit
unencrypted on shared desks), and instant server-pushed revocation (a 404 on the next
request is enough for this tool).

### Round 3

Score **8.4/10**, "advance to the technical interview", with the advice to make a final set
of targeted corrections and then stop adding to it. Every round-2 backend finding was
confirmed fixed. What it still found, and what was done:

| Raised | Change |
|---|---|
| A draft whose save was still in flight became editable when its form remounted; a late answer could delete a newer draft | The attempt in flight lives in the store with an id; answers apply only to their own attempt; test for remounting mid-save |
| A late answer after logout could recreate a cleared draft | Answers for a draft that no longer exists are ignored; test |
| Cross-tab: screens stayed active while the new identity was being verified; a role change on the same user was not treated as an identity change; an aborted `/auth/me` counted as a failure | Protected screens are hidden until `/auth/me` answers; identity = user id and role; aborted requests ignored; tests |
| After a 404, a refetch that failed for another reason kept the record on screen | A 404 marks the contact as revoked until a fresh successful load; 403 no longer treated as lost access; test |
| Timeline reads were authorized, then queried separately | Visibility is part of the same query |
| A cursor with a NUL byte caused a 500 | Validated before parsing (a confirmed `ValueError` before); test case |
| The API-failover test did not exhaust the limit | It now gets a 429 through the MySQL fallback |
| The circuit breaker was described as 10 s, but under PHP-FPM it is per request; it replaced Laravel's own driver | Described precisely; own driver name `failover_breaker` |
| Login throttling called a "hard bound" | It is not under concurrency (check, then increment); the small overshoot is documented and accepted |
| Several doc statements stronger than the evidence | Corrected (benchmarks are statement timings; deadlock counter is server-wide; start is synchronized, not a strict barrier; mutation-only version protection) |

Stopped here on purpose, as advised: no new infrastructure was added to raise the score.
