import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, gql, type Job } from '../src/api';
import { groupByTechnician, useSchedule } from '../src/stores/schedule';

const ana = { id: 't1', name: 'Ana' };
const ben = { id: 't2', name: 'Ben' };
const job = (id: string, start: string, technician: typeof ana | null, extra: Partial<Job> = {}): Job => ({
  id,
  title: `Job ${id}`,
  notes: '',
  status: 'scheduled',
  scheduledStart: start,
  scheduledEnd: start,
  durationMinutes: 60,
  overdue: false,
  version: 1,
  customer: { id: 'c1', name: 'Greenway Bakery', address: '12 Mill Lane' },
  technician,
  ...extra,
});

describe('groupByTechnician', () => {
  it('puts each job under its technician, unassigned first, sorted by time', () => {
    const cols = groupByTechnician(
      [job('a', '2026-12-10T11:00:00Z', ana), job('b', '2026-12-10T09:00:00Z', ana), job('c', '2026-12-10T10:00:00Z', null)],
      [ana, ben],
    );
    expect(cols.map((c) => c.technician?.name ?? 'Unassigned')).toEqual(['Unassigned', 'Ana', 'Ben']);
    expect(cols[1]!.jobs.map((j) => j.id)).toEqual(['b', 'a']);
    expect(cols[2]!.jobs).toEqual([]);
  });
});

describe('gql client', () => {
  beforeEach(() => localStorage.clear());

  it('sends the token and returns data', async () => {
    localStorage.setItem('fieldbook.token', 'fb_token_123');
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ data: { me: { id: '1' } } })));
    await expect(gql('{ me { id } }', {}, fetcher as unknown as typeof fetch)).resolves.toEqual({ me: { id: '1' } });
    const init = (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer fb_token_123');
  });

  it('turns GraphQL errors into ApiError with the code', async () => {
    const fetcher = async () => new Response(JSON.stringify({ errors: [{ message: 'That technician already has a job at this time', extensions: { code: 'CONFLICT' } }] }));
    await expect(gql('mutation { x }', {}, fetcher as typeof fetch)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('reports a non-JSON answer', async () => {
    const fetcher = async () => new Response('Bad gateway', { status: 502 });
    await expect(gql('{ x }', {}, fetcher as typeof fetch)).rejects.toBeInstanceOf(ApiError);
  });
});

describe('schedule store', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('reloads after a conflict so the board shows the latest version', async () => {
    const s = useSchedule();
    s.jobs = [job('a', '2026-12-10T09:00:00Z', ana)];
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { query: string };
      calls.push(body.query.trim().split(/[\s({]/)[0]!);
      if (body.query.startsWith('mutation')) {
        return new Response(JSON.stringify({ errors: [{ message: 'Someone else changed this job; reload and try again', extensions: { code: 'CONFLICT' } }] }));
      }
      return new Response(JSON.stringify({ data: { jobs: [job('a', '2026-12-10T09:00:00Z', ana, { version: 2 })], technicians: [ana] } }));
    });
    await s.setStatus(s.jobs[0]!, 'en_route');
    expect(calls).toEqual(['mutation', 'query']);
    expect(s.jobs[0]!.version).toBe(2);
    vi.unstubAllGlobals();
  });
});
