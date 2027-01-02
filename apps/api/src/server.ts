import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { JobSearch } from './search.js';

const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
const search = JobSearch.connect(cfg.ELASTICSEARCH_URL, cfg.ELASTICSEARCH_INDEX);

const yoga = createApp({ db, search, dev: process.env.NODE_ENV !== 'production' });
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
    server.close(() => void db.end().then(() => process.exit(0)));
  });
}
