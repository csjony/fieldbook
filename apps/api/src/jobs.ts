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
  version: number;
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
}

const JOB_COLUMNS = `id, tenant_id AS "tenantId", customer_id AS "customerId", technician_id AS "technicianId", title, notes,
  status, scheduled_start AS "scheduledStart", scheduled_end AS "scheduledEnd", overdue, version`;

const uuid = z.uuid();
const NewJob = z.object({
  customerId: uuid,
  technicianId: uuid.nullish(),
  title: z.string().trim().min(1).max(200),
  notes: z.string().max(5000).default(''),
  start: z.coerce.date(),
  durationMinutes: z.number().int().min(15).max(720),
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
  if (code === '23514') throw new AppError('BAD_USER_INPUT', 'The job details break a rule (check times and lengths)');
  throw err;
}

async function mustExist(tx: Tx, table: 'customers' | 'technicians', id: string): Promise<void> {
  // Selected under RLS, so a row from another tenant counts as missing. A
  // foreign key alone would not catch it, because FK checks ignore RLS.
  const { rowCount } = await tx.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id]);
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

export async function listCustomers(tx: Tx): Promise<Customer[]> {
  return (await tx.query<Customer>('SELECT id, name, address FROM customers ORDER BY name')).rows;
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
      `INSERT INTO jobs (tenant_id, customer_id, technician_id, title, notes, scheduled_start, scheduled_end)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${JOB_COLUMNS}`,
      [tenantId, j.customerId, j.technicianId ?? null, j.title, j.notes, j.start, end],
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

export async function rescheduleJob(tx: Tx, id: string, start: Date, durationMinutes: number, version: number): Promise<Job> {
  const r = parse(z.object({ start: z.coerce.date(), durationMinutes: z.number().int().min(15).max(720) }), { start, durationMinutes });
  const job = await getJob(tx, id);
  if (!job) throw new AppError('NOT_FOUND', 'Job not found');
  if (job.status !== 'scheduled') throw new AppError('BAD_USER_INPUT', 'Only scheduled jobs can be moved');
  const end = new Date(r.start.getTime() + r.durationMinutes * 60_000);
  return updateAt(tx, id, version, 'scheduled_start = $3, scheduled_end = $4, overdue = false', [r.start, end]);
}
