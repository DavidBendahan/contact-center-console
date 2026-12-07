# Contact Center Console

A console for a support team. Find a customer, see what was said last time, log the next
call. Agents work their own customers. Team leads see the whole team.

Built by David Bendahan as the take-home assessment for Squaretalk's Team Lead Fullstack
role. It is an assessment project, not a Squaretalk product
([brand asset sources](frontend/src/assets/brand/SOURCE.md)).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/contacts-dark.png">
  <img src="docs/screenshots/contacts-light.png" alt="The contacts list: status counts, search, filters, and customers sorted by last contact" width="100%">
</picture>

**[Try it in your browser](https://contact-center-console.pages.dev/contacts)**: no
install, no password, pick a role and click around.

> That link is a UI preview. It runs on sample data inside your browser, with no server.
> The full application (Laravel, MySQL, Redis) starts with one command, [below](#run-it-locally).

## What it does

### Find a customer, log the call

Search by name, email, phone or company. Filter by status or by last contact. Log a call,
email, SMS or chat in one line, and it lands at the top of the customer's history.

<img src="docs/screenshots/log-a-call.png" alt="A customer page: contact details on the left, a call note just saved at the top of the history" width="100%">

### Two people edit the same customer, and nobody loses work

Noa changes the status while a colleague changes the company. The second save is not
allowed to overwrite the first. Noa sees both changes side by side and chooses.
**Keep mine** puts only her change on top of the colleague's, so both survive.

<img src="docs/screenshots/edit-conflict.png" alt="The conflict panel: changed by someone else (company) next to your unsaved changes (status), with Keep mine and Use theirs" width="560">

### A retried save is stored once

Networks drop replies. If a call note was saved but the browser never heard back, pressing
Retry must not log the call twice.

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as API
    participant D as MySQL
    B->>A: Save call note (key 7f3a)
    A->>D: Insert note with key 7f3a
    A--xB: Reply lost on the way back
    Note over B: Could not confirm. The draft and its key are kept.
    B->>A: Retry (same key 7f3a)
    A->>D: Key 7f3a already exists for this customer
    A->>B: Here is the note you already saved
```

The database enforces it with a unique key per customer, so it holds even when two copies
of the request arrive at the same moment.

### Agents see their customers, team leads see everyone

A team lead also gets the unassigned customers, and can reassign, archive and restore.
The API enforces this, not only the screen: an agent asking for someone else's customer
gets "not found".

<table>
  <tr>
    <td width="72%"><img src="docs/screenshots/team-lead.png" alt="The team lead's list: all 600 customers with an Agent column and an Archived filter"></td>
    <td width="28%"><img src="docs/screenshots/phone.png" alt="The same list on a phone"></td>
  </tr>
  <tr>
    <td align="center">Team lead view</td>
    <td align="center">On a phone</td>
  </tr>
</table>

## Run it locally

### Prerequisites

Git and Docker with Compose v2. Keep ports **5173, 8080, 3307 and 6380** free. PHP,
Composer, Node and the databases all run in containers.

### Setup

```bash
git clone https://github.com/DavidBendahan/contact-center-console.git
cd contact-center-console
docker compose up --build
```

Open **http://localhost:5173**. The first start takes a few minutes. Later starts keep
your data.

### What the first start does

The `app` container sets itself up, on every start:

1. creates `backend/.env` from `.env.example` and generates the app key, if missing
2. installs the PHP dependencies if needed
3. waits for MySQL, then runs the migrations (`php artisan migrate --force`)
4. seeds the sample data only when there are no users yet, so a restart never wipes
   your changes

MySQL's own first start also creates a separate test database and a restricted test
account (`docker/mysql/init.sql`).

| Service | On your machine |
|---|---|
| UI (Vite) | http://localhost:5173 |
| API (nginx + PHP-FPM) | http://localhost:8080 |
| MySQL | 127.0.0.1:3307 |
| Redis | 127.0.0.1:6380 |

### Seed credentials

Every seeded account uses the password **`password`**. Local development only.

| Role | Email | Name |
|---|---|---|
| Team lead | `lead@example.com` | Tamar Levi |
| Agent | `agent@example.com` | Noa Cohen |
| Other agents | `agent2@example.com` to `agent5@example.com` | Yossi, Dana, Omer, Shira |

The seed creates 600 made-up customers and a few thousand interactions. Names and owners
are the same on every machine. Dates are relative to the moment you seed.

## Three things to try

1. **The daily work.** Sign in as Noa. Search, change a status from the list, open a
   customer and add a call note.
2. **An edit conflict.** Sign in as Noa in a normal window and in a private window, and
   open the same customer in both. Change Company in one and Status in the other, then
   save both. The second save asks you to compare. Choose **Keep mine**, check the form,
   save again: both changes are there.
3. **A retry.** Take the browser offline (DevTools, Network), add an interaction,
   go back online and press **Retry**. This shows recovery from a request that never left.
   The harder case, where the save succeeded and only the reply was lost, is covered by
   tests (`InteractionTest`, `ConcurrencyTest`, `AddInteractionForm.test.tsx`).

Then sign in as Tamar to see every customer, reassign one, archive it and restore it.

## How it is built

```mermaid
flowchart LR
    B["Browser<br/>React, Redux Toolkit, TypeScript"] --> N[nginx]
    N --> A["Laravel API<br/>PHP 8.3"]
    A --> M[("MySQL 8.4<br/>source of truth")]
    A -.-> R[("Redis 7<br/>cache, rate limits, queue")]
    R -.-> W["Queue worker<br/>repair jobs"]
    W --> M
```

MySQL holds everything that must be right. Redis only speeds things up: if it goes down,
the app keeps working from MySQL.

Two rules do most of the work:

- **Retry safety.** Each draft gets an `Idempotency-Key`. A unique constraint on
  `(contact_id, idempotency_key)` makes a second row impossible. A matching retry gets the
  original interaction back. The same key with different content is rejected.
  [Decision 3](DECISIONS.md#3-interaction-creation-idempotency-keys-enforced-by-the-database).
- **Edit safety.** A save carries the version the form opened with. The API checks it
  under a short row lock and answers with a conflict instead of overwriting.
  [Decision 4](DECISIONS.md#4-concurrent-editing-optimistic-locking-saved-under-a-short-row-lock).

## Test commands

With the stack running:

```bash
docker compose exec app php artisan test
docker compose exec app ./vendor/bin/phpstan analyse --memory-limit=1G
docker compose exec app ./vendor/bin/pint --test

docker compose exec frontend npm test
docker compose exec frontend npm run typecheck
docker compose exec frontend npm run lint
docker compose exec frontend npm run build

./scripts/smoke-test.sh    # needs Bash and curl on your machine
```

The tests cover permissions, retry safety, concurrent edits, session changes, pagination
and Redis failure. The backend concurrency tests use separate PHP processes and real MySQL
connections. Tests run in their own database with their own restricted account, so they
cannot touch your demo data.

[GitLab CI](.gitlab-ci.yml) defines install, quality, test and build stages. Its commands
were run locally. The pipeline itself has not run on a GitLab runner.

## Commands

```bash
docker compose up --build -d                               # start in the background
docker compose logs -f app worker                          # follow API and worker logs
docker compose down                                        # stop, keep the data
docker compose exec app php artisan migrate                # run new migrations by hand
docker compose exec app php artisan migrate:fresh --seed   # reset the demo data (deletes your changes)
docker compose down -v                                     # remove everything, start clean
```

## Environment configuration

[backend/.env.example](backend/.env.example) has working local defaults. Startup creates
`backend/.env` and generates the app key if needed.

| Setting | Local behaviour |
|---|---|
| `DB_HOST` / `DB_PORT` | `mysql` / `3306` inside Docker (your machine sees port 3307) |
| `SESSION_DRIVER` | `database`, so a Redis outage signs nobody out |
| `SESSION_DOMAIN`, `SANCTUM_STATEFUL_DOMAINS` | Set for localhost. Change both for another hostname |
| `CACHE_STORE` | `redis_or_compute`: Redis, otherwise computed from MySQL |
| `CACHE_LIMITER_STORE` | `redis_or_database`: API throttling falls back to MySQL |
| `CACHE_LOGIN_LIMITER_STORE` | `database`: login throttling always in MySQL |
| `QUEUE_CONNECTION` | `redis`, for the repair jobs |
| `VITE_PROXY_TARGET` | `http://nginx` in Compose. The UI proxies API calls |

All published ports bind to `127.0.0.1` only.

## Assumptions

Choices the brief left open.

- Agents create customers assigned to themselves. Only team leads assign or reassign, and
  only they see unassigned customers.
- Delete means archive. History stays, and an archived customer is read-only until restored.
- Interactions are append-only. They can be back-dated (from 2000 up to now plus five
  minutes for clock skew).
- Edits, reassignment, archive and restore change the version. Logging an interaction
  does not, so it never causes an edit conflict.
- Times are stored in UTC and shown in the browser's timezone.
- An interaction's timestamp is `occurred_at`. The type `phone` is shown as "Call".

## Known limitations

- **Search scans.** It matches part of a name, email or company, and phone numbers
  whatever their formatting, but not across country codes (`054…` does not find
  `+972-54…`). For a team lead it can scan the whole table.
- **Pages follow the live order.** Next and Previous, no page numbers. A customer who
  moves while you browse can be skipped or shown again. Refresh starts from the top.
- **Status counts** are cached for 30 seconds on the server.
- **An unsent call note survives moving around the app, not a full reload.** Notes are
  never written to browser storage. Unsaved edits to a customer's details are kept for
  the browser tab and cleared at sign-out.
- **Rate-limit counters** are not carried over if Redis fails over to MySQL. Login
  throttling is unaffected.
- **No staff management screen.** Users come from the seeder.
- **Development setup only.** Debug is on and Vite serves the UI. No production image,
  no deployment stage.

## For reviewers: where each requirement lives

| Assessment item | Where to look | Held in place by |
|---|---|---|
| 1. Login and roles, enforced by the backend | `ContactPolicy`, `Contact::visibleTo()`, Sanctum | `AuthenticationTest`, `AuthorizationTest` |
| 2. Contacts API | `routes/api.php`, `ContactController`, Form Requests, API Resources | `ContactWriteTest` |
| 3. List: search, filters, sorts and paging on the server | `ContactListQuery`, `KeysetPaginator` | `ContactListTest` |
| 4. Contact details and timeline, newest first | `InteractionController`, `ContactDetailPage.tsx` | `InteractionTest`, `InteractionTimeline.test.tsx` |
| 5. A retry does not duplicate an interaction | `InteractionRecorder`, unique `(contact_id, idempotency_key)` | `InteractionTest`, `ConcurrencyTest`, `AddInteractionForm.test.tsx`, [Decision 3](DECISIONS.md#3-interaction-creation-idempotency-keys-enforced-by-the-database) |
| 6. Concurrent editing | `ContactUpdater`, `ContactForm.tsx` | `ContactWriteTest`, `ConcurrencyTest`, `ContactDetailPage.test.tsx`, [Decision 4](DECISIONS.md#4-concurrent-editing-optimistic-locking-saved-under-a-short-row-lock) |
| Database: keys, indexes, constraints, seed data | `backend/database/migrations`, `DatabaseSeeder` | [ARCHITECTURE.md](ARCHITECTURE.md), section 2, explains every index |
| Redis: use, expiry, failure | cache, API rate limits, queue | `RedisFailureTest`, [Decision 6](DECISIONS.md#6-redis-what-it-is-used-for-and-what-happens-without-it) |
| Error handling | one error envelope with stable codes | `ErrorEnvelopeTest` |
| Docker | `docker-compose.yml`, `docker/` | [Run it locally](#run-it-locally) |
| GitLab CI | `.gitlab-ci.yml` | commands run locally, not yet on a GitLab runner |
| Scale, incident, decisions, AI use | `ARCHITECTURE.md`, `DECISIONS.md`, `AI_USAGE.md` | |

## More detail

- [ARCHITECTURE.md](ARCHITECTURE.md): what changes at production scale, the measurements,
  and how to investigate a slow Contacts page.
- [DECISIONS.md](DECISIONS.md): eight engineering decisions and what each one costs.
- [AI_USAGE.md](AI_USAGE.md): how I led a team of AI agents (Claude Opus 5.5 building,
  GPT-6 Pro and Claude Fable 5.2 reviewing), what I reviewed, and what was corrected.
- [docs/REFERENCE.md](docs/REFERENCE.md): the API table, project layout, test safety
  layers and the longer notes on assumptions and limits.

The API lives in `backend/`. React features live in `frontend/src/features/`.
