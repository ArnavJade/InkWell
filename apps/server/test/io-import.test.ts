/**
 * Import data-safety (HANDOFF §8.2 B1–B4) and the Inkwell DOCX lossless round
 * trip (§8.1 E3).
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nanoid } from 'nanoid';
import { setup } from './helpers.ts';
import { stateToJSON, ydocFromState } from '../src/lib/ydoc.ts';
import { assertUnzippedSize, buildDocState } from '../src/io/routes.ts';
import { pageSetupFromDoc } from '../src/io/pageSetup.ts';
import { collectOrphanMedia, ORPHAN_GRACE_MS } from '../src/routes/storage.ts';
import type { PageSetup } from '@inkwell/shared';

type T = Awaited<ReturnType<typeof setup>>;
type U = Awaited<ReturnType<T['register']>>;

// real 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.concat([Buffer.from('\0\0\0\x18ftypisom\0\0\0\0', 'latin1'), Buffer.alloc(64, 1)]);
const MP3 = Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0\0', 'latin1'), Buffer.alloc(64, 2)]);
const PDF = Buffer.from('%PDF-1.7\n% fake pdf body for tests\n%%EOF\n');

function multipart(filename: string, content: Buffer, mime = 'application/octet-stream', fields: Record<string, string> = {}) {
  const boundary = '----inkwell' + nanoid(8);
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`));
  parts.push(content);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

/** Recursively list files under the uploads dir (relative, forward slashes). */
function uploadFiles(t: T): string[] {
  const root = t.ctx.config.uploadsDir;
  if (!fs.existsSync(root)) return [];
  return (fs.readdirSync(root, { recursive: true }) as string[])
    .map((p) => p.replace(/\\/g, '/'))
    .filter((p) => fs.statSync(path.join(root, p)).isFile())
    .sort();
}

const mediaIds = (json: unknown) => [...new Set([...JSON.stringify(json).matchAll(/\/api\/media\/([\w-]+)/g)].map((m) => m[1]!))];
/** Replace media ids by their order of first appearance so two docs can be compared structurally. */
const normalizeIds = (json: unknown) => {
  const ids = mediaIds(json);
  let s = JSON.stringify(json);
  ids.forEach((id, i) => (s = s.split(`/api/media/${id}`).join(`/api/media/M${i}`)));
  return JSON.parse(s);
};

describe('import: media safety and Inkwell DOCX round trip', () => {
  let t: T;
  let alice: U;
  let bob: U;

  beforeAll(async () => {
    t = await setup();
    alice = await t.register('alice');
    bob = await t.register('bob');
  });
  afterAll(async () => t.close());

  const importAs = (who: U, name: string, data: Buffer) => {
    const mp = multipart(name, data);
    return t.app.inject({ method: 'POST', url: '/api/import', headers: { ...who.headers, ...mp.headers }, payload: mp.payload });
  };
  const upload = async (who: U, docId: string, name: string, mime: string, data: Buffer) => {
    const mp = multipart(name, data, mime);
    const r = await t.app.inject({ method: 'POST', url: `/api/media?docId=${docId}`, headers: { ...who.headers, ...mp.headers }, payload: mp.payload });
    expect(r.statusCode).toBe(201);
    return r.json() as { id: string; url: string; mime: string };
  };
  const docState = (id: string) => (t.ctx.db.prepare('SELECT ydoc_state FROM documents WHERE id = ?').get(id) as { ydoc_state: Uint8Array }).ydoc_state;
  const mediaRow = (id: string) =>
    t.ctx.db.prepare('SELECT * FROM media WHERE id = ?').get(id) as { id: string; doc_id: string; owner_id: string; mime: string; path: string; size: number } | undefined;
  const linked = (docId: string, mediaId: string) => !!t.ctx.db.prepare('SELECT 1 FROM doc_media WHERE doc_id = ? AND media_id = ?').get(docId, mediaId);
  const sweep25h = () => collectOrphanMedia(t.ctx.db, t.ctx.config.uploadsDir, new Date(Date.now() + 25 * 3_600_000 - ORPHAN_GRACE_MS));
  const foreignDocx = async (text = 'Report') => {
    const d = await import('docx');
    const doc = new d.Document({
      sections: [
        {
          children: [
            new d.Paragraph({ children: [new d.TextRun(text)] }),
            new d.Paragraph({ children: [new d.ImageRun({ type: 'png', data: PNG, transformation: { width: 20, height: 20 } })] }),
          ],
        },
      ],
    });
    return d.Packer.toBuffer(doc);
  };

  it('foreign DOCX: images are stored like uploads (YYYY/MM, image/png), linked, and survive the orphan sweep (B1, B2)', async () => {
    const r = await importAs(alice, 'foreign.docx', await foreignDocx());
    expect(r.statusCode).toBe(201);
    const docId = r.json().id as string;
    const [id] = mediaIds(stateToJSON(docState(docId)));
    expect(id).toBeTruthy();
    const row = mediaRow(id!)!;
    expect(row).toMatchObject({ doc_id: docId, owner_id: alice.user.id, mime: 'image/png', size: PNG.length });
    expect(row.path).toMatch(new RegExp(`^\\d{4}/\\d{2}/${id}\\.png$`));
    expect(fs.existsSync(path.join(t.ctx.config.uploadsDir, row.path))).toBe(true);
    expect(linked(docId, id!)).toBe(true);

    const got = await t.app.inject({ method: 'GET', url: `/api/media/${id}`, headers: alice.headers });
    expect(got.statusCode).toBe(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.rawPayload.equals(PNG)).toBe(true);

    const deleted = await sweep25h();
    expect(deleted).not.toContain(id);
    expect(mediaRow(id!)).toBeTruthy();
    expect(fs.existsSync(path.join(t.ctx.config.uploadsDir, row.path))).toBe(true);
  });

  it('Inkwell DOCX round trip keeps media nodes, math, footnotes and page setup; media is re-stored, linked and served (E3, B1, B2, B4)', async () => {
    const src = (await t.app.inject({ method: 'POST', url: '/api/docs', headers: alice.headers, payload: { title: 'Round trip' } })).json().id as string;
    const img = await upload(alice, src, 'pic.png', 'image/png', PNG);
    const vid = await upload(alice, src, 'clip.mp4', 'video/mp4', MP4);
    const aud = await upload(alice, src, 'song.mp3', 'audio/mpeg', MP3);
    const pdf = await upload(alice, src, 'spec.pdf', 'application/pdf', PDF);

    const json = {
      type: 'doc' as const,
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Round trip' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Euler ' },
            { type: 'inlineMath', attrs: { latex: 'e^{i\\pi}+1=0' } },
            { type: 'text', text: ' noted' },
            { type: 'footnote', attrs: { content: 'A footnote body', id: 'fn1' } },
          ],
        },
        { type: 'image', attrs: { src: img.url, alt: 'red dot', title: 'Dot', width: '50%', align: 'left', caption: 'Figure 1' } },
        { type: 'video', attrs: { src: vid.url, title: 'Clip', width: '640px', align: 'center', caption: 'A clip', poster: img.url } },
        { type: 'audio', attrs: { src: aud.url, title: 'Song', caption: 'A song' } },
        { type: 'fileAttachment', attrs: { src: pdf.url, name: 'spec.pdf', size: PDF.length, mime: 'application/pdf' } },
        { type: 'blockMath', attrs: { latex: '\\int_0^1 x^2\\,dx = \\tfrac13' } },
      ],
    };
    const pageSetup: PageSetup = {
      pageless: false,
      size: 'a4',
      margins: { top: 0.5, right: 0.75, bottom: 1.25, left: 1.5 },
      orientation: 'landscape',
      header: 'Header {title}',
      footer: 'Page {page} of {pages}',
      pageNumbers: true,
      differentFirstPage: true,
    };
    const { state, preview } = buildDocState(json, 'Round trip', pageSetup);
    t.ctx.db.prepare('UPDATE documents SET ydoc_state = ?, text_preview = ? WHERE id = ?').run(state, preview, src);
    const original = stateToJSON(docState(src));
    expect(mediaIds(original)).toHaveLength(4);

    const out = await t.app.inject({ method: 'GET', url: `/api/docs/${src}/export?format=docx`, headers: alice.headers });
    expect(out.statusCode).toBe(200);
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(out.rawPayload);
    // the Word page setup reflects the document (A4 landscape: width > height, custom margins)
    const docXml = await zip.file('word/document.xml')!.async('text');
    const pgSz = /<w:pgSz [^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/.exec(docXml)!;
    expect(Number(pgSz[1])).toBeGreaterThan(Number(pgSz[2]));
    expect(docXml).toMatch(/w:left="2160"/);
    // every media file (not just raster images) is carried in the lossless part
    expect(Object.keys(zip.files).filter((f) => f.startsWith('inkwell/media/') && !zip.files[f]!.dir)).toHaveLength(4);

    // bob imports alice's export: he must get his own copies (he cannot read alice's originals)
    const r = await importAs(bob, 'roundtrip.docx', out.rawPayload);
    expect(r.statusCode).toBe(201);
    const newId = r.json().id as string;
    expect(r.json().title).toBe('Round trip');
    const doc = ydocFromState(docState(newId));
    const imported = stateToJSON(docState(newId));

    // B4: page setup restored in the same (single) encoded state
    expect(pageSetupFromDoc(doc)).toEqual(pageSetup);
    expect(doc.getMap('meta').get('title')).toBe('Round trip');

    // structure + every attribute survive, with media ids remapped consistently
    expect(normalizeIds(imported)).toEqual(normalizeIds(original));
    const oldIds = mediaIds(original);
    const newIds = mediaIds(imported);
    expect(newIds).toHaveLength(4);
    for (const id of newIds) expect(oldIds).not.toContain(id);

    const expectedMime = ['image/png', 'video/mp4', 'audio/mpeg', 'application/pdf'];
    const expectedBytes = [PNG, MP4, MP3, PDF];
    for (const [i, id] of newIds.entries()) {
      const row = mediaRow(id)!;
      expect(row).toMatchObject({ owner_id: bob.user.id, doc_id: newId, mime: expectedMime[i] });
      expect(row.path).toMatch(/^\d{4}\/\d{2}\/[\w-]+\.\w+$/);
      expect(linked(newId, id)).toBe(true);
      const got = await t.app.inject({ method: 'GET', url: `/api/media/${id}`, headers: bob.headers });
      expect(got.statusCode).toBe(200);
      expect(got.headers['content-type']).toBe(expectedMime[i]);
      expect(got.rawPayload.equals(expectedBytes[i]!)).toBe(true);
    }
    // the original names come back too
    expect(mediaRow(newIds[0]!)).toMatchObject({ name: 'pic.png' });

    const deleted = await sweep25h();
    for (const id of newIds) expect(deleted).not.toContain(id);
    for (const id of newIds) expect(mediaRow(id)).toBeTruthy();
  });

  it('rejects an import that would exceed the quota with 413 {usedBytes, quotaBytes} and writes nothing (B3)', async () => {
    const carol = await t.register('carol');
    const buf = await foreignDocx('Quota');
    t.ctx.db.prepare('UPDATE users SET quota_bytes = ? WHERE id = ?').run(PNG.length - 1, carol.user.id);
    const filesBefore = uploadFiles(t);
    const docsBefore = (t.ctx.db.prepare('SELECT COUNT(*) AS n FROM documents').get() as { n: number }).n;

    const r = await importAs(carol, 'quota.docx', buf);
    expect(r.statusCode).toBe(413);
    expect(r.json().details).toEqual({ usedBytes: 0, quotaBytes: PNG.length - 1 });
    expect(uploadFiles(t)).toEqual(filesBefore);
    expect((t.ctx.db.prepare('SELECT COUNT(*) AS n FROM documents').get() as { n: number }).n).toBe(docsBefore);
    expect(t.ctx.db.prepare('SELECT COUNT(*) AS n FROM media WHERE owner_id = ?').get(carol.user.id)).toEqual({ n: 0 });

    // document text counts too (S7, user decision): a text-only import is blocked by a full quota
    const txt = await importAs(carol, 'note.txt', Buffer.from('no longer free'));
    expect(txt.statusCode).toBe(413);

    // room for the media and the document state → allowed
    t.ctx.db.prepare('UPDATE users SET quota_bytes = ? WHERE id = ?').run(1_000_000, carol.user.id);
    expect((await importAs(carol, 'quota.docx', buf)).statusCode).toBe(201);
  });

  it('removes written files and leaves no rows when the database insert fails', async () => {
    const buf = await foreignDocx('Rollback');
    const filesBefore = uploadFiles(t);
    const docsBefore = (t.ctx.db.prepare('SELECT COUNT(*) AS n FROM documents').get() as { n: number }).n;
    const mediaBefore = (t.ctx.db.prepare('SELECT COUNT(*) AS n FROM media').get() as { n: number }).n;
    t.ctx.db.exec(`CREATE TEMP TRIGGER fail_media_insert BEFORE INSERT ON media BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    try {
      const r = await importAs(alice, 'rollback.docx', buf);
      expect(r.statusCode).toBeGreaterThanOrEqual(500);
    } finally {
      t.ctx.db.exec('DROP TRIGGER fail_media_insert');
    }
    expect(uploadFiles(t)).toEqual(filesBefore);
    expect((t.ctx.db.prepare('SELECT COUNT(*) AS n FROM documents').get() as { n: number }).n).toBe(docsBefore);
    expect((t.ctx.db.prepare('SELECT COUNT(*) AS n FROM media').get() as { n: number }).n).toBe(mediaBefore);
  });
});

describe('import: zip-bomb guard', () => {
  it('rejects a zip whose entries inflate past the cap, whatever the declared sizes say', async () => {
    const JSZip = (await import('jszip')).default;
    const build = new JSZip();
    build.file('word/document.xml', Buffer.alloc(5 * 1024 * 1024)); // 5 MB of zeros deflates to a few KB
    const zip = await JSZip.loadAsync(await build.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
    expect(() => assertUnzippedSize(zip, 1024 * 1024)).toThrow(/unpacks to more than 1 MB/);
    expect(() => assertUnzippedSize(zip, 10 * 1024 * 1024)).not.toThrow();
  });
});
