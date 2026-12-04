import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocMeta } from '@inkwell/shared';
import { setup } from './helpers.ts';
import { stateToHTML, ydocFromState } from '../src/lib/ydoc.ts';
import { purgeTrash } from '../src/routes/docs.ts';

let t: Awaited<ReturnType<typeof setup>>;
let alice: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['register']>>;
let bob: typeof alice;

beforeAll(async () => {
  t = await setup();
  alice = await t.register('alice');
  bob = await t.register('bob');
});
afterAll(async () => t.close());

const create = async (who: typeof alice, payload: Record<string, unknown> = {}) => {
  const res = await t.app.inject({ method: 'POST', url: '/api/docs', headers: who.headers, payload });
  expect(res.statusCode).toBe(201);
  return res.json() as DocMeta;
};
const list = async (who: typeof alice, qs = '') => {
  const res = await t.app.inject({ method: 'GET', url: `/api/docs${qs}`, headers: who.headers });
  expect(res.statusCode).toBe(200);
  return res.json() as DocMeta[];
};

describe('docs', () => {
  it('requires auth', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/docs' })).statusCode).toBe(401);
  });

  it('creates blank and templated docs with seeded Y state', async () => {
    const blank = await create(alice);
    expect(blank).toMatchObject({ title: 'Untitled document', role: 'owner', ownerName: 'alice', linkRole: null, starred: false });

    const resume = await create(alice, { template: 'resume' });
    expect(resume.title).toBe('Resume');
    expect(resume.textPreview).toContain('Your Name');
    const row = t.ctx.db.prepare('SELECT ydoc_state FROM documents WHERE id = ?').get(resume.id) as { ydoc_state: Uint8Array };
    const ydoc = ydocFromState(row.ydoc_state);
    expect(ydoc.getMap('meta').get('title')).toBe('Resume');
    expect(stateToHTML(row.ydoc_state)).toContain('<h1>');

    const html = await create(alice, { title: 'From HTML', html: '<p>Hello <strong>world</strong></p>' });
    expect(html.textPreview).toBe('Hello world');
  });

  it('gets, renames, stars and records last opened', async () => {
    const d = await create(alice, { title: 'Plan' });
    const got = await t.app.inject({ method: 'GET', url: `/api/docs/${d.id}`, headers: alice.headers });
    expect(got.statusCode).toBe(200);
    expect(got.json().lastOpenedAt).toBeTruthy();

    const patched = await t.app.inject({ method: 'PATCH', url: `/api/docs/${d.id}`, headers: alice.headers, payload: { title: 'Plan v2', starred: true } });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ title: 'Plan v2', starred: true });

    expect((await list(alice, '?filter=starred')).map((x) => x.id)).toEqual([d.id]);
    expect((await list(alice, '?filter=recent')).map((x) => x.id)).toContain(d.id);
    expect((await list(alice, '?q=PLAN')).map((x) => x.id)).toContain(d.id);
    expect((await list(alice, '?q=zzz-nothing')).length).toBe(0);
  });

  it('hides docs from other users and enforces roles', async () => {
    const d = await create(alice, { title: 'Secret' });
    expect((await t.app.inject({ method: 'GET', url: `/api/docs/${d.id}`, headers: bob.headers })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'PATCH', url: `/api/docs/${d.id}`, headers: bob.headers, payload: { title: 'x' } })).statusCode).toBe(404);

    // Share as viewer: can read and star, cannot rename or trash.
    const share = await t.app.inject({ method: 'POST', url: `/api/docs/${d.id}/sharing`, headers: alice.headers, payload: { email: bob.email, role: 'viewer' } });
    expect(share.statusCode).toBe(200);
    const asBob = await t.app.inject({ method: 'GET', url: `/api/docs/${d.id}`, headers: bob.headers });
    expect(asBob.json().role).toBe('viewer');
    expect((await t.app.inject({ method: 'PATCH', url: `/api/docs/${d.id}`, headers: bob.headers, payload: { title: 'x' } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'PATCH', url: `/api/docs/${d.id}`, headers: bob.headers, payload: { trashed: true } })).statusCode).toBe(403);
    const star = await t.app.inject({ method: 'PATCH', url: `/api/docs/${d.id}`, headers: bob.headers, payload: { starred: true } });
    expect(star.json().starred).toBe(true);
    // Star is per-user.
    expect((await t.app.inject({ method: 'GET', url: `/api/docs/${d.id}`, headers: alice.headers })).json().starred).toBe(false);

    expect((await list(bob, '?filter=shared')).map((x) => x.id)).toContain(d.id);
    expect((await list(bob, '?filter=all')).map((x) => x.id)).toContain(d.id);
    expect((await list(bob, '?filter=owned')).map((x) => x.id)).not.toContain(d.id);
    expect((await t.app.inject({ method: 'DELETE', url: `/api/docs/${d.id}`, headers: bob.headers })).statusCode).toBe(403);
  });

  it('duplicates docs for anyone with access', async () => {
    const d = await create(alice, { title: 'Original', html: '<p>Body text</p>' });
    await t.app.inject({ method: 'POST', url: `/api/docs/${d.id}/sharing`, headers: alice.headers, payload: { email: bob.email, role: 'viewer' } });
    const res = await t.app.inject({ method: 'POST', url: `/api/docs/${d.id}/duplicate`, headers: bob.headers });
    expect(res.statusCode).toBe(201);
    const copy = res.json() as DocMeta;
    expect(copy).toMatchObject({ title: 'Copy of Original', ownerId: bob.user.id, role: 'owner', textPreview: 'Body text' });
  });

  it('trashes, restores, lists trash and empties it', async () => {
    const d = await create(alice, { title: 'Trash me' });
    await t.app.inject({ method: 'POST', url: `/api/docs/${d.id}/sharing`, headers: alice.headers, payload: { email: bob.email, role: 'editor' } });
    const trashed = await t.app.inject({ method: 'PATCH', url: `/api/docs/${d.id}`, headers: alice.headers, payload: { trashed: true } });
    expect(trashed.json().trashedAt).toBeTruthy();
    expect((await list(alice)).map((x) => x.id)).not.toContain(d.id);
    expect((await list(alice, '?filter=trash')).map((x) => x.id)).toContain(d.id);
    // Collaborators lose access while trashed.
    expect((await t.app.inject({ method: 'GET', url: `/api/docs/${d.id}`, headers: bob.headers })).statusCode).toBe(404);

    await t.app.inject({ method: 'PATCH', url: `/api/docs/${d.id}`, headers: alice.headers, payload: { trashed: false } });
    expect((await list(alice)).map((x) => x.id)).toContain(d.id);

    await t.app.inject({ method: 'PATCH', url: `/api/docs/${d.id}`, headers: alice.headers, payload: { trashed: true } });
    expect((await t.app.inject({ method: 'DELETE', url: '/api/trash', headers: alice.headers })).statusCode).toBe(204);
    expect((await list(alice, '?filter=trash')).length).toBe(0);
    expect((await t.app.inject({ method: 'GET', url: `/api/docs/${d.id}`, headers: alice.headers })).statusCode).toBe(404);
  });

  it('permanently deletes and purges old trash', async () => {
    const d = await create(alice);
    expect((await t.app.inject({ method: 'DELETE', url: `/api/docs/${d.id}`, headers: alice.headers })).statusCode).toBe(204);
    expect((await t.app.inject({ method: 'GET', url: `/api/docs/${d.id}`, headers: alice.headers })).statusCode).toBe(404);

    const old = await create(alice);
    t.ctx.db.prepare('UPDATE documents SET trashed_at = ? WHERE id = ?').run(new Date(Date.now() - 31 * 86_400_000).toISOString(), old.id);
    expect(purgeTrash(t.ctx.db, new Date(Date.now() - 30 * 86_400_000))).toEqual([old.id]);
  });

  it('filters by folder and sorts by title', async () => {
    const f = await t.app.inject({ method: 'POST', url: '/api/folders', headers: bob.headers, payload: { name: 'Work' } });
    const folderId = f.json().id as string;
    const inFolder = await create(bob, { title: 'B in folder', folderId });
    const root = await create(bob, { title: 'A at root' });
    const rootList = (await list(bob, '?sort=title')).map((x) => x.id);
    expect(rootList).toContain(root.id);
    expect(rootList).not.toContain(inFolder.id);
    expect((await list(bob, `?folderId=${folderId}`)).map((x) => x.id)).toEqual([inFolder.id]);
    // Foreign folder is rejected.
    const bad = await t.app.inject({ method: 'POST', url: '/api/docs', headers: alice.headers, payload: { folderId } });
    expect(bad.statusCode).toBe(404);
    // Only owners can move docs.
    const mv = await t.app.inject({ method: 'PATCH', url: `/api/docs/${root.id}`, headers: bob.headers, payload: { folderId } });
    expect(mv.json().folderId).toBe(folderId);
  });
});
