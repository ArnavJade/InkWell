/**
 * Export quality: EPUB 3 structure, PDF (headless Chromium) page geometry and
 * header/footer, DOCX headers/footers with PAGE/NUMPAGES fields, media access
 * enforcement for the exporting user, title/subtitle styles and tables of contents.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nanoid } from 'nanoid';
import JSZip from 'jszip';
import type { PageSetup } from '@inkwell/shared';
import { setup } from './helpers.ts';
import { buildDocState, docxStyleClassesToSchema } from '../src/io/routes.ts';
import { buildPrintHtml, closePdfBrowser, exportPdfOrFallback, marginBoxContent, templateHtml } from '../src/io/pdf.ts';
import { epubModified, navList } from '../src/io/epub.ts';
import { renderDocument } from '../src/io/render.ts';
import { normalizePageSetup, tokenize } from '../src/io/pageSetup.ts';
import { exportMarkdown, exportText } from '../src/io/convert.ts';
import { htmlToJSON, jsonToHTML, type PMJson } from '../src/lib/ydoc.ts';

type T = Awaited<ReturnType<typeof setup>>;
type U = Awaited<ReturnType<T['register']>>;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
// smallest valid-looking JPEG header (sniffed as image/jpeg; content is never decoded by these tests)
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0', 'latin1'), Buffer.alloc(32, 0), Buffer.from([0xff, 0xd9])]);

function multipart(filename: string, content: Buffer, mime: string) {
  const boundary = '----inkwell' + nanoid(8);
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

/** Chromium for playwright-core is installed (or PDF_CHROMIUM_PATH points to one). */
async function chromiumAvailable(): Promise<boolean> {
  try {
    if (process.env.PDF_CHROMIUM_PATH) return fs.existsSync(process.env.PDF_CHROMIUM_PATH);
    const { chromium } = await import('playwright-core');
    return fs.existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

/** Decompressed content streams of a (Chromium/Skia) PDF. */
function pdfStreams(buf: Buffer): string[] {
  const s = buf.toString('latin1');
  const out: string[] = [];
  const re = /<<([^]*?)>>\s*stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf('endstream', start);
    try {
      out.push(/FlateDecode/.test(m[1]!) ? zlib.inflateSync(buf.subarray(start, end)).toString('latin1') : s.slice(start, end));
    } catch {
      /* not a deflate stream */
    }
  }
  return out;
}

/** Text drawn on each page (decodes Identity-H glyph ids through the ToUnicode CMaps). */
function pdfPageTexts(buf: Buffer): string[] {
  const streams = pdfStreams(buf);
  const map = new Map<string, string>();
  for (const st of streams) {
    for (const block of st.matchAll(/beginbfchar([^]*?)endbfchar/g))
      for (const [, g, u] of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) map.set(g!.toUpperCase(), String.fromCodePoint(...u!.match(/.{4}/g)!.map((h) => parseInt(h, 16))));
    for (const block of st.matchAll(/beginbfrange([^]*?)endbfrange/g))
      for (const [, a, b, u] of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
        for (let g = parseInt(a!, 16), c = parseInt(u!, 16); g <= parseInt(b!, 16); g++, c++) map.set(g.toString(16).toUpperCase().padStart(a!.length, '0'), String.fromCodePoint(c));
      }
  }
  return streams
    .filter((st) => /\bBT\b/.test(st) && !/begincmap/.test(st))
    .map((st) =>
      [...st.matchAll(/<([0-9A-Fa-f]+)>\s*Tj|\[([^\]]*)\]\s*TJ/g)]
        .map((m) => {
          const hex = m[1] ?? [...(m[2] ?? '').matchAll(/<([0-9A-Fa-f]+)>/g)].map((x) => x[1]).join('');
          return (hex.match(/.{4}/g) ?? []).map((g) => map.get(g.toUpperCase()) ?? '?').join('');
        })
        .join(''),
    );
}

describe('exports', () => {
  let t: T;
  let alice: U;
  let bob: U;

  beforeAll(async () => {
    t = await setup();
    alice = await t.register('alice');
    bob = await t.register('bob');
  });
  afterAll(async () => {
    await closePdfBrowser();
    await t.close();
  });

  const newDoc = async (who: U, title: string) => (await t.app.inject({ method: 'POST', url: '/api/docs', headers: who.headers, payload: { title } })).json().id as string;
  const upload = async (who: U, docId: string, name: string, mime: string, data: Buffer) => {
    const mp = multipart(name, data, mime);
    const r = await t.app.inject({ method: 'POST', url: `/api/media?docId=${docId}`, headers: { ...who.headers, ...mp.headers }, payload: mp.payload });
    expect(r.statusCode).toBe(201);
    return r.json() as { id: string; url: string; mime: string };
  };
  const setContent = (docId: string, json: PMJson, title: string, pageSetup?: PageSetup) => {
    const { state, preview } = buildDocState(json, title, pageSetup);
    t.ctx.db.prepare('UPDATE documents SET ydoc_state = ?, text_preview = ? WHERE id = ?').run(state, preview, docId);
  };
  const exportAs = (who: U, docId: string, format: string) => t.app.inject({ method: 'GET', url: `/api/docs/${docId}/export?format=${format}`, headers: who.headers });
  const shareWith = async (docId: string, owner: U, who: U, role = 'viewer') =>
    expect((await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/sharing`, headers: owner.headers, payload: { email: who.email, role } })).statusCode).toBe(200);

  // ------------------------------------------------------------------ EPUB
  it('EPUB: mimetype first and STORED, valid OPF, nav ids exist in the chapter, images packaged with real extensions, MathML', async () => {
    const id = await newDoc(alice, 'Book & <Tales>');
    const png = await upload(alice, id, 'dot.png', 'image/png', PNG);
    const jpg = await upload(alice, id, 'photo.jpg', 'image/jpeg', JPG);
    setContent(
      id,
      {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Intro & "start"' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Energy ' }, { type: 'inlineMath', attrs: { latex: 'E=mc^2' } }] },
          { type: 'image', attrs: { src: png.url, alt: 'dot' } },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Details' }] },
          { type: 'image', attrs: { src: jpg.url, alt: 'photo' } },
          { type: 'image', attrs: { src: png.url, alt: 'same dot again' } },
          { type: 'blockMath', attrs: { latex: '\\sum_{i=1}^n i' } },
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'End' }] },
        ],
      },
      'Book & <Tales>',
    );
    const r = await exportAs(alice, id, 'epub');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('application/epub+zip');
    const buf = r.rawPayload;

    // OCF: first local file header is "mimetype", compression method 0 (stored), no extra field
    expect(buf.readUInt32LE(0)).toBe(0x04034b50);
    expect(buf.readUInt16LE(8)).toBe(0);
    const nameLen = buf.readUInt16LE(26);
    expect(buf.readUInt16LE(28)).toBe(0);
    expect(buf.toString('latin1', 30, 30 + nameLen)).toBe('mimetype');
    expect(buf.toString('latin1', 30 + nameLen, 30 + nameLen + 20)).toBe('application/epub+zip');

    const zip = await JSZip.loadAsync(buf);
    const opf = await zip.file('OEBPS/content.opf')!.async('text');
    expect(opf).toMatch(/<dc:title>Book &amp; &lt;Tales&gt;<\/dc:title>/);
    expect(opf).toMatch(/<dc:language>en<\/dc:language>/);
    expect(opf).toMatch(/<meta property="dcterms:modified">\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ<\/meta>/);
    expect(opf).toContain(`urn:inkwell:${id}`);
    expect(opf).toMatch(/<item id="chapter" href="chapter.xhtml" media-type="application\/xhtml\+xml" properties="mathml"\/>/);
    expect(opf).toMatch(/properties="nav"/);

    // images: one file per media (deduplicated), real extensions, declared in the manifest
    const images = Object.keys(zip.files).filter((f) => f.startsWith('OEBPS/images/') && !zip.files[f]!.dir).sort();
    expect(images).toEqual([`OEBPS/images/${jpg.id}.jpg`, `OEBPS/images/${png.id}.png`].sort());
    expect(opf).toContain(`href="images/${png.id}.png" media-type="image/png"`);
    expect(opf).toContain(`href="images/${jpg.id}.jpg" media-type="image/jpeg"`);
    expect((await zip.file(`OEBPS/images/${png.id}.png`)!.async('nodebuffer')).equals(PNG)).toBe(true);
    // every manifest href exists in the package
    for (const [, href] of opf.matchAll(/href="([^"]+)"/g)) expect(zip.file(`OEBPS/${href}`), href).toBeTruthy();

    const chapter = await zip.file('OEBPS/chapter.xhtml')!.async('text');
    expect(chapter).toContain(`src="images/${png.id}.png"`);
    expect(chapter).not.toContain('/api/media/');
    expect(chapter).toContain('<math');
    expect(chapter).not.toContain('class="katex-html"'); // MathML only, no HTML fallback
    const nav = await zip.file('OEBPS/nav.xhtml')!.async('text');
    const navIds = [...nav.matchAll(/href="chapter\.xhtml#([^"]+)"/g)].map((m) => m[1]!);
    expect(navIds).toHaveLength(3);
    for (const nid of navIds) expect(chapter).toContain(`id="${nid}"`);
    expect(nav).toContain('Intro &amp; &quot;start&quot;');
    // nested: "Details" (h2) sits in an <ol> under "Intro"
    expect(nav).toMatch(/Intro[^<]*<\/a><ol><li><a href="chapter\.xhtml#h-2">Details<\/a><\/li><\/ol><\/li><li>/);

    // well-formed XML everywhere (the XHTML parts are parsed as XML by reading systems)
    const { Window } = await import('happy-dom');
    const parser = new new Window().DOMParser();
    for (const f of ['OEBPS/chapter.xhtml', 'OEBPS/nav.xhtml', 'OEBPS/content.opf', 'META-INF/container.xml']) {
      const doc = parser.parseFromString(await zip.file(f)!.async('text'), 'application/xml');
      expect(doc.getElementsByTagName('parsererror').length, f).toBe(0);
    }
  });

  it('EPUB helpers: dcterms:modified has no milliseconds; nav nests levels that skip', () => {
    expect(epubModified(new Date('2026-01-02T03:04:05.678Z'))).toBe('2026-01-02T03:04:05Z');
    const html = navList(
      [
        { level: 2, text: 'A', id: 'h-1' },
        { level: 4, text: 'B', id: 'h-2' },
        { level: 1, text: 'C', id: 'h-3' },
      ],
      'c.xhtml',
    );
    expect(html).toBe('<ol><li><a href="c.xhtml#h-1">A</a><ol><li><a href="c.xhtml#h-2">B</a></li></ol></li><li><a href="c.xhtml#h-3">C</a></li></ol>');
  });

  // ------------------------------------------------------------------ media access
  it('media access: a shared doc inlines the owner\'s linked image for the collaborator, but a foreign private image is never exported', async () => {
    // alice's shared doc with her image (linked to it via upload)
    const shared = await newDoc(alice, 'Shared');
    const img = await upload(alice, shared, 'shared.png', 'image/png', PNG);
    setContent(shared, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }, { type: 'image', attrs: { src: img.url, alt: 'ok' } }] }, 'Shared');
    await shareWith(shared, alice, bob);

    // alice's private doc + image, referenced by id from bob's own document
    const priv = await newDoc(alice, 'Private');
    const secret = await upload(alice, priv, 'secret.png', 'image/png', PNG);
    const bobs = await newDoc(bob, 'Sneaky');
    setContent(bobs, { type: 'doc', content: [{ type: 'image', attrs: { src: secret.url, alt: 'stolen' } }, { type: 'video', attrs: { src: '/api/media/whatever', poster: secret.url } }] }, 'Sneaky');

    // EPUB
    const ok = await JSZip.loadAsync((await exportAs(bob, shared, 'epub')).rawPayload);
    expect(ok.file(`OEBPS/images/${img.id}.png`)).toBeTruthy();
    const bad = await JSZip.loadAsync((await exportAs(bob, bobs, 'epub')).rawPayload);
    expect(Object.keys(bad.files).some((f) => f.startsWith('OEBPS/images/') && !bad.files[f]!.dir)).toBe(false);
    expect(await bad.file('OEBPS/content.opf')!.async('text')).not.toContain(secret.id + '.png');

    // DOCX (inkwell/media part and embedded images)
    const docOk = await JSZip.loadAsync((await exportAs(bob, shared, 'docx')).rawPayload);
    expect(docOk.file(`inkwell/media/${img.id}.png`)).toBeTruthy();
    expect(Object.keys(docOk.files).some((f) => f.startsWith('word/media/'))).toBe(true);
    const docBad = await JSZip.loadAsync((await exportAs(bob, bobs, 'docx')).rawPayload);
    expect(Object.keys(docBad.files).filter((f) => f.startsWith('inkwell/media/') || f.startsWith('word/media/'))).toEqual([]);
    // the unreadable image is a visible placeholder, not silently dropped
    expect(await docBad.file('word/document.xml')!.async('text')).toContain('[Image: stolen]');

    // PDF print HTML (independent of Chromium)
    const base = { db: t.ctx.db, uploadsDir: t.ctx.config.uploadsDir, webOrigin: 'http://example.test', pageSetup: normalizePageSetup({}) };
    const pngB64 = PNG.toString('base64');
    const jsonOf = (docId: string) => import('../src/lib/ydoc.ts').then((m) => m.stateToJSON((t.ctx.db.prepare('SELECT ydoc_state FROM documents WHERE id = ?').get(docId) as { ydoc_state: Uint8Array }).ydoc_state));
    expect(buildPrintHtml(await jsonOf(shared), { ...base, title: 'Shared', userId: bob.user.id }, 'margin-boxes')).toContain(`data:image/png;base64,${pngB64}`);
    const badHtml = buildPrintHtml(await jsonOf(bobs), { ...base, title: 'Sneaky', userId: bob.user.id }, 'margin-boxes');
    expect(badHtml).not.toContain('data:image');
    expect(badHtml).toContain('[image: stolen]');
    // the owner herself would get it
    expect(buildPrintHtml(await jsonOf(bobs), { ...base, title: 'Sneaky', userId: alice.user.id }, 'margin-boxes')).toContain('data:image/png');
  });

  // ------------------------------------------------------------------ PDF
  it('PDF header/footer helpers escape literal text and map tokens', () => {
    const segs = tokenize('<b>{title}</b> "q" {page}/{pages}', 'A & B', 'May 1, 2026');
    expect(templateHtml(segs, normalizePageSetup({}))).toContain('&lt;b&gt;A &amp; B&lt;/b&gt; &quot;q&quot; <span class="pageNumber"></span>/<span class="totalPages"></span>');
    expect(templateHtml(segs, normalizePageSetup({}))).toMatch(/font-size:9pt/);
    const css = marginBoxContent(segs);
    expect(css).toBe('"\\3C b\\3E A & B\\3C /b\\3E  \\"q\\" " counter(page) "/" counter(pages)');
    expect(css).not.toMatch(/[<>]/);
  });

  it('PDF: A4 landscape with header "{title}" and page numbers (headless Chromium)', async (ctx) => {
    if (!(await chromiumAvailable())) {
      ctx.skip();
      return;
    }
    const id = await newDoc(alice, 'Quarterly Report');
    const filler = Array.from({ length: 4 }, (_, i) => ({ type: 'paragraph', content: [{ type: 'text', text: `Paragraph ${i + 1} lorem ipsum dolor sit amet.` }] }));
    setContent(
      id,
      {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Body heading' }] },
          ...filler,
          { type: 'blockMath', attrs: { latex: 'a^2+b^2=c^2' } },
          { type: 'pageBreak' },
          ...filler,
        ],
      },
      'Quarterly Report',
      { pageless: false, size: 'a4', orientation: 'landscape', margins: { top: 1, right: 1, bottom: 1, left: 1 }, header: '{title}', pageNumbers: true },
    );
    const r = await exportAs(alice, id, 'pdf');
    if (r.statusCode === 501) {
      ctx.skip(); // Chromium present on disk but failed to launch in this environment
      return;
    }
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    const pdf = r.rawPayload;
    expect(pdf.toString('latin1', 0, 5)).toBe('%PDF-');
    const boxes = [...pdf.toString('latin1').matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(boxes.length).toBe(2); // page break → 2 pages
    for (const [w, h] of boxes) {
      expect(Math.abs(w! - 842)).toBeLessThan(2);
      expect(Math.abs(h! - 595)).toBeLessThan(2);
    }
    const pages = pdfPageTexts(pdf);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain('Quarterly Report'); // header {title}
    expect(pages[0]).toContain('1 / 2'); // default footer "{page} / {pages}"
    expect(pages[1]).toContain('Quarterly Report');
    expect(pages[1]).toContain('2 / 2');
    expect(pages[0]).toContain('Body heading');
  }, 120_000);

  it('PDF: different first page hides header/footer on page 1; pageless has none', async (ctx) => {
    if (!(await chromiumAvailable())) {
      ctx.skip();
      return;
    }
    const json: PMJson = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }, { type: 'pageBreak' }, { type: 'paragraph', content: [{ type: 'text', text: 'Two' }] }] };
    const base = { db: t.ctx.db, uploadsDir: t.ctx.config.uploadsDir, webOrigin: 'http://example.test', userId: alice.user.id, title: 'Doc' };
    const first = await exportPdfOrFallback(json, { ...base, pageSetup: normalizePageSetup({ size: 'letter', header: 'HDR {page}', differentFirstPage: true }) });
    if (first.fallback) {
      ctx.skip();
      return;
    }
    const pages = pdfPageTexts(first.buffer);
    expect(pages[0]).not.toContain('HDR');
    expect(pages[1]).toContain('HDR 2');
    const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(first.buffer.toString('latin1'))!;
    expect(Math.abs(Number(box[1]) - 612)).toBeLessThan(2);
    expect(Math.abs(Number(box[2]) - 792)).toBeLessThan(2);

    const pageless = await exportPdfOrFallback(json, { ...base, pageSetup: normalizePageSetup({ pageless: true, header: 'HDR', pageNumbers: true }) });
    if (pageless.fallback) throw new Error('unexpected fallback');
    expect(pdfPageTexts(pageless.buffer).join('')).not.toMatch(/HDR|\d \/ \d/);
  }, 120_000);

  // ------------------------------------------------------------------ DOCX
  it('DOCX: Word headers/footers with PAGE / NUMPAGES fields, titlePage, landscape sectPr', async () => {
    const id = await newDoc(alice, 'Word doc');
    setContent(id, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }] }, 'Word doc', {
      pageless: false,
      size: 'a4',
      orientation: 'landscape',
      margins: { top: 1, right: 1, bottom: 1, left: 1 },
      header: '{title} – {date}',
      footer: 'Page {page} of {pages}',
      differentFirstPage: true,
    });
    const r = await exportAs(alice, id, 'docx');
    expect(r.statusCode).toBe(200);
    const zip = await JSZip.loadAsync(r.rawPayload);
    const headers = Object.keys(zip.files).filter((f) => /^word\/header\d+\.xml$/.test(f));
    const footers = Object.keys(zip.files).filter((f) => /^word\/footer\d+\.xml$/.test(f));
    expect(headers.length).toBeGreaterThanOrEqual(1);
    expect(footers.length).toBeGreaterThanOrEqual(1);
    const headerXml = (await Promise.all(headers.map((f) => zip.file(f)!.async('text')))).join('\n');
    const footerXml = (await Promise.all(footers.map((f) => zip.file(f)!.async('text')))).join('\n');
    expect(headerXml).toContain('Word doc – ');
    expect(footerXml).toMatch(/<w:instrText[^>]*>\s*PAGE\s*<\/w:instrText>/);
    expect(footerXml).toMatch(/<w:instrText[^>]*>\s*NUMPAGES\s*<\/w:instrText>/);
    expect(footerXml).toContain('Page ');
    expect(footerXml).toContain(' of ');

    const docXml = await zip.file('word/document.xml')!.async('text');
    const sectPr = /<w:sectPr[^]*?<\/w:sectPr>/.exec(docXml)![0];
    expect(sectPr).toMatch(/<w:pgSz [^>]*w:orient="landscape"/);
    const pgSz = /<w:pgSz [^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/.exec(sectPr)!;
    expect(Number(pgSz[1])).toBe(Math.round(11.69 * 1440));
    expect(Number(pgSz[2])).toBe(Math.round(8.27 * 1440));
    expect(sectPr).toMatch(/<w:titlePg\s*\/>|<w:titlePg w:val="(true|1|on)"\s*\/>/);
    expect(sectPr).toMatch(/<w:headerReference [^>]*w:type="default"/);
    expect(sectPr).toMatch(/<w:footerReference [^>]*w:type="first"/);
  });

  it('DOCX: pageNumbers without a footer gives a "{page} / {pages}" footer; pageless has no header/footer', async () => {
    const id = await newDoc(alice, 'Numbers');
    setContent(id, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] }, 'Numbers', { pageless: false, size: 'letter', margins: { top: 1, right: 1, bottom: 1, left: 1 }, pageNumbers: true });
    let zip = await JSZip.loadAsync((await exportAs(alice, id, 'docx')).rawPayload);
    const footer = await zip.file(Object.keys(zip.files).find((f) => /^word\/footer\d+\.xml$/.test(f))!)!.async('text');
    expect(footer).toMatch(/PAGE[^]*NUMPAGES/);
    expect(await zip.file('word/document.xml')!.async('text')).not.toContain('w:orient="landscape"');

    setContent(id, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] }, 'Numbers', { pageless: true, size: 'letter', margins: { top: 1, right: 1, bottom: 1, left: 1 }, header: 'H', pageNumbers: true });
    zip = await JSZip.loadAsync((await exportAs(alice, id, 'docx')).rawPayload);
    expect(Object.keys(zip.files).filter((f) => /^word\/(header|footer)\d+\.xml$/.test(f))).toEqual([]);
  });

  it('DOCX: EMF / WMF and other non-embeddable images become a visible placeholder; package parts use real extensions', async () => {
    const id = await newDoc(alice, 'Legacy');
    const webp = await upload(alice, id, 'pic.webp', 'image/webp', Buffer.concat([Buffer.from('RIFF\x20\0\0\0WEBPVP8 ', 'latin1'), Buffer.alloc(24, 0)]));
    // EMF is not uploadable (only importable): insert the media row + file directly
    const emfId = nanoid(12);
    const emf = Buffer.alloc(64, 0);
    emf.writeUInt32LE(1, 0);
    emf.write(' EMF', 40, 'latin1');
    const rel = `2026/01/${emfId}.emf`;
    fs.mkdirSync(path.join(t.ctx.config.uploadsDir, '2026/01'), { recursive: true });
    fs.writeFileSync(path.join(t.ctx.config.uploadsDir, rel), emf);
    t.ctx.db
      .prepare('INSERT INTO media (id, owner_id, doc_id, name, mime, size, path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(emfId, alice.user.id, id, 'chart.emf', 'image/x-emf', emf.length, rel, new Date().toISOString());
    t.ctx.db.prepare('INSERT INTO doc_media (doc_id, media_id, created_at) VALUES (?, ?, ?)').run(id, emfId, new Date().toISOString());
    setContent(
      id,
      {
        type: 'doc',
        content: [
          { type: 'image', attrs: { src: `/api/media/${emfId}`, alt: 'Sales chart' } },
          { type: 'image', attrs: { src: webp.url } },
          { type: 'image', attrs: { src: '/api/media/doesnotexist', alt: 'gone' } },
        ],
      },
      'Legacy',
    );
    const zip = await JSZip.loadAsync((await exportAs(alice, id, 'docx')).rawPayload);
    const xml = await zip.file('word/document.xml')!.async('text');
    expect(xml).toContain('[Image (EMF): Sales chart]');
    expect(xml).toContain('[Image (WEBP): pic.webp]');
    expect(xml).toContain('[Image: gone]');
    expect(zip.file(`inkwell/media/${emfId}.emf`)).toBeTruthy();
    expect(zip.file(`inkwell/media/${webp.id}.webp`)).toBeTruthy();
    const types = await zip.file('[Content_Types].xml')!.async('text');
    expect(types).toContain('Extension="emf"');
    expect(types).toContain('Extension="webp"');
  });

  it('docx: every package part has a content type and there are no folder entries (Word "unreadable content")', async () => {
    const id = await newDoc(alice, 'Plain');
    const png = await upload(alice, id, 'dot.png', 'image/png', PNG);
    setContent(id, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }, { type: 'image', attrs: { src: png.url } }] }, 'Plain');
    const zip = await JSZip.loadAsync((await exportAs(alice, id, 'docx')).rawPayload);
    const types = await zip.file('[Content_Types].xml')!.async('text');
    const defaults = new Set([...types.matchAll(/Extension="([^"]+)"/g)].map((m) => m[1]!.toLowerCase()));
    const overrides = new Set([...types.matchAll(/PartName="\/([^"]+)"/g)].map((m) => m[1]));
    for (const [name, entry] of Object.entries(zip.files)) {
      expect(entry.dir, `folder entry ${name}`).toBe(false);
      if (name === '[Content_Types].xml') continue;
      const ext = name.split('.').pop()!.toLowerCase();
      expect(defaults.has(ext) || overrides.has(name), `content type for ${name}`).toBe(true);
    }
  });

  // ------------------------------------------------------------------ title / subtitle / TOC
  const tocDoc: PMJson = {
    type: 'doc',
    content: [
      { type: 'paragraph', attrs: { styleName: 'title' }, content: [{ type: 'text', text: 'Annual Plan' }] },
      { type: 'paragraph', attrs: { styleName: 'subtitle' }, content: [{ type: 'text', text: 'Draft two' }] },
      { type: 'tableOfContents', attrs: { style: 'links', maxLevel: 2 } },
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Goals' }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Revenue' }] },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Too deep' }] },
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Risks' }] },
    ],
  };

  it('render: title/subtitle classes and a TOC (placed before its headings) linking to the rendered heading ids', () => {
    const { body, headings } = renderDocument(tocDoc, { math: 'html', resolveImage: () => null, absoluteUrl: (s) => s });
    expect(body).toContain('<p class="doc-title">Annual Plan</p>');
    expect(body).toContain('<p class="doc-subtitle">Draft two</p>');
    const toc = /<nav class="doc-toc"[^]*?<\/nav>/.exec(body)![0];
    expect(body.indexOf(toc)).toBeLessThan(body.indexOf('<h1'));
    const links = [...toc.matchAll(/<a href="#([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
    expect(links).toEqual([
      ['h-1', 'Goals'],
      ['h-2', 'Revenue'],
      ['h-4', 'Risks'],
    ]);
    for (const [hid] of links) expect(body).toContain(`id="${hid}"`);
    expect(headings.map((h) => h.id)).toEqual(['h-1', 'h-2', 'h-3', 'h-4']);
    const plain = renderDocument({ type: 'doc', content: [{ type: 'tableOfContents', attrs: { style: 'plain' } }, ...tocDoc.content!.slice(3)] }, { math: 'html', resolveImage: () => null, absoluteUrl: (s) => s }).body;
    expect(plain).toContain('<li class="toc-l3">Too deep</li>');
    expect(plain).not.toMatch(/<nav[^]*<a href/);
  });

  it('DOCX: Title / Subtitle Word styles and a real TOC field; mammoth maps them back', async () => {
    const id = await newDoc(alice, 'Plan');
    setContent(id, tocDoc, 'Plan');
    const r = await exportAs(alice, id, 'docx');
    expect(r.statusCode).toBe(200);
    const zip = await JSZip.loadAsync(r.rawPayload);
    const xml = await zip.file('word/document.xml')!.async('text');
    expect(xml).toMatch(/<w:pStyle w:val="Title"\/>[^]*Annual Plan/);
    expect(xml).toMatch(/<w:pStyle w:val="Subtitle"\/>[^]*Draft two/);
    expect(xml).toMatch(/TOC \\h[^<]*\\o (?:"|&quot;)1-2(?:"|&quot;)|TOC \\o (?:"|&quot;)1-2(?:"|&quot;)[^<]*\\h/);
    expect(await zip.file('word/settings.xml')!.async('text')).toMatch(/<w:updateFields( w:val="(true|1)")?\s*\/>/);
    const styles = await zip.file('word/styles.xml')!.async('text');
    expect(styles).toMatch(/w:styleId="Title"/);
    expect(styles).toMatch(/w:styleId="Subtitle"/);

    // mammoth (foreign import path) maps the Word styles to schema HTML
    const mammoth = (await import('mammoth')).default;
    const res = await mammoth.convertToHtml(
      { buffer: r.rawPayload },
      { styleMap: ["p[style-name='Title'] => p.ink-title:fresh", "p[style-name='Subtitle'] => p.ink-subtitle:fresh"] },
    );
    const html = docxStyleClassesToSchema(res.value);
    expect(html).toContain('<p data-style="title" class="ink-title">Annual Plan</p>');
    expect(html).toContain('<p data-style="subtitle" class="ink-subtitle">Draft two</p>');
  });

  it('schema: styleName and tableOfContents survive HTML round trips; Word/mammoth classes parse', () => {
    const html = jsonToHTML(tocDoc);
    expect(html).toContain('<p data-style="title" class="ink-title">Annual Plan</p>');
    expect(html).toMatch(/<nav[^>]*data-type="table-of-contents"[^>]*data-max-level="2"/);
    const back = htmlToJSON(html);
    expect(back.content![0]).toMatchObject({ type: 'paragraph', attrs: { styleName: 'title' } });
    expect(back.content![1]).toMatchObject({ attrs: { styleName: 'subtitle' } });
    expect(back.content![2]).toMatchObject({ type: 'tableOfContents', attrs: { style: 'links', maxLevel: 2 } });
    expect(htmlToJSON('<p class="Subtitle">x</p><p>y</p>').content!.map((n: any) => n.attrs?.styleName)).toEqual(['subtitle', null]);
  });

  it('Markdown / text: title as "# ", subtitle italic, TOC as a bullet list', async () => {
    const md = await exportMarkdown(tocDoc);
    expect(md).toMatch(/^# Annual Plan$/m);
    expect(md).toMatch(/^\*Draft two\*$/m);
    expect(md).toMatch(/^- \[Goals\]\(#goals\)$/m);
    expect(md).toMatch(/^- \[Revenue\]\(#revenue\)$/m);
    expect(md).toMatch(/^- \[Risks\]\(#risks\)$/m);
    expect(md).not.toMatch(/\[Too deep\]/);
    const txt = exportText(tocDoc);
    expect(txt).toContain('Annual Plan');
    expect(txt).toMatch(/• Goals/);
    expect(txt).toMatch(/\u00a0\u00a0• Revenue/);
  });
});
