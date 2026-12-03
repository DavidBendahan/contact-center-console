# Benchmark results

MySQL 8.0.46-0ubuntu0.24.04.5, 250600 contacts, 2005995 interactions, agent used: agent4@example.com (50128 contacts). Median of 7 warm runs, measured in PHP around the query (network to a local server included). Generated 2026-12-03 by benchmarks/run.php.

| Scenario | Median |
|---|---|
| Team lead, first page, most recent interaction | 0.36 ms |
| Agent, first page, most recent interaction | 0.45 ms |
| Agent + status=pending, first page | 0.60 ms |
| Team lead + status=pending, first page | 0.36 ms |
| Team lead, keyset page at depth 200,000 (created_at) | 0.49 ms |
| Team lead, search with no match (worst case) | 604.07 ms |
| Agent, search with no match | 116.20 ms |
| Team lead, status counts (no filter) | 505.58 ms |
| Agent, status counts | 121.75 ms |
| Timeline, first page of the busiest contact | 0.84 ms |
| NAIVE: OFFSET 200,000 (created_at) | 393.67 ms |
| NAIVE: sort by MAX(interactions.occurred_at) | 12387.03 ms |
