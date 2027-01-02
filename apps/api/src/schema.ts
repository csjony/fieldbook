import { createSchema } from 'graphql-yoga';
import { withTenant, type Db } from './db.js';
import { AppError } from './errors.js';
import * as jobs from './jobs.js';
import type { Session } from './auth.js';
import type { JobSearch } from './search.js';

export interface Context {
  db: Db;
  session: Session | null;
  search: JobSearch | null;
  loaders: Loaders;
}

/** Collects the ids asked for in one go and loads them with a single query. */
function batched<V>(load: (ids: string[]) => Promise<Map<string, V>>): (id: string) => Promise<V | null> {
  let waiting: Set<string> | null = null;
  let answer: Promise<Map<string, V>>;
  return async (id) => {
    if (!waiting) {
      const ids = (waiting = new Set());
      answer = Promise.resolve().then(() => {
        waiting = null;
        return load([...ids]);
      });
    }
    waiting.add(id);
    return (await answer).get(id) ?? null;
  };
}

/** A day's 50 jobs need two more queries for their customers and technicians, not a hundred. */
export function createLoaders(db: Db, session: Session | null) {
  const inTenant = <V>(load: (tx: jobs.Tx, ids: string[]) => Promise<Map<string, V>>) =>
    batched<V>(async (ids) => (session ? withTenant(db, session.id, (tx) => load(tx, ids)) : new Map<string, V>()));
  return { customer: inTenant(jobs.getCustomers), technician: inTenant(jobs.getTechnicians) };
}
export type Loaders = ReturnType<typeof createLoaders>;

export const typeDefs = /* GraphQL */ `
  scalar DateTime

  enum JobStatus { scheduled en_route in_progress done cancelled }
  enum Priority { normal urgent }

  type Tenant {
    id: ID!
    slug: String!
    name: String!
    "The name on the token you signed in with; the history shows it next to your changes."
    signedInAs: String!
  }
  type Technician { id: ID! name: String! skills: [String!]! active: Boolean! }
  type Customer {
    id: ID!
    name: String!
    address: String!
    "Jobs booked for this customer, cancelled ones left out."
    jobCount: Int!
    "Start of the last finished visit."
    lastVisit: DateTime
    "The customer's jobs, newest first."
    jobs(limit: Int = 20): [Job!]!
  }

  "Something that happened to a job: booked, assigned, status changes, moves, notes."
  type JobEvent {
    id: ID!
    kind: String!
    message: String!
    at: DateTime!
    "Who did it; empty for changes made by the system."
    by: String
  }

  "Whether a technician could take a job at a given time, and what is in the way if not."
  type Availability { technician: Technician! free: Boolean! conflict: String }

  type TechnicianLoad { technician: Technician! jobs: Int! done: Int! bookedMinutes: Int! }

  type Report {
    jobs: Int!
    done: Int!
    cancelled: Int!
    open: Int!
    overdue: Int!
    urgent: Int!
    unassigned: Int!
    bookedMinutes: Int!
    technicians: [TechnicianLoad!]!
  }

  type Job {
    id: ID!
    title: String!
    notes: String!
    status: JobStatus!
    scheduledStart: DateTime!
    scheduledEnd: DateTime!
    durationMinutes: Int!
    overdue: Boolean!
    priority: Priority!
    "Pass back on every change; a stale version is refused so edits never overwrite each other."
    version: Int!
    customer: Customer!
    technician: Technician
    "The job's history, oldest first."
    events: [JobEvent!]!
  }

  type Query {
    me: Tenant!
    technicians: [Technician!]!
    customers: [Customer!]!
    customer(id: ID!): Customer
    "Jobs that overlap [from, to), oldest first. At most 62 days."
    jobs(from: DateTime!, to: DateTime!, technicianId: ID, status: [JobStatus!]): [Job!]!
    job(id: ID!): Job
    "Full-text search over title, customer, address and notes, typo tolerant."
    searchJobs(text: String!, limit: Int = 20): [Job!]!
    "Active technicians, free ones first, for a job at this time. Pass jobId to ignore that job's own booking."
    availability(start: DateTime!, durationMinutes: Int!, jobId: ID): [Availability!]!
    "Totals for jobs starting in [from, to), and each technician's load. At most 92 days."
    report(from: DateTime!, to: DateTime!): Report!
  }

  input CreateJobInput {
    customerId: ID!
    technicianId: ID
    title: String!
    notes: String
    start: DateTime!
    durationMinutes: Int!
    priority: Priority
  }

  type Mutation {
    createTechnician(name: String!, skills: [String!]): Technician!
    createCustomer(name: String!, address: String!): Customer!
    createJob(input: CreateJobInput!): Job!
    assignJob(id: ID!, technicianId: ID, version: Int!): Job!
    updateJobStatus(id: ID!, status: JobStatus!, version: Int!): Job!
    "Leave technicianId out to keep the technician, or pass one (or null) to change both at once."
    rescheduleJob(id: ID!, start: DateTime!, durationMinutes: Int!, technicianId: ID, version: Int!): Job!
    updateJobDetails(id: ID!, title: String!, notes: String!, priority: Priority!, version: Int!): Job!
    addJobNote(id: ID!, text: String!): JobEvent!
  }
`;

function tenantOf(ctx: Context): Session {
  if (!ctx.session) throw new AppError('UNAUTHENTICATED', 'Missing or invalid API token');
  return ctx.session;
}

async function run<T>(ctx: Context, fn: (tx: jobs.Tx, tenant: Session) => Promise<T>): Promise<T> {
  const tenant = tenantOf(ctx);
  return withTenant(ctx.db, tenant.id, (tx) => fn(tx, tenant), tenant.actor);
}

const ZONED = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;
function toDate(v: unknown, field: string): Date {
  const d = new Date(String(v));
  if (!ZONED.test(String(v)) || Number.isNaN(d.getTime())) {
    throw new AppError('BAD_USER_INPUT', `${field} needs a date, a time and a time zone, like 2026-12-10T09:00:00Z`);
  }
  return d;
}

export function buildSchema() {
  return createSchema<Context>({
    typeDefs,
    resolvers: {
      DateTime: {
        // ISO 8601 strings in and out.
        serialize: (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)),
        parseValue: (v: unknown) => v,
        parseLiteral: (ast: { kind: string; value?: string }) => ast.value,
      } as never,
      Job: {
        durationMinutes: (j: jobs.Job) => Math.round((j.scheduledEnd.getTime() - j.scheduledStart.getTime()) / 60_000),
        customer: (j: jobs.Job, _: unknown, ctx: Context) => ctx.loaders.customer(j.customerId),
        technician: (j: jobs.Job, _: unknown, ctx: Context) => (j.technicianId ? ctx.loaders.technician(j.technicianId) : null),
        events: (j: jobs.Job, _: unknown, ctx: Context) => run(ctx, (tx) => jobs.listEvents(tx, j.id)),
      },
      Tenant: { signedInAs: (s: Session) => s.actor },
      Customer: {
        jobCount: (c: jobs.Customer) => c.jobCount ?? 0,
        lastVisit: (c: jobs.Customer) => c.lastVisit ?? null,
        jobs: (c: jobs.Customer, a: { limit: number }, ctx: Context) => run(ctx, (tx) => jobs.customerJobs(tx, c.id, a.limit)),
      },
      Query: {
        me: (_: unknown, __: unknown, ctx: Context) => tenantOf(ctx),
        technicians: (_: unknown, __: unknown, ctx: Context) => run(ctx, (tx) => jobs.listTechnicians(tx)),
        customers: (_: unknown, __: unknown, ctx: Context) => run(ctx, (tx) => jobs.listCustomers(tx)),
        jobs: (_: unknown, a: { from: string; to: string; technicianId?: string; status?: jobs.JobStatus[] }, ctx: Context) =>
          run(ctx, (tx) => jobs.listJobs(tx, { from: toDate(a.from, 'from'), to: toDate(a.to, 'to'), technicianId: a.technicianId, status: a.status })),
        job: (_: unknown, a: { id: string }, ctx: Context) => run(ctx, (tx) => jobs.getJob(tx, a.id)),
        customer: (_: unknown, a: { id: string }, ctx: Context) => run(ctx, (tx) => jobs.getCustomer(tx, a.id)),
        availability: (_: unknown, a: { start: string; durationMinutes: number; jobId?: string | null }, ctx: Context) =>
          run(ctx, (tx) => jobs.availability(tx, toDate(a.start, 'start'), a.durationMinutes, a.jobId ?? null)),
        report: (_: unknown, a: { from: string; to: string }, ctx: Context) =>
          run(ctx, (tx) => jobs.report(tx, toDate(a.from, 'from'), toDate(a.to, 'to'))),
        searchJobs: async (_: unknown, a: { text: string; limit: number }, ctx: Context) => {
          const tenant = tenantOf(ctx);
          if (!ctx.search) throw new AppError('SERVICE_UNAVAILABLE', 'Search is not configured');
          const text = a.text.trim();
          if (text.length < 2 || text.length > 200) throw new AppError('BAD_USER_INPUT', 'Search text must be 2 to 200 characters');
          const ids = await ctx.search.search(tenant.id, text, a.limit);
          return run(ctx, (tx) => jobs.getJobsByIds(tx, ids));
        },
      },
      Mutation: {
        createTechnician: (_: unknown, a: { name: string; skills?: string[] }, ctx: Context) =>
          run(ctx, (tx, t) => jobs.createTechnician(tx, t.id, { name: a.name, skills: a.skills ?? [] })),
        createCustomer: (_: unknown, a: { name: string; address: string }, ctx: Context) =>
          run(ctx, (tx, t) => jobs.createCustomer(tx, t.id, a)),
        // Reminders and overdue checks follow from the outbox (src/outbox.ts), not from here: a job that
        // is saved gets them even if Temporal is down at this moment.
        createJob: (_: unknown, a: { input: jobs.NewJobInput }, ctx: Context) => run(ctx, (tx, t) => jobs.createJob(tx, t.id, a.input)),
        assignJob: (_: unknown, a: { id: string; technicianId?: string | null; version: number }, ctx: Context) =>
          run(ctx, (tx) => jobs.assignJob(tx, a.id, a.technicianId ?? null, a.version)),
        updateJobStatus: (_: unknown, a: { id: string; status: jobs.JobStatus; version: number }, ctx: Context) =>
          run(ctx, (tx) => jobs.updateStatus(tx, a.id, a.status, a.version)),
        rescheduleJob: (_: unknown, a: { id: string; start: string; durationMinutes: number; technicianId?: string | null; version: number }, ctx: Context) =>
          run(ctx, (tx) => jobs.rescheduleJob(tx, a.id, toDate(a.start, 'start'), a.durationMinutes, a.version, a.technicianId)),
        updateJobDetails: (_: unknown, a: { id: string; title: string; notes: string; priority: jobs.Priority; version: number }, ctx: Context) =>
          run(ctx, (tx) => jobs.updateDetails(tx, a.id, { title: a.title, notes: a.notes, priority: a.priority }, a.version)),
        addJobNote: (_: unknown, a: { id: string; text: string }, ctx: Context) =>
          run(ctx, (tx, t) => jobs.addNote(tx, t.id, a.id, a.text)),
      },
    },
  });
}
