import { beforeAll, describe, expect, it } from 'vitest';
import { startBrowserApi } from '../src/browser-api';
import { DEMO_TOKEN } from '../src/seed';

let handle: (r: Request) => Promise<Response>;
async function gql(query: string, variables: Record<string, unknown> = {}, token: string | null = DEMO_TOKEN) {
  const res = await handle(
    new Request('http://fieldbook.local/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ query, variables }),
    }),
  );
  return (await res.json()) as { data?: Record<string, any>; errors?: { message: string; extensions?: { code?: string } }[] };
}

const day = () => {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  return { from: from.toISOString(), to: new Date(from.getTime() + 86_400_000).toISOString() };
};

describe('Fieldbook in the browser', () => {
  beforeAll(async () => {
    handle = await startBrowserApi();
  });

  it('signs in with the demo token and shows today for one company only', async () => {
    const r = await gql(
      `query($from: DateTime!, $to: DateTime!) { me { name } technicians { name } customers { name } jobs(from: $from, to: $to) { title technician { name } } }`,
      day(),
    );
    expect(r.errors).toBeUndefined();
    expect(r.data!.me.name).toBe('Northwind Heating');
    expect(r.data!.technicians).toHaveLength(4);
    expect(r.data!.jobs.length).toBe(12);
    expect(JSON.stringify(r.data)).not.toContain('Another company');
  });

  it('refuses requests without a token', async () => {
    const r = await gql('{ me { name } }', {}, null);
    expect(r.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
  });

  it('refuses a double booking with the database constraint', async () => {
    const r = await gql(`query($from: DateTime!, $to: DateTime!) { technicians { id name } customers { id } jobs(from: $from, to: $to) { scheduledStart technician { name } } }`, day());
    const ana = r.data!.technicians.find((t: { name: string }) => t.name === 'Ana Ortiz');
    const taken = r.data!.jobs.find((j: { technician: { name: string } | null }) => j.technician?.name === 'Ana Ortiz').scheduledStart;
    const created = await gql(
      'mutation($input: CreateJobInput!) { createJob(input: $input) { id } }',
      { input: { customerId: r.data!.customers[0].id, technicianId: ana.id, title: 'Clash', start: taken, durationMinutes: 60 } },
    );
    expect(created.errors?.[0]).toMatchObject({ message: 'That technician already has a job at this time', extensions: { code: 'CONFLICT' } });
  });

  it('finds jobs with a typo', async () => {
    const r = await gql('{ searchJobs(text: "bolier") { title } }');
    expect(r.errors).toBeUndefined();
    expect(r.data!.searchJobs.map((j: { title: string }) => j.title)).toContain('Annual boiler service');
  });

  it('has two weeks of history: job events, customer visits and a weekly report', async () => {
    const r = await gql(`query($from: DateTime!, $to: DateTime!) { jobs(from: $from, to: $to) { title status events { message at by } } }`, day());
    const done = r.data!.jobs.find((j: { title: string }) => j.title === 'Annual boiler service');
    expect(done.events.map((e: { message: string }) => e.message)).toEqual(['Job booked', 'Assigned to Ana Ortiz', 'Technician on the way', 'Work started', 'Job finished', 'Customer happy, booked next year\u2019s service']);
    expect(done.events.map((e: { by: string | null }) => e.by).slice(0, 5)).toEqual(['Dispatch desk', 'Dispatch desk', 'Ana Ortiz', 'Ana Ortiz', 'Ana Ortiz']);
    const times = done.events.map((e: { at: string }) => Date.parse(e.at));
    expect([...times].sort((a, b) => a - b)).toEqual(times);

    const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const report = await gql(`query($f: DateTime!, $t: DateTime!) { report(from: $f, to: $t) { jobs done technicians { technician { name } jobs } } }`, {
      f: weekAgo,
      t: new Date().toISOString(),
    });
    expect(report.errors).toBeUndefined();
    expect(report.data!.report.done).toBeGreaterThan(10);
    expect(report.data!.report.technicians).toHaveLength(4);

    const customers = await gql('{ customers { name jobCount lastVisit } }');
    expect(customers.data!.customers.filter((c: { lastVisit: string | null }) => c.lastVisit).length).toBeGreaterThan(5);
  });
});
