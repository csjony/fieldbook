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

const book = (start: string, minutes = 60, extra: Partial<jobs.NewJobInput> = {}) =>
  inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { customerId: acme.customer.id, title: 'Boiler service', start: at(start), durationMinutes: minutes, ...extra }));

describe('job history', () => {
  it('records every change from the database trigger, plus notes', async () => {
    let job = await book('2026-12-07T09:00:00Z', 60, { technicianId: acme.techA.id, priority: 'urgent' });
    expect(job.priority).toBe('urgent');
    job = await inAcme((tx) => jobs.assignJob(tx, job.id, acme.techB.id, job.version));
    job = await inAcme((tx) => jobs.rescheduleJob(tx, job.id, at('2026-12-07T11:00:00Z'), 90, job.version));
    job = await inAcme((tx) => jobs.updateDetails(tx, job.id, { title: 'Boiler service and flue check', notes: 'Bring a ladder', priority: 'normal' }, job.version));
    job = await inAcme((tx) => jobs.updateStatus(tx, job.id, 'en_route', job.version));
    await inAcme((tx) => jobs.addNote(tx, acme.tenant.id, job.id, 'Customer asked for a morning slot next time'));
    job = await inAcme((tx) => jobs.updateStatus(tx, job.id, 'in_progress', job.version));
    job = await inAcme((tx) => jobs.updateStatus(tx, job.id, 'done', job.version));

    const events = await inAcme((tx) => jobs.listEvents(tx, job.id));
    expect(events.map((e) => e.message)).toEqual([
      'Job booked',
      'Assigned to Ana Ortiz',
      'Assigned to Ben Kowalski',
      'Moved in the schedule',
      'No longer urgent',
      'Technician on the way',
      'Customer asked for a morning slot next time',
      'Work started',
      'Job finished',
    ]);
    expect(job.title).toBe('Boiler service and flue check');

    // History is tenant data like any other.
    expect(await inGlobex(async (tx) => (await tx.query('SELECT id FROM job_events')).rows)).toEqual([]);
    await expect(inAcme((tx) => jobs.updateDetails(tx, job.id, { title: 'x', notes: '', priority: 'normal' }, job.version))).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.message === 'A done job cannot be edited',
    );
  });

  it('refuses empty notes and notes on jobs it cannot see', async () => {
    const job = await book('2026-12-08T09:00:00Z');
    await expect(inAcme((tx) => jobs.addNote(tx, acme.tenant.id, job.id, '   '))).rejects.toBeInstanceOf(AppError);
    await expect(inGlobex((tx) => jobs.addNote(tx, globex.tenant.id, job.id, 'Sneaky'))).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === 'NOT_FOUND',
    );
  });
});

describe('availability', () => {
  it('lists free technicians first and names the job in the way for busy ones', async () => {
    const busy = await book('2026-12-09T10:00:00Z', 120, { technicianId: acme.techA.id, title: 'Heat pump service' });
    const list = await inAcme((tx) => jobs.availability(tx, at('2026-12-09T11:00:00Z'), 60, null));
    expect(list.map((a) => [a.technician.name, a.free, a.conflict])).toEqual([
      ['Ben Kowalski', true, null],
      ['Ana Ortiz', false, 'Heat pump service'],
    ]);

    // A job doesn't block itself when it is being moved.
    const self = await inAcme((tx) => jobs.availability(tx, at('2026-12-09T11:00:00Z'), 60, busy.id));
    expect(self.every((a) => a.free)).toBe(true);

    // Back to back is fine, as with the exclusion constraint.
    const after = await inAcme((tx) => jobs.availability(tx, at('2026-12-09T12:00:00Z'), 30, null));
    expect(after.every((a) => a.free)).toBe(true);
  });
});

describe('customers and reports', () => {
  it('counts a customer\u2019s jobs and finds the last finished visit', async () => {
    const customer = await inAcme((tx) => jobs.createCustomer(tx, acme.tenant.id, { name: 'Riverside Dental', address: '9 Wharf Street' }));
    const make = (start: string) =>
      inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { customerId: customer.id, technicianId: acme.techB.id, title: 'Visit', start: at(start), durationMinutes: 60 }));
    let first = await make('2026-12-01T09:00:00Z');
    await make('2026-12-15T09:00:00Z');
    for (const s of ['en_route', 'in_progress', 'done'] as const) first = await inAcme((tx) => jobs.updateStatus(tx, first.id, s, first.version));

    const found = await inAcme((tx) => jobs.getCustomer(tx, customer.id));
    expect(found).toMatchObject({ name: 'Riverside Dental', jobCount: 2, lastVisit: at('2026-12-01T09:00:00Z') });
    const history = await inAcme((tx) => jobs.customerJobs(tx, customer.id));
    expect(history.map((j) => j.scheduledStart.toISOString())).toEqual(['2026-12-15T09:00:00.000Z', '2026-12-01T09:00:00.000Z']);
    expect(await inGlobex((tx) => jobs.getCustomer(tx, customer.id))).toBeNull();
  });

  it('totals a period and each technician\u2019s booked time', async () => {
    const week = [at('2027-01-04T00:00:00Z'), at('2027-01-11T00:00:00Z')] as const;
    const a = await book('2027-01-04T09:00:00Z', 90, { technicianId: acme.techA.id });
    await book('2027-01-05T09:00:00Z', 60, { technicianId: acme.techA.id, priority: 'urgent' });
    await book('2027-01-06T09:00:00Z', 30);
    const c = await book('2027-01-07T09:00:00Z', 60, { technicianId: acme.techB.id });
    await inAcme((tx) => jobs.updateStatus(tx, c.id, 'cancelled', c.version));
    let done = a;
    for (const s of ['en_route', 'in_progress', 'done'] as const) done = await inAcme((tx) => jobs.updateStatus(tx, done.id, s, done.version));

    const r = await inAcme((tx) => jobs.report(tx, week[0], week[1]));
    expect(r).toMatchObject({ jobs: 4, done: 1, cancelled: 1, open: 2, urgent: 1, unassigned: 1, bookedMinutes: 180 });
    expect(r.technicians.map((t) => [t.technician.name, t.jobs, t.done, t.bookedMinutes])).toEqual([
      ['Ana Ortiz', 2, 1, 150],
      ['Ben Kowalski', 0, 0, 0],
    ]);
  });
});
