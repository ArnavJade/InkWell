/**
 * Import (POST /api/import) and export (GET /api/docs/:id/export).
 *
 * Import is two-phase so a failure never leaves partial state behind:
 *  1. parse: convert the upload to sanitized PM JSON and *stage* any embedded
 *     media in memory (magic-byte sniffed, YYYY/MM path, canonical MIME) —
 *     nothing is written yet;
 *  2. persist: quota check (413) → write the media files → one DB transaction
 *     inserting the document, the media rows and their doc_media links. If the
 *     transaction fails the files written in this request are removed.
 */
import path from 'node:path';
import zlib from 'node:zlib';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { EXPORT_FORMATS, IMPORT_EXTENSIONS, MAX_UPLOAD_BYTES, type DocMeta, type PageSetup } from '@inkwell/shared';
import { badRequest, forbidden, parse, type AppContext, type RegisterFn } from '../lib/context.ts';
import { requireUser } from '../auth/session.ts';
import { canDownload, requireDocRole } from '../lib/permissions.ts';
import { nowIso, tx } from '../db/index.ts';
import { htmlToJSON, stateToJSON, ydocFromState, textPreview, schema, type PMJson } from '../lib/ydoc.ts';
import { assertDocSize, assertQuota } from '../lib/mediaRefs.ts';
import { insertMediaRows, stageMedia, writeStagedMedia, type StagedMedia } from '../lib/mediaStore.ts';
import * as Y from 'yjs';
import { prosemirrorJSONToYDoc } from '@tiptap/y-tiptap';
import { YDOC_FIELD, YMETA_MAP } from '@inkwell/shared';
import {
  contentDisposition,
  exportHtml,
  exportMarkdown,
  exportText,
  markdownToHtml,
  normalizeMarkedTaskLists,
  preSanitizeHtml,
  sanitizeJSON,
  textToHtml,
} from './convert.ts';
import { exportPdfOrFallback } from './pdf.ts';
import { jsonToEpub } from './epub.ts';
import { normalizePageSetup, pageSetupFromDoc } from './pageSetup.ts';

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
/** Images mammoth extracts from a foreign DOCX larger than this are dropped. */
const MAX_DOCX_IMAGE_BYTES = 25 * 1024 * 1024;
/** Upper bound on decompressed media per import (zip-bomb guard). */
const MAX_IMPORT_MEDIA_BYTES = 200 * 1024 * 1024;
/** Upper bound on everything a .docx unpacks to, checked before JSZip or mammoth inflate it. */
const MAX_UNZIPPED_BYTES = 250 * 1024 * 1024;

/**
 * Zip-bomb guard: inflate every entry with a hard output cap, so memory stays bounded even when the
 * zip's declared sizes are forged. Uses JSZip's loaded entry data (`_data`): no public API exposes it.
 */
export function assertUnzippedSize(zip: JSZipType, max = MAX_UNZIPPED_BYTES) {
  let total = 0;
  for (const f of Object.values(zip.files)) {
    const d = (f as unknown as { _data?: { compressedContent?: Uint8Array; compression?: { magic: string } } })._data;
    if (!d?.compressedContent) continue;
    const raw = Buffer.from(d.compressedContent);
    try {
      total += d.compression?.magic === '\x08\x00' ? zlib.inflateRawSync(raw, { maxOutputLength: max - total + 1 }).length : raw.length;
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      total = max + 1; // output cap hit
    }
    if (total > max) throw badRequest(`This file unpacks to more than ${Math.round(max / 1024 / 1024)} MB`);
  }
}

/** Build the Yjs state for a sanitized PM document, with the title (and optional page setup) in the meta map. */
export function buildDocState(json: PMJson, title: string, pageSetup?: PageSetup): { state: Uint8Array; preview: string } {
  const ydoc = prosemirrorJSONToYDoc(schema, json, YDOC_FIELD);
  const meta = ydoc.getMap(YMETA_MAP);
  ydoc.transact(() => {
    meta.set('title', title);
    if (pageSetup) meta.set('pageSetup', pageSetup);
  });
  const out = { state: Y.encodeStateAsUpdate(ydoc), preview: textPreview(ydoc) };
  ydoc.destroy();
  return out;
}

/** Minimal document insert (mirrors routes/docs.ts columns; kept local to avoid coupling). */
function insertDocument(
  ctx: AppContext,
  opts: { id: string; ownerId: string; ownerName: string; folderId: string | null; title: string; state: Uint8Array; preview: string },
): DocMeta {
  const { state, preview } = opts;
  const now = nowIso();
  ctx.db
    .prepare(
      `INSERT INTO documents (id, owner_id, folder_id, title, ydoc_state, text_preview, link_role, trashed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
    )
    .run(opts.id, opts.ownerId, opts.folderId, opts.title, state, preview, now, now);
  ctx.db
    .prepare(
      `INSERT INTO doc_user_state (doc_id, user_id, starred, last_opened_at) VALUES (?, ?, 0, ?)
       ON CONFLICT(doc_id, user_id) DO UPDATE SET last_opened_at = excluded.last_opened_at`,
    )
    .run(opts.id, opts.ownerId, now);
  return {
    id: opts.id,
    title: opts.title,
    ownerId: opts.ownerId,
    ownerName: opts.ownerName,
    folderId: opts.folderId,
    starred: false,
    trashedAt: null,
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    textPreview: preview,
    role: 'owner',
    linkRole: null,
  };
}

function titleFromFilename(name: string): string {
  const base = path.basename(name).replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (base || 'Imported document').slice(0, 200);
}

const MEDIA_URL_RE = /\/api\/media\/([A-Za-z0-9_-]+)/;
const MEDIA_URL_KEYS = ['src', 'href', 'poster'];

/**
 * Rewrite `/api/media/<old>` references (node attrs and mark attrs) through
 * `idMap`. Exact-id matching, so one id that prefixes another is never mangled.
 */
function remapMediaIds<T>(node: T, idMap: Map<string, string>): T {
  if (!idMap.size) return node;
  const fix = (v: unknown) => {
    if (typeof v !== 'string') return v;
    const m = MEDIA_URL_RE.exec(v);
    const next = m ? idMap.get(m[1]!) : undefined;
    return next ? v.replace(MEDIA_URL_RE, `/api/media/${next}`) : v;
  };
  const walk = (n: any): any => {
    if (!n || typeof n !== 'object') return n;
    const out: any = { ...n };
    if (out.attrs && typeof out.attrs === 'object') {
      out.attrs = { ...out.attrs };
      for (const k of MEDIA_URL_KEYS) if (k in out.attrs) out.attrs[k] = fix(out.attrs[k]);
    }
    if (Array.isArray(out.marks)) out.marks = out.marks.map(walk);
    if (Array.isArray(out.content)) out.content = out.content.map(walk);
    return out;
  };
  return walk(node);
}

const inkwellManifestEntry = z.object({ id: z.string(), file: z.string(), name: z.string().optional(), mime: z.string().optional() });
const inkwellPart = z.object({
  title: z.string().optional(),
  pageSetup: z.unknown().optional(),
  json: z.object({ type: z.literal('doc'), content: z.array(z.any()).optional() }).passthrough(),
  media: z.array(inkwellManifestEntry).optional(),
});

interface ParsedImport {
  json: PMJson;
  title?: string;
  pageSetup?: PageSetup;
  media: StagedMedia[];
}

type JSZipType = InstanceType<typeof import('jszip')>;

/** Lossless re-import of an Inkwell-exported DOCX (inkwell/document.json + inkwell/media/*). */
async function parseInkwellDocx(zip: JSZipType, raw: string): Promise<ParsedImport> {
  const data = parse(inkwellPart, JSON.parse(raw));
  const manifest = new Map((data.media ?? []).map((m) => [m.file, m]));
  const media: StagedMedia[] = [];
  const idMap = new Map<string, string>();
  let total = 0;
  const files = Object.keys(zip.files).filter((f) => f.startsWith('inkwell/media/') && !zip.files[f]!.dir);
  for (const file of files) {
    const buf = await zip.files[file]!.async('nodebuffer');
    total += buf.length;
    if (total > MAX_IMPORT_MEDIA_BYTES) throw badRequest('Embedded media is too large');
    if (buf.length > MAX_UPLOAD_BYTES) continue; // same per-file cap as uploads
    const base = path.posix.basename(file);
    const entry = manifest.get(file);
    const oldId = entry?.id ?? base.replace(/\.[^.]*$/, '');
    const staged = stageMedia(buf, { name: entry?.name ?? base, declared: entry?.mime ? [entry.mime] : [] });
    if (!staged) continue; // unsupported / unsafe content (svg, emf …) is dropped
    media.push(staged);
    idMap.set(oldId, staged.id);
  }
  return {
    json: sanitizeJSON(remapMediaIds(data.json as PMJson, idMap)),
    title: data.title?.trim().slice(0, 200) || undefined,
    pageSetup: data.pageSetup !== undefined && data.pageSetup !== null ? normalizePageSetup(data.pageSetup) : undefined,
    media,
  };
}

/** Foreign DOCX via mammoth; extracted images are staged (not written) here. */
async function parseForeignDocx(buffer: Buffer): Promise<ParsedImport> {
  const mammoth = (await import('mammoth')).default;
  const media: StagedMedia[] = [];
  let total = 0;
  let imgN = 0;
  const result = await mammoth.convertToHtml(
    { buffer },
    {
      // Word built-in Title / Subtitle → schema paragraph styleName (see docxStyleClassesToSchema)
      styleMap: ["p[style-name='Title'] => p.ink-title:fresh", "p[style-name='Subtitle'] => p.ink-subtitle:fresh"],
      convertImage: mammoth.images.imgElement(async (image) => {
        const buf = await image.readAsBuffer();
        const declared = (image.contentType || '').toLowerCase();
        if (!declared.startsWith('image/') || buf.length > MAX_DOCX_IMAGE_BYTES) return { src: '' };
        total += buf.length;
        if (total > MAX_IMPORT_MEDIA_BYTES) throw badRequest('Embedded images are too large');
        const staged = stageMedia(buf, { declared: [declared], name: `image-${++imgN}` });
        // only real raster images become media (no SVG / EMF / video smuggled in as "image/*")
        if (!staged || !staged.mime.startsWith('image/')) return { src: '' };
        staged.name = `${staged.name}.${staged.relPath.split('.').pop()}`;
        media.push(staged);
        return { src: `/api/media/${staged.id}` };
      }),
    },
  );
  return { json: sanitizeJSON(htmlToJSON(preSanitizeHtml(docxStyleClassesToSchema(result.value)))), media };
}

/** mammoth can only emit classes; the schema parses `<p data-style="title|subtitle">`. */
export function docxStyleClassesToSchema(html: string): string {
  return html.replace(/<p class="ink-(title|subtitle)">/g, (_m, s: string) => `<p data-style="${s}" class="ink-${s}">`);
}

const exportQuery = z.object({ format: z.enum(EXPORT_FORMATS) });

export const register: RegisterFn = async (app, ctx) => {
  // ------------------------------------------------------------ import
  app.post('/import', async (req, reply) => {
    const user = requireUser(ctx.db, req);
    if (!req.isMultipart()) throw badRequest('Expected multipart/form-data with a "file" field');

    let file: { filename: string; mimetype: string; data: Buffer } | null = null;
    let folderId: string | null = null;
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file' || file) {
          await part.toBuffer().catch(() => undefined);
          continue;
        }
        const data = await part.toBuffer();
        if (part.file.truncated || data.length > MAX_IMPORT_BYTES) throw badRequest('File is too large (max 20 MB)');
        file = { filename: part.filename, mimetype: part.mimetype, data };
      } else if (part.fieldname === 'folderId' && typeof part.value === 'string' && part.value) {
        folderId = part.value;
      }
    }
    if (!file) throw badRequest('Missing "file" field');

    if (folderId) {
      const f = ctx.db.prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ?').get(folderId, user.id);
      if (!f) throw badRequest('Folder not found');
    }

    const ext = path.extname(file.filename).toLowerCase();
    if (!(IMPORT_EXTENSIONS as readonly string[]).includes(ext)) {
      throw badRequest(`Unsupported file type "${ext || file.filename}". Supported: ${IMPORT_EXTENSIONS.join(', ')}`);
    }

    // ---- phase 1: parse (no side effects)
    let parsed: ParsedImport;
    try {
      if (ext === '.docx') {
        const JSZip = (await import('jszip')).default;
        const zip = await JSZip.loadAsync(file.data);
        assertUnzippedSize(zip);
        const inkwellDoc = zip.file('inkwell/document.json');
        parsed = inkwellDoc ? await parseInkwellDocx(zip, await inkwellDoc.async('text')) : await parseForeignDocx(file.data);
      } else if (ext === '.md' || ext === '.markdown') {
        const html = normalizeMarkedTaskLists(await markdownToHtml(file.data.toString('utf8')));
        parsed = { json: sanitizeJSON(htmlToJSON(preSanitizeHtml(html))), media: [] };
      } else if (ext === '.html' || ext === '.htm') {
        const raw = file.data.toString('utf8');
        const body = raw.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? raw;
        // the title from an imported HTML <title> wins over the filename when present
        const htmlTitle = raw.match(/<title[^>]*>([^<]{1,200})<\/title>/i)?.[1]?.trim();
        parsed = { json: sanitizeJSON(htmlToJSON(preSanitizeHtml(body))), title: htmlTitle || undefined, media: [] };
      } else {
        const html = textToHtml(file.data.toString('utf8').replace(/^\uFEFF/, ''));
        parsed = { json: sanitizeJSON(htmlToJSON(preSanitizeHtml(html))), media: [] };
      }
    } catch (e) {
      if ((e as { status?: number }).status) throw e;
      req.log.warn({ err: e }, 'import failed');
      throw badRequest(`Could not import this file: ${(e as Error).message}`);
    }

    // ---- phase 2: persist
    const docId = nanoid(12);
    const title = parsed.title || titleFromFilename(file.filename);
    const built = buildDocState(parsed.json, title, parsed.pageSetup);
    assertDocSize(built.state.length);
    // text counts toward the quota too (media + the new document's state)
    const incoming = parsed.media.reduce((n, m) => n + m.size, 0) + built.state.length;
    assertQuota(ctx.db, user.id, incoming); // 413 {usedBytes, quotaBytes}, nothing written

    const removeFiles = await writeStagedMedia(ctx.config.uploadsDir, parsed.media);
    let meta: DocMeta;
    try {
      meta = tx(ctx.db, () => {
        // re-check inside the transaction: a concurrent upload may have used the space meanwhile
        assertQuota(ctx.db, user.id, incoming);
        const m = insertDocument(ctx, { id: docId, ownerId: user.id, ownerName: user.name, folderId, title, ...built });
        insertMediaRows(
          ctx.db,
          docId,
          parsed.media.map((s) => ({ id: s.id, docId, ownerId: user.id, name: s.name, mime: s.mime, size: s.size, path: s.relPath })),
        );
        return m;
      });
    } catch (e) {
      await removeFiles();
      throw e;
    }
    return reply.code(201).send(meta);
  });

  // ------------------------------------------------------------ export
  app.get<{ Params: { id: string }; Querystring: { format?: string } }>('/docs/:id/export', async (req, reply) => {
    const user = requireUser(ctx.db, req);
    const { format } = parse(exportQuery, req.query);
    const access = requireDocRole(ctx.db, req.params.id, user.id, 'viewer');
    if (!canDownload(access)) throw forbidden('Downloading is disabled for this document');

    let state: Uint8Array | null = null;
    if (ctx.live) state = await ctx.live.getState(access.id);
    if (!state) {
      const row = ctx.db.prepare('SELECT ydoc_state FROM documents WHERE id = ?').get(access.id) as { ydoc_state: Uint8Array | null } | undefined;
      state = row?.ydoc_state ?? null;
    }
    const json = stateToJSON(state);
    const liveTitle = ydocFromState(state).getMap(YMETA_MAP).get('title');
    const title = (typeof liveTitle === 'string' && liveTitle.trim()) || access.title || 'Untitled document';

    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    switch (format) {
      case 'html':
        return reply
          .type('text/html; charset=utf-8')
          .header('content-disposition', contentDisposition(title, 'html'))
          .header('content-security-policy', "default-src 'none'; img-src * data:; style-src 'unsafe-inline'; media-src *")
          .send(exportHtml(json, title));
      case 'md':
        return reply.type('text/markdown; charset=utf-8').header('content-disposition', contentDisposition(title, 'md')).send(await exportMarkdown(json));
      case 'txt':
        return reply.type('text/plain; charset=utf-8').header('content-disposition', contentDisposition(title, 'txt')).send(exportText(json));
      case 'docx': {
        const { jsonToDocx } = await import('./docx.ts');
        const buf = await jsonToDocx(json, {
          title,
          db: ctx.db,
          uploadsDir: ctx.config.uploadsDir,
          webOrigin: ctx.config.webOrigin,
          pageSetup: pageSetupFromDoc(ydocFromState(state)),
          userId: user.id,
        });
        return reply
          .type('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
          .header('content-disposition', contentDisposition(title, 'docx'))
          .send(buf);
      }
      case 'pdf': {
        const result = await exportPdfOrFallback(json, {
          title,
          db: ctx.db,
          uploadsDir: ctx.config.uploadsDir,
          webOrigin: ctx.config.webOrigin,
          pageSetup: pageSetupFromDoc(ydocFromState(state)),
          userId: user.id,
          log: req.log,
        });
        if (result.fallback) {
          return reply.code(501).header('content-type', 'application/json').send({ fallback: 'print' });
        }
        return reply
          .type('application/pdf')
          .header('content-disposition', contentDisposition(title, 'pdf'))
          .send(result.buffer);
      }
      case 'epub': {
        const buf = await jsonToEpub(json, {
          title,
          db: ctx.db,
          uploadsDir: ctx.config.uploadsDir,
          webOrigin: ctx.config.webOrigin,
          userId: user.id,
          identifier: access.id,
        });
        return reply
          .type('application/epub+zip')
          .header('content-disposition', contentDisposition(title, 'epub'))
          .send(buf);
      }
    }
  });
};
