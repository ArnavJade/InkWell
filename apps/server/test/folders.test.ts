import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Folder } from '@inkwell/shared';
import { setup } from './helpers.ts';

let t: Awaited<ReturnType<typeof setup>>;
let alice: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['register']>>;
let bob: typeof alice;

beforeAll(async () => {
  t = await setup();
  alice = await t.register('alice');
  bob = await t.register('bob');
});
afterAll(async () => t.close());

const mk = async (name: string, parentId?: string) => {
  const res = await t.app.inject({ method: 'POST', url: '/api/folders', headers: alice.headers, payload: { name, parentId } });
  expect(res.statusCode).toBe(201);
  return res.json() as Folder;
};

describe('folders', () => {
  it('creates, lists, renames', async () => {
    const a = await mk('Projects');
    const list = await t.app.inject({ method: 'GET', url: '/api/folders', headers: alice.headers });
    expect((list.json() as Folder[]).map((f) => f.name)).toEqual(['Projects']);
    const r = await t.app.inject({ method: 'PATCH', url: `/api/folders/${a.id}`, headers: alice.headers, payload: { name: 'Work' } });
    expect(r.json()).toMatchObject({ name: 'Work', parentId: null });
    // Not visible to others.
    expect((await t.app.inject({ method: 'GET', url: '/api/folders', headers: bob.headers })).json()).toEqual([]);
    expect((await t.app.inject({ method: 'PATCH', url: `/api/folders/${a.id}`, headers: bob.headers, payload: { name: 'x' } })).statusCode).toBe(404);
  });

  it('rejects empty names and cycles', async () => {
    expect((await t.app.inject({ method: 'POST', url: '/api/folders', headers: alice.headers, payload: { name: ' ' } })).statusCode).toBe(400);
    const top = await mk('Top');
    const mid = await mk('Mid', top.id);
    const leaf = await mk('Leaf', mid.id);
    const self = await t.app.inject({ method: 'PATCH', url: `/api/folders/${top.id}`, headers: alice.headers, payload: { parentId: top.id } });
    expect(self.statusCode).toBe(400);
    const cyc = await t.app.inject({ method: 'PATCH', url: `/api/folders/${top.id}`, headers: alice.headers, payload: { parentId: leaf.id } });
    expect(cyc.statusCode).toBe(400);
    const ok = await t.app.inject({ method: 'PATCH', url: `/api/folders/${leaf.id}`, headers: alice.headers, payload: { parentId: null } });
    expect(ok.json().parentId).toBeNull();
  });

  it('deleting a folder removes subfolders and moves docs to root', async () => {
    const top = await mk('Archive');
    const sub = await mk('2024', top.id);
    const doc = await t.app.inject({ method: 'POST', url: '/api/docs', headers: alice.headers, payload: { folderId: sub.id, title: 'Deep' } });
    const docId = doc.json().id as string;
    expect((await t.app.inject({ method: 'DELETE', url: `/api/folders/${top.id}`, headers: alice.headers })).statusCode).toBe(204);
    const folders = (await t.app.inject({ method: 'GET', url: '/api/folders', headers: alice.headers })).json() as Folder[];
    expect(folders.map((f) => f.id)).not.toContain(sub.id);
    const d = await t.app.inject({ method: 'GET', url: `/api/docs/${docId}`, headers: alice.headers });
    expect(d.statusCode).toBe(200);
    expect(d.json().folderId).toBeNull();
  });
});
