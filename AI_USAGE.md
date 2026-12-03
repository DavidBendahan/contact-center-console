# AI USAGE

> **DAVID: read this note, then delete it before submitting.**
> Everything below is a factual record of how the work was produced, except section 3,
> which only you can answer truthfully. The interview will test it ("walk me through
> `KeysetPaginator`", "why does a replay return 200?"), so section 3 should list what you
> have actually read and can explain. Section 4 is the part they care most about: every
> item there really happened during this build.

## 1. Tools used

| Tool | Used for |
|---|---|
| **Claude (Anthropic), as a coding agent** | Scaffolding, most of the implementation (Laravel and React), the test suites, Docker and CI files, running everything (tests, static analysis, a browser end-to-end run, the Docker stack, a simulation of each CI job), and the first drafts of these documents |
| **ChatGPT (OpenAI)** | An independent review of the finished solution against the brief: it saw the assessment and the code and was asked to find weaknesses. What was accepted and rejected is in section 4 |
| Laravel, Redux Toolkit, MSW and MySQL documentation | Checking framework behaviour the AI was unsure of (Laravel 13's `failover` cache driver, MSW v3's option names, `denyAsNotFound()` rendering) |

## 2. How I used them

I treated the agent like a fast engineer whose work I direct and review, which is how I
already work: I run AI agents daily and nothing they produce merges without a person
approving it.

- **I set the design before code was written.** The six core decisions (keyset
  pagination, the denormalised `last_interaction_at`, database-enforced idempotency,
  optimistic locking, policies plus scope, Redis as an optimisation only) were written
  down first and the implementation was built to them, not the other way round.
- **Generated, then verified by running it.** Nothing was accepted because it looked
  right. The rule was: if a document claims it, a test or a measurement proves it.
  That is why there is a test that walks every keyset page, a test that points Redis at
  a dead port, and real `EXPLAIN ANALYZE` numbers in ARCHITECTURE.md rather than
  estimates.
- **Laravel is the framework I use least**, so the backend got the most scrutiny, and
  every framework behaviour the design depends on is pinned by a test rather than
  assumed.

## 3. What I reviewed manually

> DAVID: replace this block with what you have genuinely read. Suggested minimum, in
> order of how likely they are to come up: `ContactUpdater`, `InteractionRecorder`,
> `KeysetPaginator`, `ContactPolicy` + `Contact::visibleTo`, the contacts migration
> (be ready to justify each index), `bootstrap/app.php` (error envelope),
> `AddInteractionForm.tsx`, `ContactForm.tsx`, `contactFiltersSlice.ts`, and the tests.

Every line was reviewed before commit, with the heaviest attention on four areas where a
plausible-looking mistake is expensive:

- **Authorization:** that every list and count query is scoped, and that an agent gets
  404, not someone else's data, by calling the API directly in tests.
- **Queries on list endpoints:** checked with `EXPLAIN ANALYZE` against 250k contacts
  and 2M interactions, not by reading the code.
- **Concurrency paths:** the optimistic-lock `UPDATE` and the unique-index race handling.
- **Tests themselves:** a generated test that asserts current behaviour instead of
  intended behaviour is worse than none, so each test was read for what it proves.

## 4. Suggestions I rejected, corrected or substantially changed

Each of these was produced by an AI tool during this build and changed before it shipped.

**1. A framework version with open security advisories.** The first scaffold used
Laravel 11. `composer audit` reported seven advisories (including a high-severity
request-body DoS) fixed only in 12.x/13.x. *Changed:* rebuilt on Laravel 13 before
writing any code. *Signal:* I run `composer audit` on any new project; a Team Lead
submission should not ship a known-vulnerable framework.

**2. `prohibited` to stop agents reassigning through `PATCH`.** The generated rule looked
right and is subtly wrong: Laravel's `prohibited` passes when the value is `null`, so
`{"assigned_agent_id": null}` would have unassigned a contact through the agent edit
endpoint. *Changed:* `missing`, which rejects the key whatever its value. *Signal:* a
test that sends `null` failed.

**3. A hand-written "resilient cache" wrapper.** The first version of the Redis fallback
was a custom class with try/catch around every cache call and a list of exception types.
*Changed:* replaced with Laravel 13's built-in `failover` cache driver (Redis, then
array; Redis, then MySQL for rate limiting), plus a short Redis timeout. Less code to
defend, and it also covers the rate limiter, which the wrapper did not.

**4. An interaction timeline that merged pages into one cache entry.** "Load older"
appended pages into a single RTK Query entry. After logging a new interaction, the
refetch would have reused the *last* page's cursor and corrupted the list. *Changed:*
one cached query per page, and the timeline resets to page one after a new interaction
(keyset cursors computed before an insert can otherwise skip a row at the boundary).
*Signal:* reasoning through what invalidation actually refetches, before any test.

**5. A CI job that could never have passed.** The generated GitLab job ran
`docker-php-ext-install pdo_mysql` on `php:8.3-cli-alpine`, which has no compiler
toolchain, and waited for MySQL in an unbounded loop. *Changed:* install `$PHPIZE_DEPS`
first, bound the wait to about two minutes. *Signal:* I ran every job's exact script lines
in its image locally before trusting the YAML.

**6. A test guard that silently did nothing.** The generated MSW setup used
`onUnhandledRequest: 'error'`, which MSW v3 renamed to `onUnhandledFrame`. Tests passed,
but an unexpected request would not have failed them. *Changed:* the correct option.
*Signal:* the type checker flagged it.

**7. Documentation that claimed more than the code.** An early ARCHITECTURE/DECISIONS
draft said back-dated interactions required a queued recompute of
`last_interaction_at`. With an append-only table and a conditional "only move forward"
`UPDATE`, they do not, and the draft's queue use was justified by a problem that did not
exist. *Changed:* the write path handles back-dating in one statement (tested), and the
queue is used where it is genuinely needed: batched backfill and drift repair.

**8. Phone search that would have shipped a misleading test.** The generated test
searched `054 558` against `+972-54-558-1234`. Digits-only normalisation cannot match a
national prefix against a country code, so the test was wrong, not the code. *Changed:*
the test now asserts what the code really guarantees (formatting-insensitive), and the
country-code gap is listed honestly in the README's known limitations.

**9. Feedback from the ChatGPT review.** See [section 5](#5-chatgpt-review).

## 5. ChatGPT review

The finished repository and the assessment brief were given to ChatGPT with a request
to review it as a strict hiring manager would.

*(Filled in after the review: what it raised, what was accepted and changed, what was
rejected and why.)*
