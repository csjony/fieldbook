import { createRequire } from 'node:module';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { followChanges, indexChanges, pruneOutbox } from './outbox.js';
import { JobSearch } from './search.js';
import { createActivities } from './temporal/activities.js';
import { TemporalLifecycle } from './temporal/lifecycle.js';

const require = createRequire(import.meta.url);
const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
const search = JobSearch.connect(cfg.ELASTICSEARCH_URL, cfg.ELASTICSEARCH_INDEX);

let stopping = false;
/** Runs work again and again until shutdown, pausing when there was nothing to do or it failed. */
async function loop(name: string, work: () => Promise<number>, idleMs = 500): Promise<void> {
  while (!stopping) {
    const pause = await work().then(
      (n) => (n === 0 ? idleMs : 0),
      (err) => {
        console.error(JSON.stringify({ msg: `${name} failed`, err: String(err) }));
        return 2000;
      },
    );
    for (let left = pause; left > 0 && !stopping; left -= 500) await new Promise((r) => setTimeout(r, Math.min(left, 500)));
  }
}

const connection = await NativeConnection.connect({ address: cfg.TEMPORAL_ADDRESS });
const worker = await Worker.create({
  connection,
  namespace: cfg.TEMPORAL_NAMESPACE,
  taskQueue: cfg.TEMPORAL_TASK_QUEUE,
  workflowsPath: require.resolve('./temporal/workflows.js'),
  activities: createActivities(db),
});

const clientConnection = await Connection.connect({ address: cfg.TEMPORAL_ADDRESS });
const lifecycle = new TemporalLifecycle(new Client({ connection: clientConnection, namespace: cfg.TEMPORAL_NAMESPACE }), cfg.TEMPORAL_TASK_QUEUE, {
  reminderLeadMinutes: cfg.REMINDER_LEAD_MINUTES,
  overdueGraceMinutes: cfg.OVERDUE_GRACE_MINUTES,
});

let indexReady = false;
const loops = Promise.all([
  loop('search index', async () => {
    if (!indexReady) await search.ensureIndex();
    indexReady = true;
    return indexChanges(db, search);
  }),
  loop('follow-ups', () => followChanges(db, lifecycle)),
  loop('outbox clean-up', async () => (await pruneOutbox(db), 0), 3600_000),
]);
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    stopping = true;
    worker.shutdown();
  });
}
await worker.run();
await loops;
await Promise.all([db.end(), connection.close(), clientConnection.close()]);
