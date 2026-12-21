import { createServer } from 'node:http';
import { Client, Connection } from '@temporalio/client';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { JobSearch } from './search.js';
import { TemporalLifecycle } from './temporal/lifecycle.js';

const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
const search = JobSearch.connect(cfg.ELASTICSEARCH_URL, cfg.ELASTICSEARCH_INDEX);
const connection = await Connection.connect({ address: cfg.TEMPORAL_ADDRESS });
const lifecycle = new TemporalLifecycle(new Client({ connection, namespace: cfg.TEMPORAL_NAMESPACE }), cfg.TEMPORAL_TASK_QUEUE, {
  reminderLeadMinutes: cfg.REMINDER_LEAD_MINUTES,
  overdueGraceMinutes: cfg.OVERDUE_GRACE_MINUTES,
});

const yoga = createApp({ db, search, lifecycle });
const server = createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok\n');
    return;
  }
  void yoga(req, res);
});
server.listen(cfg.PORT, () => console.log(JSON.stringify({ msg: 'listening', port: cfg.PORT, graphql: '/graphql' })));

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    server.close(() => void Promise.all([db.end(), connection.close()]).then(() => process.exit(0)));
  });
}
