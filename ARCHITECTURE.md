# ARCHITECTURE

What I would review or change before running this at the stated production scale, and how
I would investigate the slow Contacts page described in the operational scenario.

**In short.** At 250k contacts, 10M interactions and ~30 requests/second this is one MySQL
primary and two app containers; nothing needs sharding, a message bus or service splits.
The real risks are query shape and concurrency, and the code already handles the two
that matter most: the list never reads the interactions table (a stored, indexed
`last_interaction_at`), and pages are fetched with keyset, not `OFFSET`. Before launch I
would add: APM with p95 per endpoint, the slow-query log, two app containers, a
FULLTEXT index once team-lead search becomes a workflow, and a load test to confirm the
capacity estimate. Section 11 is the incident investigation.

**About the numbers.** Three kinds of number appear below, and they are kept apart:

| Kind | What it is | Example |
|---|---|---|
| **Target** | The brief's production scenario. Not reproduced here | 250k contacts, 10M interactions, 100 agents, ~30 requests/s |
| **Measured** | Run on this code with `backend/benchmarks/` or the test suite | First list page 0.29 to 0.69 ms; OFFSET at depth 200k 394 ms |
| **Estimated** | Reasoning from measurements, to be confirmed by a load test | PHP-FPM workers needed at 30 requests/s (section 7) |

The measured data: 250,600 contacts and 2,005,995 interactions (about a fifth of the
10M target) on MySQL 8.0.46, and a second run on MySQL 8.4.13 for the sorts added later.

```mermaid
flowchart LR
    B["Browser<br/>React, Redux Toolkit"] --> N[nginx]
    N --> A["Laravel API<br/>PHP-FPM"]
    A --> M[("MySQL<br/>source of truth")]
    A -.-> R[("Redis<br/>cache, rate limits, queue")]
    R -.-> W["Queue worker"]
    W --> M
```

Everything that must be correct lives in MySQL; Redis only makes things faster or
smoother, and the app keeps working without it (section 10). Query numbers come from
`backend/benchmarks/run.php`: for the main SQL statement each part of the app issues, it
records `EXPLAIN ANALYZE` and the median of 7 warm runs (statement timings, not whole
requests; results in `backend/benchmarks/results/`). A few HTTP timings come from the real
API on a development server. They show query shape (rows read, index used, sort or no
sort), not production capacity. One caveat: the generator gives each of the 5 seeded
agents about 50,000 contacts, far more than the ~2,500 a real agent would own with 100
agents, so agent-scoped numbers are pessimistic.

---

## 1. Reading the scale

| Target in six months | What it means |
|---|---|
| 250,000 contacts | A small table; it and its indexes fit in memory |
| 10,000,000 interactions | A medium table, append-only, read almost only by `contact_id` |
| 100 concurrent agents | Modest session and connection counts |
| ~30 requests/second at peak | One or two PHP-FPM containers and one MySQL primary |

Nothing here calls for sharding, a message bus or service splits; adding them would add
failure modes without removing any. The real risks at this size are **query shape** (one
list query that sorts by an aggregate over 10M rows falls over long before the hardware)
and **correctness under concurrency** (100 people working the same records). Most of this
document is about those two.

---

## 2. Database indexes

Every non-trivial index, the query it serves, and what was measured:

| Index | Serves | Measured (250k / 2M) |
|---|---|---|
| `contacts (assigned_agent_id, archived_at, last_interaction_at, id)` | Agent's list by most recent interaction (the most common query) | Agent, first page: 0.45 ms; agent + status filter: 0.60 ms |
| `contacts (assigned_agent_id, archived_at, created_at, id)` | Agent's list by creation date | same shape |
| `contacts (status, archived_at, last_interaction_at, id)` | Team lead filtered by status; covering index for status counts | Team lead, `status=pending`, first page: 0.36 ms |
| `contacts (status, archived_at, created_at, id)` | Same, by creation date | |
| `contacts (archived_at, last_interaction_at, id)` | Team lead, no filter | First page: 0.36 ms |
| `contacts (archived_at, created_at, id)` | Team lead by creation date; deep keyset pages | Page at depth 200,000: 0.49 ms |
| `contacts (assigned_agent_id, archived_at, status_rank, id)` and `(archived_at, status_rank, id)` | Sort by status in workflow order (new, active, pending, resolved), agent and team lead | First page, MySQL 8.4.13 in Docker: agent 0.35 ms, team lead 0.29 ms, both an index lookup with no sort step |
| `contacts (assigned_agent_id, archived_at, name, id)` and `(archived_at, name, id)` | Sort by name, agent and team lead | First page, MySQL 8.4.13: agent 0.39 ms, team lead 0.30 ms, index lookup, no sort step. Deep pages by name not measured |
| `contacts (archived_at, company)` | Company picker (`GET /api/companies`): distinct names by prefix | Team lead 0.22 ms, agent 0.33 ms with a 3-letter prefix (`benchmarks/companies.php`). Matching any word inside the name measured 84 to 260 ms, so only a prefix is offered |
| `interactions (contact_id, occurred_at, id)` | Timeline newest first; the per-contact `MAX()` in reconciliation | Busiest contact's first page, the controller's exact statement including the visibility subquery: 0.84 ms (an index lookup reading 21 rows) |
| unique `interactions (contact_id, idempotency_key)` | Retry safety, enforced by the database (DECISIONS 3) | |
| `users (role, name)` | Agent directory | |

Why they look like this:
- `archived_at` sits right after the equality columns because every list query has
  `archived_at IS NULL`, which MySQL treats as an equality. (An earlier version had it
  outside the indexes; in ad hoc measurements during the redesign, moving it in took the
  agent-scoped filtered list from 2.5 ms to 0.44 ms. That comparison is not in
  `benchmarks/`.)
- Each list index ends in `(sort column, id)`, so for these query shapes keyset pages are
  read in index order with no sort step.

Where they do **not** help, stated rather than left to be found:
- **Agent + status filter** uses the agent index; status is then a residual filter on rows
  read in order. Cheap at 2.5k contacts per agent; a 4-column `(agent, archived, status, …)`
  index would remove it if it ever showed in the slow log.
- **Archived list** (`archived_at IS NOT NULL`) is a range, so it sorts. Archived contacts
  are a small set; acceptable.
- **Status counts**: team lead unfiltered 506 ms, agent 122 ms (benchmarks). The team
  lead's plan aggregates through a temporary table; a covering scan of the status index
  was faster in an ad hoc test (86 ms). Cached for 30 s and computed beside the list, not
  in it, so I left it; the fix if it shows up in p95 is an index hint on that one query or
  a small counter table.
- **Search**: `LIKE '%term%'` cannot use a B-tree. A team-lead search that matches nothing
  scans all 250k rows: 604 ms. Inside one agent's scope it is bounded by their contacts
  (116 ms for the 50k-contact test agent). When team-lead search
  becomes a real workflow: a MySQL `FULLTEXT` index (ngram parser) on name, email and
  company plus a prefix-indexed E.164 phone column. Not Elasticsearch for one screen.

About the status and name sorts (added after the first submission, migration
`2026_12_06_000100`): `status_rank` is a generated column (`CASE status`), so the workflow
order is explicit rather than depending on the ENUM's declaration order, and a test checks
that every status has its own rank. It is `STORED`; a `VIRTUAL` column could carry the same
indexes in InnoDB without rebuilding the table, which matters for a migration on a large
live table. They add four indexes, so a status change (the one-click action) now maintains
two more index entries: acceptable at this write rate, and worth knowing. With sort by
name the keyset cursor carries a customer's name, so names can appear in access logs.

Not indexed on purpose: `interactions.type` (four values), `interactions.note` (nothing
searches it).

---

## 3. Query behaviour: the change that matters most

"Sort by most recent interaction" is the expensive requirement, because the sort key lives
in the forty-times-larger table. This codebase denormalises it onto
`contacts.last_interaction_at`, maintained in the insert transaction (DECISIONS 2).

| First page of 26, sorted by most recent interaction | Rows read | Time |
|---|---|---|
| Naive `LEFT JOIN interactions … GROUP BY … MAX(occurred_at)` | all 2,005,995 interactions, then a sort | 12.4 s (1.5 s in an ad hoc run with a different plan) |
| Denormalised indexed column (this code) | 26 | 0.36 ms |

The gap grows with the interactions table, which is exactly the operational scenario in
section 11.

---

## 4. Pagination strategy

| Sorted by creation date, at depth 200,000 | Time |
|---|---|
| `LIMIT 26 OFFSET 200000` (reads 200,026 rows, discards 200,000) | 394 ms |
| Keyset: continue after `(created_at, id)` of the last row | 0.49 ms |

Keyset cost is flat for the indexed query shapes above. Pages follow the live order rather
than a snapshot: a contact whose sort key changes between page requests can be skipped or
shown again (tested both ways); Refresh restarts from the top. If numbered pages are ever
required, I would cap depth rather than allow unbounded offsets.

---

## 5. Caching

Redis caches only data read constantly and written rarely, never a contact row: the agent
directory (invalidated on staff changes) and per-scope status counts (30 s). Laravel's
`failover` driver recomputes from MySQL when Redis is down, and a 0.5 s timeout with no
retries bounds what a hung Redis can cost (DECISIONS 6).

What Redis failure actually means, precisely: cached reads are recomputed from MySQL
(slower, correct); API throttling continues in MySQL (its counters are not carried over);
login throttling is unaffected (it is in MySQL anyway); queued reconciliation cannot be
dispatched (run it with `--sync`); nothing on the agent's interactive path depends on
Redis. A hung Redis costs about one 0.5 s timeout per request, then a circuit breaker skips
it for the rest of that request (under PHP-FPM; for 10 s in long-lived workers). Measured:
3.5 s per request without the breaker, about 0.5 s with it. Verified by
stopping the Redis container: list, stats and agent directory returned 200 in about 50 ms.

What I would add at scale, only if p95 or the slow log asks for it: the counts fix in
section 2, and `ETag`s on the agent directory. Not a contact cache.

---

## 6. Queues and background work

The rule: **queue the repair, not the happy path.** `last_interaction_at` is maintained in
the insert transaction.

The queue runs `contacts:reconcile-last-interaction`: one job per explicit list of contact
ids (500 by default), each an `UPDATE … WHERE id IN (…)` recomputing `MAX(occurred_at)`
through the timeline index. Row locks are held for milliseconds per batch, so a backfill
over millions of interactions never holds one long lock. On the test data
(`--chunk=2000`, inline) the whole table reconciled in 126 batches, 23 s. A test runs the
job in parallel with live writers on the same contact: no deadlocks, correct result. It is run on demand
(backfill, imports), not scheduled: the API path keeps the column correct.

Concurrency on the hot path, measured (`benchmarks/concurrency.php`, 8 processes × 150
interactions on one contact): with the code inserting first and updating the contact
second, InnoDB counted 2,034 deadlocks and 503 saves failed even after 3 retries; locking
the contact row first made both 0. A multi-process test checks InnoDB's own deadlock
counter, so retries cannot hide a deadlock (DECISIONS 2).

At scale I would also move outbound notifications/webhooks and exports to the queue, run
Horizon (or alert on queue depth and failed jobs), and review failed jobs routinely.

---

## 7. Application scaling

The app is stateless (sessions in MySQL, cache and queue in Redis), so scaling out is more
containers behind a load balancer.

- At ~30 requests/second with typical responses of 15–30 ms (measured over HTTP on a dev
  server), the load is a handful of busy PHP-FPM workers. That is an estimate from
  single-request timings, to be confirmed with a load test before launch. I would still run **two app
  containers from day one** so a deploy or crash is not an outage.
- Size PHP-FPM `pm.max_children` against MySQL `max_connections`; connections are the
  first real limit, not CPU.
- Production image: code baked in, `composer install --no-dev -o`, `config:cache`,
  `route:cache`, `APP_DEBUG=false`, the built SPA served as static files, ports not
  published, real secrets from the platform, trusted proxies set to the load balancer only.

---

## 8. Database scaling

Only as each step becomes necessary:

1. **Indexes and query shape** (sections 2–4). From the query shapes measured, I expect
   this to carry the stated scale on its own; that is a hypothesis to confirm with a load
   test at production concurrency, not a measured capacity.
2. **Buffer pool and slow-query log**: buffer pool sized to hold both tables and indexes;
   slow log at ~200 ms.
3. **A read replica** for reporting and exports, not for agent screens. Replication lag
   breaks read-after-write: an agent saves, the next request reads a replica that has not
   caught up. Laravel's `sticky` option only covers reads later in the *same* request; for
   the next request the app must route that user's reads to the primary for a short window
   after a write (for example, a "wrote recently" flag in the session), or simply keep
   interactive screens on the primary.
4. **Interactions retention**: at hundreds of millions of rows, move old interactions to an
   archive table (or cold storage) in batches. Native MySQL partitioning is **not** a drop-in
   here: InnoDB does not support foreign keys on partitioned tables, and every unique key
   must include the partitioning column, so `UNIQUE (contact_id, idempotency_key)` and the
   foreign keys would have to be redesigned first. 10M rows needs none of this.
5. **Sharding**: I would want a far stronger reason than anything in this brief.

Schema changes on the large table: online DDL (`ALGORITHM=INPLACE, LOCK=NONE`) or gh-ost;
backfills always in small batches.

---

## 9. Observability

Implemented:
- **A request id on every request** (`X-Request-Id`, generated if absent), attached to
  every log line and returned in every error body, so an agent's screenshot of an error
  leads to the exact log lines.
- **Logs to stderr** with that context; `cache.failed_over` warnings when Redis degrades.
- **A consistent error envelope** with stable `code`s for every error Laravel renders with
  `APP_DEBUG=false` (tested for 401, 403, 404, 405, 422 and an unexpected 500), so error
  rates can be grouped by cause. Not covered: debug mode (Laravel's own error page, on
  purpose, for development) and errors nginx produces itself (502/504), which a load
  balancer or the SPA's network-error path handles.

Would add before production:
- APM (OpenTelemetry or similar): p50/p95/p99 and error rate per endpoint, 4xx and 5xx
  separately. The one number on the dashboard: **p95 of `GET /api/contacts`**.
- Slow-query log; MySQL lock waits and deadlocks (`performance_schema`); buffer-pool hit
  rate; connections. Queue depth and failed jobs. Redis availability and hit rate.
- JSON log formatting; alerts on symptoms (p95, 5xx rate, failed jobs), not causes.

---

## 10. Failure handling

| Failure | Behaviour |
|---|---|
| MySQL down | 500 with the standard envelope and request id; the UI shows a retryable error. The app cannot answer correctly without its source of truth, so it fails fast. The container bootstrap gives up after 2 minutes with an actionable message instead of hanging |
| Redis down or hung | Cache recomputes from MySQL; a hung Redis costs one 0.5 s timeout per request, then a circuit breaker skips it; API throttling continues in MySQL; login throttling is in MySQL anyway; sessions unaffected; queue dispatch fails with a message and `--sync` works |
| PHP-FPM down or restarting | Two different cases. If nginx cannot connect at all, it answers 502 within `fastcgi_connect_timeout` (3 s); measured with PHP-FPM stopped: 3.5 s end to end, was 15 s before the setting. If PHP-FPM accepts the connection and then stalls, `fastcgi_read_timeout` (60 s) applies between reads, so there is no total-request deadline from nginx; the UI's own 15 s request timeout is what bounds the wait. Either way the UI shows "The server is not reachable right now" with Try again |
| Queue worker down | Reconciliation lags. The interactive path never depends on it |
| Lock contention on a busy contact | Writers queue on the contact row; transient lock errors are retried up to 3 times |
| A retried POST, or a response lost after commit | Idempotency key + fingerprint, checked under the contact lock: one interaction. The UI says "could not confirm", keeps the draft and its key (until a confirmed answer or Discard, whatever later attempts answer), and offers Retry or Discard |
| Two people editing | 409 with the current record; only changed fields are sent; the UI shows the diff and the person decides |
| Access lost mid-session (reassigned, archived) | Writes and replays re-authorize on the locked row: 404, never the record's new contents. A 404 from any request hides the record and history (and the row in the list) until a newer load succeeds; a 403 from a write triggers a refetch |
| Session expired, or another tab switched accounts | 401 ends the session; `/auth/me` revalidates on focus and when another tab announces a login or logout; any change of user clears all cached data and drafts. 419 refreshes CSRF (bounded at 10 s) and retries once |
| Sign-out request fails | The UI says sign-out was not confirmed and offers Retry, instead of showing a login screen a refresh would undo |

---

## 11. Operational scenario: the Contacts page became very slow

> Agents report that the Contacts page became very slow after the interaction table grew to
> several million rows. Individual contact pages still load normally.

### Starting point

Two readings of the report, and the investigation has to work for both:

- **The list query reads `interactions`.** The classic cause: sorting contacts by an
  aggregate over interactions. This is the design this codebase deliberately avoids
  (section 3), but it is what a first version very often ships, and it matches the report
  exactly: it degrades with *interactions* growth, and contact pages, which read one
  contact's rows through `(contact_id, occurred_at, id)`, stay fast.
- **The list query does not read `interactions`** (this codebase). Then growth hurts it
  indirectly, and the candidates are different: the status-count aggregation (it runs
  beside every list load), search scans, buffer-pool pressure (a larger interactions table
  and its indexes can push contacts pages out of memory), lock contention on hot contact
  rows (every interaction insert now updates its contact row and three of its index
  entries), a running reconciliation or backfill, or a plan change after statistics moved.

Fast contact pages tell me the timeline index works and MySQL answers cheap indexed queries.
They do not prove the database is healthy overall. So I start from evidence, not from my
favourite hypothesis.

### What I would inspect first

1. **Which request is slow.** APM or access logs: is it `GET /api/contacts`, or
   `/api/contacts/stats` that loads with it? p95 over time, aligned with table growth,
   deploys and reconciliation runs. Agents' request ids from error screenshots.
2. **Which parameters.** Split latency by `sort`, `search` present, `status`/`agent_id`,
   and page depth. Each points to a different cause.
3. **The slow-query log** for that window, ranked by total time, with `Rows_examined`
   versus `Rows_sent`. That ratio is the clearest single number for this class of problem.
4. **`EXPLAIN ANALYZE` of the exact slow statement**, captured with its real parameters.

### Metrics and logs I would want

- p50/p95/p99 and rate for the list and stats endpoints, by parameter combination
- slow-query log with rows examined/sent; `Created_tmp_disk_tables`, `Sort_merge_passes`
- InnoDB buffer-pool hit rate and pages read from disk; CPU vs IO wait
- lock waits and deadlocks (`performance_schema.data_lock_waits`, `SHOW ENGINE INNODB STATUS`)
- Redis failover warnings and cache hit rate (a cold or failing cache moves load to MySQL)
- queue activity (was a reconciliation running?)

### Likely causes, and how each shows up

| Cause | Signature |
|---|---|
| List sorts by an aggregate over interactions | Slow only with "most recent interaction" sort; millions examined for 26 sent; temporary table + filesort. Measured here: 12.4 s vs 0.36 ms |
| `OFFSET` pagination | Slower with depth, getting worse gradually; fine on page one. Measured: 394 ms at depth 200k |
| Status counts | `/stats` slow, list itself fine; team lead unfiltered 506 ms here, worse on a cold cache or with Redis down |
| Search scan | Slow only with a search term, scaling with contacts not interactions (604 ms worst case here) |
| Buffer-pool pressure | Everything a bit slower, more disk reads, hit rate dropping as interactions grow |
| Hot-row lock contention | Latency spikes during busy periods, lock waits on `contacts` rows |
| Plan regression | A previously fast statement changes plan after growth; `EXPLAIN` differs from the known-good plan |

### How I would verify the cause

Reproduce on a production-sized copy and change one variable at a time: the same list
request sorted by most recent interaction and by creation date; with and without search;
page one and a deep page; with the stats call disabled. One controlled comparison proves a
cause; I would not add indexes speculatively, which costs writes and proves nothing.

### Potential fixes, and their risks

| Fix | Risk, and how to contain it |
|---|---|
| **Denormalise `last_interaction_at`** (what this code does) | Adding the column is cheap with online DDL; the backfill is the dangerous part (one big `UPDATE` locks the table). Run it in batches on the queue. Order: add column → keep it current on write → backfill → switch the sort → verify p95. Lock the parent row before the child insert, or concurrent inserts deadlock (measured) |
| **Keyset pagination** | API and UI change (no numbered pages); pages follow live order. Roll out behind the same endpoint with a cursor parameter |
| **Counts**: index hint, counter table, or drop counts from the hot path | A counter table is duplicated state that needs its own consistency story |
| **FULLTEXT search** | Different match semantics; a product decision and an online index build |
| **More buffer pool / bigger instance** | Treats pressure, not shape; cheap and quick as a stopgap while the real fix ships |
| **Read replica for the list** | Replication lag and read-after-write bugs; treats the symptom. Not a first move |
| **Cache the list in Redis** | Agents would see stale data after their own edits. Wrong fix |

The order I would follow: identify the endpoint and parameters, prove the cause with one
controlled comparison, fix the shape (batched, with a verified rollout), confirm p95 returns
to normal, then improve pagination, counts and search on their own schedule.
