import { z } from 'zod';
import { AppError } from './errors.js';
import type { Tx } from './db.js';
export type { Tx };

export const JOB_STATUSES = ['scheduled', 'en_route', 'in_progress', 'done', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** Allowed status changes. Finished and cancelled jobs are final. */
const NEXT: Record<JobStatus, JobStatus[]> = {
  scheduled: ['en_route', 'in_progress', 'cancelled'],
  en_route: ['in_progress', 'scheduled', 'cancelled'],
  in_progress: ['done'],
  done: [],
  cancelled: [],
};

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return NEXT[from].includes(to);
}

export const PRIORITIES = ['normal', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export interface Job {
  id: string;
  tenantId: string;
  customerId: string;
  technicianId: string | null;
  title: string;
  notes: string;
  status: JobStatus;
  scheduledStart: Date;
  scheduledEnd: Date;
  overdue: boolean;
  priority: Priority;
  version: number;
}

export interface JobEvent {
  id: string;
  kind: string;
  message: string;
  at: Date;
  by: string | null;
}

export interface Technician {
  id: string;
  name: string;
  skills: string[];
  active: boolean;
}

export interface Customer {
  id: string;
  name: string;
  address: string;
  jobCount?: number;
  lastVisit?: Date | null;
}

const JOB_COLUMNS = `id, tenant_id AS "tenantId", customer_id AS "customerId", technician_id AS "technicianId", title, notes,
  status, scheduled_start AS "scheduledStart", scheduled_end AS "scheduledEnd", overdue, priority, version`;

const uuid = z.uuid();
// A time without a zone would be read in the server's own, and the job would quietly land hours off.
const moment = z.union([z.date(), z.iso.datetime({ offset: true }).transform((s) => new Date(s))], {
  error: 'needs a date, a time and a time zone, like 2026-12-10T09:00:00Z',
});
const NewJob = z.object({
  customerId: uuid,
  technicianId: uuid.nullish(),
  title: z.string().trim().min(1).max(200),
  notes: z.string().max(5000).default(''),
  start: moment,
  durationMinutes: z.number().int().min(15).max(720),
  priority: z.enum(PRIORITIES).default('normal'),
});
export type NewJobInput = z.input<typeof NewJob>;

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new AppError('BAD_USER_INPUT', `${first?.path.join('.') || 'input'}: ${first?.message ?? 'invalid'}`);
  }
  return r.data;
}

/** Translates database constraint errors into messages a dispatcher understands. */
function friendly(err: unknown): never {
  const code = (err as { code?: string }).code;
  if (code === '23P01') throw new AppError('CONFLICT', 'That technician already has a job at this time');
  if (code === '22P02') throw new AppError('NOT_FOUND', 'There is nothing with that id');
  if (code === '23514') throw new AppError('BAD_USER_INPUT', 'The job details break a rule (check times and lengths)');
  throw err;
}

async function mustExist(tx: Tx, table: 'customers' | 'technicians', id: string): Promise<void> {
  // Selected under RLS, so a row from another tenant counts as missing. A
  // foreign key alone would not catch it, because FK checks ignore RLS.
  const { rowCount } = await tx.query(`SELECT 1 FROM ${table} WHERE id = $1${table === 'technicians' ? ' AND active' : ''}`, [id]);
  if (!rowCount) throw new AppError('NOT_FOUND', `${table === 'customers' ? 'Customer' : 'Technician'} not found`);
}

export async function createTechnician(tx: Tx, tenantId: string, input: unknown): Promise<Technician> {
  const t = parse(z.object({ name: z.string().trim().min(1).max(120), skills: z.array(z.string().max(40)).max(20).default([]) }), input);
  const { rows } = await tx.query<Technician>(
    'INSERT INTO technicians (tenant_id, name, skills) VALUES ($1, $2, $3) RETURNING id, name, skills, active',
    [tenantId, t.name, t.skills],
  );
  return rows[0]!;
}

export async function listTechnicians(tx: Tx): Promise<Technician[]> {
  return (await tx.query<Technician>('SELECT id, name, skills, active FROM technicians ORDER BY name')).rows;
}

export async function createCustomer(tx: Tx, tenantId: string, input: unknown): Promise<Customer> {
  const c = parse(z.object({ name: z.string().trim().min(1).max(200), address: z.string().trim().min(1).max(500) }), input);
  const { rows } = await tx.query<Customer>(
    'INSERT INTO customers (tenant_id, name, address) VALUES ($1, $2, $3) RETURNING id, name, address',
    [tenantId, c.name, c.address],
  );
  return rows[0]!;
}

const CUSTOMER_COLUMNS = `c.id, c.name, c.address,
  (SELECT count(*)::int FROM jobs j WHERE j.customer_id = c.id AND j.status <> 'cancelled') AS "jobCount",
  (SELECT max(j.scheduled_start) FROM jobs j WHERE j.customer_id = c.id AND j.status = 'done') AS "lastVisit"`;

/** Customers with how many jobs they have had and when the last finished visit was. */
export async function listCustomers(tx: Tx): Promise<Customer[]> {
  return (await tx.query<Customer>(`SELECT ${CUSTOMER_COLUMNS} FROM customers c ORDER BY c.name`)).rows;
}

export async function getCustomer(tx: Tx, id: string): Promise<Customer | null> {
  if (!uuid.safeParse(id).success) return null;
  return (await tx.query<Customer>(`SELECT ${CUSTOMER_COLUMNS} FROM customers c WHERE c.id = $1`, [id])).rows[0] ?? null;
}

/** A customer's jobs, newest first. */
export async function customerJobs(tx: Tx, customerId: string, limit = 20): Promise<Job[]> {
  const { rows } = await tx.query<Job>(
    `SELECT ${JOB_COLUMNS} FROM jobs WHERE customer_id = $1 ORDER BY scheduled_start DESC LIMIT $2`,
    [customerId, Math.min(Math.max(limit, 1), 100)],
  );
  return rows;
}

export async function getTechnicians(tx: Tx, ids: readonly string[]): Promise<Map<string, Technician>> {
  const { rows } = await tx.query<Technician>('SELECT id, name, skills, active FROM technicians WHERE id = ANY($1::uuid[])', [ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

export async function getCustomers(tx: Tx, ids: readonly string[]): Promise<Map<string, Customer>> {
  const { rows } = await tx.query<Customer>('SELECT id, name, address FROM customers WHERE id = ANY($1::uuid[])', [ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

export async function createJob(tx: Tx, tenantId: string, input: NewJobInput): Promise<Job> {
  const j = parse(NewJob, input);
  await mustExist(tx, 'customers', j.customerId);
  if (j.technicianId) await mustExist(tx, 'technicians', j.technicianId);
  const end = new Date(j.start.getTime() + j.durationMinutes * 60_000);
  try {
    const { rows } = await tx.query<Job>(
      `INSERT INTO jobs (tenant_id, customer_id, technician_id, title, notes, scheduled_start, scheduled_end, priority)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${JOB_COLUMNS}`,
      [tenantId, j.customerId, j.technicianId ?? null, j.title, j.notes, j.start, end, j.priority],
    );
    return rows[0]!;
  } catch (err) {
    friendly(err);
  }
}

export async function getJob(tx: Tx, id: string): Promise<Job | null> {
  if (!uuid.safeParse(id).success) return null;
  return (await tx.query<Job>(`SELECT ${JOB_COLUMNS} FROM jobs WHERE id = $1`, [id])).rows[0] ?? null;
}

/** Loads jobs by id, keeping the order of ids and skipping any not visible. */
export async function getJobsByIds(tx: Tx, ids: readonly string[]): Promise<Job[]> {
  const { rows } = await tx.query<Job>(`SELECT ${JOB_COLUMNS} FROM jobs WHERE id = ANY($1::uuid[])`, [ids]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export async function listJobs(
  tx: Tx,
  f: { from: Date; to: Date; technicianId?: string | null; status?: JobStatus[] | null },
): Promise<Job[]> {
  if (f.to <= f.from) throw new AppError('BAD_USER_INPUT', 'to must be after from');
  if (f.to.getTime() - f.from.getTime() > 62 * 24 * 3600_000) throw new AppError('BAD_USER_INPUT', 'range is longer than 62 days');
  const { rows } = await tx.query<Job>(
    `SELECT ${JOB_COLUMNS} FROM jobs
     WHERE scheduled_start < $2 AND scheduled_end > $1
       AND ($3::uuid IS NULL OR technician_id = $3)
       AND ($4::text[] IS NULL OR status = ANY($4))
     ORDER BY scheduled_start, id`,
    [f.from, f.to, f.technicianId ?? null, f.status?.length ? f.status : null],
  );
  return rows;
}

/** Applies an update only if the job is still at `version` (optimistic locking). */
async function updateAt(tx: Tx, id: string, version: number, set: string, values: unknown[]): Promise<Job> {
  try {
    const { rows } = await tx.query<Job>(
      `UPDATE jobs SET ${set} WHERE id = $1 AND version = $2 RETURNING ${JOB_COLUMNS}`,
      [id, version, ...values],
    );
    if (rows[0]) return rows[0];
  } catch (err) {
    friendly(err);
  }
  if (!(await getJob(tx, id))) throw new AppError('NOT_FOUND', 'Job not found');
  throw new AppError('CONFLICT', 'Someone else changed this job; reload and try again');
}

export async function assignJob(tx: Tx, id: string, technicianId: string | null, version: number): Promise<Job> {
  const job = await getJob(tx, id);
  if (!job) throw new AppError('NOT_FOUND', 'Job not found');
  if (job.status === 'done' || job.status === 'cancelled') throw new AppError('BAD_USER_INPUT', `A ${job.status} job cannot be reassigned`);
  if (technicianId) {
    if (!uuid.safeParse(technicianId).success) throw new AppError('BAD_USER_INPUT', 'technicianId is not a valid id');
    await mustExist(tx, 'technicians', technicianId);
  }
  return updateAt(tx, id, version, 'technician_id = $3', [technicianId]);
}

export async function updateStatus(tx: Tx, id: string, status: JobStatus, version: number): Promise<Job> {
  const job = await getJob(tx, id);
  if (!job) throw new AppError('NOT_FOUND', 'Job not found');
  if (!canTransition(job.status, status)) {
    throw new AppError('BAD_USER_INPUT', `A job cannot go from ${job.status} to ${status}`);
  }
  if (status !== 'cancelled' && status !== 'scheduled' && !job.technicianId) {
    throw new AppError('BAD_USER_INPUT', 'Assign a technician first');
  }
  return updateAt(tx, id, version, 'status = $3, overdue = CASE WHEN $3 = \'done\' THEN false ELSE overdue END', [status]);
}

/**
 * Moves a job to another time and, if technicianId is given (null for nobody), to another
 * technician in the same step: moved one after the other, the job could clash with the old
 * technician's day on its way to the new one's.
 */
export async function rescheduleJob(tx: Tx, id: string, start: Date, durationMinutes: number, version: number, technicianId?: string | null): Promise<Job> {
  const r = parse(z.object({ start: moment, durationMinutes: z.number().int().min(15).max(720) }), { start, durationMinutes });
  const job = await getJob(tx, id);
  if (!job) throw new AppError('NOT_FOUND', 'Job not found');
  if (job.status !== 'scheduled') throw new AppError('BAD_USER_INPUT', 'Only scheduled jobs can be moved');
  const end = new Date(r.start.getTime() + r.durationMinutes * 60_000);
  const who = technicianId === undefined ? job.technicianId : technicianId;
  if (who && who !== job.technicianId) await mustExist(tx, 'technicians', parse(uuid, who));
  return updateAt(tx, id, version, 'scheduled_start = $3, scheduled_end = $4, technician_id = $5, overdue = false', [r.start, end, who]);
}

const Details = z.object({
  title: z.string().trim().min(1).max(200),
  notes: z.string().max(5000),
  priority: z.enum(PRIORITIES),
});

/** Edits what the job is about. Allowed until the job is finished or cancelled. */
export async function updateDetails(tx: Tx, id: string, input: unknown, version: number): Promise<Job> {
  const d = parse(Details, input);
  const job = await getJob(tx, id);
  if (!job) throw new AppError('NOT_FOUND', 'Job not found');
  if (job.status === 'done' || job.status === 'cancelled') throw new AppError('BAD_USER_INPUT', `A ${job.status} job cannot be edited`);
  return updateAt(tx, id, version, 'title = $3, notes = $4, priority = $5', [d.title, d.notes, d.priority]);
}

export async function listEvents(tx: Tx, jobId: string): Promise<JobEvent[]> {
  const { rows } = await tx.query<JobEvent>(
    'SELECT id::text, kind, message, created_at AS at, actor AS by FROM job_events WHERE job_id = $1 ORDER BY created_at, id',
    [jobId],
  );
  return rows;
}

/** Adds a note to the job's history, for example what the technician found. */
export async function addNote(tx: Tx, tenantId: string, jobId: string, text: string): Promise<JobEvent> {
  const message = parse(z.string().trim().min(1).max(2000), text);
  if (!(await getJob(tx, jobId))) throw new AppError('NOT_FOUND', 'Job not found');
  const { rows } = await tx.query<JobEvent>(
    `INSERT INTO job_events (tenant_id, job_id, kind, message) VALUES ($1, $2, 'note', $3)
     RETURNING id::text, kind, message, created_at AS at, actor AS by`,
    [tenantId, jobId, message],
  );
  return rows[0]!;
}

export interface Availability {
  technician: Technician;
  free: boolean;
  conflict: string | null;
}

/**
 * Who could take a job at this time: every active technician, free ones first,
 * with the job in the way for the busy ones. Uses the same overlap rule as the
 * no_double_booking constraint, so "free" here means the booking will succeed.
 */
export async function availability(tx: Tx, start: Date, durationMinutes: number, exceptJobId: string | null): Promise<Availability[]> {
  const r = parse(z.object({ start: moment, durationMinutes: z.number().int().min(15).max(720) }), { start, durationMinutes });
  const end = new Date(r.start.getTime() + r.durationMinutes * 60_000);
  const { rows } = await tx.query<{ id: string; name: string; skills: string[]; active: boolean; conflict: string | null }>(
    `SELECT t.id, t.name, t.skills, t.active,
            (SELECT j.title FROM jobs j
              WHERE j.technician_id = t.id AND j.status <> 'cancelled'
                AND ($3::uuid IS NULL OR j.id <> $3)
                AND tstzrange(j.scheduled_start, j.scheduled_end) && tstzrange($1, $2)
              ORDER BY j.scheduled_start LIMIT 1) AS conflict
       FROM technicians t WHERE t.active
      ORDER BY t.name`,
    [r.start, end, exceptJobId && uuid.safeParse(exceptJobId).success ? exceptJobId : null],
  );
  return rows
    .map(({ conflict, ...technician }) => ({ technician, free: conflict === null, conflict }))
    .sort((a, b) => Number(b.free) - Number(a.free));
}

export interface TechnicianLoad {
  technician: Technician;
  jobs: number;
  done: number;
  bookedMinutes: number;
}

export interface Report {
  jobs: number;
  done: number;
  cancelled: number;
  open: number;
  overdue: number;
  urgent: number;
  unassigned: number;
  bookedMinutes: number;
  technicians: TechnicianLoad[];
}

/** Totals for a period, and how much each technician was booked. */
export async function report(tx: Tx, from: Date, to: Date): Promise<Report> {
  if (to <= from) throw new AppError('BAD_USER_INPUT', 'to must be after from');
  if (to.getTime() - from.getTime() > 92 * 24 * 3600_000) throw new AppError('BAD_USER_INPUT', 'range is longer than 92 days');
  const minutes = `extract(epoch FROM j.scheduled_end - j.scheduled_start)::int / 60`;
  const totals = (
    await tx.query<Omit<Report, 'technicians'>>(
      `SELECT count(*)::int AS jobs,
              count(*) FILTER (WHERE status = 'done')::int AS done,
              count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              count(*) FILTER (WHERE status NOT IN ('done', 'cancelled'))::int AS open,
              count(*) FILTER (WHERE overdue)::int AS overdue,
              count(*) FILTER (WHERE priority = 'urgent' AND status <> 'cancelled')::int AS urgent,
              count(*) FILTER (WHERE technician_id IS NULL AND status <> 'cancelled')::int AS unassigned,
              coalesce(sum(${minutes}) FILTER (WHERE status <> 'cancelled'), 0)::int AS "bookedMinutes"
         FROM jobs j WHERE j.scheduled_start >= $1 AND j.scheduled_start < $2`,
      [from, to],
    )
  ).rows[0]!;
  const { rows } = await tx.query<{ id: string; name: string; skills: string[]; active: boolean; jobs: number; done: number; bookedMinutes: number }>(
    `SELECT t.id, t.name, t.skills, t.active,
            count(j.id) FILTER (WHERE j.status <> 'cancelled')::int AS jobs,
            count(j.id) FILTER (WHERE j.status = 'done')::int AS done,
            coalesce(sum(${minutes}) FILTER (WHERE j.status <> 'cancelled'), 0)::int AS "bookedMinutes"
       FROM technicians t
       LEFT JOIN jobs j ON j.technician_id = t.id AND j.scheduled_start >= $1 AND j.scheduled_start < $2
      GROUP BY t.id ORDER BY t.name`,
    [from, to],
  );
  return {
    ...totals,
    technicians: rows.map(({ jobs, done, bookedMinutes, ...technician }) => ({ technician, jobs, done, bookedMinutes })),
  };
}
