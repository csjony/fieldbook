import { Client, WorkflowNotFoundError } from '@temporalio/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '../src/db.js';
import * as jobs from '../src/jobs.js';
import { followChanges, pruneOutbox } from '../src/outbox.js';
import { createActivities } from '../src/temporal/activities.js';
import { TemporalLifecycle } from '../src/temporal/lifecycle.js';
import { at, freshDb, seedTenant, type Seed } from './helpers.js';

let db: Db;
let drop: () => Promise<void>;
let acme: Seed;
beforeAll(async () => {
  ({ db, drop } = await freshDb());
  acme = await seedTenant(db, 'acme');
});
afterAll(() => drop());
beforeEach(() => db.query('DELETE FROM outbox'));

const inAcme = <T>(fn: (tx: jobs.Tx) => Promise<T>) => withTenant(db, acme.tenant.id, fn);
const book = (title: string, start: string) =>
  inAcme((tx) => jobs.createJob(tx, acme.tenant.id, { customerId: acme.customer.id, title, start: at(start), durationMinutes: 60 }));
const notices = async (jobId: string) =>
  (await db.query<{ kind: string }>('SELECT kind FROM notifications WHERE job_id = $1 ORDER BY id', [jobId])).rows.map((r) => r.kind);

describe('following jobs through the outbox', () => {
  it('a job booked while Temporal is down still gets its workflow', async () => {
    const job = await book('Booked in an outage', '2027-02-01T09:00:00Z');
    await expect(followChanges(db, { sync: () => Promise.reject(new Error('Temporal is down')) })).rejects.toThrow('down');

    const seen: string[] = [];
    const lifecycle = { sync: async (j: jobs.Job) => void seen.push(`${j.id}@${j.version}`) };
    expect(await followChanges(db, lifecycle)).toBe(1);
    expect(seen).toEqual([`${job.id}@${job.version}`]);
    expect(await followChanges(db, lifecycle)).toBe(0);
  });

  it('keeps rows until both readers are done with them', async () => {
    await book('Old news', '2027-02-02T09:00:00Z');
    await db.query("UPDATE outbox SET processed_at = now() - interval '8 days'");
    expect(await pruneOutbox(db)).toBe(0);
    await db.query('UPDATE outbox SET followed_at = now()');
    expect(await pruneOutbox(db)).toBe(1);
  });

  it('starts or updates an open job\'s workflow, and ends a closed one\'s', async () => {
    const calls: unknown[] = [];
    const client = {
      workflow: {
        signalWithStart: async (_: string, o: { workflowId: string; signalArgs: unknown[] }) => void calls.push([o.workflowId, ...o.signalArgs]),
        getHandle: (id: string) => ({
          signal: async () => {
            calls.push([id, 'closed']);
            throw new WorkflowNotFoundError('already ended', id, undefined);
          },
        }),
      },
    } as unknown as Client;
    const lifecycle = new TemporalLifecycle(client, 'q', { reminderLeadMinutes: 60, overdueGraceMinutes: 60 });
    const job = await book('Followed', '2027-02-03T09:00:00Z');
    await lifecycle.sync(job);
    const cancelled = await inAcme((tx) => jobs.updateStatus(tx, job.id, 'cancelled', job.version));
    await lifecycle.sync(cancelled); // the workflow having ended already is fine
    expect(calls).toEqual([
      [`job-${job.id}`, { start: '2027-02-03T09:00:00.000Z', durationMinutes: 60, version: job.version }],
      [`job-${job.id}`, 'closed'],
    ]);
  });
});

describe('activities', () => {
  const start = '2027-02-04T09:00:00.000Z';

  it('leave one notice when Temporal runs them twice', async () => {
    const job = await book('Reminded', start);
    const { sendReminder, flagOverdue } = createActivities(db);
    for (let i = 0; i < 2; i++) await sendReminder(acme.tenant.id, job.id, start);
    for (let i = 0; i < 2; i++) await flagOverdue(acme.tenant.id, job.id, start);
    expect(await notices(job.id)).toEqual(['reminder', 'overdue']);
    expect((await inAcme((tx) => jobs.getJob(tx, job.id)))!.overdue).toBe(true);
  });

  it('do nothing for a job that has moved or is over', async () => {
    const { sendReminder, flagOverdue } = createActivities(db);
    const moved = await book('Moved', start);
    await inAcme((tx) => jobs.rescheduleJob(tx, moved.id, at('2027-02-05T09:00:00Z'), 60, moved.version));
    const cancelled = await book('Cancelled', start);
    await inAcme((tx) => jobs.updateStatus(tx, cancelled.id, 'cancelled', cancelled.version));
    for (const j of [moved, cancelled]) {
      await sendReminder(acme.tenant.id, j.id, start);
      await flagOverdue(acme.tenant.id, j.id, start);
      expect(await notices(j.id)).toEqual([]);
      expect((await inAcme((tx) => jobs.getJob(tx, j.id)))!.overdue).toBe(false);
    }
  });
});
