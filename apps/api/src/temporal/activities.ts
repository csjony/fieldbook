import { withTenant, type Db } from '../db.js';

export function createActivities(db: Db) {
  return {
    /** Records a reminder. A real deployment would send it by SMS or email here. */
    async sendReminder(tenantId: string, jobId: string): Promise<void> {
      await withTenant(db, tenantId, async (tx) => {
        const { rows } = await tx.query<{ status: string }>('SELECT status FROM jobs WHERE id = $1', [jobId]);
        if (!rows[0] || rows[0].status === 'cancelled') return;
        await tx.query("INSERT INTO notifications (tenant_id, job_id, kind) VALUES ($1, $2, 'reminder')", [tenantId, jobId]);
      });
    },

    async flagOverdue(tenantId: string, jobId: string): Promise<void> {
      await withTenant(db, tenantId, async (tx) => {
        const { rowCount } = await tx.query(
          "UPDATE jobs SET overdue = true WHERE id = $1 AND status NOT IN ('done', 'cancelled') AND NOT overdue",
          [jobId],
        );
        if (rowCount) {
          await tx.query("INSERT INTO notifications (tenant_id, job_id, kind) VALUES ($1, $2, 'overdue')", [tenantId, jobId]);
        }
      });
    },
  };
}
