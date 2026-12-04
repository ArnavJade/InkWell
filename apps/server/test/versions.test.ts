import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { YMETA_MAP } from '@inkwell/shared';
import { setup } from './helpers.ts';
import { jsonToText, ydocFromState, ydocToJSON } from '../src/lib/ydoc.ts';
import { persistDocument } from '../src/collab/server.ts';
import { insertVersion, listVersions, MAX_AUTO_VERSIONS } from '../src/collab/versionStore.ts';
import { replaceContent } from '../src/lib/ydoc.ts';

describe('versions REST', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  let owner: Awaited<ReturnType<typeof t.register>>;
  let viewer: Awaited<ReturnType<typeof t.register>>;
  let docId: string;
  const text = async () => jsonToText(ydocToJSON(ydocFromState((await t.ctx.live!.getState(docId))!))).trim();

  beforeAll(async () => {
    t = await setup();
    owner = await t.register('owner');
    viewer = await t.register('viewer');
    const res = await t.app.inject({ method: 'POST', url: '/api/docs', headers: owner.headers, payload: { title: 'V', html: '<p>Version one</p>' } });
    docId = res.json().id;
    await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/sharing`, headers: owner.headers, payload: { email: viewer.email, role: 'viewer' } });
  });
  afterAll(async () => t.close());

  let v1: string;

  it('creates a named snapshot (editor+) and lists it (viewer+)', async () => {
    const denied = await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/versions`, headers: viewer.headers, payload: { name: 'nope' } });
    expect(denied.statusCode).toBe(403);
    const res = await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/versions`, headers: owner.headers, payload: { name: 'First draft' } });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: 'First draft', auto: false, authorName: 'owner', docId });
    v1 = res.json().id;
    const list = await t.app.inject({ method: 'GET', url: `/api/docs/${docId}/versions`, headers: viewer.headers });
    expect(list.statusCode).toBe(200);
    expect(list.json()[0].id).toBe(v1);
  });

  it('returns version content as PM JSON', async () => {
    const res = await t.app.inject({ method: 'GET', url: `/api/docs/${docId}/versions/${v1}/content`, headers: viewer.headers });
    expect(res.statusCode).toBe(200);
    expect(jsonToText(res.json().json).trim()).toBe('Version one');
    const missing = await t.app.inject({ method: 'GET', url: `/api/docs/${docId}/versions/nope/content`, headers: viewer.headers });
    expect(missing.statusCode).toBe(404);
  });

  it('renames a version', async () => {
    const res = await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/versions/${v1}`, headers: owner.headers, payload: { name: 'Draft 1' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe('Draft 1');
  });

  it('restores: snapshots current state first, then replaces content live', async () => {
    await t.ctx.live!.transact(docId, (doc) => replaceContent(doc, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Version two' }] }] }));
    expect(await text()).toBe('Version two');
    const denied = await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/versions/${v1}/restore`, headers: viewer.headers });
    expect(denied.statusCode).toBe(403);
    const res = await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/versions/${v1}/restore`, headers: owner.headers });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe('Before restore');
    expect(await text()).toBe('Version one');
    const doc = ydocFromState((await t.ctx.live!.getState(docId))!);
    expect(doc.getMap(YMETA_MAP).get('versionRev')).toBeTypeOf('number');
    const before = await t.app.inject({ method: 'GET', url: `/api/docs/${docId}/versions/${res.json().id}/content`, headers: owner.headers });
    expect(jsonToText(before.json().json).trim()).toBe('Version two');
  });

  it('auto-versions on store and prunes old auto versions', async () => {
    const { db } = t.ctx;
    const res = await t.app.inject({ method: 'POST', url: '/api/docs', headers: owner.headers, payload: { title: 'A', html: '<p>auto</p>' } });
    const id = res.json().id as string;
    const row = db.prepare('SELECT ydoc_state FROM documents WHERE id = ?').get(id) as { ydoc_state: Uint8Array };
    const doc = ydocFromState(row.ydoc_state);
    persistDocument(db, id, doc, owner.user.id);
    expect(listVersions(db, id).filter((v) => v.auto)).toHaveLength(1);
    // second store immediately after: within the interval, no new version
    persistDocument(db, id, doc, owner.user.id);
    expect(listVersions(db, id)).toHaveLength(1);
    for (let i = 0; i < MAX_AUTO_VERSIONS + 5; i++) insertVersion(db, id, Y.encodeStateAsUpdate(doc), { auto: true, authorId: null });
    expect(listVersions(db, id).filter((v) => v.auto)).toHaveLength(MAX_AUTO_VERSIONS);
  });
});
