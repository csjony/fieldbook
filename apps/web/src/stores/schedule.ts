import { defineStore } from 'pinia';
import { ApiError, gql, JOB_FIELDS, type Job, type JobStatus, type Technician } from '../api';

export interface NewJob {
  customerId: string;
  technicianId: string | null;
  title: string;
  notes: string;
  start: string;
  durationMinutes: number;
}

/** The YYYY-MM-DD day of a date in the browser's time zone. */
export function localDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Moves a YYYY-MM-DD day by n days. */
export function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDay(d);
}

/** Columns for the day board: one per technician, plus "Unassigned". */
export function groupByTechnician(jobs: Job[], technicians: Technician[]): { technician: Technician | null; jobs: Job[] }[] {
  const columns = [{ technician: null as Technician | null, jobs: [] as Job[] }, ...technicians.map((t) => ({ technician: t, jobs: [] as Job[] }))];
  for (const job of jobs) {
    const col = columns.find((c) => (c.technician?.id ?? null) === (job.technician?.id ?? null)) ?? columns[0]!;
    col.jobs.push(job);
  }
  for (const c of columns) c.jobs.sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  return columns;
}

export const NEXT_STATUS: Partial<Record<JobStatus, { to: JobStatus; label: string }[]>> = {
  scheduled: [
    { to: 'en_route', label: 'On the way' },
    { to: 'cancelled', label: 'Cancel' },
  ],
  en_route: [{ to: 'in_progress', label: 'Start work' }],
  in_progress: [{ to: 'done', label: 'Finish' }],
};

export const useSchedule = defineStore('schedule', {
  state: () => ({
    day: localDay(),
    jobs: [] as Job[],
    technicians: [] as Technician[],
    loading: false,
    error: '' as string,
  }),
  getters: {
    columns: (s) => groupByTechnician(s.jobs, s.technicians),
  },
  actions: {
    async load() {
      this.loading = true;
      this.error = '';
      try {
        const from = new Date(`${this.day}T00:00:00`);
        const to = new Date(from.getTime() + 24 * 3600_000);
        const data = await gql<{ jobs: Job[]; technicians: Technician[] }>(
          `query($from: DateTime!, $to: DateTime!) { jobs(from: $from, to: $to) { ${JOB_FIELDS} } technicians { id name } }`,
          { from: from.toISOString(), to: to.toISOString() },
        );
        this.jobs = data.jobs;
        this.technicians = data.technicians;
      } catch (e) {
        this.error = e instanceof ApiError ? e.message : 'Could not load the schedule';
      } finally {
        this.loading = false;
      }
    },
    replace(job: Job) {
      const i = this.jobs.findIndex((j) => j.id === job.id);
      if (i >= 0) this.jobs[i] = job;
      else this.jobs.push(job);
    },
    async setStatus(job: Job, status: JobStatus) {
      try {
        const data = await gql<{ updateJobStatus: Job }>(
          `mutation($id: ID!, $s: JobStatus!, $v: Int!) { updateJobStatus(id: $id, status: $s, version: $v) { ${JOB_FIELDS} } }`,
          { id: job.id, s: status, v: job.version },
        );
        this.replace(data.updateJobStatus);
      } catch (e) {
        this.error = e instanceof ApiError ? e.message : 'Could not update the job';
        if (e instanceof ApiError && e.code === 'CONFLICT') await this.load();
      }
    },
    /** Books a job; returns an error message instead of throwing, for the form. */
    async create(input: NewJob): Promise<string | null> {
      try {
        const data = await gql<{ createJob: Job }>(
          `mutation($input: CreateJobInput!) { createJob(input: $input) { ${JOB_FIELDS} } }`,
          { input },
        );
        if (localDay(new Date(data.createJob.scheduledStart)) === this.day) this.replace(data.createJob);
        return null;
      } catch (e) {
        return e instanceof ApiError ? e.message : 'Could not book the job';
      }
    },
    async assign(job: Job, technicianId: string | null) {
      try {
        const data = await gql<{ assignJob: Job }>(
          `mutation($id: ID!, $t: ID, $v: Int!) { assignJob(id: $id, technicianId: $t, version: $v) { ${JOB_FIELDS} } }`,
          { id: job.id, t: technicianId, v: job.version },
        );
        this.replace(data.assignJob);
      } catch (e) {
        this.error = e instanceof ApiError ? e.message : 'Could not assign the job';
      }
    },
  },
});
