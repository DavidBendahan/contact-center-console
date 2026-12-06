# Company picker (GET /api/companies), 250,600 contacts, MySQL 8.4.13, 2026-12-06. benchmarks/companies.php

contacts: 250600

| Scenario | Median of 7 |
|---|---|
| Team lead, empty | 0.53 ms |
| Team lead, "Amb" | 0.28 ms |
| Agent, empty | 1.58 ms |
| Agent, "Amb" | 0.51 ms |

```
## Team lead, empty
-> Limit: 8 row(s)  (cost=29731 rows=8) (actual time=0.0228..0.0935 rows=8 loops=1)
    -> Group (no aggregates)  (cost=29731 rows=498) (actual time=0.022..0.0923 rows=8 loops=1)
        -> Filter: ((contacts.archived_at is null) and (contacts.company is not null) and (contacts.company <> '') and (contacts.archived_at is null))  (cost=17316 rows=124143) (actual time=0.0129..0.066 rows=204 loops=1)
            -> Covering index range scan on contacts using contacts_archived_company_idx over (archived_at = NULL AND NULL < company < '') OR (archived_at = NULL AND '' < company)  (cost=17316 rows=1

## Team lead, "Amb"
-> Limit: 8 row(s)  (cost=9.8 rows=8) (actual time=0.896..0.897 rows=1 loops=1)
    -> Group (no aggregates)  (cost=9.8 rows=21) (actual time=0.895..0.895 rows=1 loops=1)
        -> Filter: ((contacts.archived_at is null) and (contacts.company is not null) and (contacts.company <> '') and (contacts.company like 'Amb%') and (contacts.archived_at is null))  (cost=7.7 rows=21) (actual time=0.00881..0.888 rows=21 loops=1)
            -> Covering index range scan on contacts using contacts_archived_company_idx over (archived_at = NULL AND 'Amb																																																								

## Agent, empty
-> Limit: 8 row(s)  (cost=53.4 rows=8) (actual time=0.18..1.16 rows=8 loops=1)
    -> Group (no aggregates)  (cost=53.4 rows=430) (actual time=0.179..1.16 rows=8 loops=1)
        -> Filter: ((contacts.assigned_agent_id = 2) and (contacts.archived_at is null) and (contacts.archived_at is null) and (contacts.company is not null) and (contacts.company <> '') and (contacts.archived_at is null))  (cost=10.3 rows=430) (actual time=0.173..1.14 rows=166 loops=1)
            -> Index scan on contacts using contacts_archived_company_idx  (cost=10.3 rows=1158) (actual time=0.0485..1.07 rows=887 loops=1)


## Agent, "Amb"
-> Limit: 8 row(s)  (cost=10.1 rows=2.05) (actual time=0.0464..0.0466 rows=1 loops=1)
    -> Group (no aggregates)  (cost=10.1 rows=2.05) (actual time=0.0457..0.0457 rows=1 loops=1)
        -> Filter: (contacts.assigned_agent_id = 2)  (cost=9.71 rows=4.2) (actual time=0.0222..0.0431 rows=4 loops=1)
            -> Index range scan on contacts using contacts_archived_company_idx over (archived_at = NULL AND 'Amb																																																																																																																																																																																											

```
