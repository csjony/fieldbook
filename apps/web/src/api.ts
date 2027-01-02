export type JobStatus = 'scheduled' | 'en_route' | 'in_progress' | 'done' | 'cancelled';
export type Priority = 'normal' | 'urgent';

export interface Technician {
  id: string;
  name: string;
  skills?: string[];
}

export interface Customer {
  id: string;
  name: string;
  address: string;
  jobCount?: number;
  lastVisit?: string | null;
}

export interface JobEvent {
  id: string;
  kind: string;
  message: string;
  at: string;
  /** Who did it; null when the system did. */
  by: string | null;
}

/** Open and past its planned end: what the board marks overdue. The server's own flag (set an hour after
 * the end by the job's workflow) also counts, so a job flagged there never shows as on time here. */
export function isOverdue(j: Pick<Job, 'status' | 'scheduledEnd' | 'overdue'>, now = Date.now()): boolean {
  if (j.status === 'done' || j.status === 'cancelled') return false;
  return j.overdue || new Date(j.scheduledEnd).getTime() < now;
}

export interface Job {
  id: string;
  title: string;
  notes: string;
  status: JobStatus;
  scheduledStart: string;
  scheduledEnd: string;
  durationMinutes: number;
  overdue: boolean;
  priority: Priority;
  version: number;
  customer: Customer;
  technician: Technician | null;
  events?: JobEvent[];
}

export interface Availability {
  technician: Technician;
  free: boolean;
  conflict: string | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
  }
}

const TOKEN_KEY = 'fieldbook.token';
export const token = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export async function gql<T>(query: string, variables: Record<string, unknown> = {}, fetcher: typeof fetch = fetch): Promise<T> {
  const t = token.get();
  const res = await fetcher('/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) },
    body: JSON.stringify({ query, variables }),
  });
  let body: { data?: T; errors?: { message: string; extensions?: { code?: string } }[] };
  try {
    body = await res.json();
  } catch {
    throw new ApiError(`The server answered ${res.status}`, 'NETWORK');
  }
  const err = body.errors?.[0];
  if (err) throw new ApiError(err.message, err.extensions?.code ?? 'UNKNOWN');
  if (!body.data) throw new ApiError('Empty response', 'UNKNOWN');
  return body.data;
}

export const JOB_FIELDS = `id title notes status scheduledStart scheduledEnd durationMinutes overdue priority version
  customer { id name address } technician { id name }`;

export const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** "09:30" in the browser's time zone. */
export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "1 h 30 min", "45 min". */
export function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ') || '0 min';
}

export const STATUS_LABEL: Record<JobStatus, string> = {
  scheduled: 'Scheduled',
  en_route: 'On the way',
  in_progress: 'In progress',
  done: 'Done',
  cancelled: 'Cancelled',
};

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
