import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, gql, type Job } from '../src/api';
import { groupByTechnician, placeJobs, useSchedule, visibleHours } from '../src/stores/schedule';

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
  priority: 'normal',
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

describe('the day board layout', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 10, h, m).toISOString();
  const span = (id: string, from: [number, number], to: [number, number]) =>
    job(id, at(...from), null, { scheduledEnd: at(...to) });

  it('shows 08:00 to 18:00, widened for jobs outside those hours', () => {
    expect(visibleHours([span('a', [9, 0], [10, 0])], '2026-12-10')).toEqual({ from: 8, to: 18 });
    expect(visibleHours([span('a', [6, 30], [8, 0]), span('b', [19, 0], [20, 15])], '2026-12-10')).toEqual({ from: 6, to: 21 });
  });

  it('places jobs on the time axis and stacks the ones that overlap', () => {
    const placed = placeJobs([span('b', [10, 0], [11, 0]), span('a', [7, 0], [10, 0]), span('c', [9, 0], [12, 0])], '2026-12-10', { from: 7, to: 19 });
    expect(placed.map((p) => [p.job.id, p.row, Math.round(p.left), Math.round(p.width)])).toEqual([
      ['a', 0, 0, 25],
      ['c', 1, 17, 25],
      ['b', 0, 25, 8],
    ]);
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

  it('sends a drag to another time and technician as one change', async () => {
    const s = useSchedule();
    s.jobs = [job('a', '2026-12-10T09:00:00Z', ana)];
    s.day = '2026-12-10';
    const sent: { query: string; variables: Record<string, unknown> }[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ data: { result: job('a', '2026-12-10T11:00:00Z', null, { version: 2 }) } }));
    });
    expect(await s.moveTo(s.jobs[0]!, null, '2026-12-10T11:00:00Z')).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.variables).toMatchObject({ start: '2026-12-10T11:00:00Z', t: null, v: 1 });
    vi.unstubAllGlobals();
  });
});
