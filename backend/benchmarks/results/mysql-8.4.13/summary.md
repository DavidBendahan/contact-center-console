# Benchmark results

MySQL 8.4.13, 250600 contacts, 2004928 interactions, agent used: agent@example.com (50125 contacts). Median of 7 warm runs, measured in PHP around the query (network to a local server included). Generated 2026-12-06 by benchmarks/run.php.

| Scenario | Median |
|---|---|
| Team lead, first page, most recent interaction | 0.35 ms |
| Agent, first page, most recent interaction | 0.44 ms |
| Agent + status=pending, first page | 0.69 ms |
| Team lead + status=pending, first page | 0.36 ms |
| Team lead, keyset page at depth 200,000 (created_at) | 0.42 ms |
| Team lead, first page, sort by status | 0.29 ms |
| Agent, first page, sort by status | 0.35 ms |
| Team lead, first page, sort by name | 0.30 ms |
| Agent, first page, sort by name | 0.39 ms |
| Agent + last contact quiet (2+ weeks), first page | 0.83 ms |
| Team lead, search with no match (worst case) | 641.51 ms |
| Agent, search with no match | 115.03 ms |
| Team lead, status counts (no filter) | 566.06 ms |
| Agent, status counts | 123.07 ms |
| Timeline, first page of the busiest contact | 0.31 ms |
| NAIVE: OFFSET 200,000 (created_at) | 403.23 ms |
| NAIVE: sort by MAX(interactions.occurred_at) | 14771.38 ms |
