/**
 * Document ↔ media references (the `doc_media` many-to-many table).
 *
 * Rules:
 *  - A media file is linked to every document whose content ever referenced it
 *    (upload, import, persist, duplicate, version restore).
 *  - Links are NEVER removed on edit — only when the document itself is deleted
 *    (ON DELETE CASCADE). This keeps version restore and undo working, and lets
 *    the media GET access rule stay simple.
 *  - Media with no `doc_media` row at all is an orphan and is garbage-collected
 *    after a grace period (see io/storage GC in routes/storage.ts).
 */
import type { DB } from '../db/index.ts';
import { nowIso, tx } from '../db/index.ts';
import { HttpError } from './context.ts';
import { getSettings } from './platform.ts';
import { getDocAccess } from './permissions.ts';
import { MAX_DOC_CHARS } from '@inkwell/shared';

const MEDIA_URL = /\/api\/media\/([A-Za-z0-9_-]+)/;
const URL_KEYS = ['src', 'href', 'poster'];

/** Collect media ids from every src / href / poster (attrs or marks) in a PM JSON tree. */
export function mediaIdsInJSON(json: unknown): string[] {
  const ids = new Set<string>();
  const visit = (v: unknown) => {
    if (typeof v === 'string') {
      const m = MEDIA_URL.exec(v);
      if (m) ids.add(m[1]!);
    }
  };
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    const node = n as { attrs?: Record<string, unknown>; marks?: unknown[]; content?: unknown[] };
    if (node.attrs) for (const k of URL_KEYS) visit(node.attrs[k]);
    if (Array.isArray(node.marks)) for (const m of node.marks) walk(m);
    if (Array.isArray(node.content)) for (const c of node.content) walk(c);
  };
  walk(json);
  return [...ids];
}

/**
 * Media read rule: the uploader, or anyone with access to ANY document that
 * links the file through doc_media (so duplicates keep working after the
 * original is deleted). media.doc_id is kept as a legacy fallback.
 */
export function canReadMedia(db: DB, row: { id: string; owner_id: string; doc_id: string | null }, userId: string): boolean {
  if (row.owner_id === userId) return true;
  const docs = db.prepare('SELECT doc_id FROM doc_media WHERE media_id = ?').all(row.id) as unknown as { doc_id: string }[];
  for (const d of docs) if (getDocAccess(db, d.doc_id, userId)) return true;
  return row.doc_id !== null && getDocAccess(db, row.doc_id, userId) !== null;
}

/** Link existing media to a document (idempotent). Unknown ids are ignored. Returns the count of new links. */
export function linkDocMedia(db: DB, docId: string, ids: Iterable<string>): number {
  const list = [...new Set(ids)];
  if (!list.length) return 0;
  let added = 0;
  const now = nowIso();
  const ins = db.prepare(
    `INSERT OR IGNORE INTO doc_media (doc_id, media_id, created_at)
     SELECT ?, m.id, ? FROM media m WHERE m.id = ? AND EXISTS (SELECT 1 FROM documents WHERE id = ?)`,
  );
  const run = () => {
    for (const id of list) added += Number(ins.run(docId, now, id, docId).changes);
  };
  if (db.isTransaction) run();
  else tx(db, run);
  return added;
}

// ---------------------------------------------------------------- quota

/**
 * SQL for each storage bucket charged to the user whose id is the SQL expression `uid` (e.g. `u.id`).
 * Media is charged to its uploader; documents, their versions and comments to the document owner
 * (Google-like: an ownership transfer moves the bytes). Trashed documents still count.
 * `length()` of a BLOB reads the size without loading the content; TEXT is cast to count bytes.
 */
export const usageSql = (uid: string) => ({
  media: `(SELECT COALESCE(SUM(size), 0) FROM media WHERE owner_id = ${uid})`,
  documents: `(SELECT COALESCE(SUM(COALESCE(length(ydoc_state), 0) + length(CAST(text_preview AS BLOB)) + length(CAST(title AS BLOB))), 0)
     FROM documents WHERE owner_id = ${uid})`,
  versions: `(SELECT COALESCE(SUM(length(v.ydoc_state)), 0) FROM doc_versions v JOIN documents d ON d.id = v.doc_id WHERE d.owner_id = ${uid})`,
  comments: `((SELECT COALESCE(SUM(length(CAST(c.body AS BLOB))), 0) FROM comments c JOIN comment_threads t ON t.id = c.thread_id
       JOIN documents d ON d.id = t.doc_id WHERE d.owner_id = ${uid})
   + (SELECT COALESCE(SUM(length(CAST(t.quote AS BLOB))), 0) FROM comment_threads t JOIN documents d ON d.id = t.doc_id WHERE d.owner_id = ${uid}))`,
});

/** Total bytes charged to the user whose id is the SQL expression `uid`. */
export const usedBytesSql = (uid: string) => {
  const s = usageSql(uid);
  return `(${s.media} + ${s.documents} + ${s.versions} + ${s.comments})`;
};

export interface UsageBreakdown {
  media: number;
  documents: number;
  versions: number;
  comments: number;
}

export function usageBreakdown(db: DB, userId: string): UsageBreakdown {
  const s = usageSql('u.id');
  const r = db
    .prepare(`SELECT ${s.media} AS media, ${s.documents} AS documents, ${s.versions} AS versions, ${s.comments} AS comments FROM users u WHERE u.id = ?`)
    .get(userId) as Record<keyof UsageBreakdown, number> | undefined;
  return { media: Number(r?.media ?? 0), documents: Number(r?.documents ?? 0), versions: Number(r?.versions ?? 0), comments: Number(r?.comments ?? 0) };
}

/** Bytes charged to a user: media + owned documents + their versions + comments. */
export function usedBytes(db: DB, userId: string): number {
  const b = usageBreakdown(db, userId);
  return b.media + b.documents + b.versions + b.comments;
}

/** Effective quota in bytes (0 = unlimited): users.quota_bytes, else the admin default. */
export function quotaBytes(db: DB, userId: string): number {
  const r = db.prepare('SELECT quota_bytes FROM users WHERE id = ?').get(userId) as { quota_bytes: number | null } | undefined;
  if (r && r.quota_bytes !== null && r.quota_bytes !== undefined) return Number(r.quota_bytes);
  return getSettings(db).defaultQuotaBytes;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`;
}

/** Throws 413 when adding `size` bytes would exceed the user's quota. */
export function assertQuota(db: DB, userId: string, size: number) {
  const quota = quotaBytes(db, userId);
  if (!quota) return;
  const used = usedBytes(db, userId);
  if (used + size > quota)
    throw new HttpError(413, `Storage full — you've used ${formatBytes(used)} of ${formatBytes(quota)}`, { usedBytes: used, quotaBytes: quota });
}

/**
 * Largest Yjs state a new document may start with (create from import / duplicate).
 * Text costs ~1.10 bytes per character in ydoc_state (S6 measurement); 1.2 leaves room for marks/attrs.
 */
export const MAX_DOC_STATE_BYTES = Math.round(MAX_DOC_CHARS * 1.2);

/** Throws 413 when a new document's state would exceed the document size cap. */
export function assertDocSize(stateBytes: number) {
  if (stateBytes > MAX_DOC_STATE_BYTES)
    throw new HttpError(413, `This document is too large. Documents can hold about ${MAX_DOC_CHARS.toLocaleString('en-US')} characters.`, {
      maxChars: MAX_DOC_CHARS,
    });
}

/** Copy every media link of `fromDocId` onto `toDocId` (duplicate). */
export function copyDocMedia(db: DB, fromDocId: string, toDocId: string): number {
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO doc_media (doc_id, media_id, created_at)
       SELECT ?, media_id, ? FROM doc_media WHERE doc_id = ?`,
    )
    .run(toDocId, nowIso(), fromDocId);
  return Number(r.changes);
}

/**
 * Link the media ids found in `json` to the document, but only ids `userId` may already read:
 * a pasted `/api/media/<id>` URL must not grant access to someone else's file. No user → no new links.
 */
export function linkDocMediaFromJSON(db: DB, docId: string, json: unknown, userId: string | null): number {
  if (!userId) return 0;
  const linked = db.prepare('SELECT 1 FROM doc_media WHERE doc_id = ? AND media_id = ?');
  const media = db.prepare('SELECT id, owner_id, doc_id FROM media WHERE id = ?');
  const ids = mediaIdsInJSON(json).filter((id) => {
    if (linked.get(docId, id)) return false; // already linked: skip the access check on every save
    const m = media.get(id) as { id: string; owner_id: string; doc_id: string | null } | undefined;
    return !!m && canReadMedia(db, m, userId);
  });
  return linkDocMedia(db, docId, ids);
}
