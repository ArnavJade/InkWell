import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.ts';
import { buildApp } from '../src/app.ts';
import { safeNext } from '../src/auth/routes.ts';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});
afterAll(async () => t.close());

describe('auth', () => {
  it('reports config', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/auth/config' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ google: expect.any(Boolean), ai: { enabled: true } });
  });

  it('returns null user when signed out', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ user: null });
  });

  it('registers, sets a secure-ish cookie and resolves /me', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name: 'Alice', email: 'Alice@Example.com', password: 'password123' },
    });
    expect(res.statusCode).toBe(201);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/iw_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(res.json().user).toMatchObject({ email: 'alice@example.com', name: 'Alice' });

    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: cookie.split(';')[0]! } });
    expect(me.json().user.email).toBe('alice@example.com');
  });

  it('rejects duplicate email with 409 and invalid input with 400', async () => {
    const dup = await t.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name: 'A2', email: 'alice@example.com', password: 'password123' },
    });
    expect(dup.statusCode).toBe(409);
    const bad = await t.app.inject({ method: 'POST', url: '/api/auth/register', payload: { name: 'x', email: 'nope', password: '1' } });
    expect(bad.statusCode).toBe(400);
  });

  it('logs in, rejects bad passwords, logs out', async () => {
    const wrong = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'alice@example.com', password: 'nope-nope' } });
    expect(wrong.statusCode).toBe(401);
    const unknown = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'ghost@example.com', password: 'x' } });
    expect(unknown.statusCode).toBe(401);

    const ok = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'alice@example.com', password: 'password123' } });
    expect(ok.statusCode).toBe(200);
    const cookie = String(ok.headers['set-cookie']).split(';')[0]!;

    const out = await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect(out.statusCode).toBe(204);
    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.json().user).toBeNull();
  });

  it('sign-in lasts a fixed SESSION_TTL_DAYS, then the user must sign in again', async () => {
    const login = () => t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'alice@example.com', password: 'password123' } });
    const res = await login();
    const setCookie = String(res.headers['set-cookie']);
    const expires = Date.parse(/Expires=([^;]+)/.exec(setCookie)![1]!);
    // Cookie Expires has 1 s precision.
    expect(Math.abs(expires - (Date.now() + t.ctx.config.sessionTtlMs))).toBeLessThan(5_000);
    const cookie = setCookie.split(';')[0]!;
    const me = () => t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect((await me()).json().user).not.toBeNull();

    // Activity does not extend it: past expires_at the same cookie is signed out.
    const alice = "user_id = (SELECT id FROM users WHERE email = 'alice@example.com')";
    const count = () => (t.ctx.db.prepare(`SELECT COUNT(*) AS n FROM sessions WHERE ${alice}`).get() as { n: number }).n;
    t.ctx.db.prepare(`UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE ${alice}`).run();
    expect((await me()).json().user).toBeNull();
    const docs = await t.app.inject({ method: 'GET', url: '/api/docs', headers: { cookie } });
    expect(docs.statusCode).toBe(401);

    // Expired rows nobody presents again are purged on the next sign-in.
    expect(count()).toBeGreaterThan(0);
    await login();
    expect(count()).toBe(1);
  });

  it('google endpoints 404 when disabled', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/auth/google?next=/d/1' });
    expect(res.statusCode).toBe(404);
  });

  it('safeNext only allows local paths', () => {
    expect(safeNext('/d/abc')).toBe('/d/abc');
    expect(safeNext('//evil.com')).toBe('/');
    expect(safeNext('/\\evil.com')).toBe('/');
    expect(safeNext('https://evil.com')).toBe('/');
    expect(safeNext(undefined)).toBe('/');
  });

  it('searches users excluding self', async () => {
    const bob = await t.register('bob');
    await t.register('bobby');
    const res = await t.app.inject({ method: 'GET', url: '/api/users/search?q=bob', headers: bob.headers });
    expect(res.statusCode).toBe(200);
    const emails = (res.json() as { email: string }[]).map((u) => u.email);
    expect(emails).toContain('bobby@example.com');
    expect(emails).not.toContain('bob@example.com');
    const anon = await t.app.inject({ method: 'GET', url: '/api/users/search?q=bob' });
    expect(anon.statusCode).toBe(401);
  });
});

describe('client IP (rate-limit key)', () => {
  const ipFor = async (trustProxy: string, xff: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwell-ip-'));
    const { app } = await buildApp({ dataDir: dir, webDist: path.join(dir, 'no-web'), trustProxy } as any);
    app.get('/ip', async (req) => req.ip);
    try {
      return (await app.inject({ method: 'GET', url: '/ip', headers: { 'x-forwarded-for': xff } })).body;
    } finally {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  it('ignores X-Forwarded-For without a proxy and trusts only the configured proxy address', async () => {
    expect(await ipFor('', '6.6.6.6')).toBe('127.0.0.1');
    // the proxy (loopback) appended the real client 9.9.9.9; the client-written 6.6.6.6 is ignored
    expect(await ipFor('loopback', '6.6.6.6, 9.9.9.9')).toBe('9.9.9.9');
  });
});
