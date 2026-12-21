import type { Db } from './db.js';
import { withTenant } from './db.js';
import { getCustomers, getJobsByIds } from './jobs.js';
import { JobSearch } from './search.js';

/**
 * Copies changed jobs to Elasticsearch. Rows are claimed with SKIP LOCKED so
 * several workers can run, and marked processed only after the bulk write
 * succeeds, so a crash means a retry, never a lost update.
 */
export async function drainOutbox(db: Db, search: JobSearch, batchSize = 200): Promise<number> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string; tenant_id: string; job_id: string }>(
      `SELECT id, tenant_id, job_id FROM outbox WHERE processed_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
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
    const docs = [];
    for (const [tenantId, jobIds] of byTenant) {
      // Read each tenant's jobs under that tenant's RLS context.
      const loaded = await withTenant(db, tenantId, async (tx) => {
        const jobs = await getJobsByIds(tx, [...jobIds]);
        const customers = await getCustomers(tx, [...new Set(jobs.map((j) => j.customerId))]);
        return jobs.map((j) => ({ id: j.id, doc: JobSearch.toDoc(j, customers.get(j.customerId)) }));
      });
      docs.push(...loaded);
    }
    await search.upsertMany(docs);
    await client.query('UPDATE outbox SET processed_at = now() WHERE id = ANY($1::bigint[])', [rows.map((r) => r.id)]);
    await client.query('COMMIT');
    return rows.length;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
