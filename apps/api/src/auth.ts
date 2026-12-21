import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db.js';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Resolves "Authorization: Bearer <token>" to a tenant, or null. */
export async function tenantFromHeader(db: Db, header: string | null | undefined): Promise<Tenant | null> {
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(header ?? '');
  if (!match?.[1]) return null;
  const { rows } = await db.query<Tenant>(
    'SELECT t.id, t.slug, t.name FROM api_tokens k JOIN tenants t ON t.id = k.tenant_id WHERE k.token_hash = $1',
    [hashToken(match[1])],
  );
  return rows[0] ?? null;
}

/** Creates a tenant and returns a new API token (shown once, stored hashed). */
export async function createTenant(db: Db, slug: string, name: string): Promise<{ tenant: Tenant; token: string }> {
  const token = `fb_${randomBytes(24).toString('base64url')}`;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<Tenant>('INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id, slug, name', [slug, name]);
    const tenant = rows[0]!;
    await client.query('INSERT INTO api_tokens (token_hash, tenant_id, label) VALUES ($1, $2, $3)', [hashToken(token), tenant.id, 'initial']);
    await client.query('COMMIT');
    return { tenant, token };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
