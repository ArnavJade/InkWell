import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminDoc, AdminSettings, AdminStats, AdminUser, AuditEntry, Page } from '@inkwell/shared';
import { setup } from './helpers.ts';

type T = Awaited<ReturnType<typeof setup>>;
type Account = Awaited<ReturnType<T['register']>>;

let t: T;
let admin: Account;
let bob: Account;
let carol: Account;

beforeAll(async () => {
  t = await setup();
  admin = await t.register('admin');
  bob = await t.register('bob');
  carol = await t.register('carol');
});
afterAll(async () => t.close());

const as = (who: { headers: Record<string, string> }, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: who.headers, ...(payload !== undefined ? { payload: payload as object } : {}) });

const newDoc = async (who: Account, title: string) => (await as(who, 'POST', '/api/docs', { title })).json().id as string;

const login = (email: string) =>
  t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'password123' } });

const auditFor = async (action: string) =>
  ((await as(admin, 'GET', `/api/admin/audit?action=${encodeURIComponent(action)}`)).json() as Page<AuditEntry>).items;

describe('admin access', () => {
  it('first user is admin, later users are not', async () => {
    const me = (await as(admin, 'GET', '/api/auth/me')).json();
    expect(me.user.isAdmin).toBe(true);
    expect((await as(bob, 'GET', '/api/auth/me')).json().user.isAdmin).toBe(false);
  });

  it('non-admins get 403 and anonymous gets 401 on every admin route', async () => {
    for (const [method, url] of [
      ['GET', '/api/admin/stats'],
      ['GET', '/api/admin/users'],
      ['PATCH', `/api/admin/users/${carol.user.id}`],
      ['POST', `/api/admin/users/${carol.user.id}/revoke-sessions`],
      ['GET', '/api/admin/docs'],
      ['GET', '/api/admin/settings'],
      ['PUT', '/api/admin/settings'],
      ['GET', '/api/admin/audit'],
    ] as const) {
      expect((await as(bob, method, url, method === 'GET' ? undefined : {})).statusCode, `${method} ${url}`).toBe(403);
      expect((await t.app.inject({ method, url })).statusCode).toBe(401);
    }
  });

  it('returns stats and paginated, filtered users', async () => {
    const stats = (await as(admin, 'GET', '/api/admin/stats')).json() as AdminStats;
    expect(stats.users).toBeGreaterThanOrEqual(3);
    expect(stats.admins).toBe(1);
    expect(stats.activeSessions).toBeGreaterThanOrEqual(3);
    expect(stats.signupsLast7d).toBeGreaterThanOrEqual(3);
    expect(typeof stats.liveConnections).toBe('number');

    const page = (await as(admin, 'GET', '/api/admin/users?pageSize=2&page=1')).json() as Page<AdminUser>;
    expect(page.items).toHaveLength(2);
    expect(page.total).toBeGreaterThanOrEqual(3);
    const found = (await as(admin, 'GET', '/api/admin/users?q=bob')).json() as Page<AdminUser>;
    expect(found.items.map((u) => u.email)).toEqual([bob.email]);
    expect(found.items[0]!.activeSessions).toBe(1);
    const admins = (await as(admin, 'GET', '/api/admin/users?status=admins')).json() as Page<AdminUser>;
    expect(admins.items.map((u) => u.id)).toEqual([admin.user.id]);
  });
});

describe('suspension and sessions', () => {
  it('suspending kills the cookie and blocks login; restoring allows login again', async () => {
    const dave = await t.register('dave');
    expect((await as(dave, 'GET', '/api/docs')).statusCode).toBe(200);
    const res = await as(admin, 'PATCH', `/api/admin/users/${dave.user.id}`, { suspended: true });
    expect(res.statusCode).toBe(200);
    expect((res.json() as AdminUser).suspended).toBe(true);
    expect((res.json() as AdminUser).activeSessions).toBe(0);
    expect((await as(dave, 'GET', '/api/docs')).statusCode).toBe(401);
    expect((await login(dave.email)).statusCode).toBe(403);
    // suspended users are hidden from the sharing picker
    const search = (await as(bob, 'GET', '/api/users/search?q=dave')).json() as unknown[];
    expect(search).toHaveLength(0);

    await as(admin, 'PATCH', `/api/admin/users/${dave.user.id}`, { suspended: false });
    expect((await login(dave.email)).statusCode).toBe(200);
    expect((await auditFor('user.suspend')).some((e) => e.targetId === dave.user.id && e.actorName === 'admin')).toBe(true);
    expect((await auditFor('user.restore')).some((e) => e.targetId === dave.user.id)).toBe(true);
  });

  it('sign out everywhere revokes sessions', async () => {
    const erin = await t.register('erin');
    const res = await as(admin, 'POST', `/api/admin/users/${erin.user.id}/revoke-sessions`);
    expect(res.statusCode).toBe(200);
    expect((await as(erin, 'GET', '/api/docs')).statusCode).toBe(401);
    expect((await auditFor('user.sessions.revoke')).some((e) => e.targetId === erin.user.id)).toBe(true);
  });

  it('updates quota and name', async () => {
    const res = await as(admin, 'PATCH', `/api/admin/users/${carol.user.id}`, { quotaBytes: 1024, name: 'Carol C' });
    expect(res.json()).toMatchObject({ quotaBytes: 1024, name: 'Carol C' });
    const back = await as(admin, 'PATCH', `/api/admin/users/${carol.user.id}`, { quotaBytes: null });
    expect((back.json() as AdminUser).quotaBytes).toBeNull();
    expect((await auditFor('user.quota')).length).toBeGreaterThanOrEqual(2);
  });
});

describe('last-admin protection', () => {
  it('cannot suspend, demote or delete yourself; the sole admin gets 409', async () => {
    // admin is the only admin: any attempt to remove them is a 409 conflict.
    expect((await as(admin, 'PATCH', `/api/admin/users/${admin.user.id}`, { suspended: true })).statusCode).toBe(409);
    expect((await as(admin, 'PATCH', `/api/admin/users/${admin.user.id}`, { isAdmin: false })).statusCode).toBe(409);
    expect((await as(admin, 'DELETE', `/api/admin/users/${admin.user.id}`)).statusCode).toBe(409);

    // With a second admin, self-removal is still refused (400) but another admin may do it.
    expect((await as(admin, 'PATCH', `/api/admin/users/${bob.user.id}`, { isAdmin: true })).json().isAdmin).toBe(true);
    expect((await as(admin, 'PATCH', `/api/admin/users/${admin.user.id}`, { isAdmin: false })).statusCode).toBe(400);
    expect((await as(admin, 'DELETE', `/api/admin/users/${admin.user.id}`)).statusCode).toBe(400);
    expect((await as(bob, 'PATCH', `/api/admin/users/${admin.user.id}`, { isAdmin: false })).statusCode).toBe(200);
    expect((await as(admin, 'GET', '/api/admin/stats')).statusCode).toBe(403);
    // bob is now the last admin
    expect((await as(bob, 'PATCH', `/api/admin/users/${bob.user.id}`, { isAdmin: false })).statusCode).toBe(409);
    // A suspended admin does not count as a remaining admin.
    expect((await as(bob, 'PATCH', `/api/admin/users/${admin.user.id}`, { isAdmin: true })).statusCode).toBe(200);
    expect((await as(bob, 'PATCH', `/api/admin/users/${admin.user.id}`, { suspended: true })).statusCode).toBe(200);
    expect((await as(bob, 'PATCH', `/api/admin/users/${bob.user.id}`, { isAdmin: false })).statusCode).toBe(409);
    // restore: admin unsuspended (sessions were killed: log in again), bob demoted by admin
    expect((await as(bob, 'PATCH', `/api/admin/users/${admin.user.id}`, { suspended: false })).statusCode).toBe(200);
    const relog = await login(admin.email);
    admin.headers.cookie = String(relog.headers['set-cookie']).split(';')[0]!;
    expect((await as(admin, 'PATCH', `/api/admin/users/${bob.user.id}`, { isAdmin: false })).statusCode).toBe(200);
    expect((await auditFor('user.admin')).length).toBeGreaterThanOrEqual(4);
  });
});

describe('documents (metadata only)', () => {
  it('admin cannot open another user\'s document but sees its metadata', async () => {
    const id = await newDoc(bob, 'Bob private');
    expect((await as(admin, 'GET', `/api/docs/${id}`)).statusCode).toBe(404);
    const list = (await as(admin, 'GET', '/api/admin/docs?q=bob%20private')).json() as Page<AdminDoc>;
    expect(list.items).toHaveLength(1);
    const d = list.items[0]!;
    expect(d).toMatchObject({ id, title: 'Bob private', ownerId: bob.user.id, ownerEmail: bob.email, linkRole: null });
    expect(d).not.toHaveProperty('ydocState');
    expect(d).not.toHaveProperty('textPreview');
    const byOwner = (await as(admin, 'GET', `/api/admin/docs?owner=${bob.user.id}`)).json() as Page<AdminDoc>;
    expect(byOwner.items.every((x) => x.ownerId === bob.user.id)).toBe(true);
  });

  it('disables links, trashes/restores and transfers', async () => {
    const id = await newDoc(bob, 'Linked');
    await as(bob, 'PUT', `/api/docs/${id}/link`, { role: 'viewer' });
    expect((await as(carol, 'GET', `/api/docs/${id}`)).statusCode).toBe(200);

    let res = await as(admin, 'PATCH', `/api/admin/docs/${id}`, { linkRole: null });
    expect((res.json() as AdminDoc).linkRole).toBeNull();
    expect((await as(carol, 'GET', `/api/docs/${id}`)).statusCode).toBe(404);

    res = await as(admin, 'PATCH', `/api/admin/docs/${id}`, { trashed: true });
    expect((res.json() as AdminDoc).trashedAt).not.toBeNull();
    res = await as(admin, 'PATCH', `/api/admin/docs/${id}`, { trashed: false });
    expect((res.json() as AdminDoc).trashedAt).toBeNull();

    res = await as(admin, 'PATCH', `/api/admin/docs/${id}`, { ownerId: carol.user.id });
    expect((res.json() as AdminDoc).ownerId).toBe(carol.user.id);
    expect((await as(carol, 'GET', `/api/docs/${id}`)).json().role).toBe('owner');
    expect((await as(bob, 'GET', `/api/docs/${id}`)).json().role).toBe('editor');

    const actions = ((await as(admin, 'GET', `/api/admin/audit?targetId=${id}`)).json() as Page<AuditEntry>).items.map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['doc.link.disable', 'doc.trash', 'doc.restore', 'doc.transfer']));
  });

  it('transfers all documents of a user, then deletes users with or without transfer', async () => {
    const hank = await t.register('hank');
    const ivy = await t.register('ivy');
    const d1 = await newDoc(hank, 'H1');
    const d2 = await newDoc(hank, 'H2');
    const moved = await as(admin, 'POST', `/api/admin/users/${hank.user.id}/transfer-docs`, { toUserId: ivy.user.id });
    expect(moved.json()).toEqual({ moved: 2 });
    for (const d of [d1, d2]) {
      expect((await as(ivy, 'GET', `/api/docs/${d}`)).json().role).toBe('owner');
      expect((await as(hank, 'GET', `/api/docs/${d}`)).json().role).toBe('editor');
    }
    expect((await as(admin, 'POST', `/api/admin/users/${hank.user.id}/transfer-docs`, { toUserId: hank.user.id })).statusCode).toBe(400);

    // delete ivy, giving her docs to carol
    const del = await t.app.inject({ method: 'DELETE', url: `/api/admin/users/${ivy.user.id}`, headers: admin.headers, payload: { transferTo: carol.user.id } });
    expect(del.statusCode).toBe(204);
    expect((await as(carol, 'GET', `/api/docs/${d1}`)).json().role).toBe('owner');
    expect((await as(ivy, 'GET', '/api/docs')).statusCode).toBe(401);

    // delete hank without transfer: his own docs cascade
    const own = await newDoc(hank, 'Gone');
    expect((await as(admin, 'DELETE', `/api/admin/users/${hank.user.id}`)).statusCode).toBe(204);
    expect((await as(admin, 'GET', `/api/admin/docs?q=gone`)).json().total).toBe(0);
    expect(t.ctx.db.prepare('SELECT 1 FROM documents WHERE id = ?').get(own)).toBeUndefined();
    expect((await as(admin, 'DELETE', `/api/admin/users/${hank.user.id}`)).statusCode).toBe(404);
    expect((await auditFor('user.delete')).map((e) => e.targetLabel)).toEqual(expect.arrayContaining([hank.email, ivy.email]));
    expect((await auditFor('user.transfer')).some((e) => e.targetId === hank.user.id)).toBe(true);
  });
});

describe('policy', () => {
  it('validates and saves settings, writing an audit diff', async () => {
    expect((await as(admin, 'PUT', '/api/admin/settings', { maxLinkRole: 'owner' })).statusCode).toBe(400);
    expect((await as(admin, 'PUT', '/api/admin/settings', { allowedShareDomains: ['not a domain'] })).statusCode).toBe(400);
    const res = await as(admin, 'PUT', '/api/admin/settings', { allowedShareDomains: ['@Example.com', 'example.com'], defaultQuotaBytes: 0 });
    expect(res.statusCode).toBe(200);
    expect(res.json() as AdminSettings).toMatchObject({ allowedShareDomains: ['example.com'], defaultQuotaBytes: 0 });
    expect((await as(admin, 'GET', '/api/admin/settings')).json().allowedShareDomains).toEqual(['example.com']);
    const entry = (await auditFor('settings.update'))[0]!;
    expect(entry.data).toHaveProperty('allowedShareDomains');
    await as(admin, 'PUT', '/api/admin/settings', { allowedShareDomains: [] });
  });

  it('maxLinkRole caps link roles and linkSharingAllowed=false disables links', async () => {
    const id = await newDoc(bob, 'Cap me');
    await as(bob, 'PUT', `/api/docs/${id}/link`, { role: 'editor' });
    expect((await as(carol, 'GET', `/api/docs/${id}`)).json().role).toBe('editor');
    await as(admin, 'PUT', '/api/admin/settings', { maxLinkRole: 'viewer' });
    expect((await as(carol, 'GET', `/api/docs/${id}`)).json().role).toBe('viewer');
    await as(admin, 'PUT', '/api/admin/settings', { linkSharingAllowed: false });
    expect((await as(carol, 'GET', `/api/docs/${id}`)).statusCode).toBe(404);
    await as(admin, 'PUT', '/api/admin/settings', { linkSharingAllowed: true, maxLinkRole: 'editor' });
    expect((await as(carol, 'GET', `/api/docs/${id}`)).json().role).toBe('editor');
  });

  it('signupAllowed=false blocks registration', async () => {
    await as(admin, 'PUT', '/api/admin/settings', { signupAllowed: false });
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/config' })).json().signupAllowed).toBe(false);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name: 'zed', email: 'zed@example.com', password: 'password123' },
    });
    expect(res.statusCode).toBe(403);
    await as(admin, 'PUT', '/api/admin/settings', { signupAllowed: true });
    await expect(t.register('zed')).resolves.toBeTruthy();
  });
});

describe('audit log', () => {
  it('lists entries newest first with actor names, filters and pagination', async () => {
    const all = (await as(admin, 'GET', '/api/admin/audit?pageSize=5')).json() as Page<AuditEntry>;
    expect(all.items).toHaveLength(5);
    expect(all.total).toBeGreaterThan(5);
    const times = all.items.map((e) => e.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
    const mine = (await as(admin, 'GET', `/api/admin/audit?actor=${admin.user.id}`)).json() as Page<AuditEntry>;
    expect(mine.items.length).toBeGreaterThan(0);
    expect(mine.items.every((e) => e.actorId === admin.user.id && e.actorName === 'admin')).toBe(true);
    const settingsOnly = (await as(admin, 'GET', '/api/admin/audit?action=settings')).json() as Page<AuditEntry>;
    expect(settingsOnly.items.every((e) => e.action.startsWith('settings.'))).toBe(true);
    // registration is audited too
    expect((await auditFor('user.register')).length).toBeGreaterThanOrEqual(3);
  });
});

describe('admin bootstrap in production', () => {
  it('nobody becomes admin by signing up first; ADMIN_EMAILS still apply', async () => {
    const prev = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = 'boss@example.com';
    const p = await setup({ isProd: true });
    try {
      const first = await p.register('stranger');
      const boss = await p.register('boss');
      const me = (who: { headers: Record<string, string> }) => p.app.inject({ method: 'GET', url: '/api/auth/me', headers: who.headers });
      expect((await me(first)).json().user.isAdmin).toBe(false);
      expect((await me(boss)).json().user.isAdmin).toBe(true);
    } finally {
      await p.close();
      if (prev === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = prev;
    }
  });
});
