# ARCHITECTURE

What I would review or change before running this at the stated production scale, and how
I would investigate the slow Contacts page described in the operational scenario.

Where this document gives numbers, they were **measured**, not estimated: the schema in this
repository loaded with 250,600 contacts and 2,005,995 interactions
(`php artisan demo:generate-volume`), MySQL 8.0, `EXPLAIN ANALYZE`, and HTTP timings
through the real API (single-process dev server, so production would be faster, not
slower). Caveat: the generator spreads contacts over the 5 seeded agents, so each agent
holds ~50k contacts. In production, 100 agents would hold ~2.5k each, making every
agent-scoped number below about 20 times smaller.

---

## 1. Reading the scale honestly

| Target in six months | What it means |
|---|---|
| 250,000 contacts | A small table. It fits in the InnoDB buffer pool many times over |
| 10,000,000 interactions | A medium table, append-only, almost always read by `contact_id` |
| 100 concurrent agents | Session and connection counts that one database handles easily |
| ~30 requests/second at peak | Comfortable for one or two PHP-FPM containers and one MySQL primary |

Nothing here calls for sharding, a message bus or splitting services, and adding them now
would add failure modes without removing any. **The real risk at this size is query
shape**: a single list endpoint that sorts 250,000 contacts by a value derived from 10
million interactions falls over long before the hardware does. So most of this document
is about making the expensive queries cheap, proving it, and keeping it that way.

---

## 2. Database indexes

Every non-trivial index, the query it serves, and the measured result at 250k / 2M:

| Index | Serves | Measured |
|---|---|---|
| `contacts (assigned_agent_id, archived_at, last_interaction_at, id)` | Agent's list, most recent interaction first. The common case: an agent only ever sees their own contacts | Agent + status filter, first page: **0.44 ms** |
| `contacts (assigned_agent_id, archived_at, created_at, id)` | Agent's list by creation date | same shape |
| `contacts (status, archived_at, last_interaction_at, id)` | Team lead filtered by status. Also covers the status-count query | Lead, `status=pending`: 22 ms over HTTP |
| `contacts (status, archived_at, created_at, id)` | Same, by creation date | |
| `contacts (archived_at, last_interaction_at, id)` | Team lead, no filter | First page: **0.20 ms** |
| `contacts (archived_at, created_at, id)` | Team lead by creation date; keyset deep pages | Page at depth 200,000: **0.19 ms** |
| `interactions (contact_id, occurred_at, id)` | Contact timeline, newest first. Also serves the per-contact `MAX()` in the reconciliation job | **0.12 ms**. This is why contact pages stay fast at any size |
| unique `interactions (contact_id, idempotency_key)` | Retry safety (DECISIONS 3), enforced by the database | |
| `users (role, name)` | Agent directory | |

Design rules behind them:

- **`archived_at` sits right after the equality columns.** Every list query has
  `archived_at IS NULL`, which MySQL treats as an equality, so the filter is evaluated in
  the index instead of a row lookup per candidate. I first had it outside the indexes;
  moving it in took the agent-scoped filtered list from 2.5 ms to 0.44 ms and agent
  status counts from 264 ms to 97 ms on the same data.
- **Every list index ends in `(sort column, id)`**, so keyset pagination reads straight
  off the index in order, with a unique tie-breaker, and never needs a filesort.
- **Not indexed on purpose:** `interactions.type` (four values, no selectivity),
  `interactions.note` (would need full-text, and nothing searches it), and the searched
  contact columns (see below).

**Search is the one honest gap.** `LIKE '%term%'` cannot use a B-tree. Measured: a team
lead searching for something that matches nothing scans all 250k rows in **~600 ms**
(p50 616 ms over HTTP). Inside one agent's scope it is bounded by their contacts: 133 ms
for the skewed 50k-row test agent, so single-digit milliseconds for a real 2.5k-contact
agent. I would ship it, watch it in the slow-query log, and when team-lead search becomes
a real workflow, move to a MySQL `FULLTEXT` index (ngram parser) on name, email and
company plus a prefix-indexed normalised phone column. I would not add Elasticsearch for
one screen: it is a second datastore to keep in sync.

**One optimizer surprise worth knowing.** For the team lead's unfiltered status counts,
MySQL picks the `archived_at` index and aggregates through a temporary table (~460 ms),
although a covering scan of the status index does it in **86 ms**. I did not add an index
hint: the result is cached for 30 seconds (DECISIONS 6), only team leads trigger the
unfiltered version, and hints are brittle across MySQL upgrades. If it appears in the slow
log, the fix is `FORCE INDEX (contacts_status_recent_idx)` on that one query, or a small
counter table maintained on write.

---

## 3. Query behaviour, and the change that matters most

"Sort by most recent interaction" is the expensive requirement in the brief, because the
sort key lives in the other, forty-times-larger table. Done naively it is a join with
`GROUP BY` and `MAX()`.

**The change: denormalise `last_interaction_at` onto `contacts`** (DECISIONS 2), written in
the same transaction as the interaction insert, only ever moving forward, and indexed.

Measured, same data, first page of 26 sorted by most recent interaction:

| Query | Rows read | Time |
|---|---|---|
| Naive `LEFT JOIN interactions … GROUP BY … MAX(occurred_at)` | all 2,005,995 interactions, then a sort | **1.5 s to 12 s** depending on the plan the optimizer picks |
| Denormalised column + index (what this code does) | 26 | **0.20 ms** |

That is roughly four orders of magnitude, and the gap grows linearly with the interactions
table. The column can drift if anything writes interactions outside the API; the
`contacts:reconcile-last-interaction` command repairs it in batches (section 6).

---

## 4. Pagination strategy

Keyset pagination (DECISIONS 1), measured at depth 200,000 sorted by creation date:

| Strategy | Time |
|---|---|
| `LIMIT 26 OFFSET 200000` | **295–400 ms** (reads and sorts 200,026 rows, throws away 200,000) |
| Keyset: continue after `(created_at, id)` of the last row seen | **0.19 ms** |

OFFSET gets slower with every page and is slowest exactly where nobody tests. Keyset costs
the same on every page. The trade-off is Previous / Next instead of numbered pages, which
suits a working queue that agents scroll. If numbered pages are ever required, I would cap
the depth (e.g. first 50 pages) rather than allow unbounded offsets.

---

## 5. Caching

Redis caches only data that is read constantly and written rarely, and never a contact
row (an agent would save and then see the old value). Today: the agent directory
(invalidated on staff changes) and status counts (30-second TTL). Laravel's `failover`
driver falls back to computing from MySQL if Redis is down, which I verified by stopping
the Redis container under load: every endpoint kept returning 200. Full detail in
DECISIONS 6.

What I would add at scale, in order, and only when the slow log or p95 says so: the
counts fix in section 2; HTTP caching headers (`ETag`) on the agent directory; nothing
on contact detail, which is already ~16 ms end to end.

---

## 6. Queues

The rule: **queue the repair, not the happy path.** Updating `last_interaction_at` stays
in the insert transaction, because an agent who logs a call and then sees the list in the
old order will report a bug.

What runs on the queue today: `contacts:reconcile-last-interaction` splits the contacts
table into id ranges (500 by default) and dispatches one job per range. Each job's
`UPDATE … SET last_interaction_at = (SELECT MAX …)` touches a few hundred rows for
milliseconds, so a full backfill over millions of interactions never holds a long lock.
On the test data the whole table reconciled in 126 batches. It is scheduled nightly for
contacts with recent activity, as a safety net against drift.

What I would move to the queue as the product grows: outbound notifications or webhooks
(for example to a CRM), audit logging if it grows beyond one insert, and exports.
Operationally: Horizon (or at least queue-depth and failed-job alerts), and a dead-letter
review process for jobs that exhaust their retries.

---

## 7. Application scaling

The application is stateless: sessions live in MySQL, cache and queue in Redis, nothing
in the PHP process. Scaling out means more containers behind the load balancer.

- At 30 requests/second with ~20–30 ms typical responses, the load is one or two busy
  PHP-FPM workers. I would still run **two app containers from day one**, so a deploy or a
  crashed container is not an outage.
- Size PHP-FPM `pm.max_children` against MySQL `max_connections` (each FPM worker can hold
  a connection). The first real limit at higher scale is database connections, not CPU.
- Production image: code baked in, `composer install --no-dev -o`, `config:cache`,
  `route:cache`, `APP_DEBUG=false`, the SPA built once and served as static files by nginx
  (or a CDN), Laravel Octane only if profiling ever shows bootstrap cost matters.

---

## 8. Database scaling

Only as each step becomes necessary, in this order:

1. **Indexes and query shape** (sections 2 to 4). This covers the stated scale on its own.
2. **Connection and buffer tuning**: buffer pool sized to hold both tables and their
   indexes (a few GB), slow-query log on.
3. **A read replica** for reporting and exports. Not for the agent screens: replication
   lag breaks read-after-write (an agent saves and is redirected to a stale page), so
   anything that reads what the user just wrote must go to the primary. Laravel's
   `sticky` connection option handles the common case.
4. **Interactions retention**: the table is append-only and old rows are rarely read, so at
   hundreds of millions of rows I would partition by `occurred_at` (or move old years to
   cold storage). 10M rows does not need this.
5. **Sharding**: I would want a far stronger reason than anything in this brief.

Schema changes on the large table should use online DDL (`ALGORITHM=INPLACE, LOCK=NONE`)
or gh-ost/pt-online-schema-change, and backfills always in batches, as above.

---

## 9. Observability

- **Every request has an id** (`X-Request-Id`, generated if absent). It is attached to
  every log line and returned in every error body, so an agent's screenshot of an error
  leads straight to the server logs. Implemented.
- **Logs to stderr**, collected by the container platform, with the request id in every
  line's context. Implemented (`LOG_CHANNEL=stderr`). In production I would switch the
  formatter to JSON so logs are queryable by field.
- **Cache failover is logged** (`cache.failed_over`) so a Redis problem shows up as a
  warning, not as an unexplained rise in database load. Implemented.
- **Slow-query log with a low threshold** (e.g. 200 ms). The most useful single signal
  for this application: every plausible failure here is a query that got worse.
- **Per-endpoint latency at p50/p95/p99 and error rate split into 4xx and 5xx** (APM such
  as OpenTelemetry or Sentry Performance). Averages hide exactly the operational
  scenario below. The one number I would put on a dashboard: **p95 of `GET /api/contacts`**.
- **Queue depth, job failures, Redis hit rate, MySQL connections and buffer-pool hit rate.**
- **Alerts on symptoms, not causes**: p95 on the list endpoint, 5xx rate, failed jobs.

---

## 10. Failure handling

| Failure | Behaviour |
|---|---|
| MySQL down | The API returns 500 with the standard envelope and request id; the frontend shows a retryable error. Nothing can be served correctly without the source of truth, so failing fast is right |
| Redis down | Cache fails over to computing from MySQL; rate limiting fails over to MySQL; sessions are unaffected (MySQL). Queue dispatch fails and the reconcile command says so (`--sync` works). Verified by stopping the container |
| Queue worker down | Reconciliation lags. The interactive path never depends on the queue |
| A retried POST | Idempotency key: no duplicate interaction (DECISIONS 3) |
| Two people editing | 409 with the current record and a diff in the UI (DECISIONS 4) |
| Session expired mid-work | 401 sends the user to sign in, 419 refreshes the CSRF cookie and retries once |
| Any failed request in the UI | Every screen has loading and error states with retry; unknown errors never leak internals (`APP_DEBUG=false` returns a generic message plus the request id) |

---

## 11. Operational scenario: the Contacts page became very slow

> Agents report that the Contacts page became very slow after the interaction table grew to
> several million rows. Individual contact pages still load normally.

### What I would inspect first

The report itself narrows it down. **Individual contact pages are still fast.** They read
interactions by `contact_id` through `(contact_id, occurred_at, id)`. So the interactions
table is healthy, its index is used, and the database is not generally overloaded.

What is different about the Contacts page? It is the only screen that touches
interactions **without** a `contact_id`: when it sorts by most recent interaction, it has
to look at every contact's latest interaction. And the slowdown tracks the *interactions*
table's growth, not the contacts table's. So my first hypothesis, before opening anything,
is the "sort by most recent interaction" query.

Then, in order:

1. **APM / request metrics**: p95 of `GET /api/contacts` over time, lined up against table
   growth and deploys. Is it every request, or only some parameter combinations?
2. **The slow-query log** for that window, ranked by total time. I expect the list query at
   the top, with "rows examined" in the millions for a result of 25.
3. **`EXPLAIN ANALYZE` of that exact query.** I am looking for a scan or a join over
   `interactions`, `Using temporary`, `Using filesort`.
4. **Split by parameters**: is it slow only when sorted by most recent interaction? Only on
   deep pages (an `OFFSET` problem)? Only with a search term (the `LIKE` problem)? Each
   points to a different cause.

### Metrics and logs I would want

- p50/p95/p99 and request rate for the list endpoint, broken down by `sort`, `search`
  present or not, and page depth
- the slow-query log with `Rows_examined` vs `Rows_sent`. **Their ratio is the clearest
  single number for this class of problem**: millions examined for 25 sent
- MySQL `Created_tmp_disk_tables` and `Sort_merge_passes` (temp tables and filesorts
  spilling to disk), buffer-pool hit rate, CPU vs IO wait during the slow periods
- the request ids of agents' reports, to pull their exact queries

### Likely causes, most likely first

1. **The list sorts by an aggregate over interactions** (a `JOIN` + `GROUP BY` + `MAX`, or
   a correlated subquery). Matches every symptom: contact pages unaffected, cost growing
   with interactions, not contacts. Measured on our data: 1.5–12 s for one page.
2. **`OFFSET` pagination.** Deep pages slow down linearly. It would have been getting
   worse gradually, and only for people who page deep. Measured: ~300–400 ms at depth 200k.
3. **A missing or unused index on `interactions (contact_id, …)`.** Unlikely, because the
   contact page is fast, but it is one `EXPLAIN` to rule out.
4. **Unindexed `LIKE '%term%'` search** on contacts. Real, but it scales with *contacts*, so
   it fits the timing badly. Likely a second, independent finding of the same investigation.
5. **Lock contention or a long-running backfill/migration** on contacts, if the slowness
   is intermittent. `SHOW ENGINE INNODB STATUS` and `performance_schema` lock waits.

### How I would verify the cause

Run the list query by hand on a production-sized copy, `EXPLAIN ANALYZE`, sorted by most
recent interaction **and** by creation date, with everything else equal. If creation date
is fast and most recent interaction is slow, the cause is proven with one controlled
comparison. Then confirm the fix on the same copy before touching production. I would not
add indexes speculatively: the temptation with a slow page is to add indexes and hope,
which costs writes and proves nothing.

### Potential fixes, and their risks

| Fix | Risk, and how to contain it |
|---|---|
| **Denormalise `last_interaction_at` onto `contacts`, indexed** (what this codebase does) | Adding the column is cheap with online DDL. The **backfill** over millions of rows is the dangerous part: one `UPDATE` locks the table and turns a slow page into an outage. Run it in small batches on the queue (`contacts:reconcile-last-interaction`). Deploy order: add column → write path keeps it current → backfill → switch the sort to it → verify p95. Duplicated state can drift: the nightly reconcile catches it |
| **Switch to keyset pagination** | API contract and UI change (no numbered pages). Ship behind the same endpoint with a cursor parameter, so old clients keep working during rollout |
| **FULLTEXT search** | Different matching semantics (word-based, minimum token size), so results change for agents. Needs a product decision and an index build on a large table, online |
| **Read replica for the list** | Treats the symptom, adds replication lag and read-after-write bugs, and costs money. Not the first move here |
| **Cache the list in Redis** | Every write invalidates it, and agents see stale data after their own edits. Wrong fix for this problem |

The right order is: confirm with one comparison, ship the denormalised column with a
batched backfill, watch p95 return to normal, keep the reconcile job running, then fix
pagination and search on their own schedule.
