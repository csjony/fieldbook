import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { withTenant, type Db } from '../src/db.js';
import * as jobs from '../src/jobs.js';
import { indexChanges } from '../src/outbox.js';
import { JobSearch } from '../src/search.js';
import { at, freshDb, seedTenant, type Seed } from './helpers.js';

const ES = process.env.TEST_ELASTICSEARCH_URL ?? 'http://localhost:9200';

let db: Db;
let drop: () => Promise<void>;
let acme: Seed;
let globex: Seed;
let search: JobSearch;
const index = `fieldbook-test-${randomBytes(4).toString('hex')}`;

beforeAll(async () => {
  ({ db, drop } = await freshDb());
  acme = await seedTenant(db, 'acme');
  globex = await seedTenant(db, 'globex');
  search = JobSearch.connect(ES, index);
  await search.ensureIndex();
});
afterAll(async () => {
  await drop();
});

describe('search through the outbox', () => {
  it('indexes committed jobs and searches one tenant only', async () => {
    await withTenant(db, acme.tenant.id, async (tx) => {
      await jobs.createJob(tx, acme.tenant.id, { customerId: acme.customer.id, title: 'Boiler pressure drop', notes: 'Loses pressure overnight', start: at('2026-12-15T09:00:00Z'), durationMinutes: 60 });
      await jobs.createJob(tx, acme.tenant.id, { customerId: acme.customer.id, title: 'Annual heat pump check', start: at('2026-12-15T11:00:00Z'), durationMinutes: 60 });
    });
    await withTenant(db, globex.tenant.id, (tx) =>
      jobs.createJob(tx, globex.tenant.id, { customerId: globex.customer.id, title: 'Boiler replacement', start: at('2026-12-15T09:00:00Z'), durationMinutes: 240 }),
    );
    expect(await indexChanges(db, search)).toBe(3);
    expect(await indexChanges(db, search)).toBe(0);
    await search.refresh();

    const app = createApp({ db, search });
    const ask = async (token: string, text: string) => {
      const res = await app.fetch('http://test/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ query: 'query($t: String!) { searchJobs(text: $t) { title customer { name } } }', variables: { t: text } }),
      });
      return ((await res.json()) as { data: { searchJobs: { title: string }[] } }).data.searchJobs.map((j) => j.title);
    };

    expect(await ask(acme.token, 'boiler')).toEqual(['Boiler pressure drop']);
    expect(await ask(globex.token, 'boiler')).toEqual(['Boiler replacement']);
    // Typos and customer names match too.
    expect(await ask(acme.token, 'heatpump chek')).toEqual([]);
    expect(await ask(acme.token, 'heat pmup')).toEqual(['Annual heat pump check']);
    expect((await ask(acme.token, 'greenway')).sort()).toEqual(['Annual heat pump check', 'Boiler pressure drop']);
  });

  it('reindexes after an update', async () => {
    const job = await withTenant(db, acme.tenant.id, async (tx) => {
      const [j] = await jobs.listJobs(tx, { from: at('2026-12-15T08:00:00Z'), to: at('2026-12-15T10:00:00Z') });
      return jobs.rescheduleJob(tx, j!.id, at('2026-12-16T09:00:00Z'), 60, j!.version);
    });
    expect(await indexChanges(db, search)).toBe(1);
    await search.refresh();
    expect(await search.search(acme.tenant.id, 'pressure', 5)).toEqual([job.id]);
  });

  it('keeps the newer copy when an older one arrives late', async () => {
    const [job] = await withTenant(db, acme.tenant.id, (tx) => jobs.listJobs(tx, { from: at('2026-12-15T08:00:00Z'), to: at('2026-12-15T12:00:00Z') }));
    const now = { id: job!.id, version: job!.version + 1, doc: { ...JobSearch.toDoc(job!, undefined), title: 'Sprocket replacement' } };
    await search.upsertMany([now]);
    await search.upsertMany([{ id: job!.id, version: job!.version, doc: JobSearch.toDoc(job!, undefined) }]);
    await search.refresh();
    expect(await search.search(acme.tenant.id, 'sprocket', 5)).toEqual([job!.id]);
  });
});
