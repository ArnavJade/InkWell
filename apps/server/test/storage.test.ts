import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_DOC_CHARS, type MediaInfo, type StorageUsage } from '@inkwell/shared';
import { buildDocState } from '../src/io/routes.ts';
import { setup } from './helpers.ts';
import { persistDocument } from '../src/collab/server.ts';
import { ydocFromState } from '../src/lib/ydoc.ts';

let t: Awaited<ReturnType<typeof setup>>;
let alice: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['register']>>;
let bob: typeof alice;

beforeAll(async () => {
  t = await setup();
  alice = await t.register('alice');
  bob = await t.register('bob');
});
afterAll(async () => t.close());

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-png-body-storage')]);

async function newDoc(who: typeof alice, title = 'Doc') {
  return (await t.app.inject({ method: 'POST', url: '/api/docs', headers: who.headers, payload: { title } })).json().id as string;
}

async function upload(who: typeof alice, docId: string, name = 'pic.png'): Promise<MediaInfo> {
  const boundary = '----inkwellStorage' + Math.random().toString(16).slice(2);
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`),
    PNG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await t.app.inject({
    method: 'POST',
    url: `/api/media?docId=${docId}`,
    headers: { ...who.headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload,
  });
  expect(res.statusCode).toBe(201);
  return res.json();
}

const mediaPath = (id: string) => {
  const row = t.ctx.db.prepare('SELECT path FROM media WHERE id = ?').get(id) as { path: string } | undefined;
  return row ? path.join(t.ctx.config.uploadsDir, row.path) : null;
};
const del = (who: typeof alice | null, id: string) =>
  t.app.inject({ method: 'DELETE', url: `/api/media/${id}`, headers: who ? who.headers : {} });
const unlinkAll = (mediaId: string) => t.ctx.db.prepare('DELETE FROM doc_media WHERE media_id = ?').run(mediaId);

describe('GET /api/storage', () => {
  it('reports usage, kinds and linked docs', async () => {
    const docId = await newDoc(alice, 'Usage doc');
    const m = await upload(alice, docId, 'usage.png');
    const res = await t.app.inject({ method: 'GET', url: '/api/storage', headers: alice.headers });
    expect(res.statusCode).toBe(200);
    const s: StorageUsage = res.json();
    expect(s.usedBytes).toBeGreaterThanOrEqual(PNG.length);
    expect(s.byKind.image).toBeGreaterThanOrEqual(PNG.length);
    const f = s.largest.find((x) => x.id === m.id);
    expect(f).toMatchObject({ name: 'usage.png', mime: 'image/png', size: PNG.length });
    expect(f!.docs).toEqual([{ id: docId, title: 'Usage doc' }]);
    expect((await t.app.inject({ method: 'GET', url: '/api/storage' })).statusCode).toBe(401);
  });
});

describe('DELETE /api/media/:id', () => {
  it('requires sign-in and ownership (404 for others / unknown)', async () => {
    const docId = await newDoc(alice);
    const m = await upload(alice, docId);
    unlinkAll(m.id);
    expect((await del(null, m.id)).statusCode).toBe(401);
    expect((await del(bob, m.id)).statusCode).toBe(404);
    expect((await del(alice, 'does-not-exist')).statusCode).toBe(404);
    expect(mediaPath(m.id)).not.toBeNull();
  });

  it('refuses with 409 while a document links the file', async () => {
    const docId = await newDoc(alice, 'Linked doc');
    const m = await upload(alice, docId);
    const res = await del(alice, m.id);
    expect(res.statusCode).toBe(409);
    const body = res.json();
    expect(body.error).toMatch(/still used/);
    expect(body.docs).toEqual([{ id: docId, title: 'Linked doc', trashed: false }]);
    expect(fs.existsSync(mediaPath(m.id)!)).toBe(true);

    // a trashed document can be restored, so it still counts as a link
    const trash = await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}`, headers: alice.headers, payload: { trashed: true } });
    expect(trash.statusCode).toBe(200);
    const trashed = await del(alice, m.id);
    expect(trashed.statusCode).toBe(409);
    expect(trashed.json().docs[0]).toMatchObject({ id: docId, trashed: true });
  });

  it("does not leak titles of documents the owner can't open", async () => {
    const aliceDoc = await newDoc(alice);
    const m = await upload(alice, aliceDoc);
    const bobDoc = await newDoc(bob, 'Bob secret');
    unlinkAll(m.id);
    t.ctx.db.prepare('INSERT INTO doc_media (doc_id, media_id, created_at) VALUES (?, ?, ?)').run(bobDoc, m.id, new Date().toISOString());
    const res = await del(alice, m.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().docs).toEqual([]);
    expect(res.json().hiddenDocs).toBe(1);
    expect(res.body).not.toContain('Bob secret');
  });

  it('deletes an unlinked file, removes it from disk and audits it', async () => {
    const docId = await newDoc(alice);
    const m = await upload(alice, docId, 'gone.png');
    const abs = mediaPath(m.id)!;
    expect(fs.existsSync(abs)).toBe(true);
    // removing the document (permanently) drops the link via ON DELETE CASCADE
    expect((await t.app.inject({ method: 'DELETE', url: `/api/docs/${docId}`, headers: alice.headers })).statusCode).toBe(204);

    const res = await del(alice, m.id);
    expect(res.statusCode).toBe(204);
    expect(mediaPath(m.id)).toBeNull();
    expect(fs.existsSync(abs)).toBe(false);
    expect((await t.app.inject({ method: 'GET', url: m.url, headers: alice.headers })).statusCode).toBe(404);
    expect((await del(alice, m.id)).statusCode).toBe(404);

    const a = t.ctx.db
      .prepare("SELECT actor_id, target_label, data FROM audit_log WHERE action = 'media.delete' ORDER BY created_at DESC")
      .get() as { actor_id: string; target_label: string; data: string };
    expect(a).toMatchObject({ actor_id: alice.user.id, target_label: 'gone.png' });
    expect(JSON.parse(a.data)).toEqual({ mediaId: m.id });

    const s: StorageUsage = (await t.app.inject({ method: 'GET', url: '/api/storage', headers: alice.headers })).json();
    expect(s.largest.some((f) => f.id === m.id)).toBe(false);
  });

  it('never deletes outside the uploads dir', async () => {
    const docId = await newDoc(alice);
    const m = await upload(alice, docId);
    unlinkAll(m.id);
    const outside = path.join(t.dir, 'outside.txt');
    fs.writeFileSync(outside, 'keep me');
    t.ctx.db.prepare('UPDATE media SET path = ? WHERE id = ?').run('../outside.txt', m.id);
    expect((await del(alice, m.id)).statusCode).toBe(204);
    expect(fs.existsSync(outside)).toBe(true);
  });
});

describe('storage counts documents, versions and comments (S7)', () => {
  const usage = async (who: typeof alice) => (await t.app.inject({ method: 'GET', url: '/api/storage', headers: who.headers })).json() as StorageUsage;
  const setText = (docId: string, text: string) => {
    const { state, preview } = buildDocState({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, 'Text');
    t.ctx.db.prepare('UPDATE documents SET ydoc_state = ?, text_preview = ? WHERE id = ?').run(state, preview, docId);
  };
  const setQuota = (who: typeof alice, bytes: number | null) => t.ctx.db.prepare('UPDATE users SET quota_bytes = ? WHERE id = ?').run(bytes, who.user.id);
  const multipartTxt = (name: string, body: string) => {
    const boundary = '----inkwellTxt' + Math.random().toString(16).slice(2);
    return {
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n`),
        Buffer.from(body),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    };
  };

  it('a text-only document uses storage; versions count; an ownership transfer moves the bytes', async () => {
    const dan = await t.register('dan');
    const eve = await t.register('eve');
    const docId = await newDoc(dan, 'Words');
    setText(docId, 'x'.repeat(50_000));
    const s1 = await usage(dan);
    const stateLen = (t.ctx.db.prepare('SELECT length(ydoc_state) AS n FROM documents WHERE id = ?').get(docId) as { n: number }).n;
    expect(stateLen).toBeGreaterThan(50_000);
    expect(s1.documentBytes).toBeGreaterThanOrEqual(stateLen);
    expect(s1.usedBytes).toBe(s1.documentBytes + s1.versionBytes + s1.commentBytes + Object.values(s1.byKind).reduce((a, b) => a + b, 0));
    expect(s1.documentCount).toBe(1);
    expect(s1.largestDocs[0]).toMatchObject({ id: docId, title: 'Words', trashed: false });

    const v = await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/versions`, headers: dan.headers, payload: { name: 'v1' } });
    expect(v.statusCode).toBe(201);
    const s2 = await usage(dan);
    expect(s2.versionBytes).toBeGreaterThanOrEqual(stateLen);
    expect(s2.usedBytes).toBeGreaterThan(s1.usedBytes + stateLen - 1);

    // only the owner may delete a version; deleting frees the space
    expect((await t.app.inject({ method: 'DELETE', url: `/api/docs/${docId}/versions/${v.json().id}`, headers: eve.headers })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'DELETE', url: `/api/docs/${docId}/versions/${v.json().id}`, headers: dan.headers })).statusCode).toBe(204);
    expect((await usage(dan)).versionBytes).toBe(0);

    t.ctx.db.prepare('UPDATE documents SET owner_id = ? WHERE id = ?').run(eve.user.id, docId);
    expect((await usage(dan)).documentBytes).toBe(0);
    expect((await usage(eve)).documentBytes).toBeGreaterThanOrEqual(stateLen);
  });

  it('over quota (soft): creating, duplicating, importing and naming versions return 413; reading still works', async () => {
    const fay = await t.register('fay');
    const docId = await newDoc(fay, 'Mine');
    setText(docId, 'y'.repeat(10_000));
    setQuota(fay, 1_000);
    const create = await t.app.inject({ method: 'POST', url: '/api/docs', headers: fay.headers, payload: { title: 'More' } });
    expect(create.statusCode).toBe(413);
    expect(create.json().details.quotaBytes).toBe(1_000);
    expect((await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/duplicate`, headers: fay.headers })).statusCode).toBe(413);
    expect((await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/versions`, headers: fay.headers, payload: { name: 'v' } })).statusCode).toBe(413);
    const mp = multipartTxt('n.txt', 'hello');
    expect((await t.app.inject({ method: 'POST', url: '/api/import', headers: { ...fay.headers, ...mp.headers }, payload: mp.payload })).statusCode).toBe(413);
    expect((await t.app.inject({ method: 'GET', url: `/api/docs/${docId}`, headers: fay.headers })).statusCode).toBe(200);
    setQuota(fay, null);
    expect((await t.app.inject({ method: 'POST', url: '/api/docs', headers: fay.headers, payload: { title: 'More' } })).statusCode).toBe(201);
  });

  it(`refuses to import a document larger than the size cap (${MAX_DOC_CHARS} chars)`, async () => {
    const gus = await t.register('gus');
    const line = 'lorem ipsum dolor sit amet '.repeat(40) + '\n\n';
    const mp = multipartTxt('huge.txt', line.repeat(Math.ceil((MAX_DOC_CHARS * 1.3) / line.length)));
    const r = await t.app.inject({ method: 'POST', url: '/api/import', headers: { ...gus.headers, ...mp.headers }, payload: mp.payload });
    expect(r.statusCode).toBe(413);
    expect(r.json().details).toEqual({ maxChars: MAX_DOC_CHARS });
  });
});

describe('pasting a media URL does not grant access (AUDIT #6)', () => {
  it("Bob cannot read Alice's private image by putting its URL in his own doc, saving or duplicating it", async () => {
    const aliceDoc = await newDoc(alice, 'Alice private');
    const x = await upload(alice, aliceDoc, 'private.png');
    const get = (who: typeof alice) => t.app.inject({ method: 'GET', url: x.url, headers: who.headers });
    expect((await get(bob)).statusCode).toBe(404);

    const bobDoc = await newDoc(bob, 'Bob doc');
    const json = { type: 'doc' as const, content: [{ type: 'image', attrs: { src: x.url } }] };
    persistDocument(t.ctx.db, bobDoc, ydocFromState(buildDocState(json, 'Bob doc').state), bob.user.id);
    expect((await get(bob)).statusCode).toBe(404);

    const dup = await t.app.inject({ method: 'POST', url: `/api/docs/${bobDoc}/duplicate`, headers: bob.headers });
    expect(dup.statusCode).toBe(201);
    expect((await get(bob)).statusCode).toBe(404);

    // the owner pasting her own file into another doc still links it
    const aliceDoc2 = await newDoc(alice, 'Alice second');
    persistDocument(t.ctx.db, aliceDoc2, ydocFromState(buildDocState(json, 'Alice second').state), alice.user.id);
    expect(t.ctx.db.prepare('SELECT 1 FROM doc_media WHERE doc_id = ? AND media_id = ?').get(aliceDoc2, x.id)).toBeTruthy();
  });
});
