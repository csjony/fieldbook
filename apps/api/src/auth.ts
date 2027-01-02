import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db.js';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
}

/** A company, and the name on the token someone signed in with. */
export interface Session extends Tenant {
  actor: string;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Resolves "Authorization: Bearer <token>" to a company and a person, or null. */
export async function sessionFromHeader(db: Db, header: string | null | undefined): Promise<Session | null> {
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(header ?? '');
  if (!match?.[1]) return null;
  const { rows } = await db.query<Session>(
    'SELECT t.id, t.slug, t.name, k.label AS actor FROM api_tokens k JOIN tenants t ON t.id = k.tenant_id WHERE k.token_hash = $1 AND k.revoked_at IS NULL',
    [hashToken(match[1])],
  );
  return rows[0] ?? null;
}

const newToken = () => `fb_${randomBytes(24).toString('base64url')}`;

/** A token for one person at a company. Each has their own, so the history can say who did what. */
export async function createToken(db: Db, slug: string, person: string): Promise<string> {
  const token = newToken();
  const { rowCount } = await db.query('INSERT INTO api_tokens (token_hash, tenant_id, label) SELECT $1, id, $3 FROM tenants WHERE slug = $2', [hashToken(token), slug, person]);
  if (!rowCount) throw new Error(`no company called ${slug}`);
  return token;
}

/** Ends a person's access. Their changes stay in the history under their name. */
export async function revokeToken(db: Db, slug: string, person: string): Promise<boolean> {
  const { rowCount } = await db.query(
    'UPDATE api_tokens k SET revoked_at = now() FROM tenants t WHERE t.id = k.tenant_id AND t.slug = $1 AND k.label = $2 AND k.revoked_at IS NULL',
    [slug, person],
  );
  return rowCount === 1;
}

/** Creates a tenant and returns a first API token (shown once, stored hashed). */
export async function createTenant(db: Db, slug: string, name: string, person = 'Office'): Promise<{ tenant: Tenant; token: string }> {
  const token = newToken();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<Tenant>('INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING id, slug, name', [slug, name]);
    const tenant = rows[0]!;
    await client.query('INSERT INTO api_tokens (token_hash, tenant_id, label) VALUES ($1, $2, $3)', [hashToken(token), tenant.id, person]);
    await client.query('COMMIT');
    return { tenant, token };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
