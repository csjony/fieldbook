import { condition, defineSignal, proxyActivities, setHandler } from '@temporalio/workflow';
import type { createActivities } from './activities.js';

const { sendReminder, flagOverdue } = proxyActivities<ReturnType<typeof createActivities>>({
  startToCloseTimeout: '30 seconds',
  retry: { maximumAttempts: 10, initialInterval: '5 seconds' },
});

export interface LifecycleInput {
  tenantId: string;
  jobId: string;
  start: string;
  durationMinutes: number;
  reminderLeadMinutes: number;
  overdueGraceMinutes: number;
}

export const rescheduledSignal = defineSignal<[{ start: string; durationMinutes: number }]>('rescheduled');
export const closedSignal = defineSignal('closed');

/**
 * Follows one job from booking to completion: reminds the customer before
 * the visit and flags the job if it is still open well after its planned
 * end. Rescheduling restarts the timers; finishing or cancelling ends it.
 */
export async function jobLifecycle(input: LifecycleInput): Promise<'closed' | 'flagged_overdue'> {
  let start = Date.parse(input.start);
  let duration = input.durationMinutes;
  let closed = false;
  let changes = 0;
  setHandler(rescheduledSignal, (s) => {
    start = Date.parse(s.start);
    duration = s.durationMinutes;
    changes++;
  });
  setHandler(closedSignal, () => {
    closed = true;
  });

  // Wait until `at`; returns false if closed, true when the time came.
  // A reschedule while waiting makes the caller recompute the target.
  const waitUntil = async (at: () => number): Promise<'due' | 'changed' | 'closed'> => {
    const seen = changes;
    const ms = at() - Date.now();
    if (ms > 0) {
      const interrupted = await condition(() => closed || changes !== seen, ms);
      if (closed) return 'closed';
      if (interrupted) return 'changed';
    }
    return closed ? 'closed' : 'due';
  };

  let reminded = false;
  for (;;) {
    if (!reminded) {
      const r = await waitUntil(() => start - input.reminderLeadMinutes * 60_000);
      if (r === 'closed') return 'closed';
      if (r === 'changed') continue;
      // Only remind if the visit is still ahead (no reminder for a job booked late).
      if (Date.now() < start) await sendReminder(input.tenantId, input.jobId);
      reminded = true;
    }
    const r = await waitUntil(() => start + (duration + input.overdueGraceMinutes) * 60_000);
    if (r === 'closed') return 'closed';
    if (r === 'changed') {
      // Moved far enough out that the customer should be reminded again.
      if (Date.now() < start - input.reminderLeadMinutes * 60_000) reminded = false;
      continue;
    }
    await flagOverdue(input.tenantId, input.jobId);
    await condition(() => closed);
    return 'flagged_overdue';
  }
}
