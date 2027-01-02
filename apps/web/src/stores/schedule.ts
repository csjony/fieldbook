import { defineStore } from 'pinia';
import { gql, JOB_FIELDS, message, type Availability, type Job, type JobEvent, type JobStatus, type Priority, type Technician } from '../api';

export interface NewJob {
  customerId: string;
  technicianId: string | null;
  title: string;
  notes: string;
  start: string;
  durationMinutes: number;
  priority: Priority;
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

/** Lanes for the day board: one per technician, plus "Unassigned" first. */
export function groupByTechnician(jobs: Job[], technicians: Technician[]): { technician: Technician | null; jobs: Job[] }[] {
  const columns = [{ technician: null as Technician | null, jobs: [] as Job[] }, ...technicians.map((t) => ({ technician: t, jobs: [] as Job[] }))];
  for (const job of jobs) {
    const col = columns.find((c) => (c.technician?.id ?? null) === (job.technician?.id ?? null)) ?? columns[0]!;
    col.jobs.push(job);
  }
  for (const c of columns) c.jobs.sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
  return columns;
}

export interface Placed {
  job: Job;
  /** Percent of the visible hours from the left edge, and wide. */
  left: number;
  width: number;
  /** Stacking row inside the lane, for jobs that overlap (only possible when unassigned). */
  row: number;
}

/** Hours shown on the board: 8:00 to 18:00, widened to fit any job outside them. */
export function visibleHours(jobs: Job[], day: string): { from: number; to: number } {
  let from = 8;
  let to = 18;
  const midnight = new Date(`${day}T00:00:00`).getTime();
  for (const j of jobs) {
    const s = (new Date(j.scheduledStart).getTime() - midnight) / 3600_000;
    const e = (new Date(j.scheduledEnd).getTime() - midnight) / 3600_000;
    from = Math.max(0, Math.min(from, Math.floor(s)));
    to = Math.min(24, Math.max(to, Math.ceil(e)));
  }
  return { from, to };
}

/** Positions a lane's jobs on the time axis and puts overlapping ones on separate rows. */
export function placeJobs(jobs: Job[], day: string, hours: { from: number; to: number }): Placed[] {
  const midnight = new Date(`${day}T00:00:00`).getTime();
  const span = (hours.to - hours.from) * 60;
  const rowsEnd: number[] = [];
  return [...jobs]
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart))
    .map((job) => {
      const start = (new Date(job.scheduledStart).getTime() - midnight) / 60_000 - hours.from * 60;
      const end = (new Date(job.scheduledEnd).getTime() - midnight) / 60_000 - hours.from * 60;
      let row = rowsEnd.findIndex((e) => e <= start);
      if (row < 0) row = rowsEnd.push(end) - 1;
      else rowsEnd[row] = end;
      const left = Math.max(0, (start / span) * 100);
      return { job, left, width: Math.max(1.5, (Math.min(end, span) / span) * 100 - left), row };
    });
}

export const NEXT_STATUS: Partial<Record<JobStatus, { to: JobStatus; label: string }[]>> = {
  scheduled: [
    { to: 'en_route', label: 'On the way' },
    { to: 'cancelled', label: 'Cancel job' },
  ],
  en_route: [{ to: 'in_progress', label: 'Start work' }],
  in_progress: [{ to: 'done', label: 'Finish' }],
};

const MUTATIONS = {
  status: `mutation($id: ID!, $s: JobStatus!, $v: Int!) { result: updateJobStatus(id: $id, status: $s, version: $v) { ${JOB_FIELDS} } }`,
  assign: `mutation($id: ID!, $t: ID, $v: Int!) { result: assignJob(id: $id, technicianId: $t, version: $v) { ${JOB_FIELDS} } }`,
  move: `mutation($id: ID!, $start: DateTime!, $d: Int!, $v: Int!) { result: rescheduleJob(id: $id, start: $start, durationMinutes: $d, version: $v) { ${JOB_FIELDS} } }`,
  moveTo: `mutation($id: ID!, $start: DateTime!, $d: Int!, $t: ID, $v: Int!) { result: rescheduleJob(id: $id, start: $start, durationMinutes: $d, technicianId: $t, version: $v) { ${JOB_FIELDS} } }`,
  details: `mutation($id: ID!, $title: String!, $notes: String!, $p: Priority!, $v: Int!) {
    result: updateJobDetails(id: $id, title: $title, notes: $notes, priority: $p, version: $v) { ${JOB_FIELDS} } }`,
};

export const useSchedule = defineStore('schedule', {
  state: () => ({
    day: localDay(),
    jobs: [] as Job[],
    technicians: [] as Technician[],
    selectedId: null as string | null,
    events: [] as JobEvent[],
    loading: false,
    error: '' as string,
  }),
  getters: {
    columns: (s) => groupByTechnician(s.jobs, s.technicians),
    selected: (s) => s.jobs.find((j) => j.id === s.selectedId) ?? null,
  },
  actions: {
    /** quiet: refresh what's on screen without the loading state (the demo does this once its database is up). */
    async load(quiet = false) {
      if (!quiet) this.loading = true;
      this.error = '';
      try {
        const from = new Date(`${this.day}T00:00:00`);
        const to = new Date(from.getTime() + 24 * 3600_000);
        const data = await gql<{ jobs: Job[]; technicians: Technician[] }>(
          `query($from: DateTime!, $to: DateTime!) { jobs(from: $from, to: $to) { ${JOB_FIELDS} } technicians { id name skills } }`,
          { from: from.toISOString(), to: to.toISOString() },
        );
        this.jobs = data.jobs;
        this.technicians = data.technicians;
      } catch (e) {
        this.error = message(e, 'Could not load the schedule');
      } finally {
        this.loading = false;
      }
    },
    replace(job: Job) {
      const i = this.jobs.findIndex((j) => j.id === job.id);
      if (localDay(new Date(job.scheduledStart)) !== this.day) {
        if (i >= 0) this.jobs.splice(i, 1);
      } else if (i >= 0) this.jobs[i] = job;
      else this.jobs.push(job);
    },
    async select(id: string | null) {
      this.selectedId = id;
      this.events = [];
      if (id) await this.loadEvents();
    },
    async loadEvents() {
      if (!this.selectedId) return;
      try {
        const data = await gql<{ job: { events: JobEvent[] } | null }>('query($id: ID!) { job(id: $id) { events { id kind message at by } } }', { id: this.selectedId });
        this.events = data.job?.events ?? [];
      } catch {
        this.events = [];
      }
    },
    /** Runs a change on a job; on a version conflict reloads, so the board shows what changed. */
    async change(job: Job, query: string, variables: Record<string, unknown>, fallback: string): Promise<string | null> {
      try {
        const data = await gql<{ result: Job }>(query, { id: job.id, v: job.version, ...variables });
        this.replace(data.result);
        if (this.selectedId === job.id) await this.loadEvents();
        return null;
      } catch (e) {
        const text = message(e, fallback);
        // A conflict (an edit from elsewhere, or a double booking) reloads the
        // board first, so the message stays on screen over the fresh data.
        if ((e as { code?: string }).code === 'CONFLICT') await this.load();
        this.error = text;
        return text;
      }
    },
    setStatus(job: Job, status: JobStatus) {
      return this.change(job, MUTATIONS.status, { s: status }, 'Could not update the job');
    },
    assign(job: Job, technicianId: string | null) {
      return this.change(job, MUTATIONS.assign, { t: technicianId }, 'Could not assign the job');
    },
    reschedule(job: Job, start: string, durationMinutes: number) {
      return this.change(job, MUTATIONS.move, { start, d: durationMinutes }, 'Could not move the job');
    },
    /** A drag on the board: a new start, a new technician, or both at once. */
    async moveTo(job: Job, technicianId: string | null, start: string): Promise<string | null> {
      if (new Date(start).getTime() === new Date(job.scheduledStart).getTime()) {
        return (job.technician?.id ?? null) === technicianId ? null : this.assign(job, technicianId);
      }
      return this.change(job, MUTATIONS.moveTo, { start, d: job.durationMinutes, t: technicianId }, 'Could not move the job');
    },
    saveDetails(job: Job, d: { title: string; notes: string; priority: Priority }) {
      return this.change(job, MUTATIONS.details, { title: d.title, notes: d.notes, p: d.priority }, 'Could not save the job');
    },
    async addNote(job: Job, text: string): Promise<string | null> {
      try {
        await gql('mutation($id: ID!, $t: String!) { addJobNote(id: $id, text: $t) { id } }', { id: job.id, t: text });
        await this.loadEvents();
        return null;
      } catch (e) {
        return message(e, 'Could not add the note');
      }
    },
    async availability(start: string, durationMinutes: number, jobId: string | null = null): Promise<Availability[]> {
      try {
        const data = await gql<{ availability: Availability[] }>(
          'query($s: DateTime!, $d: Int!, $j: ID) { availability(start: $s, durationMinutes: $d, jobId: $j) { technician { id name skills } free conflict } }',
          { s: start, d: durationMinutes, j: jobId },
        );
        return data.availability;
      } catch {
        return [];
      }
    },
    /** Books a job; returns an error message instead of throwing, for the form. */
    async create(input: NewJob): Promise<string | null> {
      try {
        const data = await gql<{ createJob: Job }>(`mutation($input: CreateJobInput!) { createJob(input: $input) { ${JOB_FIELDS} } }`, { input });
        this.replace(data.createJob);
        return null;
      } catch (e) {
        return message(e, 'Could not book the job');
      }
    },
  },
});
