import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closedSignal, scheduledSignal, type LifecycleInput } from '../src/temporal/workflows.js';

const require = createRequire(import.meta.url);
let env: TestWorkflowEnvironment;

beforeAll(async () => {
  // TEMPORAL_TEST_SERVER: a test server already on this computer, instead of downloading one.
  const path = process.env.TEMPORAL_TEST_SERVER;
  env = await TestWorkflowEnvironment.createTimeSkipping(path ? { server: { executable: { type: 'existing-path', path } } } : undefined);
});
afterAll(async () => {
  await env?.teardown();
});

const HOUR = 3600_000;

/** Runs the workflow with recording activities; time is skipped by the test server. */
async function withWorker<T>(fn: (calls: { name: string; at: number }[], taskQueue: string) => Promise<T>): Promise<T> {
  const calls: { name: string; at: number }[] = [];
  const taskQueue = `tq-${Math.random().toString(36).slice(2)}`;
  const worker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue,
    workflowsPath: require.resolve('../src/temporal/workflows.ts'),
    activities: {
      sendReminder: async () => void calls.push({ name: 'reminder', at: (await env.currentTimeMs()) }),
      flagOverdue: async () => void calls.push({ name: 'overdue', at: (await env.currentTimeMs()) }),
    },
  });
  return worker.runUntil(fn(calls, taskQueue));
}

async function input(startInHours: number): Promise<LifecycleInput> {
  const now = await env.currentTimeMs();
  return {
    tenantId: 't1',
    jobId: `job-${Math.random().toString(36).slice(2)}`,
    start: new Date(now + startInHours * HOUR).toISOString(),
    durationMinutes: 60,
    version: 1,
    reminderLeadMinutes: 24 * 60,
    overdueGraceMinutes: 60,
  };
}

describe('jobLifecycle workflow', () => {
  it('reminds a day ahead and flags an unfinished job two hours after it starts', async () => {
    await withWorker(async (calls, taskQueue) => {
      const args = await input(72);
      const handle = await env.client.workflow.start('jobLifecycle', { taskQueue, workflowId: args.jobId, args: [args] });
      const start = Date.parse(args.start);
      await env.sleep(80 * HOUR);
      expect(calls.map((c) => c.name)).toEqual(['reminder', 'overdue']);
      expect(Math.abs(calls[0]!.at - (start - 24 * HOUR))).toBeLessThan(60_000);
      expect(Math.abs(calls[1]!.at - (start + 2 * HOUR))).toBeLessThan(60_000);
      await handle.signal(closedSignal);
      expect(await handle.result()).toBe('flagged_overdue');
    });
  });

  it('ends quietly when the job is closed before anything is due', async () => {
    await withWorker(async (calls, taskQueue) => {
      const args = await input(72);
      const handle = await env.client.workflow.start('jobLifecycle', { taskQueue, workflowId: args.jobId, args: [args] });
      await env.sleep(HOUR);
      await handle.signal(closedSignal);
      expect(await handle.result()).toBe('closed');
      expect(calls).toEqual([]);
    });
  });

  it('follows a reschedule instead of the old time', async () => {
    await withWorker(async (calls, taskQueue) => {
      const args = await input(48);
      const handle = await env.client.workflow.start('jobLifecycle', { taskQueue, workflowId: args.jobId, args: [args] });
      await env.sleep(HOUR);
      const newStart = (await env.currentTimeMs()) + 120 * HOUR;
      await handle.signal(scheduledSignal, { start: new Date(newStart).toISOString(), durationMinutes: 60, version: 3 });
      // A late copy of an older version changes nothing.
      await handle.signal(scheduledSignal, { start: args.start, durationMinutes: 60, version: 2 });
      await env.sleep(60 * HOUR); // past the old reminder time
      expect(calls).toEqual([]);
      await env.sleep(40 * HOUR); // past the new one
      expect(calls.map((c) => c.name)).toEqual(['reminder']);
      expect(Math.abs(calls[0]!.at - (newStart - 24 * HOUR))).toBeLessThan(60_000);
      await handle.signal(closedSignal);
      expect(await handle.result()).toBe('closed');
    });
  });

  it('reminds at once when a job is booked inside the reminder window', async () => {
    await withWorker(async (calls, taskQueue) => {
      const args = await input(2);
      const handle = await env.client.workflow.start('jobLifecycle', { taskQueue, workflowId: args.jobId, args: [args] });
      await env.sleep(HOUR);
      await handle.signal(closedSignal);
      await handle.result();
      // The reminder time had passed at booking, but the visit is still ahead.
      expect(calls.map((c) => c.name)).toEqual(['reminder']);
    });
  });

  it('follows a job that is moved after it was flagged', async () => {
    await withWorker(async (calls, taskQueue) => {
      const args = await input(30);
      const handle = await env.client.workflow.start('jobLifecycle', { taskQueue, workflowId: args.jobId, args: [args] });
      await env.sleep(40 * HOUR);
      expect(calls.map((c) => c.name)).toEqual(['reminder', 'overdue']);
      const newStart = (await env.currentTimeMs()) + 72 * HOUR;
      await handle.signal(scheduledSignal, { start: new Date(newStart).toISOString(), durationMinutes: 60, version: 5 });
      await env.sleep(80 * HOUR);
      expect(calls.map((c) => c.name)).toEqual(['reminder', 'overdue', 'reminder', 'overdue']);
      await handle.signal(closedSignal);
      expect(await handle.result()).toBe('flagged_overdue');
    });
  });
});
