import { withTenant, type Db } from '../db.js';

/**
 * Temporal may run an activity again when it finished but the answer got lost, so each one is safe to
 * repeat: one notice per job, kind and planned start. Both also check that the job still has the start
 * they were called for, in case it moved a moment ago.
 */
export function createActivities(db: Db) {
  const notify = `INSERT INTO notifications (tenant_id, job_id, kind, planned_start) VALUES ($1, $2, $3, $4)
                  ON CONFLICT (job_id, kind, planned_start) DO NOTHING`;
  const sameStart = "date_trunc('milliseconds', scheduled_start) = $2";
  return {
    /** Records a reminder. A real deployment would send it by SMS or email here. */
    async sendReminder(tenantId: string, jobId: string, start: string): Promise<void> {
      await withTenant(db, tenantId, async (tx) => {
        const { rowCount } = await tx.query(`SELECT 1 FROM jobs WHERE id = $1 AND status = 'scheduled' AND ${sameStart}`, [jobId, start]);
        if (rowCount) await tx.query(notify, [tenantId, jobId, 'reminder', start]);
      });
    },

    async flagOverdue(tenantId: string, jobId: string, start: string): Promise<void> {
      await withTenant(db, tenantId, async (tx) => {
        const { rowCount } = await tx.query(
          `UPDATE jobs SET overdue = true WHERE id = $1 AND status NOT IN ('done', 'cancelled') AND NOT overdue AND ${sameStart}`,
          [jobId, start],
        );
        if (rowCount) await tx.query(notify, [tenantId, jobId, 'overdue', start]);
      });
    },
  };
}
