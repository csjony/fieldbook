import { createRequire } from 'node:module';
import { NativeConnection, Worker } from '@temporalio/worker';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { drainOutbox } from './outbox.js';
import { JobSearch } from './search.js';
import { createActivities } from './temporal/activities.js';

const require = createRequire(import.meta.url);
const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
const search = JobSearch.connect(cfg.ELASTICSEARCH_URL, cfg.ELASTICSEARCH_INDEX);
await search.ensureIndex();

let stopping = false;
async function indexLoop(): Promise<void> {
  while (!stopping) {
    try {
      const n = await drainOutbox(db, search);
      if (n === 0) await new Promise((r) => setTimeout(r, 500));
    } catch (err) {
      console.error(JSON.stringify({ msg: 'outbox drain failed', err: String(err) }));
      await new Promise((r) => setTimeout(r, 2000));
    }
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

const loop = indexLoop();
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    stopping = true;
    worker.shutdown();
  });
}
await worker.run();
await loop;
await Promise.all([db.end(), connection.close()]);
