# Benchmark results

MySQL 8.0.46-0ubuntu0.24.04.5, 250600 contacts, 2005995 interactions, agent used: agent4@example.com (50128 contacts). Median of 7 warm runs, measured in PHP around the query (network to a local server included). Generated 2026-12-03 by benchmarks/run.php.

| Scenario | Median |
|---|---|
| Team lead, first page, most recent interaction | 0.54 ms |
| Agent, first page, most recent interaction | 0.69 ms |
| Agent + status=pending, first page | 0.86 ms |
| Team lead + status=pending, first page | 0.69 ms |
| Team lead, keyset page at depth 200,000 (created_at) | 0.62 ms |
| Team lead, search with no match (worst case) | 557.94 ms |
| Agent, search with no match | 121.65 ms |
| Team lead, status counts (no filter) | 526.98 ms |
| Agent, status counts | 121.14 ms |
| Timeline, first page of the busiest contact | 0.27 ms |
| NAIVE: OFFSET 200,000 (created_at) | 416.24 ms |
| NAIVE: sort by MAX(interactions.occurred_at) | 12305.66 ms |
