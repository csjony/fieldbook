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
  // Ids made from a counter (shaped like random version-4 UUIDs) instead of gen_random_uuid(), so every visit on the same day gets the same ids and a
  // recorded first view (below) matches the database that starts behind it.
  await pg.exec(`CREATE SEQUENCE demo_ids;
    CREATE FUNCTION demo_uuid() RETURNS uuid LANGUAGE sql AS $f$
      SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-4' || substr(h, 14, 3) || '-8' || substr(h, 18, 3) || '-' || substr(h, 21, 12))::uuid
      FROM md5('fieldbook-demo-' || nextval('demo_ids')) h $f$;
    GRANT EXECUTE ON FUNCTION demo_uuid() TO fieldbook_app;
    DO $$ DECLARE r record; BEGIN
      FOR r IN SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_default LIKE 'gen_random_uuid()%' LOOP
        EXECUTE format('ALTER TABLE %I ALTER COLUMN %I SET DEFAULT demo_uuid()', r.table_name, r.column_name);
      END LOOP;
    END $$;
    GRANT USAGE ON SEQUENCE demo_ids TO fieldbook_app;`);
  await pg.exec('CREATE EXTENSION IF NOT EXISTS fuzzystrmatch');
  const db = createBrowserDb(pg);
  await seed(db);
  const yoga = createApp({ db: db as unknown as ServerDb, search: browserSearch(db), lifecycle });
  return (request) => Promise.resolve(yoga.fetch(request));
}
