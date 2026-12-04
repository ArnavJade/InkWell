import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MediaInfo, StorageUsage } from '@inkwell/shared';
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
