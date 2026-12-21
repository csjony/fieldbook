export type JobStatus = 'scheduled' | 'en_route' | 'in_progress' | 'done' | 'cancelled';

export interface Technician {
  id: string;
  name: string;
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
  version: number;
  customer: { id: string; name: string; address: string };
  technician: Technician | null;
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

export const JOB_FIELDS = `id title notes status scheduledStart scheduledEnd durationMinutes overdue version
  customer { id name address } technician { id name }`;
