# Benchmarks

The numbers in ARCHITECTURE.md and DECISIONS.md come from these scripts. Re-run them to
check any claim; nothing here is used by the application.

| Script | What it measures | Recorded output |
|---|---|---|
| `run.php` | SQL statement benchmarks: the main SQL statement the real list, search, stats and timeline code issues (not the whole service call: eager loads and PHP time are excluded), against 250,600 contacts and 2,005,995 interactions: `EXPLAIN ANALYZE` plus the median of 7 warm runs. Also two naive alternatives (OFFSET paging, sorting by an aggregate) for comparison | `results/mysql-8.0.46/summary.md`, `explain.txt` |
| `companies.php` | The company picker's SQL (`GET /api/companies`) for a team lead and the busiest agent, empty and with a prefix | `results/mysql-8.4.13/companies.md` |
| `concurrency.php` | Many processes logging interactions on one contact: errors seen by the app, InnoDB's own deadlock counter (server-wide: run it on an otherwise idle MySQL), final correctness | `results/mysql-8.0.46/concurrency.md` |

`concurrency.php` uses (and empties) the test database with the `app_test` account; nothing
to set up beyond the normal stack. `run.php` needs a separate database, created once:

```bash
# Docker stack (MySQL root password: root)
docker compose exec mysql mysql -uroot -proot -e "CREATE DATABASE IF NOT EXISTS contact_center_bench; GRANT ALL ON contact_center_bench.* TO 'app'@'%';"
docker compose exec -e DB_DATABASE=contact_center_bench app php artisan migrate:fresh --seed --force
docker compose exec -e DB_DATABASE=contact_center_bench app php artisan demo:generate-volume --contacts=250000 --interactions=2000000
docker compose exec -e DB_DATABASE=contact_center_bench app php artisan contacts:reconcile-last-interaction --sync --chunk=2000
docker compose exec -e DB_DATABASE=contact_center_bench app php benchmarks/run.php
```

Loading the volume takes about 2 to 3 minutes and needs a few GB of disk.

Caveats, so the numbers are read for what they are:
- They were recorded on MySQL 8.0.46 on a development machine; Docker and CI use 8.4.
  Plans should match (same optimizer generation); absolute times will not.
- The deadlock counter `concurrency.php` reads is server-wide; another workload on the same
  MySQL would add to it.
- Sub-millisecond medians move between runs (two runs on the same data gave 0.36 and
  0.65 ms for the same page): read them as "under 1 ms, from an index", not as exact values.
- One process, warm buffer pool, no concurrent load: they show query shape (rows read,
  index used, sort or no sort), not production capacity.
- The volume generator is seeded, so rows are the same on every run, but dates are
  relative to when it ran.
- The generator gives each of the 5 seeded agents about 50,000 contacts, far more than an
  agent would really own (about 2,500 with 100 agents), so agent-scoped numbers are pessimistic.
