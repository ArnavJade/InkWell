import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setup } from './helpers.ts';

// Google itself is faked: the test only drives our callback with chosen ID-token claims.
const claims = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('arctic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('arctic')>()),
  Google: class {
    createAuthorizationURL() {
      return new URL('https://accounts.example.test/auth');
    }
    async validateAuthorizationCode() {
      return { idToken: () => 'id-token' };
    }
  },
  decodeIdToken: () => claims.value,
}));

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup({ google: { enabled: true, clientId: 'id', clientSecret: 'secret', redirectUri: 'http://localhost/cb' } });
});
afterAll(async () => t.close());

async function signInWithGoogle(sub: string, email: string) {
  claims.value = { sub, email, email_verified: true, name: 'Victim' };
  await t.app.inject({ method: 'GET', url: '/api/auth/google' });
  const { state } = t.ctx.db.prepare('SELECT state FROM oauth_states ORDER BY created_at DESC LIMIT 1').get() as { state: string };
  return t.app.inject({ method: 'GET', url: `/api/auth/google/callback?code=c&state=${state}` });
}

describe('google sign-in', () => {
  it('linking an existing email account removes its unverified password and sessions', async () => {
    // Attacker registers the victim's address with a password they know.
    const attacker = await t.register('victim');
    const res = await signInWithGoogle('google-sub-1', 'victim@example.com');
    expect(res.statusCode).toBe(302);
    const cookie = String(res.headers['set-cookie']).split(';')[0]!;

    const me = (await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })).json();
    expect(me.user).toMatchObject({ id: attacker.user.id, email: 'victim@example.com' });

    const login = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'victim@example.com', password: 'password123' } });
    expect(login.statusCode).toBe(401);
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: attacker.headers })).json().user).toBeNull();
  });
});
