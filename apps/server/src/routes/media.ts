/**
 * Media uploads (images, video, audio, PDF) attached to a document.
 *
 * Uploads stream to a temp file, then the real type is determined from magic
 * bytes; the client-declared MIME type is only trusted when it is consistent
 * with the sniffed container. SVG and anything unrecognised is rejected
 * (SVG can carry script, and we serve media from our own origin).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { nanoid } from 'nanoid';
import { MAX_UPLOAD_BYTES, type MediaInfo } from '@inkwell/shared';
import { nowIso, type DB } from '../db/index.ts';
import { assertQuota, linkDocMedia } from '../lib/mediaRefs.ts';
import { cleanMediaName as cleanName, kindOf, mediaRelDir, normalizeMime, sniff } from '../lib/mediaStore.ts';
import { requireUser } from '../auth/session.ts';
import { HttpError, badRequest, notFound, type RegisterFn } from '../lib/context.ts';
import { getDocAccess, requireDocRole } from '../lib/permissions.ts';

// Sniffing, naming and the YYYY/MM layout live in lib/mediaStore.ts (shared with import).
export { sniff, kindOf };

async function readHead(file: string, n = 64): Promise<Buffer> {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

interface MediaRow {
  id: string;
  doc_id: string | null;
  owner_id: string;
  name: string;
  mime: string;
  size: number;
  path: string;
  created_at: string;
}

/**
 * Media read rule: the uploader, or anyone with access to ANY document that
 * links the file through doc_media (so duplicates keep working after the
 * original is deleted). media.doc_id is kept as a legacy fallback.
 */
export function canReadMedia(db: DB, row: Pick<MediaRow, 'id' | 'owner_id' | 'doc_id'>, userId: string): boolean {
  if (row.owner_id === userId) return true;
  const docs = db.prepare('SELECT doc_id FROM doc_media WHERE media_id = ?').all(row.id) as unknown as { doc_id: string }[];
  for (const d of docs) if (getDocAccess(db, d.doc_id, userId)) return true;
  return row.doc_id !== null && getDocAccess(db, row.doc_id, userId) !== null;
}

const toInfo = (r: MediaRow): MediaInfo => ({
  id: r.id,
  url: `/api/media/${r.id}`,
  mime: r.mime,
  size: r.size,
  kind: kindOf(r.mime),
  name: r.name,
});

/** Parse a single `bytes=a-b` range. Returns null for unsatisfiable, undefined for absent/ignored. */
function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | undefined {
  if (!header) return undefined;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return undefined; // multi-range or malformed: serve whole file
  let start: number;
  let end: number;
  if (!m[1]) {
    // suffix range: last N bytes
    const n = Number(m[2]);
    if (n === 0) return null;
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start >= size || start > end) return null;
  return { start, end };
}

export const register: RegisterFn = async (app, ctx) => {
  const { db, config } = ctx;

  app.post('/media', async (req, reply) => {
    const me = requireUser(db, req);
    const { docId } = req.query as { docId?: string };
    if (!docId) throw badRequest('docId is required');
    requireDocRole(db, docId, me.id, 'editor');
    if (!req.isMultipart()) throw badRequest('Expected multipart/form-data');
    // Cheap pre-check before streaming: the multipart envelope is slightly larger
    // than the file, so only reject when even the body would not fit.
    const declaredLength = Number(req.headers['content-length'] ?? 0);
    if (declaredLength > 1024) assertQuota(db, me.id, declaredLength - 1024);

    const file = await req.file();
    if (!file || file.fieldname !== 'file') throw badRequest('Missing "file" field');

    const id = nanoid();
    const now = new Date();
    const relDir = mediaRelDir(now);
    const absDir = path.join(config.uploadsDir, relDir);
    await fsp.mkdir(absDir, { recursive: true });
    const tmp = path.join(absDir, `${id}.part`);

    try {
      await pipeline(file.file, fs.createWriteStream(tmp));
      if (file.file.truncated) throw new HttpError(413, `File is larger than ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB`);
      const { size } = await fsp.stat(tmp);
      if (size === 0) throw badRequest('File is empty');
      assertQuota(db, me.id, size);

      const declared = normalizeMime(file.mimetype);
      if (declared.includes('svg')) throw new HttpError(415, 'SVG files are not supported');
      const sniffed = sniff(await readHead(tmp));
      if (!sniffed) throw new HttpError(415, 'Unsupported file type');
      const generic = !declared || declared === 'application/octet-stream';
      if (!generic && !sniffed.accepts.includes(declared))
        throw new HttpError(415, 'File contents do not match its type');
      const mime = generic ? sniffed.mime : declared;

      const relPath = path.join(relDir, `${id}.${sniffed.ext}`).replace(/\\/g, '/');
      await fsp.rename(tmp, path.join(config.uploadsDir, relPath));
      const row: MediaRow = {
        id,
        doc_id: docId,
        owner_id: me.id,
        name: cleanName(file.filename, sniffed.ext),
        mime,
        size,
        path: relPath,
        created_at: nowIso(),
      };
      db.prepare('INSERT INTO media (id, doc_id, owner_id, name, mime, size, path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        row.id,
        row.doc_id,
        row.owner_id,
        row.name,
        row.mime,
        row.size,
        row.path,
        row.created_at,
      );
      linkDocMedia(db, docId, [id]);
      return reply.code(201).send(toInfo(row));
    } catch (e) {
      await fsp.rm(tmp, { force: true });
      // @fastify/multipart throws its own error when the limit is hit mid-stream.
      if ((e as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE')
        throw new HttpError(413, `File is larger than ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB`);
      throw e;
    }
  });

  app.get('/media/:id', async (req, reply) => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const row = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as MediaRow | undefined;
    if (!row) throw notFound('Media not found');
    if (!canReadMedia(db, row, me.id)) throw notFound('Media not found');

    const abs = path.resolve(config.uploadsDir, row.path);
    if (!abs.startsWith(path.resolve(config.uploadsDir) + path.sep)) throw notFound('Media not found');
    let size: number;
    try {
      size = (await fsp.stat(abs)).size;
    } catch {
      throw notFound('Media file is missing');
    }

    // Content never changes for a given id, so the id is a strong validator.
    const etag = `"${row.id}-${size}"`;
    reply
      .header('Content-Type', row.mime)
      .header('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(row.name)}`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .header('ETag', etag)
      .header('Accept-Ranges', 'bytes');

    if (req.headers['if-none-match'] === etag) return reply.code(304).send();

    const ifRange = req.headers['if-range'];
    const range = ifRange && ifRange !== etag ? undefined : parseRange(req.headers.range, size);
    if (range === null) return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    if (range) {
      return reply
        .code(206)
        .header('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
        .header('Content-Length', range.end - range.start + 1)
        .send(fs.createReadStream(abs, { start: range.start, end: range.end }));
    }
    return reply.header('Content-Length', size).send(fs.createReadStream(abs));
  });
};
