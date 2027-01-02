import type { Db } from './db.js';
import { withTenant } from './db.js';
import { getCustomers, getJobsByIds, type Customer, type Job } from './jobs.js';
import { JobSearch } from './search.js';
import type { Lifecycle } from './temporal/lifecycle.js';

export interface Changed {
  job: Job;
  customer: Customer | undefined;
}

/**
 * Hands changed jobs, as they are now, to one reader. Rows are claimed with SKIP LOCKED so several
 * workers can run, and marked only after the reader succeeded, so a crash or an outage means a
 * retry, never a lost change. Each reader has its own mark: search being down doesn't hold up
 * reminders, and the other way round.
 */
async function drain(db: Db, mark: 'processed_at' | 'followed_at', read: (changed: Changed[]) => Promise<void>, batchSize: number): Promise<number> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string; tenant_id: string; job_id: string }>(
      `SELECT id, tenant_id, job_id FROM outbox WHERE ${mark} IS NULL ORDER BY id LIMIT $1 FOR NO KEY UPDATE SKIP LOCKED`,
      [batchSize],
    );
    if (rows.length === 0) {
      await client.query('COMMIT');
      return 0;
    }
    const byTenant = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!byTenant.has(r.tenant_id)) byTenant.set(r.tenant_id, new Set());
      byTenant.get(r.tenant_id)!.add(r.job_id);
    }
    const changed: Changed[] = [];
    for (const [tenantId, jobIds] of byTenant) {
      // Read each tenant's jobs under that tenant's RLS context.
      changed.push(
        ...(await withTenant(db, tenantId, async (tx) => {
          const jobs = await getJobsByIds(tx, [...jobIds]);
          const customers = await getCustomers(tx, [...new Set(jobs.map((j) => j.customerId))]);
          return jobs.map((job) => ({ job, customer: customers.get(job.customerId) }));
        })),
      );
    }
    await read(changed);
    await client.query(`UPDATE outbox SET ${mark} = now() WHERE id = ANY($1::bigint[])`, [rows.map((r) => r.id)]);
    await client.query('COMMIT');
    return rows.length;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Copies changed jobs to Elasticsearch. */
export const indexChanges = (db: Db, search: JobSearch, batchSize = 200): Promise<number> =>
  drain(db, 'processed_at', (changed) => search.upsertMany(changed.map(({ job, customer }) => ({ id: job.id, version: job.version, doc: JobSearch.toDoc(job, customer) }))), batchSize);

/** Brings each changed job's workflow in line with it: started, moved or ended. */
export const followChanges = (db: Db, lifecycle: Lifecycle, batchSize = 50): Promise<number> =>
  drain(db, 'followed_at', async (changed) => void (await Promise.all(changed.map(({ job }) => lifecycle.sync(job)))), batchSize);

/** Rows both readers are done with are only useful for a look back; a week is plenty. */
export async function pruneOutbox(db: Db): Promise<number> {
  const { rowCount } = await db.query("DELETE FROM outbox WHERE processed_at < now() - interval '7 days' AND followed_at IS NOT NULL");
  return rowCount ?? 0;
}
