import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '../src/db.js';
import { AppError } from '../src/errors.js';
import * as jobs from '../src/jobs.js';
import { at, freshDb, seedTenant, type Seed } from './helpers.js';

let db: Db;
let drop: () => Promise<void>;
let acme: Seed;
let globex: Seed;

beforeAll(async () => {
  ({ db, drop } = await freshDb());
  acme = await seedTenant(db, 'acme');
  globex = await seedTenant(db, 'globex');
});
afterAll(() => drop());

const inAcme = <T>(fn: (tx: jobs.Tx) => Promise<T>) => withTenant(db, acme.tenant.id, fn);
const inGlobex = <T>(fn: (tx: jobs.Tx) => Promise<T>) => withTenant(db, globex.tenant.id, fn);

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe('row-level security', () => {
  it('hides other tenants rows even from a query with no tenant filter', async () => {
    const job = await inAcme((tx) =>
      jobs.createJob(tx, acme.tenant.id, { customerId: acme.customer.id, title: 'Boiler service', start: at('2026-12-02T09:00:00Z'), durationMinutes: 60 }),
    );
    const seenByGlobex = await inGlobex(async (tx) => (await tx.query('SELECT id FROM jobs')).rows);
    expect(seenByGlobex).toEqual([]);
    expect(await inGlobex((tx) => jobs.getJob(tx, job.id))).toBeNull();
    const tenants = await inGlobex(async (tx) => (await tx.query('SELECT slug FROM tenants')).rows);
    expect(tenants).toEqual([{ slug: 'globex' }]);
  });

  it('refuses to write a row for another tenant', async () => {
    await expect(
      inGlobex((tx) => tx.query('INSERT INTO customers (tenant_id, name, address) VALUES ($1, $2, $3)', [acme.tenant.id, 'Sneaky', 'x'])),
    ).rejects.toThrow(/row-level security/);
  });

  it('does not let a job point at another tenant customer or technician', async () => {
    await expectCode(
      inGlobex((tx) => jobs.createJob(tx, globex.tenant.id, { customerId: acme.customer.id, title: 'x', start: at('2026-12-02T09:00:00Z'), durationMinutes: 60 })),
      'NOT_FOUND',
    );
    await expectCode(
      inGlobex((tx) =>
        jobs.createJob(tx, globex.tenant.id, { customerId: globex.customer.id, technicianId: acme.techA.id, title: 'x', start: at('2026-12-02T09:00:00Z'), durationMinutes: 60 }),
      ),
      'NOT_FOUND',
    );
  });

  it('sees nothing without a tenant set', async () => {
    const tx = await db.connect();
    try {
      await tx.query('BEGIN');
      await tx.query('SET LOCAL ROLE fieldbook_app');
      expect((await tx.query('SELECT * FROM jobs')).rows).toEqual([]);
      await tx.query('ROLLBACK');
    } finally {
      tx.release();
    }
  });
});

describe('scheduling rules', () => {
  it('never double-books a technician', async () => {
    const base = { customerId: acme.customer.id, technicianId: acme.techA.id, durationMinutes: 90 };
    await inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { ...base, title: 'Morning visit', start: at('2026-12-03T09:00:00Z') }));
    await expectCode(
      inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { ...base, title: 'Overlapping visit', start: at('2026-12-03T10:00:00Z') })),
      'CONFLICT',
    );
    // Back-to-back is fine, and so is the other technician at the same time.
    await inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { ...base, title: 'Next visit', start: at('2026-12-03T10:30:00Z') }));
    await inAcme((tx) =>
      jobs.createJob(tx, acme.tenant.id, { ...base, technicianId: acme.techB.id, title: 'Parallel visit', start: at('2026-12-03T10:00:00Z') }),
    );
  });

  it('frees the slot when a job is cancelled', async () => {
    const base = { customerId: acme.customer.id, technicianId: acme.techB.id, durationMinutes: 60 };
    const first = await inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { ...base, title: 'To cancel', start: at('2026-12-04T09:00:00Z') }));
    await inAcme((tx) => jobs.updateStatus(tx, first.id, 'cancelled', first.version));
    await inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { ...base, title: 'Replacement', start: at('2026-12-04T09:00:00Z') }));
  });

  it('two dispatchers assigning at once: exactly one wins', async () => {
    const mk = (title: string) =>
      inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { customerId: acme.customer.id, title, start: at('2026-12-05T13:00:00Z'), durationMinutes: 60 }));
    const [j1, j2] = await Promise.all([mk('Leak A'), mk('Leak B')]);
    const results = await Promise.allSettled([
      inAcme((tx) => jobs.assignJob(tx, j1.id, acme.techA.id, j1.version)),
      inAcme((tx) => jobs.assignJob(tx, j2.id, acme.techA.id, j2.version)),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((failed.reason as AppError).code).toBe('CONFLICT');
  });

  it('rejects a stale version', async () => {
    const job = await inAcme((tx) =>
      jobs.createJob(tx, acme.tenant.id, { customerId: acme.customer.id, title: 'Radiator', start: at('2026-12-06T09:00:00Z'), durationMinutes: 30 }),
    );
    const moved = await inAcme((tx) => jobs.rescheduleJob(tx, job.id, at('2026-12-06T11:00:00Z'), 30, job.version));
    expect(moved.version).toBe(job.version + 1);
    await expectCode(inAcme((tx) => jobs.rescheduleJob(tx, job.id, at('2026-12-06T12:00:00Z'), 30, job.version)), 'CONFLICT');
  });

  it('follows the status rules', async () => {
    let job = await inAcme((tx) =>
      jobs.createJob(tx, acme.tenant.id, { customerId: acme.customer.id, title: 'Service', start: at('2026-12-07T09:00:00Z'), durationMinutes: 30 }),
    );
    await expectCode(inAcme((tx) => jobs.updateStatus(tx, job.id, 'en_route', job.version)), 'BAD_USER_INPUT'); // no technician
    job = await inAcme((tx) => jobs.assignJob(tx, job.id, acme.techB.id, job.version));
    job = await inAcme((tx) => jobs.updateStatus(tx, job.id, 'en_route', job.version));
    job = await inAcme((tx) => jobs.updateStatus(tx, job.id, 'in_progress', job.version));
    await expectCode(inAcme((tx) => jobs.updateStatus(tx, job.id, 'cancelled', job.version)), 'BAD_USER_INPUT');
    job = await inAcme((tx) => jobs.updateStatus(tx, job.id, 'done', job.version));
    await expectCode(inAcme((tx) => jobs.rescheduleJob(tx, job.id, at('2026-12-08T09:00:00Z'), 30, job.version)), 'BAD_USER_INPUT');
  });

  it('validates input', async () => {
    await expectCode(
      inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { customerId: acme.customer.id, title: ' ', start: at('2026-12-08T09:00:00Z'), durationMinutes: 60 })),
      'BAD_USER_INPUT',
    );
    await expectCode(
      inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { customerId: acme.customer.id, title: 'Long', start: at('2026-12-08T09:00:00Z'), durationMinutes: 900 })),
      'BAD_USER_INPUT',
    );
    await expectCode(inAcme((tx) => jobs.listJobs(tx, { from: at('2026-12-02'), to: at('2026-12-01') })), 'BAD_USER_INPUT');
  });

  it('every change lands in the outbox', async () => {
    const { rows } = await db.query<{ n: string }>('SELECT count(*) AS n FROM outbox');
    expect(Number(rows[0]!.n)).toBeGreaterThan(5);
  });
});

describe('status table', () => {
  it('matches the documented rules', () => {
    expect(jobs.canTransition('scheduled', 'en_route')).toBe(true);
    expect(jobs.canTransition('in_progress', 'cancelled')).toBe(false);
    expect(jobs.canTransition('done', 'scheduled')).toBe(false);
  });
});
