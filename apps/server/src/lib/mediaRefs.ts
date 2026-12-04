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

/** Bytes of media owned by a user. */
export function usedBytes(db: DB, userId: string): number {
  const r = db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM media WHERE owner_id = ?').get(userId) as { n: number };
  return Number(r.n);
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

/** Link every media id found in `json` to the document. */
export const linkDocMediaFromJSON = (db: DB, docId: string, json: unknown) => linkDocMedia(db, docId, mediaIdsInJSON(json));
