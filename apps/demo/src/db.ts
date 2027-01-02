// Browser stand-in for apps/api/src/db.ts: the same withTenant() over PGlite
// (PostgreSQL compiled to WebAssembly) instead of a node-postgres pool.
import type { PGlite } from '@electric-sql/pglite';

interface Result<R> {
  rows: R[];
  rowCount: number;
}

export interface Tx {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<Result<R>>;
  release(): void;
}

export interface Db {
  connect(): Promise<Tx>;
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<Result<R>>;
}

/** PGlite has one connection, so "pool" clients take turns. */
export function createBrowserDb(pg: PGlite): Db {
  let queue: Promise<void> = Promise.resolve();
  const run = async <R>(sql: string, params?: unknown[]): Promise<Result<R>> => {
    if (!params?.length && sql.includes(';')) {
      await pg.exec(sql);
      return { rows: [], rowCount: 0 };
    }
    const r = await pg.query<R>(sql, params as unknown[]);
    return { rows: r.rows, rowCount: Math.max(r.affectedRows ?? 0, r.rows.length) };
  };
  const connect = async (): Promise<Tx> => {
    let release!: () => void;
    const turn = queue;
    queue = new Promise((r) => (release = r));
    await turn;
    return { query: run, release };
  };
  return {
    connect,
    async query(sql, params) {
      const tx = await connect();
      try {
        return await tx.query(sql, params);
      } finally {
        tx.release();
      }
    },
  };
}

/** Same as the server: a transaction as fieldbook_app with app.tenant_id and app.actor set. */
export async function withTenant<T>(db: Db, tenantId: string, fn: (tx: Tx) => Promise<T>, actor = ''): Promise<T> {
  const tx = await db.connect();
  try {
    await tx.query('BEGIN');
    await tx.query('SET LOCAL ROLE fieldbook_app');
    await tx.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.actor', $2, true)", [tenantId, actor]);
    const result = await fn(tx);
    await tx.query('COMMIT');
    return result;
  } catch (err) {
    await tx.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    tx.release();
  }
}
