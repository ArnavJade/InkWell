import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SharingInfo } from '@inkwell/shared';
import { setup } from './helpers.ts';

let t: Awaited<ReturnType<typeof setup>>;
let alice: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['register']>>;
let bob: typeof alice;
let carol: typeof alice;
let docId: string;

beforeAll(async () => {
  t = await setup();
  alice = await t.register('alice');
  bob = await t.register('bob');
  carol = await t.register('carol');
  docId = (await t.app.inject({ method: 'POST', url: '/api/docs', headers: alice.headers, payload: { title: 'Shared' } })).json().id;
});
afterAll(async () => t.close());

const share = (who: typeof alice, payload: unknown) =>
  t.app.inject({ method: 'POST', url: `/api/docs/${docId}/sharing`, headers: who.headers, payload: payload as object });

describe('sharing', () => {
  it('shares with a user and updates their role', async () => {
    const res = await share(alice, { email: bob.email, role: 'commenter' });
    expect(res.statusCode).toBe(200);
    const info = res.json() as SharingInfo;
    expect(info.collaborators).toEqual([expect.objectContaining({ userId: bob.user.id, role: 'commenter', email: bob.email })]);
    expect(info.linkRole).toBeNull();

    const up = await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/sharing/${bob.user.id}`, headers: alice.headers, payload: { role: 'editor' } });
    expect((up.json() as SharingInfo).collaborators[0]!.role).toBe('editor');
    const asBob = await t.app.inject({ method: 'GET', url: `/api/docs/${docId}`, headers: bob.headers });
    expect(asBob.json().role).toBe('editor');
    // Collaborators can view sharing; editors may share by default (Google model)...
    const asBobInfo = await t.app.inject({ method: 'GET', url: `/api/docs/${docId}/sharing`, headers: bob.headers });
    expect(asBobInfo.statusCode).toBe(200);
    expect(asBobInfo.json()).toMatchObject({ canShare: true, editorsCanShare: true, owner: { userId: alice.user.id } });
    // ...until the owner turns "editors can share" off.
    await t.app.inject({ method: 'PUT', url: `/api/docs/${docId}/settings`, headers: alice.headers, payload: { editorsCanShare: false } });
    expect((await share(bob, { email: carol.email, role: 'viewer' })).statusCode).toBe(403);
    const bobView = (await t.app.inject({ method: 'GET', url: `/api/docs/${docId}/sharing`, headers: bob.headers })).json() as SharingInfo;
    expect(bobView.canShare).toBe(false);
    expect(bobView.requests).toEqual([]);
    await t.app.inject({ method: 'PUT', url: `/api/docs/${docId}/settings`, headers: alice.headers, payload: { editorsCanShare: true } });
    const byEditor = await share(bob, { email: carol.email, role: 'commenter' });
    expect(byEditor.statusCode).toBe(200);
    await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/sharing/${carol.user.id}`, headers: alice.headers, payload: { role: null } });
  });

  it('supports expirations and the new update body', async () => {
    const later = new Date(Date.now() + 86_400_000).toISOString();
    const res = await share(alice, { email: carol.email, role: 'viewer', expiresAt: later, notify: false });
    expect(res.statusCode).toBe(200);
    expect((res.json() as SharingInfo).collaborators.find((c) => c.userId === carol.user.id)?.expiresAt).toBe(later);
    const past = await share(alice, { email: carol.email, role: 'viewer', expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect(past.statusCode).toBe(400);
    const cleared = await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/sharing/${carol.user.id}`, headers: alice.headers, payload: { expiresAt: null } });
    expect((cleared.json() as SharingInfo).collaborators.find((c) => c.userId === carol.user.id)).toMatchObject({ role: 'viewer', expiresAt: null });
    const roleOnly = await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/sharing/${carol.user.id}`, headers: alice.headers, payload: { role: 'commenter' } });
    expect((roleOnly.json() as SharingInfo).collaborators.find((c) => c.userId === carol.user.id)?.role).toBe('commenter');
    await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/sharing/${carol.user.id}`, headers: alice.headers, payload: { role: null } });
  });

  it('validates targets', async () => {
    const unknown = await share(alice, { email: 'nobody@example.com', role: 'viewer' });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error).toBe('No Inkwell user with that email');
    expect((await share(alice, { email: alice.email, role: 'viewer' })).statusCode).toBe(400);
    expect((await share(alice, { email: bob.email, role: 'owner' })).statusCode).toBe(400);
    expect((await share(carol, { email: bob.email, role: 'viewer' })).statusCode).toBe(404);
  });

  it('removes collaborators', async () => {
    const res = await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/sharing/${bob.user.id}`, headers: alice.headers, payload: { role: null } });
    expect((res.json() as SharingInfo).collaborators).toEqual([]);
    expect(res.json()).toMatchObject({ canShare: true, policy: { linkSharingAllowed: true, maxLinkRole: 'editor', allowedShareDomains: [] } });
    expect((await t.app.inject({ method: 'GET', url: `/api/docs/${docId}`, headers: bob.headers })).statusCode).toBe(404);
  });

  it('link sharing grants access to any signed-in user', async () => {
    const res = await t.app.inject({ method: 'PUT', url: `/api/docs/${docId}/link`, headers: alice.headers, payload: { role: 'viewer' } });
    expect((res.json() as SharingInfo).linkRole).toBe('viewer');
    const asCarol = await t.app.inject({ method: 'GET', url: `/api/docs/${docId}`, headers: carol.headers });
    expect(asCarol.statusCode).toBe(200);
    expect(asCarol.json()).toMatchObject({ role: 'viewer', linkRole: 'viewer' });
    // Anonymous users still need to sign in.
    expect((await t.app.inject({ method: 'GET', url: `/api/docs/${docId}` })).statusCode).toBe(401);
    // Link-opened docs show up in recent, not in "shared with me".
    const recent = (await t.app.inject({ method: 'GET', url: '/api/docs?filter=recent', headers: carol.headers })).json() as { id: string }[];
    expect(recent.map((d) => d.id)).toContain(docId);

    await t.app.inject({ method: 'PUT', url: `/api/docs/${docId}/link`, headers: alice.headers, payload: { role: null } });
    expect((await t.app.inject({ method: 'GET', url: `/api/docs/${docId}`, headers: carol.headers })).statusCode).toBe(404);
    const after = (await t.app.inject({ method: 'GET', url: '/api/docs?filter=recent', headers: carol.headers })).json() as { id: string }[];
    expect(after.map((d) => d.id)).not.toContain(docId);
  });
});
