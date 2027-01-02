import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { Db } from '../src/db.js';
import { createToken, revokeToken } from '../src/auth.js';
import { freshDb, seedTenant, type Seed } from './helpers.js';

let db: Db;
let drop: () => Promise<void>;
let acme: Seed;
let globex: Seed;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  ({ db, drop } = await freshDb());
  acme = await seedTenant(db, 'acme');
  globex = await seedTenant(db, 'globex');
  app = createApp({ db, search: null });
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

  it('creates, lists and moves a job', async () => {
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

  it('moves a job to another time and technician in one step', async () => {
    const mk = async (title: string, technicianId: string, start: string) =>
      (await gql(acme.token, CREATE, { input: { customerId: acme.customer.id, technicianId, title, start, durationMinutes: 60 } })).data!.createJob;
    const job = await mk('To Ben, later', acme.techA.id, '2026-11-16T09:00:00Z');
    await mk('In the way at Ana', acme.techA.id, '2026-11-16T13:00:00Z');
    const moved = await gql(
      acme.token,
      `mutation($id: ID!, $t: ID, $v: Int!) { rescheduleJob(id: $id, start: "2026-11-16T13:00:00Z", durationMinutes: 60, technicianId: $t, version: $v) { technician { name } version } }`,
      { id: job.id, t: acme.techB.id, v: job.version },
    );
    // Moving first and assigning second would have clashed with Ana's 13:00.
    expect(moved.data?.rescheduleJob).toEqual({ technician: { name: 'Ben Kowalski' }, version: job.version + 1 });
  });

  it('says who made each change, until their token is taken back', async () => {
    const token = await createToken(db, 'acme', 'Robin');
    const job = (await gql(acme.token, CREATE, { input: { customerId: acme.customer.id, title: 'Two people on it', start: '2026-11-17T09:00:00Z', durationMinutes: 60 } })).data!.createJob;
    const note = await gql(token, `mutation($id: ID!) { addJobNote(id: $id, text: "Key is with the neighbour") { by } }`, { id: job.id });
    expect(note.data!.addJobNote).toEqual({ by: 'Robin' });
    const seen = await gql(acme.token, `query($id: ID!) { me { signedInAs } job(id: $id) { events { message by } } }`, { id: job.id });
    expect(seen.data!.me.signedInAs).toBe('Office');
    expect(seen.data!.job.events).toEqual([
      { message: 'Job booked', by: 'Office' },
      { message: 'Key is with the neighbour', by: 'Robin' },
    ]);

    expect(await revokeToken(db, 'acme', 'Robin')).toBe(true);
    expect((await gql(token, '{ me { slug } }')).errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
    expect(await revokeToken(db, 'acme', 'Robin')).toBe(false);
  });

  it('refuses times without a zone, ids that are none, and technicians who left', async () => {
    const input = { customerId: acme.customer.id, title: 'Visit', start: '2026-12-18T09:00:00Z', durationMinutes: 60 };
    for (const start of ['2026-12-18T09:00', '2026-12-18', 'Dec 18, 9am', '2026-13-40T09:00:00Z']) {
      expect((await gql(acme.token, CREATE, { input: { ...input, start } })).errors?.[0], start).toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
    }
    expect((await gql(acme.token, '{ customer(id: "42") { name } }')).errors?.[0]?.message).not.toBe('Unexpected error.');

    const gone = (await gql(acme.token, 'mutation { createTechnician(name: "Left in May") { id } }')).data!.createTechnician.id;
    await db.query('UPDATE technicians SET active = false WHERE id = $1', [gone]);
    expect((await gql(acme.token, CREATE, { input: { ...input, technicianId: gone } })).errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });

  it('loads a day with a handful of queries, however many jobs it has', async () => {
    for (let i = 0; i < 12; i++) {
      await gql(acme.token, CREATE, { input: { customerId: acme.customer.id, technicianId: acme.techA.id, title: `Visit ${i}`, start: new Date(Date.UTC(2026, 10, 20, 6 + i)).toISOString(), durationMinutes: 60 } });
    }
    let connections = 0;
    const counting = new Proxy(db, { get: (t, k) => (k === 'connect' ? () => (connections++, t.connect()) : typeof t[k as keyof Db] === 'function' ? (t[k as keyof Db] as () => void).bind(t) : t[k as keyof Db]) });
    const one = createApp({ db: counting, search: null });
    const res = await one.fetch('http://test/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${acme.token}` },
      body: JSON.stringify({ query: '{ jobs(from: "2026-11-20T00:00:00Z", to: "2026-11-21T00:00:00Z") { customer { name } technician { name } } }' }),
    });
    expect(((await res.json()) as { data: { jobs: unknown[] } }).data.jobs).toHaveLength(12);
    expect(connections).toBe(3);
  });

  it('refuses queries that go round in circles', async () => {
    const r = await gql(acme.token, '{ customers { jobs { customer { jobs { customer { name } } } } } }');
    expect(r.errors?.[0]?.message).toContain('nested more than');
    const viaFragment = await gql(acme.token, 'query { customers { ...c } } fragment c on Customer { jobs { customer { jobs { customer { name } } } } }');
    expect(viaFragment.errors?.[0]?.message).toContain('nested more than');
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
