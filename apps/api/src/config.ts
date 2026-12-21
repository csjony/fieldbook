import { z } from 'zod';

const Env = z.object({
  DATABASE_URL: z.string().default('postgres://fieldbook:fieldbook@localhost:5433/fieldbook'),
  ELASTICSEARCH_URL: z.string().default('http://localhost:9200'),
  ELASTICSEARCH_INDEX: z.string().default('fieldbook-jobs'),
  TEMPORAL_ADDRESS: z.string().default('localhost:7233'),
  TEMPORAL_NAMESPACE: z.string().default('default'),
  TEMPORAL_TASK_QUEUE: z.string().default('fieldbook'),
  PORT: z.coerce.number().int().positive().default(4000),
  // Reminder lead time before a job starts, and how long after its planned
  // end a job may stay open before it is flagged overdue.
  REMINDER_LEAD_MINUTES: z.coerce.number().int().positive().default(24 * 60),
  OVERDUE_GRACE_MINUTES: z.coerce.number().int().nonnegative().default(60),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return Env.parse(env);
}
