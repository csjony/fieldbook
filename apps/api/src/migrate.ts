import { createTenant, createToken, revokeToken } from './auth.js';
import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';

const cfg = loadConfig();
const db = createPool(cfg.DATABASE_URL);
const applied = await migrate(db);
console.log(JSON.stringify({ msg: 'migrations applied', applied }));

// After migrating, one of these (a token is printed once and stored only as a hash):
//   --create-tenant <slug> <company name>
//   --create-token <slug> <person>
//   --revoke-token <slug> <person>
const [command, slug, name] = process.argv.slice(2);
if (command) {
  if (!slug || !name) throw new Error(`usage: ${command} <slug> <name>`);
  if (command === '--create-tenant') console.log(JSON.stringify(await createTenant(db, slug, name)));
  else if (command === '--create-token') console.log(JSON.stringify({ person: name, token: await createToken(db, slug, name) }));
  else if (command === '--revoke-token') console.log(JSON.stringify({ person: name, revoked: await revokeToken(db, slug, name) }));
  else throw new Error(`unknown option ${command}`);
}
await db.end();
