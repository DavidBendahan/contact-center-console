# AI USAGE

I built this the way I run engineering work every day: as the tech lead of a team of AI
agents. I lead more than 40 AI agent sessions a day across my projects. On this assessment
I set the bar, assigned the work to specialised agents, reviewed every round of their
output and decided what shipped.

## 1. The team: agents and models

| Agent | Model | Role on this project |
|---|---|---|
| **Builder** | **Claude Opus 5.5** (Anthropic), in Claude Code | Implementation (Laravel and React), tests, Docker and CI files, first drafts of these documents, and all verification runs: test suites, static analysis, the Docker stack, a browser end-to-end run, benchmarks at 250k contacts and 2M interactions |
| **Independent code reviewer** | **GPT-6 Pro** (OpenAI, powered by GPT-6 Astra), in ChatGPT | Six scored code rounds as a strict hiring manager with the brief and every source file (section 5), then live-app UX rounds, documentation and deck reviews; it ran its own sub-agents (visual review, mobile review, fresh demo captures) and its own browser on the live app |
| **Design, UX and readiness reviewer** | **Claude Fable 5.2** (Anthropic), in claude.ai | Design and UX review rounds of the interface, an independent code review of the submission commit and of the later backend changes, a requirement-by-requirement readiness check against the assessment, first drafts of the README rewrite and of the deck, and the approval gate for every version of the presentation |
| Framework documentation | | Checking behaviour the agents were unsure of: Laravel 13's `failover` cache driver, `denyAsNotFound()`, MSW v3 option names, InnoDB foreign-key locking |

## 2. How I ran the team

- **One agent builds, two others attack.** The builder wrote the code; GPT-6 Pro, with no
  stake in it, was told to find reasons not to hire the author, and Claude Fable 5.2
  reviewed design, UX and readiness. Every finding was checked against the code before
  acting on it: most were right, some were not (section 5).
- **Nothing ships on an agent's word.** Each guarantee in the README's reviewer table has a
  test that fails if the guarantee breaks, and several fixes were verified by removing them
  and watching the test fail. Performance numbers come from scripts in
  `backend/benchmarks/`, not estimates.
- **Concurrency was reproduced, not reasoned about.** The deadlock (item 5) and the edit
  race (DECISIONS 4) were observed with real parallel processes, with and without the fix.
- **20+ review rounds** across code, UX and the presentation, and **10 AI mistakes caught
  and corrected** before submission (section 4).

## 3. What I reviewed

I reviewed every part of the process, round by round, and decided what to do with every
finding.

- **Requirements.** I had every requirement in the brief checked one by one against the
  code, and made the two hard ones non-negotiable: an accidental HTTP retry must not create
  a second interaction, and concurrent edits must never silently overwrite each other. I
  required evidence from tests and the running API, not a description.
- **Architecture and scale.** I challenged the design against the brief's production size
  (250,000+ contacts, 10,000,000+ interactions): how the list loads, pages and sorts at that
  size, and wanted the answer backed by measurements (keyset pagination, benchmarks in
  ARCHITECTURE.md). I reviewed the decisions in DECISIONS.md and the trade-offs behind them.
- **UI.** I went through every screen in both roles (screenshots and the live demo) and
  directed the changes: visible roles with a user switch, the Squaretalk branding, status
  colours on the customer card, the reassign shortcut for team leads.
- **UX.** How the list and its pagination read, readability in light and dark mode, the
  company search with a "New company" option, and how the conflict and retry flows feel to
  an agent.
- **Documentation and presentation.** I read the README, the documents and the deck the way
  a reviewer would and sent them back until they were short, clear and visual.

**What I delegated**

- **Line-by-line code review and test runs.** I delegated these to the agents: the builder
  ran the suites, the static analysis, the benchmarks and the API checks; GPT-6 Pro and
  Claude Fable 5.2 read the code and documents and reported findings. I decided on every
  finding, and each was checked against the code before anything changed (sections 4 and 5).

**An AI-generated approach we corrected** (item 6 below, in full): an early version looked
for an existing interaction with the same idempotency key *before* checking the agent's
access again. An agent who had just lost a contact could therefore still get a retry
answered. The lookup now runs inside the transaction, after the contact row is locked and
the agent re-authorized, so a retry follows exactly the same access rules as a new
interaction. A test proves the agent now gets a 404.

## 4. AI output that was rejected or corrected

Each was produced by an AI agent, caught in review and changed before submission.

1. **Laravel 11 with open security advisories.** `composer audit` reported seven, including
   a high-severity request-body DoS. Rebuilt on Laravel 13 before writing features.
2. **`prohibited` to block reassignment through `PATCH`.** It lets `null` through, so an
   agent could have unassigned a contact. Changed to `missing`; a test sends `null`.
3. **A hand-written "resilient cache" wrapper.** Replaced by Laravel's `failover` driver,
   which also covers rate limiting, plus a small circuit breaker (item 8).
4. **The test command wiped the demo database.** PHPUnit settings did not override Docker's
   environment. Now tests use a MySQL account that cannot reach the demo database at all.
5. **A deadlock in "add interaction".** Insert first, update the contact second: the
   foreign-key check's shared lock and the update's exclusive lock deadlock under load
   (InnoDB counted 2,034 deadlocks in 1,200 saves). Locking the contact first made it 0.
6. **The idempotent replay was checked before the permission re-check**, so an agent who
   had lost a contact could still get a retry answered. Moved inside the locked,
   re-authorized transaction; a test proves the 404.
7. **A documentation claim that was false:** "no row is ever shown twice" during live
   pagination is wrong for oldest-first order. The docs now state the real behaviour, and
   tests pin both directions.
8. **"0.5 s Redis timeout" read as a request bound.** It bounds one call; a request makes
   several, so a hung Redis cost 3.5 s per request. A circuit breaker brought it to 0.5 s.
9. **Tests that proved less than they claimed:** a phone-search test asserting a match the
   design cannot make, a "no deadlocks" check that Laravel's retries could hide (now reads
   InnoDB's own counter), and a list test that could not detect a missing eager load.
10. **A CI file that could never have passed** (a missing compiler, YAML parsing a `": "` as
    a map, a checksum tool Alpine does not have). Found by running each job's commands.

The final review pass also changed: an agent sending an owner when creating a contact now
gets a clear 422 instead of a silent override; nginx answers in 3 s when PHP is down
(the UI waited 15 s); and nginx's HTML error pages are shown as "server not reachable"
instead of a generic error.

Rounds 4 to 6 of the review found cross-tab and stale-response races in the frontend (an
old answer ending an identity check, a write or retry landing under another user, a
revoked contact reappearing). Fixing each interleaving separately kept missing the next
one, so they were replaced by one rule (DECISIONS 7): a request belongs to the identity
and epoch it started in, and its answer never leaves that identity's lifetime. Each fix
has a test that fails without it. The timeline benchmark was also corrected to measure the
controller's exact statement, and all benchmark numbers come from one new run.

## 5. Independent code review (GPT-6 Pro)

| Round | Score | Verdict |
|---|---|---|
| 1 | 5.5/10 | Several P0s: tests could wipe data, an agent could write after losing access, a 409 could leak a record, stale data after session expiry |
| 2 | 7.8/10 | Advance to interview; remaining gaps in replay authorization, test-data safety, frontend state |
| 3 | 8.4/10 | Advance to interview; "make these final targeted corrections and stop" |
| 4 | 8.3/10 | Advance to interview, not "approve as is": cross-tab and stale-response races in the frontend, and section 3 above still to be written |
| 5 | 8.4/10 | Advance; asked to fix the invariant, not each interleaving: "a request belongs to one identity and one lifecycle" |
| 6 | 8.8/10 | Advance "without hesitation"; five targeted items (CSRF-retry epoch, dropped sign-in/out, drafts on a failed check, reducer-level epoch check, two doc lines), then "freeze" |

Almost every finding was accepted and fixed with a test. Suggestions rejected or changed,
and why:

| Suggestion | Decision |
|---|---|
| Snapshot pagination | Not worth a read view held across requests for a live work queue; documented, plus Refresh |
| Sign the pagination cursors | Validation is enough: a forged cursor only pages through rows the user may already see |
| Rate limiting in MySQL only | Done for **login** (a hard requirement there); **API** throttling stays on Redis with failover, since a MySQL write per request is not worth it for a 240/min limit |
| Add an index for the nightly reconciliation | Removed the nightly job instead: the write path keeps the column correct |
| Require a version to archive or restore | They bump the version, so stale forms conflict, but overwrite no field anyone edited |
| Keep drafts in browser storage / push revocations over WebSockets | Customer notes should not sit in browser storage on shared desks; a 404 on the next request is enough for this tool |

## 6. Verification

Tests, static checks and benchmark scripts were used to check the implementation. The
commands and their limits are in [README.md](README.md); the engineering trade-offs are in
[DECISIONS.md](DECISIONS.md). The GitLab pipeline is defined in `.gitlab-ci.yml`, and each
job's commands pass locally, but it has not been run on a GitLab runner.
