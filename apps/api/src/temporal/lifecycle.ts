import { Client, WorkflowNotFoundError } from '@temporalio/client';
import type { Job } from '../jobs.js';
import { closedSignal, scheduledSignal, type LifecycleInput, type Plan } from './workflows.js';

/** Brings whatever follows a job (reminder, overdue check) in line with the job as it is now. */
export interface Lifecycle {
  sync(job: Job): Promise<void>;
}

const workflowId = (job: Job) => `job-${job.id}`;

/**
 * One workflow per job. sync() can run any number of times for the same job, in any order: it starts
 * the workflow if there is none, and the workflow ignores a plan older than the one it has.
 */
export class TemporalLifecycle implements Lifecycle {
  constructor(
    private readonly client: Client,
    private readonly taskQueue: string,
    private readonly opts: { reminderLeadMinutes: number; overdueGraceMinutes: number },
  ) {}

  async sync(job: Job): Promise<void> {
    if (job.status === 'done' || job.status === 'cancelled') {
      try {
        await this.client.workflow.getHandle(workflowId(job)).signal(closedSignal);
      } catch (err) {
        // Already ended, or never started: nothing left to follow.
        if (!(err instanceof WorkflowNotFoundError)) throw err;
      }
      return;
    }
    const plan: Plan = {
      start: job.scheduledStart.toISOString(),
      durationMinutes: Math.round((job.scheduledEnd.getTime() - job.scheduledStart.getTime()) / 60_000),
      version: job.version,
    };
    const input: LifecycleInput = { tenantId: job.tenantId, jobId: job.id, ...plan, ...this.opts };
    await this.client.workflow.signalWithStart('jobLifecycle', {
      taskQueue: this.taskQueue,
      workflowId: workflowId(job),
      args: [input],
      signal: scheduledSignal,
      signalArgs: [plan],
    });
  }
}
