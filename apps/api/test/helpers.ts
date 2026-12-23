import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createTenant, type Tenant } from '../src/auth.js';
import { createPool, migrate, withTenant, type Db } from '../src/db.js';
import * as jobs from '../src/jobs.js';

export const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://fieldbook:fieldbook@localhost:5433/fieldbook';

/** A fresh, migrated database for one test file. */
export async function freshDb(): Promise<{ db: Db; drop: () => Promise<void> }> {
  const name = `fb_test_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  // Roles belong to the whole server, and test files migrate in parallel, so
  // make the app role once here; the migration then finds it.
  await admin.query('CREATE ROLE fieldbook_app NOLOGIN').catch((e: { code?: string }) => {
    if (e.code !== '42710' && e.code !== '23505') throw e;
  });
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const db = createPool(url.toString());
  await migrate(db);
  return {
    db,
    drop: async () => {
      await db.end();
      const a = new pg.Client({ connectionString: ADMIN_URL });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await a.end();
    },
  };
}

export interface Seed {
  tenant: Tenant;
  token: string;
  techA: jobs.Technician;
  techB: jobs.Technician;
  customer: jobs.Customer;
}

export async function seedTenant(db: Db, slug: string): Promise<Seed> {
  const { tenant, token } = await createTenant(db, slug, `${slug} Heating Ltd`);
  return withTenant(db, tenant.id, async (tx) => ({
    tenant,
    token,
    techA: await jobs.createTechnician(tx, tenant.id, { name: 'Ana Ortiz', skills: ['boilers'] }),
    techB: await jobs.createTechnician(tx, tenant.id, { name: 'Ben Kowalski', skills: ['heat pumps'] }),
    customer: await jobs.createCustomer(tx, tenant.id, { name: 'Greenway Bakery', address: '12 Mill Lane, Leeds' }),
  }));
}

export const at = (iso: string) => new Date(iso);
