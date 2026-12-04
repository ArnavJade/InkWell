/**
 * Media storage primitives shared by uploads (routes/media.ts) and imports
 * (io/routes.ts):
 *  - magic-byte sniffing (the stored MIME type always comes from the bytes,
 *    a declared type is only used when it is consistent with them)
 *  - the on-disk layout `uploads/YYYY/MM/<id>.<ext>` (path stored relative,
 *    with forward slashes)
 *  - row insertion + doc_media linking
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { nanoid } from 'nanoid';
import type { MediaInfo } from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { nowIso } from '../db/index.ts';
import { linkDocMedia } from './mediaRefs.ts';

// ---------------------------------------------------------------- sniffing

export interface Sniffed {
  /** canonical MIME when the client's claim is not usable */
  mime: string;
  ext: string;
  /** declared MIME types that are consistent with this container */
  accepts: string[];
}

const ascii = (b: Buffer, start: number, len: number) => b.toString('latin1', start, start + len);
const startsWith = (b: Buffer, bytes: number[], offset = 0) => bytes.every((v, i) => b[offset + i] === v);

/** Identify a file from its first bytes. Returns null when unsupported. */
export function sniff(b: Buffer): Sniffed | null {
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: 'image/png', ext: 'png', accepts: ['image/png', 'image/apng'] };
  if (startsWith(b, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', ext: 'jpg', accepts: ['image/jpeg', 'image/jpg', 'image/pjpeg'] };
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return { mime: 'image/gif', ext: 'gif', accepts: ['image/gif'] };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return { mime: 'image/webp', ext: 'webp', accepts: ['image/webp'] };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE')
    return { mime: 'audio/wav', ext: 'wav', accepts: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'] };
  if (ascii(b, 0, 5) === '%PDF-') return { mime: 'application/pdf', ext: 'pdf', accepts: ['application/pdf'] };
  if (ascii(b, 0, 4) === 'fLaC') return { mime: 'audio/flac', ext: 'flac', accepts: ['audio/flac', 'audio/x-flac'] };
  if (ascii(b, 0, 4) === 'OggS') return { mime: 'audio/ogg', ext: 'ogg', accepts: ['audio/ogg', 'video/ogg', 'application/ogg', 'audio/opus'] };
  if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) {
    // EBML: WebM or Matroska. The DocType string sits within the first few dozen bytes.
    const head = ascii(b, 0, Math.min(b.length, 64));
    if (head.includes('webm')) return { mime: 'video/webm', ext: 'webm', accepts: ['video/webm', 'audio/webm'] };
    return { mime: 'video/x-matroska', ext: 'mkv', accepts: ['video/x-matroska', 'video/webm', 'audio/x-matroska', 'audio/webm'] };
  }
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && b.length > 1 && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x06) !== 0))
    return { mime: 'audio/mpeg', ext: 'mp3', accepts: ['audio/mpeg', 'audio/mp3', 'audio/mpeg3'] };
  if (ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4);
    if (brand === 'avif' || brand === 'avis') return { mime: 'image/avif', ext: 'avif', accepts: ['image/avif'] };
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1') return null; // HEIC: not widely renderable
    if (brand === 'qt  ') return { mime: 'video/quicktime', ext: 'mov', accepts: ['video/quicktime', 'video/mp4'] };
    if (brand === 'M4A ' || brand === 'M4B ')
      return { mime: 'audio/mp4', ext: 'm4a', accepts: ['audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac'] };
    return { mime: 'video/mp4', ext: 'mp4', accepts: ['video/mp4', 'audio/mp4', 'audio/x-m4a', 'video/x-m4v', 'video/quicktime'] };
  }
  return null;
}

/**
 * Legacy Office image formats that browsers cannot render (EMF, WMF, TIFF).
 * NOT accepted by uploads; the importer keeps them as file attachments so a
 * foreign DOCX loses nothing. Returns null for anything else.
 */
export function sniffLegacyImage(b: Buffer): { mime: string; ext: string } | null {
  if (b.length >= 44 && b.readUInt32LE(0) === 1 && ascii(b, 40, 4) === ' EMF') return { mime: 'image/x-emf', ext: 'emf' };
  if (startsWith(b, [0xd7, 0xcd, 0xc6, 0x9a])) return { mime: 'image/x-wmf', ext: 'wmf' }; // placeable WMF
  if (b.length >= 6 && (b[0] === 1 || b[0] === 2) && b[1] === 0 && b[2] === 9 && b[3] === 0 && (b[4] === 0 && (b[5] === 1 || b[5] === 3)))
    return { mime: 'image/x-wmf', ext: 'wmf' }; // standard WMF header
  if (startsWith(b, [0x49, 0x49, 0x2a, 0x00]) || startsWith(b, [0x4d, 0x4d, 0x00, 0x2a])) return { mime: 'image/tiff', ext: 'tiff' };
  return null;
}

export const kindOf = (mime: string): MediaInfo['kind'] =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'file';

/** Normalise a declared MIME type (lower-case, parameters stripped). */
export const normalizeMime = (m: string | null | undefined): string => (m || '').toLowerCase().split(';')[0]!.trim();

/** Strip path components / control characters from a client filename. */
export function cleanMediaName(name: string | undefined, ext: string): string {
  const base = path.basename((name ?? '').replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f"]/g, '').trim();
  return (base || `upload.${ext}`).slice(0, 200);
}

/** File extension for a stored MIME type (export package part names); falls back to the name's extension, else 'bin'. */
export function extForMime(mime: string, fallbackName = ''): string {
  const map: Record<string, string> = {
    'image/png': 'png', 'image/apng': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/pjpeg': 'jpg', 'image/gif': 'gif',
    'image/webp': 'webp', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/tiff': 'tiff', 'image/x-emf': 'emf', 'image/x-wmf': 'wmf',
    'video/mp4': 'mp4', 'video/x-m4v': 'm4v', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'video/ogg': 'ogv',
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mpeg3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
    'audio/vnd.wave': 'wav', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'application/ogg': 'ogg', 'audio/flac': 'flac', 'audio/x-flac': 'flac',
    'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'm4a', 'audio/webm': 'weba', 'audio/x-matroska': 'mka',
    'application/pdf': 'pdf',
  };
  const hit = map[normalizeMime(mime)];
  if (hit) return hit;
  return /\.([a-z0-9]{1,5})$/i.exec(fallbackName)?.[1]?.toLowerCase() ?? 'bin';
}

// ---------------------------------------------------------------- layout

/** Relative directory for new media: `YYYY/MM` (UTC). */
export function mediaRelDir(now = new Date()): string {
  return `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Relative path (forward slashes) for a media file. */
export const mediaRelPath = (id: string, ext: string, now = new Date()) => `${mediaRelDir(now)}/${id}.${ext}`;

// ---------------------------------------------------------------- staged (in-memory) media

/** A media file held in memory, validated and named, but not yet written. */
export interface StagedMedia {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** relative to the uploads dir, forward slashes */
  relPath: string;
  data: Buffer;
}

/**
 * Validate a buffer by magic bytes and prepare it for storage. Returns null
 * when the content is unsupported (SVG, EMF/WMF, unknown, empty). The stored
 * MIME is the first declared candidate consistent with the bytes, else the
 * sniffed canonical type; it is never taken blindly from the source.
 */
export function stageMedia(
  data: Buffer,
  opts: { name?: string; declared?: string[]; now?: Date; /** also accept EMF/WMF/TIFF (import only) */ allowLegacyImages?: boolean } = {},
): StagedMedia | null {
  if (!data.length) return null;
  const head = data.subarray(0, 64);
  let sniffed: Sniffed | null = sniff(head);
  if (!sniffed && opts.allowLegacyImages) {
    const legacy = sniffLegacyImage(head);
    if (legacy) sniffed = { ...legacy, accepts: [legacy.mime] };
  }
  if (!sniffed) return null;
  const accepts = sniffed.accepts;
  const declared = (opts.declared ?? []).map(normalizeMime).find((m) => accepts.includes(m));
  const id = nanoid();
  return {
    id,
    name: cleanMediaName(opts.name, sniffed.ext),
    mime: declared ?? sniffed.mime,
    size: data.length,
    relPath: mediaRelPath(id, sniffed.ext, opts.now),
    data,
  };
}

/**
 * Write staged media to disk. All-or-nothing: if any write fails the files
 * already written are removed and the error is rethrown. Returns a cleanup
 * function that removes every written file (for a later DB failure).
 */
export async function writeStagedMedia(uploadsDir: string, items: StagedMedia[]): Promise<() => Promise<void>> {
  const written: string[] = [];
  const cleanup = async () => {
    await Promise.all(written.map((f) => fsp.rm(f, { force: true }).catch(() => undefined)));
  };
  try {
    for (const m of items) {
      const abs = path.join(uploadsDir, m.relPath);
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await fsp.writeFile(abs, m.data, { flag: 'wx' });
      written.push(abs);
    }
  } catch (e) {
    await cleanup();
    throw e;
  }
  return cleanup;
}

export interface MediaRowInput {
  id: string;
  docId: string | null;
  ownerId: string;
  name: string;
  mime: string;
  size: number;
  /** relative to the uploads dir, forward slashes */
  path: string;
  createdAt?: string;
}

/**
 * Insert media rows and link them to `docId` in doc_media (so the orphan GC
 * keeps them). Call inside a transaction when inserting several rows.
 */
export function insertMediaRows(db: DB, docId: string, rows: MediaRowInput[]) {
  if (!rows.length) return;
  const ins = db.prepare('INSERT INTO media (id, doc_id, owner_id, name, mime, size, path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const now = nowIso();
  for (const r of rows) ins.run(r.id, r.docId, r.ownerId, r.name, r.mime, r.size, r.path, r.createdAt ?? now);
  linkDocMedia(db, docId, rows.map((r) => r.id));
}
