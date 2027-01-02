<div align="center">

# Fieldbook

**Job scheduling for field service teams: book visits, dispatch technicians and never double-book anyone.**

<p><a href="https://csjony.github.io/fieldbook/"><img alt="Try it" src="https://img.shields.io/badge/Try%20it-in%20your%20browser-1e293b?style=for-the-badge"></a></p>

<p><a href="https://github.com/csjony/fieldbook/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/csjony/fieldbook/actions/workflows/ci.yml/badge.svg"></a>
<a href="https://github.com/csjony/fieldbook/actions/workflows/pages.yml"><img alt="Demo site build" src="https://github.com/csjony/fieldbook/actions/workflows/pages.yml/badge.svg"></a><br>
<img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
<img alt="Vue 3" src="https://img.shields.io/badge/Vue%203-4FC08D?style=flat-square&logo=vuedotjs&logoColor=white">
<img alt="GraphQL" src="https://img.shields.io/badge/GraphQL-E10098?style=flat-square&logo=graphql&logoColor=white">
<img alt="PostgreSQL RLS" src="https://img.shields.io/badge/PostgreSQL%20RLS-4169E1?style=flat-square&logo=postgresql&logoColor=white">
<img alt="Temporal" src="https://img.shields.io/badge/Temporal-000000?style=flat-square">
<img alt="Elasticsearch" src="https://img.shields.io/badge/Elasticsearch-005571?style=flat-square&logo=elasticsearch&logoColor=white">
<img alt="license MIT" src="https://img.shields.io/badge/license%20MIT-64748b?style=flat-square"></p>

</div>

> Portfolio project, built with AI-assisted engineering.

![Fieldbook walkthrough: the day board, a job, a new job, a double booking refused, customers and reports](docs/walkthrough.gif)

The demo needs no install or account: the page runs the real GraphQL schema and resolvers on PGlite (PostgreSQL in WebAssembly) in your browser. Press *Sign in as the demo dispatcher*.

## For reviewers

**What it shows, in 30 seconds**

- Multi-tenancy enforced by PostgreSQL row-level security, so one company can never read another's jobs, whatever the query.
- An exclusion constraint that makes a technician's double booking impossible.
- Durable workflows in Temporal for reminders and overdue jobs. Both they and Elasticsearch are fed from an outbox, so a job booked while either is down still gets its reminder and turns up in search.
- A typed GraphQL API with Zod validation, and tests against a real database.

**Code worth reading**

| File | Why |
| --- | --- |
| [`apps/api/migrations/001_schema.sql`](apps/api/migrations/001_schema.sql#L60) | The no-double-booking constraint and row-level security |
| [`apps/api/src/jobs.ts`](apps/api/src/jobs.ts) | Job rules: status transitions, assignment and validation |
| [`apps/api/src/temporal/workflows.ts`](apps/api/src/temporal/workflows.ts) | The job lifecycle as a Temporal workflow |
| [`apps/api/src/outbox.ts`](apps/api/src/outbox.ts) | The outbox that keeps search and the workflows in step |
| [`apps/api/test/jobs.db.test.ts`](apps/api/test/jobs.db.test.ts) | Tests against PostgreSQL |

## Live demo

**[Open the Fieldbook demo](https://csjony.github.io/fieldbook/)** and press *Sign in as the demo dispatcher*. Nothing to install and no account: the page runs the real GraphQL schema and resolvers from `apps/api` against PostgreSQL compiled to WebAssembly ([PGlite](https://pglite.dev)), with the same migrations, row-level security policies, history trigger and double-booking constraint, and two weeks of a made-up heating company's work. Open a job to see its history, move "Boiler pressure keeps dropping" to 10:00 to see Postgres refuse the double booking, or search for a misspelt "radaitor". Reloading starts fresh.

| Day board | A job, its history and who is free |
|---|---|
| [![Day board](https://csjony.github.io/fieldbook/shots/board.png)](https://csjony.github.io/fieldbook/) | [![Job drawer](https://csjony.github.io/fieldbook/shots/drawer.png)](https://csjony.github.io/fieldbook/) |

| Customers and their visits | Technician load for a week |
|---|---|
| [![Customers](https://csjony.github.io/fieldbook/shots/customers.png)](https://csjony.github.io/fieldbook/) | [![Reports](https://csjony.github.io/fieldbook/shots/reports.png)](https://csjony.github.io/fieldbook/) |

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
    P -- outbox --> K[worker]
    K -- bulk index --> E[(Elasticsearch)]
    K -- start / signal --> T[Temporal]
    T -- timers --> K
    K -- reminders, overdue flags --> P
    A -- search ids --> E
```

## What a dispatcher can do

- **Day board**: a timeline from 08:00 to 18:00 (wider when a job falls outside), one lane per technician with booked hours, an Unassigned lane, status colours, urgent and overdue marks, and a line at the current time.
- **Job drawer**: the job's details and next steps (on the way, start, finish, cancel); **who can take it**, with every technician free or busy at that time and the job in the way; move it; edit it; mark it urgent; add notes; and its full history, with who made each change.
- **Booking**: a new job shows who is free at the chosen time, so a busy technician can't be picked.
- **Customers**: every customer with their number of jobs and last visit; each customer's upcoming jobs and history, a click away from the board.
- **Reports**: a week's jobs, how many were finished, booked hours, what needs attention, and each technician's load against a 40-hour week.
- **Search**: typo-tolerant search over jobs, customers, addresses and notes.

## Guarantees and where they live

| Promise | How |
|---|---|
| One company never sees another's data | Every request runs in a transaction as a restricted role with `app.tenant_id` set, and every tenant table has a forced row-level security policy. A query that forgets `WHERE tenant_id` still sees only its own rows. Tests check this with raw SQL, cross-tenant writes and ids from another tenant. |
| A technician is never double-booked | A Postgres `EXCLUDE USING gist` constraint on technician and time range (cancelled jobs excluded). Two dispatchers assigning at the same moment: exactly one wins, and the other gets "That technician already has a job at this time". |
| Edits never overwrite each other | Every job has a `version`; updates must send the version they read, or they get a CONFLICT and the board reloads. |
| Every change leaves a trace | A trigger on `jobs` writes the history (booked, assigned, status changes, moves, priority) in the same transaction, so no code path can change a job silently. Each line names the person whose token made the change, or nobody when the system did. Notes are added through the API; the app role can add history but never edit it. |
| "Free" really means bookable | Availability uses the same overlap rule as the exclusion constraint, and leaves out the job being moved, so a technician shown as free can be booked. |
| Status changes make sense | scheduled → en route → in progress → done, with cancel allowed only before work starts. Finished jobs are final. |
| Search never shows another tenant's jobs or stale data | Elasticsearch returns ids filtered by tenant; the jobs themselves are then loaded from Postgres under RLS. Index updates come from an outbox written by a trigger in the same transaction, claimed with `SKIP LOCKED` and marked done only after the bulk write succeeds. They carry the job's version, so with two workers an older copy never replaces a newer one. |
| Reminders follow the real schedule | One Temporal workflow per job sleeps until the reminder time and then until the overdue check. The worker starts and updates it from the outbox, never the request, so an outage delays it and loses nothing. A reschedule restarts the timers, also after the job was flagged, and finishing or cancelling ends the workflow. Each notice is stored once per planned start, however often Temporal retries. |
| One request can't overload the API | Customers and technicians of a day's jobs are loaded together, so 50 jobs take three transactions, not a hundred. Queries nested more than five levels deep are refused. |
| A time means what it says | Times without a zone are refused rather than read in the server's own. |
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
query { job(id: "…") { title events { kind message at by } } }
query { availability(start: "2026-12-10T13:30:00Z", durationMinutes: 60) { technician { name } free conflict } }
query { report(from: "2026-12-07T00:00:00Z", to: "2026-12-14T00:00:00Z") { done bookedMinutes technicians { technician { name } bookedMinutes } } }
mutation { addJobNote(id: "…", text: "Parts ordered") { at } }
```

The full schema is in [`apps/api/src/schema.ts`](apps/api/src/schema.ts). Requests carry `Authorization: Bearer <token>`; tokens are stored only as SHA-256 hashes. Everyone gets their own, and losing one person's access doesn't touch the others:

```bash
docker compose run --rm api node dist/migrate.js --create-token demo "Robin"
docker compose run --rm api node dist/migrate.js --revoke-token demo "Robin"
```

## Run it

```bash
docker compose up --build
docker compose run --rm api node dist/migrate.js --create-tenant demo "Demo Heating"   # prints a token once
open http://localhost:8080        # sign in with the token
```

The stack starts Postgres, Elasticsearch, a Temporal dev server, the API, the worker (Temporal activities and the two outbox readers) and the web app behind nginx.

## Tests

```bash
docker compose up -d postgres elasticsearch
pnpm install
pnpm -r lint && pnpm -r typecheck
pnpm --filter @fieldbook/api test   # RLS, double booking, concurrency, history, availability, reports, GraphQL, search, follow-ups, workflows
pnpm --filter @fieldbook/web test   # timeline layout, GraphQL client, store, job drawer
pnpm --filter @fieldbook/demo test  # the whole API on PGlite, as the browser demo runs it
```

The workflow tests use Temporal's time-skipping test server, so "remind a day ahead, flag two hours after start" runs in seconds. They download that server on first run (CI does this; it needs access to temporal.download), or use one you already have with `TEMPORAL_TEST_SERVER=/path/to/temporal-test-server`.

## Project layout

```
apps/api/migrations   schema, RLS policies, exclusion constraint, outbox trigger, job history trigger
apps/api/src          GraphQL schema, job rules, search, outbox, Temporal workflow and activities
apps/api/test         tests against real Postgres and Elasticsearch, workflow tests
apps/web/src          Vue 3 app: day timeline, job drawer, new-job form, customers, reports, search, sign-in
apps/demo             browser build: the API on PGlite behind a fetch hook, demo data, Playwright screenshots
```

## License

MIT
