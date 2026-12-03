# Concurrency results

`php benchmarks/concurrency.php 8 150`: 8 processes, each logging 150 interactions on the
same contact through `InteractionRecorder`, each with its own MySQL connection, released
together by a start barrier. MySQL 8.0.46, recorded 2026-12-03.

| Code | Processes × each | Saved (reported) | Rows stored | Deadlock errors reaching the caller (after 3 retries) | Other errors | InnoDB deadlocks (`lock_deadlocks` delta) | `last_interaction_at` = MAX(occurred_at) | Time |
|---|---|---|---|---|---|---|---|---|
| Insert first, then update the contact (contact lock removed, for comparison) | 8 × 150 | 697 | 697 | 503 | 0 | 2,034 | yes | 7.3 s |
| Lock the contact row first (the shipped code) | 8 × 150 | 1,200 | 1,200 | 0 | 0 | **0** | yes | 5.8 s |

Why: the interaction INSERT's foreign-key check takes a shared lock on the contact row and
the following UPDATE needs an exclusive one, so two writers each holding the shared lock
wait for each other. Taking the exclusive lock first makes writers to one contact queue
instead. The "comparison" row was produced by temporarily removing `lockForUpdate()` from
`InteractionRecorder`; `tests/Feature/ConcurrencyTest.php` fails the same way (InnoDB
recorded 305 deadlocks for 6 × 40) if that line is removed.
