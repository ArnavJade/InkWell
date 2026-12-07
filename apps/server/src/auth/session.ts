/**
 * Session primitives shared by REST auth and the WebSocket (collab) layer.
 * Cookie `iw_session` holds an opaque random token; the DB stores sha256(token).
 */
import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { colorForId, type User } from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { nowIso } from '../db/index.ts';
import { forbidden, unauthorized } from '../lib/context.ts';

export const SESSION_COOKIE = 'iw_session';

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  password_hash: string | null;
  google_sub: string | null;
  created_at: string;
  is_admin?: number;
  suspended_at?: string | null;
  quota_bytes?: number | null;
  last_login_at?: string | null;
}

export const toUser = (r: UserRow): User => ({
  id: r.id,
  email: r.email,
  name: r.name,
  avatarUrl: r.avatar_url,
  color: colorForId(r.id),
  isAdmin: !!r.is_admin,
});

export function createSession(db: DB, userId: string, ttlMs: number): { token: string; expiresAt: Date } {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlMs);
  // Expiry is absolute (never extended); expired rows are otherwise only removed when presented.
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso());
  db.prepare('INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    sha256(token),
    userId,
    expiresAt.toISOString(),
    nowIso(),
  );
  return { token, expiresAt };
}

export function deleteSession(db: DB, token: string) {
  db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256(token));
}

export function userFromToken(db: DB, token: string | undefined | null): User | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.* , s.expires_at AS s_exp FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`,
    )
    .get(sha256(token)) as (UserRow & { s_exp: string }) | undefined;
  if (!row) return null;
  if (row.suspended_at) return null; // suspended accounts are signed out everywhere
  if (new Date(row.s_exp).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256(token));
    return null;
  }
  return toUser(row);
}

/** Parse a raw Cookie header (used by the WebSocket layer). */
export function tokenFromCookieHeader(header: string | null | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === SESSION_COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Current user from a Fastify request (requires @fastify/cookie). */
export function getUser(db: DB, req: FastifyRequest): User | null {
  const cached = (req as any)._iwUser as User | null | undefined;
  if (cached !== undefined) return cached;
  const u = userFromToken(db, req.cookies?.[SESSION_COOKIE]);
  (req as any)._iwUser = u;
  return u;
}

export function requireUser(db: DB, req: FastifyRequest): User {
  const u = getUser(db, req);
  if (!u) throw unauthorized();
  return u;
}

/** Signed-in platform admin, or 403. */
export function requireAdmin(db: DB, req: FastifyRequest): User {
  const u = requireUser(db, req);
  if (!u.isAdmin) throw forbidden('Administrator access required');
  return u;
}

// ---------------------------------------------------------------- passwords (scrypt, no native deps)
const SCRYPT_N = 16384;
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await new Promise<Buffer>((res, rej) =>
    crypto.scrypt(password, salt, 64, { N: SCRYPT_N, r: 8, p: 1 }, (e, k) => (e ? rej(e) : res(k))),
  );
  return `scrypt$${SCRYPT_N}$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [alg, n, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await new Promise<Buffer>((res, rej) =>
    crypto.scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: 8, p: 1 }, (e, k) =>
      e ? rej(e) : res(k),
    ),
  );
  return crypto.timingSafeEqual(key, expected);
}
