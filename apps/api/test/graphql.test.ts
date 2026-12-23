import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { Db } from '../src/db.js';
import type { Job } from '../src/jobs.js';
import type { Lifecycle } from '../src/temporal/lifecycle.js';
import { freshDb, seedTenant, type Seed } from './helpers.js';

let db: Db;
let drop: () => Promise<void>;
let acme: Seed;
let globex: Seed;
const events: string[] = [];
const lifecycle: Lifecycle = {
  started: async (j: Job) => void events.push(`started:${j.title}`),
  rescheduled: async (j: Job) => void events.push(`rescheduled:${j.title}`),
  closed: async (j: Job) => void events.push(`closed:${j.title}:${j.status}`),
};
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  ({ db, drop } = await freshDb());
  acme = await seedTenant(db, 'acme');
  globex = await seedTenant(db, 'globex');
  app = createApp({ db, search: null, lifecycle });
});
afterAll(() => drop());

async function gql(token: string | null, query: string, variables: Record<string, unknown> = {}) {
  const res = await app.fetch('http://test/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ query, variables }),
  });
  return (await res.json()) as { data?: Record<string, any>; errors?: { message: string; extensions?: { code?: string } }[] };
}

const CREATE = `mutation($input: CreateJobInput!) {
  createJob(input: $input) { id title status version durationMinutes scheduledStart customer { name } technician { name } }
}`;

describe('GraphQL API', () => {
  it('requires a valid token', async () => {
    const r = await gql(null, '{ me { slug } }');
    expect(r.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
    expect((await gql('fb_not_a_real_token_at_all_123', '{ me { slug } }')).errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
  });

  it('creates, lists and moves a job, starting and signalling its workflow', async () => {
    const created = await gql(acme.token, CREATE, {
      input: { customerId: acme.customer.id, technicianId: acme.techA.id, title: 'Boiler service', start: '2026-12-10T09:00:00Z', durationMinutes: 90 },
    });
    expect(created.errors).toBeUndefined();
    const job = created.data!.createJob;
    expect(job).toMatchObject({ title: 'Boiler service', status: 'scheduled', durationMinutes: 90, customer: { name: 'Greenway Bakery' }, technician: { name: 'Ana Ortiz' } });

    const list = await gql(acme.token, `{ jobs(from: "2026-12-10T00:00:00Z", to: "2026-12-11T00:00:00Z") { id } }`);
    expect(list.data!.jobs).toEqual([{ id: job.id }]);

    const moved = await gql(acme.token, `mutation($id: ID!, $v: Int!) { rescheduleJob(id: $id, start: "2026-12-10T13:00:00Z", durationMinutes: 60, version: $v) { scheduledStart version } }`, {
      id: job.id,
      v: job.version,
    });
    expect(moved.data!.rescheduleJob).toEqual({ scheduledStart: '2026-12-10T13:00:00.000Z', version: job.version + 1 });
    expect(events).toEqual(['started:Boiler service', 'rescheduled:Boiler service']);
  });

  it('reports a double booking as CONFLICT with a readable message', async () => {
    const input = { customerId: acme.customer.id, technicianId: acme.techB.id, start: '2026-12-11T09:00:00Z', durationMinutes: 60 };
    await gql(acme.token, CREATE, { input: { ...input, title: 'First' } });
    const r = await gql(acme.token, CREATE, { input: { ...input, title: 'Second' } });
    expect(r.errors?.[0]).toMatchObject({ message: 'That technician already has a job at this time', extensions: { code: 'CONFLICT' } });
  });

  it('keeps tenants apart', async () => {
    const r = await gql(globex.token, `{ jobs(from: "2026-12-01T00:00:00Z", to: "2026-12-31T00:00:00Z") { id } technicians { name } customers { name } }`);
    expect(r.data!.jobs).toEqual([]);
    expect(r.data!.technicians).toHaveLength(2);
    expect(r.data!.customers).toEqual([{ name: 'Greenway Bakery' }]);
    const foreign = await gql(globex.token, CREATE, {
      input: { customerId: acme.customer.id, title: 'Steal', start: '2026-12-12T09:00:00Z', durationMinutes: 60 },
    });
    expect(foreign.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });

  it('closes the workflow when a job finishes', async () => {
    const c = await gql(acme.token, CREATE, {
      input: { customerId: acme.customer.id, technicianId: acme.techA.id, title: 'Quick fix', start: '2026-12-13T09:00:00Z', durationMinutes: 30 },
    });
    const { id } = c.data!.createJob;
    let { version } = c.data!.createJob;
    for (const status of ['in_progress', 'done']) {
      const r = await gql(acme.token, `mutation($id: ID!, $s: JobStatus!, $v: Int!) { updateJobStatus(id: $id, status: $s, version: $v) { status version } }`, {
        id,
        s: status,
        v: version,
      });
      expect(r.errors).toBeUndefined();
      version = r.data!.updateJobStatus.version;
    }
    expect(events.at(-1)).toBe('closed:Quick fix:done');
  });

  it('hides internal errors', async () => {
    const r = await gql(acme.token, `{ jobs(from: "not a date", to: "2026-12-31T00:00:00Z") { id } }`);
    expect(r.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    const s = await gql(acme.token, `{ searchJobs(text: "boiler") { id } }`);
    expect(s.errors?.[0]?.extensions?.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('serves history, notes, availability, customers and the report', async () => {
    const created = await gql(acme.token, CREATE, {
      input: { customerId: acme.customer.id, technicianId: acme.techB.id, title: 'Radiator bleed', start: '2026-12-14T09:00:00Z', durationMinutes: 60, priority: 'urgent' },
    });
    const job = created.data!.createJob;

    const note = await gql(acme.token, `mutation($id: ID!) { addJobNote(id: $id, text: "Gate code is on the van") { kind message } }`, { id: job.id });
    expect(note.data!.addJobNote).toEqual({ kind: 'note', message: 'Gate code is on the van' });

    const edited = await gql(
      acme.token,
      `mutation($id: ID!, $v: Int!) { updateJobDetails(id: $id, title: "Bleed all radiators", notes: "Upstairs too", priority: normal, version: $v) { title priority events { kind message } } }`,
      { id: job.id, v: job.version },
    );
    expect(edited.errors).toBeUndefined();
    expect(edited.data!.updateJobDetails.priority).toBe('normal');
    expect(edited.data!.updateJobDetails.events.map((e: { kind: string }) => e.kind)).toEqual(['created', 'assigned', 'note', 'priority']);

    const free = await gql(acme.token, `{ availability(start: "2026-12-14T09:30:00Z", durationMinutes: 30) { technician { name } free conflict } }`);
    expect(free.data!.availability).toEqual([
      { technician: { name: 'Ana Ortiz' }, free: true, conflict: null },
      { technician: { name: 'Ben Kowalski' }, free: false, conflict: 'Bleed all radiators' },
    ]);

    const customer = await gql(acme.token, `query($id: ID!) { customer(id: $id) { name jobCount jobs(limit: 1) { title } } }`, { id: acme.customer.id });
    expect(customer.data!.customer).toMatchObject({ name: 'Greenway Bakery', jobs: [{ title: 'Bleed all radiators' }] });

    const report = await gql(acme.token, `{ report(from: "2026-12-14T00:00:00Z", to: "2026-12-15T00:00:00Z") { jobs bookedMinutes technicians { technician { name } jobs } } }`);
    expect(report.data!.report).toMatchObject({ jobs: 1, bookedMinutes: 60 });
    expect(report.data!.report.technicians).toContainEqual({ technician: { name: 'Ben Kowalski' }, jobs: 1 });

    const sneaky = await gql(globex.token, `query($id: ID!) { customer(id: $id) { name } }`, { id: acme.customer.id });
    expect(sneaky.data!.customer).toBeNull();
  });
});
