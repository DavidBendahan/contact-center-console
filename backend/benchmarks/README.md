# Benchmarks

The numbers in ARCHITECTURE.md and DECISIONS.md come from these scripts. Re-run them to
check any claim; nothing here is used by the application.

| Script | What it measures | Recorded output |
|---|---|---|
| `run.php` | The SQL the real list, search, stats and timeline code issues, against 250,600 contacts and 2,005,995 interactions: `EXPLAIN ANALYZE` plus the median of 7 warm runs. Also two naive alternatives (OFFSET paging, sorting by an aggregate) for comparison | `results/mysql-8.0.46/summary.md`, `explain.txt` |
| `concurrency.php` | Many processes logging interactions on one contact: errors seen by the app, InnoDB's own deadlock counter, final correctness | `results/mysql-8.0.46/concurrency.md` |

How to run each is in the comment at the top of the script. `run.php` needs a separate
`*_bench` database; `concurrency.php` uses (and empties) the test database.

Caveats, so the numbers are read for what they are:
- They were recorded on MySQL 8.0.46 on a development machine; Docker and CI use 8.4.
  Plans should match (same optimizer generation); absolute times will not.
- One process, warm buffer pool, no concurrent load: they show query shape (rows read,
  index used, sort or no sort), not production capacity.
- The volume generator is seeded, so rows are the same on every run, but dates are
  relative to when it ran.
- The generator gives each of the 5 seeded agents about 50,000 contacts, far more than an
  agent would really own (about 2,500 with 100 agents), so agent-scoped numbers are pessimistic.
