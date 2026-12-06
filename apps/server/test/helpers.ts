/**
 * Test helpers: build an isolated app with a temp data dir and sign users in.
 * Usage:
 *   const t = await setup(); const alice = await t.register('alice');
 *   const res = await t.app.inject({ method: 'GET', url: '/api/docs', headers: alice.headers });
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';

export async function setup(overrides: Partial<Config> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkwell-test-'));
  const { app, ctx } = await buildApp({ dataDir: dir, webDist: path.join(dir, 'no-web'), ...overrides } as any);
  await app.ready();
  const register = async (name: string) => {
    const email = `${name}@example.com`;
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { name, email, password: 'password123' } });
    if (res.statusCode >= 300) throw new Error(`register failed ${res.statusCode} ${res.body}`);
    const setCookie = res.headers['set-cookie'];
    const cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie)!.split(';')[0]!;
    return { email, name, user: res.json().user as { id: string }, headers: { cookie }, cookie };
  };
  const close = async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { app, ctx, dir, register, close };
}
