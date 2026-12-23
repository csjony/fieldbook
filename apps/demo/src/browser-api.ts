// Boots the Fieldbook API inside the page: PostgreSQL (PGlite) with the real
// migration, the real GraphQL schema and resolvers, and a fetch hook so the
// unchanged Vue app talks to it as if it were the server.
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { fuzzystrmatch } from '@electric-sql/pglite/contrib/fuzzystrmatch';
import schemaSql from '../../api/migrations/001_schema.sql?raw';
import historySql from '../../api/migrations/002_history_priority.sql?raw';
import { createApp } from '../../api/src/app.js';
import type { Db as ServerDb } from '../../api/src/db.js';
import type { JobSearch } from '../../api/src/search.js';
import type { Lifecycle } from '../../api/src/temporal/lifecycle.js';
import { createBrowserDb, withTenant, type Db } from './db.js';
import { seed } from './seed.js';

/**
 * Elasticsearch stand-in: the same "ids for this text" contract. Every search
 * word must appear in the job, its customer or its notes, allowing one or two
 * typos per word (Levenshtein distance), like the fuzzy match on the server.
 */
export function browserSearch(db: Db): JobSearch {
  return {
    search: (tenantId: string, text: string, limit: number) =>
      withTenant(db, tenantId, async (tx) => {
        const terms = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 1);
        const { rows } = await tx.query<{ id: string }>(
          `SELECT j.id FROM jobs j JOIN customers c ON c.id = j.customer_id,
                  LATERAL (SELECT lower(j.title || ' ' || c.name || ' ' || c.address || ' ' || j.notes) AS doc) d
            WHERE NOT EXISTS (
              SELECT 1 FROM unnest($1::text[]) term
               WHERE position(term IN d.doc) = 0
                 AND NOT EXISTS (
                   SELECT 1 FROM regexp_split_to_table(d.doc, '[^[:alnum:]]+') w
                    WHERE length(w) > 1 AND levenshtein(w, term) <= CASE WHEN length(term) > 5 THEN 2 WHEN length(term) > 3 THEN 1 ELSE 0 END))
            ORDER BY (SELECT count(*) FROM unnest($1::text[]) term WHERE position(term IN d.doc) > 0) DESC, j.scheduled_start DESC
            LIMIT $2`,
          [terms, limit],
        );
        return rows.map((r) => r.id);
      }),
  } as unknown as JobSearch;
}

/** Temporal stand-in: reminders and overdue checks are seeded instead of scheduled. */
const lifecycle: Lifecycle = { started: async () => {}, rescheduled: async () => {}, closed: async () => {} };

export async function startBrowserApi(): Promise<(request: Request) => Promise<Response>> {
  const pg = await PGlite.create({ extensions: { btree_gist, fuzzystrmatch } });
  await pg.exec(schemaSql);
  await pg.exec(historySql);
  await pg.exec('CREATE EXTENSION IF NOT EXISTS fuzzystrmatch');
  const db = createBrowserDb(pg);
  await seed(db);
  const yoga = createApp({ db: db as unknown as ServerDb, search: browserSearch(db), lifecycle });
  return (request) => Promise.resolve(yoga.fetch(request));
}

/** Routes the app's POST /graphql calls to the in-page API. */
export async function installBrowserApi(target: typeof globalThis = globalThis): Promise<void> {
  const handle = await startBrowserApi();
  const realFetch = target.fetch.bind(target);
  target.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === '/graphql' || new URL(url, 'http://local').pathname.endsWith('/graphql')) {
      return handle(new Request('http://fieldbook.local/graphql', init));
    }
    return realFetch(input, init);
  };
}
