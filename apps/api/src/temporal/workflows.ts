import { condition, defineSignal, proxyActivities, setHandler } from '@temporalio/workflow';
import type { createActivities } from './activities.js';

const { sendReminder, flagOverdue } = proxyActivities<ReturnType<typeof createActivities>>({
  startToCloseTimeout: '30 seconds',
  retry: { maximumAttempts: 10, initialInterval: '5 seconds' },
});

/** When the visit is, as of one version of the job. */
export interface Plan {
  start: string;
  durationMinutes: number;
  version: number;
}

export interface LifecycleInput extends Plan {
  tenantId: string;
  jobId: string;
  reminderLeadMinutes: number;
  overdueGraceMinutes: number;
}

export const scheduledSignal = defineSignal<[Plan]>('scheduled');
export const closedSignal = defineSignal('closed');

/**
 * Follows one job from booking to completion: reminds the customer before
 * the visit and flags the job if it is still open well after its planned
 * end. Rescheduling restarts the timers, also after a job was flagged;
 * finishing or cancelling ends it.
 */
export async function jobLifecycle(input: LifecycleInput): Promise<'closed' | 'flagged_overdue'> {
  let { start, durationMinutes, version } = input;
  let closed = false;
  let moves = 0;
  setHandler(scheduledSignal, (plan) => {
    // Every change to the job arrives here, sometimes twice or out of order. Only a newer plan with
    // another time is a move.
    if (plan.version <= version) return;
    version = plan.version;
    if (plan.start === start && plan.durationMinutes === durationMinutes) return;
    ({ start, durationMinutes } = plan);
    moves++;
  });
  setHandler(closedSignal, () => {
    closed = true;
  });

  const startMs = () => Date.parse(start);
  /** Waits for a moment, and says what came first: the moment, a move of the job, or its end. */
  const waitUntil = async (at: number): Promise<'due' | 'moved' | 'closed'> => {
    const seen = moves;
    const ms = at - Date.now();
    if (ms > 0) await condition(() => closed || moves !== seen, ms);
    return closed ? 'closed' : moves !== seen ? 'moved' : 'due';
  };

  let reminded = false;
  let flagged = false;
  for (;;) {
    if (!reminded) {
      const r = await waitUntil(startMs() - input.reminderLeadMinutes * 60_000);
      if (r === 'closed') break;
      if (r === 'moved') continue;
      // Only remind if the visit is still ahead (no reminder for a job booked late).
      if (Date.now() < startMs()) await sendReminder(input.tenantId, input.jobId, start);
      reminded = true;
    }
    const seen = moves;
    const r = await waitUntil(startMs() + (durationMinutes + input.overdueGraceMinutes) * 60_000);
    if (r === 'due') {
      await flagOverdue(input.tenantId, input.jobId, start);
      flagged = true;
      await condition(() => closed || moves !== seen);
    }
    if (closed) break;
    // Moved: back to the top, and remind again if the new visit is far enough out.
    flagged = false;
    if (Date.now() < startMs() - input.reminderLeadMinutes * 60_000) reminded = false;
  }
  return flagged ? 'flagged_overdue' : 'closed';
}
