/**
 * Authentication routes: email/password, Google OAuth (arctic v3), session
 * cookie management and user search (for sharing / @mentions).
 */
import type { FastifyReply } from 'fastify';
import { Google, decodeIdToken, generateCodeVerifier, generateState } from 'arctic';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { loginSchema, registerSchema, type AuthConfig, type MeResponse, type User } from '@inkwell/shared';
import { nowIso, tx } from '../db/index.ts';
import { audit, getSettings, shouldBeAdmin } from '../lib/platform.ts';
import { HttpError, notFound, parse, unauthorized, type AppContext, type RegisterFn } from '../lib/context.ts';
import {
  SESSION_COOKIE,
  createSession,
  deleteSession,
  getUser,
  hashPassword,
  requireUser,
  toUser,
  verifyPassword,
  type UserRow,
} from './session.ts';

const OAUTH_STATE_TTL_MS = 10 * 60_000;

/** Per-route rate limit for credential endpoints; effectively disabled under test. */
const authRateLimit = {
  rateLimit: { max: process.env.NODE_ENV === 'test' ? 10_000 : 20, timeWindow: '1 minute' },
};

/** Only allow same-site relative redirects (blocks `//evil.com` and `/\evil.com`). */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  if (next.length > 2000 || /[\r\n]/.test(next)) return '/';
  return next;
}

function setSessionCookie(ctx: AppContext, reply: FastifyReply, userId: string) {
  const { token, expiresAt } = createSession(ctx.db, userId, ctx.config.sessionTtlMs);
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: ctx.config.isProd,
    expires: expiresAt,
  });
}

const findByEmail = (ctx: AppContext, email: string) =>
  ctx.db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;

export const register: RegisterFn = async (app, ctx) => {
  const { db, config } = ctx;

  app.get('/auth/config', async (): Promise<AuthConfig> => ({
    google: config.google.enabled,
    ai: { enabled: true, mock: config.ai.mock, model: config.ai.model },
    signupAllowed: getSettings(db).signupAllowed,
    pdf: true,
  }));

  app.get('/auth/me', async (req): Promise<MeResponse> => ({ user: getUser(db, req) }));

  app.post('/auth/register', { config: authRateLimit }, async (req, reply) => {
    const input = parse(registerSchema, req.body);
    if (!getSettings(db).signupAllowed) throw new HttpError(403, 'New sign-ups are disabled by the administrator');
    if (findByEmail(ctx, input.email)) throw new HttpError(409, 'An account with that email already exists');
    const passwordHash = await hashPassword(input.password);
    const id = nanoid();
    try {
      const admin = shouldBeAdmin(db, input.email, config.isProd) ? 1 : 0;
      db.prepare('INSERT INTO users (id, email, name, password_hash, created_at, is_admin, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        id,
        input.email,
        input.name,
        passwordHash,
        nowIso(),
        admin,
        nowIso(),
      );
      audit(db, { actorId: id, action: 'user.register', targetType: 'user', targetId: id, targetLabel: input.email, data: { admin: !!admin } });
    } catch (e) {
      // Race with a concurrent registration of the same email.
      if (String((e as Error).message).includes('UNIQUE')) throw new HttpError(409, 'An account with that email already exists');
      throw e;
    }
    setSessionCookie(ctx, reply, id);
    const user = toUser(findByEmail(ctx, input.email)!);
    return reply.code(201).send({ user });
  });

  app.post('/auth/login', { config: authRateLimit }, async (req, reply) => {
    const input = parse(loginSchema, req.body);
    const row = findByEmail(ctx, input.email);
    // Always run scrypt so response time doesn't reveal whether the email exists.
    const ok = await verifyPassword(input.password, row?.password_hash ?? 'scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$AAAA');
    if (!row || !row.password_hash || !ok) throw unauthorized('Incorrect email or password');
    if (row.suspended_at) throw new HttpError(403, 'This account has been suspended. Contact your administrator.');
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), row.id);
    setSessionCookie(ctx, reply, row.id);
    return { user: toUser(row) };
  });

  app.post('/auth/logout', async (req, reply) => {
    const token = req.cookies?.[SESSION_COOKIE];
    const user = getUser(db, req);
    if (token) deleteSession(db, token);
    if (user) ctx.live?.refreshUser(user.id); // close this session's editor sockets (other tabs) now
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  // ---------------------------------------------------------------- Google OAuth
  const google = config.google.enabled
    ? new Google(config.google.clientId, config.google.clientSecret, config.google.redirectUri)
    : null;

  app.get('/auth/google', { config: authRateLimit }, async (req, reply) => {
    if (!google) throw notFound('Google sign-in is not configured');
    const { next } = req.query as { next?: string };
    const state = generateState();
    const verifier = generateCodeVerifier();
    const cutoff = new Date(Date.now() - OAUTH_STATE_TTL_MS).toISOString();
    tx(db, () => {
      db.prepare('DELETE FROM oauth_states WHERE created_at < ?').run(cutoff);
      db.prepare('INSERT INTO oauth_states (state, code_verifier, redirect_to, created_at) VALUES (?, ?, ?, ?)').run(
        state,
        verifier,
        safeNext(next),
        nowIso(),
      );
    });
    const url = google.createAuthorizationURL(state, verifier, ['openid', 'profile', 'email']);
    return reply.redirect(url.toString(), 302);
  });

  app.get('/auth/google/callback', async (req, reply) => {
    if (!google) throw notFound('Google sign-in is not configured');
    const q = req.query as { code?: string; state?: string; error?: string };
    const fail = (reason: string) => reply.redirect(`${config.webOrigin}/login?error=${encodeURIComponent(reason)}`, 302);
    if (!q.state) return fail('oauth_state');
    const st = db.prepare('SELECT * FROM oauth_states WHERE state = ?').get(q.state) as
      | { state: string; code_verifier: string; redirect_to: string | null; created_at: string }
      | undefined;
    if (st) db.prepare('DELETE FROM oauth_states WHERE state = ?').run(q.state); // single use
    if (!st || Date.now() - new Date(st.created_at).getTime() > OAUTH_STATE_TTL_MS) return fail('oauth_state');
    if (q.error || !q.code) return fail('oauth_denied');

    let claims: { sub: string; email?: string; email_verified?: boolean; name?: string; picture?: string };
    try {
      const tokens = await google.validateAuthorizationCode(q.code, st.code_verifier);
      claims = decodeIdToken(tokens.idToken()) as typeof claims;
    } catch (e) {
      req.log.warn({ err: e }, 'Google OAuth code exchange failed');
      return fail('oauth_failed');
    }
    if (!claims.sub || !claims.email || claims.email_verified === false) return fail('oauth_email');
    const email = claims.email.toLowerCase();

    const userId = tx(db, () => {
      const bySub = db.prepare('SELECT * FROM users WHERE google_sub = ?').get(claims.sub) as UserRow | undefined;
      if (bySub) return bySub.suspended_at ? null : bySub.id;
      const byEmail = findByEmail(ctx, email);
      if (byEmail) {
        if (byEmail.suspended_at) return null;
        // Link Google to the existing account (Google verified the email). Sign-up never verified it,
        // so whoever set the password may not own this inbox: drop the password and its sessions.
        db.prepare('UPDATE users SET google_sub = ?, avatar_url = COALESCE(avatar_url, ?), password_hash = NULL WHERE id = ?').run(
          claims.sub,
          claims.picture ?? null,
          byEmail.id,
        );
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(byEmail.id);
        return byEmail.id;
      }
      if (!getSettings(db).signupAllowed) return null;
      const id = nanoid();
      db.prepare('INSERT INTO users (id, email, name, avatar_url, google_sub, created_at, is_admin) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        id,
        email,
        (claims.name ?? email.split('@')[0] ?? 'User').slice(0, 80),
        claims.picture ?? null,
        claims.sub,
        nowIso(),
        shouldBeAdmin(db, email, config.isProd) ? 1 : 0,
      );
      return id;
    });
    if (!userId) return fail('account_unavailable');
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), userId);
    setSessionCookie(ctx, reply, userId);
    return reply.redirect(config.webOrigin + safeNext(st.redirect_to), 302);
  });

  // ---------------------------------------------------------------- user search
  const searchQuery = z.object({ q: z.string().trim().max(200).default('') });
  app.get('/users/search', async (req): Promise<User[]> => {
    const me = requireUser(db, req);
    const { q } = parse(searchQuery, req.query);
    if (!q) return [];
    const esc = q.toLowerCase().replace(/[\\%_]/g, (c) => '\\' + c);
    const rows = db
      .prepare(
        `SELECT * FROM users
         WHERE id != ? AND suspended_at IS NULL AND (email LIKE ? ESCAPE '\\' OR lower(name) LIKE ? ESCAPE '\\')
         ORDER BY (email LIKE ? ESCAPE '\\') DESC, name COLLATE NOCASE
         LIMIT 8`,
      )
      .all(me.id, `${esc}%`, `%${esc}%`, `${esc}%`) as unknown as UserRow[];
    return rows.map(toUser);
  });
};
