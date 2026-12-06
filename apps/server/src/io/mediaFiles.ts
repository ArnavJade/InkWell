/**
 * Read media files referenced by a document during export (PDF, EPUB, DOCX).
 * Every read is checked against the media access rule for the exporting user.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from '../db/index.ts';
import { canReadMedia } from '../lib/mediaRefs.ts';
import { mediaIdOf } from './render.ts';

export interface MediaRecord {
  id: string;
  owner_id: string;
  doc_id: string | null;
  name: string;
  mime: string;
  size: number;
  path: string;
  created_at: string;
}

export interface MediaFile extends MediaRecord {
  data: Buffer;
}

/** Media lookup bound to a db, an uploads dir and (optionally) a user whose access is enforced. */
export class MediaFiles {
  private cache = new Map<string, MediaFile | null>();
  constructor(
    private db: DB,
    private uploadsDir: string,
    private userId: string | null,
    /** files larger than this are never loaded into memory */
    private maxBytes = 60 * 1024 * 1024,
  ) {}

  row(srcOrId: unknown): MediaRecord | null {
    const id = typeof srcOrId === 'string' && !srcOrId.includes('/') ? srcOrId : mediaIdOf(srcOrId);
    if (!id) return null;
    const row = this.db.prepare('SELECT * FROM media WHERE id = ?').get(id) as MediaRecord | undefined;
    if (!row) return null;
    if (this.userId && !canReadMedia(this.db, row, this.userId)) return null;
    return row;
  }

  file(srcOrId: unknown): MediaFile | null {
    const row = this.row(srcOrId);
    if (!row) return null;
    if (this.cache.has(row.id)) return this.cache.get(row.id)!;
    let out: MediaFile | null = null;
    const root = path.resolve(this.uploadsDir);
    const abs = path.resolve(root, row.path);
    if (abs.startsWith(root + path.sep) && row.size <= this.maxBytes) {
      try {
        out = { ...row, data: fs.readFileSync(abs) };
      } catch {
        out = null;
      }
    }
    this.cache.set(row.id, out);
    return out;
  }

  dataUri(srcOrId: unknown, onlyImages = true): string | null {
    const f = this.file(srcOrId);
    if (!f || (onlyImages && !f.mime.startsWith('image/'))) return null;
    return `data:${f.mime};base64,${f.data.toString('base64')}`;
  }
}

/** File extension for a MIME type (used for package part names). */
export { extForMime } from '../lib/mediaStore.ts';
