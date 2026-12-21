import { Client, WorkflowExecutionAlreadyStartedError, WorkflowNotFoundError } from '@temporalio/client';
import type { Job } from '../jobs.js';
import { closedSignal, rescheduledSignal, type LifecycleInput } from './workflows.js';

/** What the GraphQL layer needs; a no-op version is used when Temporal is off. */
export interface Lifecycle {
  started(job: Job): Promise<void>;
  rescheduled(job: Job): Promise<void>;
  closed(job: Job): Promise<void>;
}

const workflowId = (job: Job) => `job-${job.id}`;
const minutes = (job: Job) => Math.round((job.scheduledEnd.getTime() - job.scheduledStart.getTime()) / 60_000);

export class TemporalLifecycle implements Lifecycle {
  constructor(
    private readonly client: Client,
    private readonly taskQueue: string,
    private readonly opts: { reminderLeadMinutes: number; overdueGraceMinutes: number },
  ) {}

  async started(job: Job): Promise<void> {
    const input: LifecycleInput = {
      tenantId: job.tenantId,
      jobId: job.id,
      start: job.scheduledStart.toISOString(),
      durationMinutes: minutes(job),
      ...this.opts,
    };
    try {
      await this.client.workflow.start('jobLifecycle', { taskQueue: this.taskQueue, workflowId: workflowId(job), args: [input] });
    } catch (err) {
      if (!(err instanceof WorkflowExecutionAlreadyStartedError)) throw err;
    }
  }

  async rescheduled(job: Job): Promise<void> {
    await this.signal(job, () =>
      this.client.workflow.getHandle(workflowId(job)).signal(rescheduledSignal, { start: job.scheduledStart.toISOString(), durationMinutes: minutes(job) }),
    );
  }

  async closed(job: Job): Promise<void> {
    await this.signal(job, () => this.client.workflow.getHandle(workflowId(job)).signal(closedSignal));
  }

  private async signal(job: Job, send: () => Promise<void>): Promise<void> {
    try {
      await send();
    } catch (err) {
      // A finished workflow needs no signal.
      if (!(err instanceof WorkflowNotFoundError)) throw err;
    }
  }
}

export const noLifecycle: Lifecycle = {
  async started() {},
  async rescheduled() {},
  async closed() {},
};
