import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nanoid } from 'nanoid';
import { setup } from './helpers.ts';
import { createSession, SESSION_COOKIE } from '../src/auth/session.ts';
import { stateToJSON, jsonToText } from '../src/lib/ydoc.ts';
import { isSafeUrl, sanitizeFilename } from '../src/io/convert.ts';

type T = Awaited<ReturnType<typeof setup>>;

function makeUser(t: T, name: string) {
  const id = nanoid(12);
  t.ctx.db
    .prepare('INSERT INTO users (id, email, name, avatar_url, password_hash, google_sub, created_at) VALUES (?, ?, ?, NULL, NULL, NULL, ?)')
    .run(id, `${name}-${id}@example.com`, name, new Date().toISOString());
  const { token } = createSession(t.ctx.db, id, 3_600_000);
  return { id, headers: { cookie: `${SESSION_COOKIE}=${token}` } };
}

function multipart(filename: string, content: Buffer | string, mime = 'application/octet-stream', fields: Record<string, string> = {}) {
  const boundary = '----inkwell' + nanoid(8);
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`));
  parts.push(Buffer.isBuffer(content) ? content : Buffer.from(content));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

// 1x1 red PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

describe('import / export', () => {
  let t: T;
  let u: ReturnType<typeof makeUser>;
  beforeAll(async () => {
    t = await setup();
    u = makeUser(t, 'iris');
  });
  afterAll(async () => {
    await t.close();
  });

  const importFile = async (name: string, content: Buffer | string, fields?: Record<string, string>) => {
    const mp = multipart(name, content, undefined, fields);
    return t.app.inject({ method: 'POST', url: '/api/import', headers: { ...u.headers, ...mp.headers }, payload: mp.payload });
  };
  const docJson = (id: string) => {
    const row = t.ctx.db.prepare('SELECT ydoc_state FROM documents WHERE id = ?').get(id) as { ydoc_state: Uint8Array };
    return stateToJSON(row.ydoc_state);
  };
  const exportDoc = (id: string, format: string, headers = u.headers) =>
    t.app.inject({ method: 'GET', url: `/api/docs/${id}/export?format=${format}`, headers });

  it('requires auth', async () => {
    const mp = multipart('a.txt', 'hi');
    const r = await t.app.inject({ method: 'POST', url: '/api/import', headers: mp.headers, payload: mp.payload });
    expect(r.statusCode).toBe(401);
  });

  it('rejects unsupported extensions', async () => {
    const r = await importFile('evil.exe', 'MZ');
    expect(r.statusCode).toBe(400);
  });

  it('imports markdown (headings, lists, tasks, tables, strike)', async () => {
    const md = '# Plan\n\nSome **bold** and ~~gone~~ text.\n\n- one\n- two\n\nTasks:\n\n- [x] done\n- [ ] todo\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n[bad](javascript:alert(1))\n';
    const r = await importFile('My_plan.md', md);
    expect(r.statusCode).toBe(201);
    const meta = r.json();
    expect(meta).toMatchObject({ title: 'My plan', role: 'owner', ownerId: u.id, folderId: null });
    expect(meta.textPreview).toContain('Plan');
    const json = docJson(meta.id);
    const types = JSON.stringify(json);
    expect(json.content![0]).toMatchObject({ type: 'heading', attrs: { level: 1 } });
    expect(types).toContain('"bulletList"');
    expect(types).toContain('"taskList"');
    expect(types).toContain('"checked":true');
    expect(types).toContain('"table"');
    expect(types).toContain('"strike"');
    expect(types).not.toContain('javascript:');

    const mdOut = await exportDoc(meta.id, 'md');
    expect(mdOut.statusCode).toBe(200);
    expect(mdOut.headers['content-disposition']).toContain('My plan.md');
    expect(mdOut.body).toContain('# Plan');
    expect(mdOut.body).toContain('**bold**');
    expect(mdOut.body).toContain('~~gone~~');
    expect(mdOut.body).toMatch(/- \[x\] done/);
    expect(mdOut.body).toMatch(/- \[ \] todo/);
    expect(mdOut.body).toMatch(/\| A \| B \|\n\| --- \| --- \|\n\| 1 \| 2 \|/);
  });

  it('imports sanitized html', async () => {
    const html = '<html><head><title>Web page</title><script>alert(1)</script></head><body><h2 onclick="x()">Hello</h2><p>Text <a href="javascript:alert(1)">link</a> <a href="https://ok.test">ok</a></p><img src="javascript:x" onerror="alert(1)"><iframe src="https://evil"></iframe><style>p{}</style></body></html>';
    const r = await importFile('page.html', html);
    expect(r.statusCode).toBe(201);
    expect(r.json().title).toBe('Web page');
    const s = JSON.stringify(docJson(r.json().id));
    expect(s).toContain('Hello');
    expect(s).not.toMatch(/javascript|alert|onclick|onerror|iframe/i);
    expect(s).toContain('https://ok.test');

    const out = await exportDoc(r.json().id, 'html');
    expect(out.statusCode).toBe(200);
    expect(out.headers['content-type']).toContain('text/html');
    expect(out.body).toMatch(/^<!doctype html>/);
    expect(out.body).toContain('<title>Web page</title>');
    expect(out.body).toContain('<h2');
    expect(out.body).not.toContain('<script');
  });

  it('imports plain text (escaped) and exports txt', async () => {
    const r = await importFile('notes.txt', 'Line <b>one</b>\n\nSecond para');
    expect(r.statusCode).toBe(201);
    const json = docJson(r.json().id);
    expect(json.content).toHaveLength(2);
    expect(jsonToText(json)).toContain('Line <b>one</b>');
    const out = await exportDoc(r.json().id, 'txt');
    expect(out.body).toBe('Line <b>one</b>\nSecond para\n');
    expect(out.headers['content-disposition']).toContain('attachment; filename="notes.txt"');
  });

  it('imports into a folder', async () => {
    const fid = nanoid(10);
    const now = new Date().toISOString();
    t.ctx.db.prepare('INSERT INTO folders (id, owner_id, parent_id, name, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?)').run(fid, u.id, 'F', now, now);
    const r = await importFile('a.txt', 'x', { folderId: fid });
    expect(r.statusCode).toBe(201);
    expect(r.json().folderId).toBe(fid);
    const bad = await importFile('a.txt', 'x', { folderId: 'nope' });
    expect(bad.statusCode).toBe(400);
  });

  it('round-trips docx (with image) and exports docx', async () => {
    const d = await import('docx');
    const doc = new d.Document({
      sections: [
        {
          children: [
            new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, children: [new d.TextRun('Quarterly report')] }),
            new d.Paragraph({ children: [new d.TextRun({ text: 'Bold text', bold: true }), new d.TextRun(' and normal.')] }),
            new d.Paragraph({ children: [new d.ImageRun({ type: 'png', data: PNG, transformation: { width: 20, height: 20 } })] }),
          ],
        },
      ],
    });
    const buf = await d.Packer.toBuffer(doc);
    const r = await importFile('report.docx', buf);
    expect(r.statusCode).toBe(201);
    const id = r.json().id as string;
    const json = docJson(id);
    const s = JSON.stringify(json);
    expect(json.content![0]).toMatchObject({ type: 'heading', attrs: { level: 1 } });
    expect(s).toContain('Quarterly report');
    expect(s).toContain('"bold"');
    const img = s.match(/\/api\/media\/([\w-]+)/);
    expect(img).toBeTruthy();
    const media = t.ctx.db.prepare('SELECT * FROM media WHERE id = ?').get(img![1]!) as { doc_id: string; owner_id: string; mime: string };
    expect(media).toMatchObject({ doc_id: id, owner_id: u.id, mime: 'image/png' });

    const out = await exportDoc(id, 'docx');
    expect(out.statusCode).toBe(200);
    expect(out.headers['content-type']).toContain('wordprocessingml');
    expect(out.headers['content-disposition']).toContain('report.docx');
    const bytes = out.rawPayload;
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    // re-import the exported docx: text and image survive
    const mammoth = (await import('mammoth')).default;
    const back = await mammoth.convertToHtml({ buffer: bytes });
    expect(back.value).toContain('Quarterly report');
    expect(back.value).toContain('<strong>Bold text</strong>');
    expect(back.value).toContain('<img');
  });

  it('exports a rich doc to docx (lists, tables, code, quote)', async () => {
    const md = '## Lists\n\n1. first\n2. second\n   - nested\n\n- [ ] task\n\n> quoted\n\n```\ncode line\n```\n\n| H1 | H2 |\n|---|---|\n| a | b |\n\n---\n\nEnd with [a link](https://example.com).\n';
    const r = await importFile('rich.md', md);
    const out = await exportDoc(r.json().id, 'docx');
    expect(out.statusCode).toBe(200);
    const mammoth = (await import('mammoth')).default;
    const text = (await mammoth.extractRawText({ buffer: out.rawPayload })).value;
    for (const w of ['Lists', 'first', 'nested', 'task', 'quoted', 'code line', 'H1', 'b', 'a link']) expect(text).toContain(w);
    const html = (await mammoth.convertToHtml({ buffer: out.rawPayload })).value;
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('<table>');
  });

  it('export permissions: 404 for strangers, viewer allowed, bad format 400', async () => {
    const r = await importFile('secret.txt', 'secret');
    const id = r.json().id as string;
    const other = makeUser(t, 'mallory');
    expect((await exportDoc(id, 'txt', other.headers)).statusCode).toBe(404);
    t.ctx.db.prepare('INSERT INTO doc_permissions (doc_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(id, other.id, 'viewer', new Date().toISOString());
    expect((await exportDoc(id, 'txt', other.headers)).statusCode).toBe(200);
    expect((await exportDoc(id, 'rtf')).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'GET', url: `/api/docs/${id}/export?format=txt` })).statusCode).toBe(401);
  });

  it('helpers', () => {
    expect(isSafeUrl('java\tscript:alert(1)')).toBe(false);
    expect(isSafeUrl('data:text/html,x')).toBe(false);
    expect(isSafeUrl('https://a.b')).toBe(true);
    expect(isSafeUrl('/api/media/x')).toBe(true);
    expect(sanitizeFilename('a/b:c*?"<>|')).toBe('a b c');
    expect(sanitizeFilename('   ')).toBe('Untitled document');
  });
});
