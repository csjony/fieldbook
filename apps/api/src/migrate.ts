import { createTenant } from './auth.js';
import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';

const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
const applied = await migrate(db);
console.log(JSON.stringify({ msg: 'migrations applied', applied }));

// `pnpm migrate --create-tenant slug "Company name"` prints a new API token once.
const i = process.argv.indexOf('--create-tenant');
if (i > 0) {
  const [slug, name] = process.argv.slice(i + 1);
  if (!slug || !name) throw new Error('usage: --create-tenant <slug> <name>');
  const { tenant, token } = await createTenant(db, slug, name);
  console.log(JSON.stringify({ tenant, token }));
}
await db.end();
