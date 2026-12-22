import { createSchema } from 'graphql-yoga';
import { withTenant, type Db } from './db.js';
import { AppError } from './errors.js';
import * as jobs from './jobs.js';
import type { Tenant } from './auth.js';
import type { JobSearch } from './search.js';
import type { Lifecycle } from './temporal/lifecycle.js';

export interface Context {
  db: Db;
  tenant: Tenant | null;
  search: JobSearch | null;
  lifecycle: Lifecycle;
}

export const typeDefs = /* GraphQL */ `
  scalar DateTime

  enum JobStatus { scheduled en_route in_progress done cancelled }

  type Tenant { id: ID! slug: String! name: String! }
  type Technician { id: ID! name: String! skills: [String!]! active: Boolean! }
  type Customer { id: ID! name: String! address: String! }

  type Job {
    id: ID!
    title: String!
    notes: String!
    status: JobStatus!
    scheduledStart: DateTime!
    scheduledEnd: DateTime!
    durationMinutes: Int!
    overdue: Boolean!
    "Pass back on every change; a stale version is refused so edits never overwrite each other."
    version: Int!
    customer: Customer!
    technician: Technician
  }

  type Query {
    me: Tenant!
    technicians: [Technician!]!
    customers: [Customer!]!
    "Jobs that overlap [from, to), oldest first. At most 62 days."
    jobs(from: DateTime!, to: DateTime!, technicianId: ID, status: [JobStatus!]): [Job!]!
    job(id: ID!): Job
    "Full-text search over title, customer, address and notes, typo tolerant."
    searchJobs(text: String!, limit: Int = 20): [Job!]!
  }

  input CreateJobInput {
    customerId: ID!
    technicianId: ID
    title: String!
    notes: String
    start: DateTime!
    durationMinutes: Int!
  }

  type Mutation {
    createTechnician(name: String!, skills: [String!]): Technician!
    createCustomer(name: String!, address: String!): Customer!
    createJob(input: CreateJobInput!): Job!
    assignJob(id: ID!, technicianId: ID, version: Int!): Job!
    updateJobStatus(id: ID!, status: JobStatus!, version: Int!): Job!
    rescheduleJob(id: ID!, start: DateTime!, durationMinutes: Int!, version: Int!): Job!
  }
`;

function tenantOf(ctx: Context): Tenant {
  if (!ctx.tenant) throw new AppError('UNAUTHENTICATED', 'Missing or invalid API token');
  return ctx.tenant;
}

async function run<T>(ctx: Context, fn: (tx: jobs.Tx, tenant: Tenant) => Promise<T>): Promise<T> {
  const tenant = tenantOf(ctx);
  return withTenant(ctx.db, tenant.id, (tx) => fn(tx, tenant));
}

function toDate(v: unknown, field: string): Date {
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw new AppError('BAD_USER_INPUT', `${field} is not a valid date-time`);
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
        customer: (j: jobs.Job, _: unknown, ctx: Context) =>
          run(ctx, async (tx) => (await jobs.getCustomers(tx, [j.customerId])).get(j.customerId)),
        technician: (j: jobs.Job, _: unknown, ctx: Context) =>
          j.technicianId
            ? run(ctx, async (tx) => (await tx.query('SELECT id, name, skills, active FROM technicians WHERE id = $1', [j.technicianId])).rows[0] ?? null)
            : null,
      },
      Query: {
        me: (_: unknown, __: unknown, ctx: Context) => tenantOf(ctx),
        technicians: (_: unknown, __: unknown, ctx: Context) => run(ctx, (tx) => jobs.listTechnicians(tx)),
        customers: (_: unknown, __: unknown, ctx: Context) => run(ctx, (tx) => jobs.listCustomers(tx)),
        jobs: (_: unknown, a: { from: string; to: string; technicianId?: string; status?: jobs.JobStatus[] }, ctx: Context) =>
          run(ctx, (tx) => jobs.listJobs(tx, { from: toDate(a.from, 'from'), to: toDate(a.to, 'to'), technicianId: a.technicianId, status: a.status })),
        job: (_: unknown, a: { id: string }, ctx: Context) => run(ctx, (tx) => jobs.getJob(tx, a.id)),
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
        createJob: async (_: unknown, a: { input: jobs.NewJobInput }, ctx: Context) => {
          const job = await run(ctx, (tx, t) => jobs.createJob(tx, t.id, a.input));
          await ctx.lifecycle.started(job);
          return job;
        },
        assignJob: (_: unknown, a: { id: string; technicianId?: string | null; version: number }, ctx: Context) =>
          run(ctx, (tx) => jobs.assignJob(tx, a.id, a.technicianId ?? null, a.version)),
        updateJobStatus: async (_: unknown, a: { id: string; status: jobs.JobStatus; version: number }, ctx: Context) => {
          const job = await run(ctx, (tx) => jobs.updateStatus(tx, a.id, a.status, a.version));
          if (job.status === 'done' || job.status === 'cancelled') await ctx.lifecycle.closed(job);
          return job;
        },
        rescheduleJob: async (_: unknown, a: { id: string; start: string; durationMinutes: number; version: number }, ctx: Context) => {
          const job = await run(ctx, (tx) => jobs.rescheduleJob(tx, a.id, toDate(a.start, 'start'), a.durationMinutes, a.version));
          await ctx.lifecycle.rescheduled(job);
          return job;
        },
      },
    },
  });
}
