// The light part of the demo, loaded first: the fetch hook that answers the app's POST /graphql calls.
// PostgreSQL (PGlite) and the API code are a separate download, started once the first screen is up.
export interface Recording { day: string; answers: Record<string, string> }
/** CI records the first views once per common time zone, keyed by getTimezoneOffset(), because the jobs and the
 * day's boundaries are in the visitor's own time. */
export interface Recordings { zones: Record<string, Recording> }

/** The local YYYY-MM-DD, the day the demo's jobs are seeded around. */
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** A query's key: its text and variables, so the same question finds the same recorded answer. */
export const answerKey = (body: string) => body.replace(/\s+/g, ' ');
const isGraphql = (url: string) => url === '/graphql' || new URL(url, 'http://local').pathname.endsWith('/graphql');

/**
 * Routes the app's POST /graphql calls to the in-page API. The database starts in the background; until it is
 * ready, reads that were recorded earlier the same day (demo-recorded.json, made in CI) are answered from the
 * recording, so the schedule shows at once. Anything else, every change included, waits for the database.
 * With ?record in the address, the answers given are kept in window.__fieldbookAnswers for CI to save.
 */
export function installBrowserApi(target: typeof globalThis = globalThis, recordings: Recordings | null = null, onError: (e: Error) => void = () => {}): void {
  const realFetch = target.fetch.bind(target);
  let handle: ((request: Request) => Promise<Response>) | null = null;
  // Start the database straight away when there's nothing recorded for today; otherwise just after the first
  // screen, so compiling PostgreSQL doesn't hold up the page. A change waits for it either way.
  let begun: Promise<unknown> | null = null;
  // Once the database is up, the app is told, so a screen first drawn from the recording refreshes from it.
  const begin = () => (begun ??= import('./browser-api').then((m) => m.startBrowserApi()).then((h) => {
    handle = h;
    if (rec) target.dispatchEvent?.(new Event('fieldbook:live'));
  }, (e: Error) => { onError(e); throw e; }));
  const recording = recordings?.zones?.[String(new Date().getTimezoneOffset())];
  // In ?record mode (CI making the recording) every answer comes from the database itself.
  const keep = typeof location !== 'undefined' && new URLSearchParams(location.search).has('record');
  const rec = !keep && recording && recording.day === today() ? recording.answers : null;
  if (!rec) void begin();
  else setTimeout(() => void begin(), 400);
  const kept: Record<string, string> = {};
  if (keep) (target as unknown as { __fieldbookAnswers: Recording }).__fieldbookAnswers = { day: today(), answers: kept };
  target.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!isGraphql(url)) return realFetch(input, init);
    const body = typeof init?.body === 'string' ? init.body : '';
    const key = answerKey(body);
    const reading = !/^\s*\{?\s*"query"\s*:\s*"\s*mutation/.test(body);
    if (!handle && rec && reading && rec[key]) return new Response(rec[key], { headers: { 'content-type': 'application/json' } });
    const h = handle ?? (await begin(), handle!);
    const res = await h(new Request('http://fieldbook.local/graphql', init));
    if (keep && reading) kept[key] = await res.clone().text();
    return res;
  };
}
