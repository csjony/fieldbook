# Fieldbook

**Job scheduling for field service teams: book visits, dispatch technicians and never double-book anyone.**

Fieldbook is a multi-tenant scheduling app for companies that send technicians to customers (heating, plumbing, electrical, cleaning). Dispatchers see the day as a board of technicians, assign and move jobs, and search everything they have booked. Customers get a reminder a day before the visit, and jobs that run long are flagged automatically.

> Portfolio project by Md. Jamshedul Hoque, built with AI-assisted engineering.

[![CI](https://github.com/csjony/fieldbook/actions/workflows/ci.yml/badge.svg)](https://github.com/csjony/fieldbook/actions/workflows/ci.yml)

## Live demo

**[Open the Fieldbook demo](https://csjony.github.io/fieldbook/)** and press *Sign in as the demo dispatcher*. Nothing to install and no account: the page runs the real GraphQL schema and resolvers from `apps/api` against PostgreSQL compiled to WebAssembly ([PGlite](https://pglite.dev)), with the same migration, row-level security policies and double-booking constraint. Try booking Ana Ortiz at 13:30 to see the constraint refuse it, or search for a misspelt "radaitor". Reloading starts fresh.

| Day board | Double booking refused by Postgres |
|---|---|
| [![Day board](https://csjony.github.io/fieldbook/shots/board.png)](https://csjony.github.io/fieldbook/) | [![Double booking](https://csjony.github.io/fieldbook/shots/double-booking.png)](https://csjony.github.io/fieldbook/) |

In the browser build, Temporal and Elasticsearch are swapped for small stand-ins (reminders and overdue flags are seeded; search uses Postgres with typo tolerance). The full stack runs with `docker compose up`, below.

## Stack

| Part | Technology |
|---|---|
| API | TypeScript, Node 22, GraphQL (GraphQL Yoga), zod |
| Data | PostgreSQL 18 with row-level security and an exclusion constraint |
| Search | Elasticsearch 9, fed through a transactional outbox |
| Background work | Temporal workflows (reminders, overdue checks) |
| Web | Vue 3, Vite, Pinia, Vue Router |
| Tests | Vitest against real Postgres and Elasticsearch, Temporal time-skipping tests, Vue Test Utils |

```mermaid
flowchart LR
    W[Vue 3 web app] -- GraphQL + token --> A[API]
    A -- RLS per request --> P[(PostgreSQL)]
    A -- start / signal --> T[Temporal]
    P -- outbox --> K[worker]
    K -- bulk index --> E[(Elasticsearch)]
    T --> K
    K -- reminders, overdue flags --> P
    A -- search ids --> E
```

## Guarantees and where they live

| Promise | How |
|---|---|
| One company never sees another's data | Every request runs in a transaction as a restricted role with `app.tenant_id` set, and every tenant table has a forced row-level security policy. A query that forgets `WHERE tenant_id` still sees only its own rows. Tests check this with raw SQL, cross-tenant writes and ids from another tenant. |
| A technician is never double-booked | A Postgres `EXCLUDE USING gist` constraint on technician and time range (cancelled jobs excluded). Two dispatchers assigning at the same moment: exactly one wins, and the other gets "That technician already has a job at this time". |
| Edits never overwrite each other | Every job has a `version`; updates must send the version they read, or they get a CONFLICT and the board reloads. |
| Status changes make sense | scheduled → en route → in progress → done, with cancel allowed only before work starts. Finished jobs are final. |
| Search never shows another tenant's jobs or stale data | Elasticsearch returns ids filtered by tenant; the jobs themselves are then loaded from Postgres under RLS. Index updates come from an outbox written by a trigger in the same transaction, claimed with `SKIP LOCKED` and marked done only after the bulk write succeeds. |
| Reminders follow the real schedule | One Temporal workflow per job sleeps until the reminder time and then until the overdue check. A reschedule restarts the timers, and finishing or cancelling ends the workflow. |
| Internal errors stay internal | Known errors reach the client with a code (`BAD_USER_INPUT`, `NOT_FOUND`, `CONFLICT`, `UNAUTHENTICATED`); anything else is masked as "Unexpected error." |

## GraphQL API

```graphql
mutation {
  createJob(input: {
    customerId: "…", technicianId: "…", title: "Boiler service",
    start: "2026-12-10T09:00:00Z", durationMinutes: 90
  }) { id status version technician { name } }
}

query { jobs(from: "2026-12-10T00:00:00Z", to: "2026-12-11T00:00:00Z") { title scheduledStart technician { name } } }
query { searchJobs(text: "boiler leeds") { title customer { name } } }   # typo tolerant
```

The full schema is in [`apps/api/src/schema.ts`](apps/api/src/schema.ts). Requests carry `Authorization: Bearer <token>`; tokens are stored only as SHA-256 hashes.

## Run it

```bash
docker compose up --build
docker compose run --rm api node dist/migrate.js --create-tenant demo "Demo Heating"   # prints a token once
open http://localhost:8080        # sign in with the token
```

The stack starts Postgres, Elasticsearch, a Temporal dev server, the API, the worker (Temporal activities and the outbox indexer) and the web app behind nginx.

## Tests

```bash
docker compose up -d postgres elasticsearch
pnpm install
pnpm -r lint && pnpm -r typecheck
pnpm --filter @fieldbook/api test   # 24 tests: RLS, double booking, concurrency, GraphQL, search, workflows
pnpm --filter @fieldbook/web test   # board grouping, GraphQL client, job card
```

The workflow tests use Temporal's time-skipping test server, so "remind a day ahead, flag two hours after start" runs in seconds. They download that server on first run (CI does this; it needs access to temporal.download).

## Project layout

```
apps/api/migrations   schema, RLS policies, exclusion constraint, outbox trigger
apps/api/src          GraphQL schema, job rules, search, outbox, Temporal workflow and activities
apps/api/test         tests against real Postgres and Elasticsearch, workflow tests
apps/web/src          Vue 3 app: day board, job cards, new-job form, search, sign-in
apps/demo             browser build: the API on PGlite behind a fetch hook, demo data, Playwright screenshots
```

## License

MIT
