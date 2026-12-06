/**
 * Storage usage (GET /api/storage), owner deletion of unlinked media
 * (DELETE /api/media/:id) and orphaned-media garbage collection.
 *
 * Orphans are media rows with no doc_media link that are older than the grace
 * period (a fresh upload is linked immediately, but an import or a crashed
 * request may leave a file behind). GC runs at startup and every 6 hours.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { StorageUsage } from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { requireUser } from '../auth/session.ts';
import { notFound, type RegisterFn } from '../lib/context.ts';
import { getDocAccess } from '../lib/permissions.ts';
import { audit } from '../lib/platform.ts';
import { quotaBytes, usageBreakdown } from '../lib/mediaRefs.ts';

export const ORPHAN_GRACE_MS = 24 * 3_600_000;
const GC_INTERVAL_MS = 6 * 3_600_000;
const LARGEST_LIMIT = 100;

type Kind = keyof StorageUsage['byKind'];
const kindOf = (mime: string): Kind =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'file';

export function storageUsage(db: DB, userId: string): StorageUsage {
  const byKind: StorageUsage['byKind'] = { image: 0, video: 0, audio: 0, file: 0 };
  const groups = db
    .prepare('SELECT mime, SUM(size) AS bytes, COUNT(*) AS n FROM media WHERE owner_id = ? GROUP BY mime')
    .all(userId) as unknown as { mime: string; bytes: number; n: number }[];
  let fileCount = 0;
  for (const g of groups) {
    byKind[kindOf(g.mime)] += Number(g.bytes);
    fileCount += Number(g.n);
  }
  const rows = db
    .prepare('SELECT id, name, mime, size, created_at FROM media WHERE owner_id = ? ORDER BY size DESC, created_at DESC LIMIT ?')
    .all(userId, LARGEST_LIMIT) as unknown as { id: string; name: string; mime: string; size: number; created_at: string }[];
  const docsStmt = db.prepare(
    `SELECT d.id, d.title FROM doc_media dm JOIN documents d ON d.id = dm.doc_id WHERE dm.media_id = ? ORDER BY d.updated_at DESC`,
  );
  const largest = rows.map((r) => ({
    id: r.id,
    name: r.name,
    mime: r.mime,
    size: Number(r.size),
    createdAt: r.created_at,
    // only documents the caller can actually open (never leak titles of others' docs)
    docs: (docsStmt.all(r.id) as unknown as { id: string; title: string }[]).filter((d) => getDocAccess(db, d.id, userId) !== null),
  }));
  const b = usageBreakdown(db, userId);
  const largestDocs = (
    db
      .prepare(
        `SELECT d.id, d.title, d.trashed_at,
           COALESCE(length(d.ydoc_state), 0) AS bytes,
           (SELECT COALESCE(SUM(length(v.ydoc_state)), 0) FROM doc_versions v WHERE v.doc_id = d.id) AS version_bytes
         FROM documents d WHERE d.owner_id = ? ORDER BY bytes + version_bytes DESC, d.updated_at DESC LIMIT ?`,
      )
      .all(userId, LARGEST_LIMIT) as unknown as { id: string; title: string; trashed_at: string | null; bytes: number; version_bytes: number }[]
  ).map((d) => ({ id: d.id, title: d.title, bytes: Number(d.bytes), versionBytes: Number(d.version_bytes), trashed: d.trashed_at !== null }));
  const documentCount = Number((db.prepare('SELECT COUNT(*) AS n FROM documents WHERE owner_id = ?').get(userId) as { n: number }).n);
  return {
    usedBytes: b.media + b.documents + b.versions + b.comments,
    quotaBytes: quotaBytes(db, userId),
    fileCount,
    byKind,
    largest,
    documentBytes: b.documents,
    versionBytes: b.versions,
    commentBytes: b.comments,
    documentCount,
    largestDocs,
  };
}

/** Delete unlinked media older than `olderThan`. Returns the deleted ids. */
export async function collectOrphanMedia(db: DB, uploadsDir: string, olderThan: Date): Promise<string[]> {
  const rows = db
    .prepare(
      `SELECT m.id, m.path FROM media m
       WHERE m.created_at < ? AND NOT EXISTS (SELECT 1 FROM doc_media dm WHERE dm.media_id = m.id)`,
    )
    .all(olderThan.toISOString()) as unknown as { id: string; path: string }[];
  const root = path.resolve(uploadsDir);
  const deleted: string[] = [];
  const del = db.prepare('DELETE FROM media WHERE id = ? AND NOT EXISTS (SELECT 1 FROM doc_media WHERE media_id = ?)');
  for (const r of rows) {
    // re-check in the DELETE in case it was linked meanwhile
    if (!Number(del.run(r.id, r.id).changes)) continue;
    deleted.push(r.id);
    const abs = path.resolve(root, r.path);
    if (abs.startsWith(root + path.sep)) await fsp.rm(abs, { force: true }).catch(() => undefined);
  }
  return deleted;
}

/** Documents (trashed included: they can be restored) that still embed a media file. */
function linkedDocs(db: DB, mediaId: string): { id: string; title: string; trashed: boolean }[] {
  return (
    db
      .prepare(
        `SELECT d.id, d.title, d.trashed_at FROM doc_media dm JOIN documents d ON d.id = dm.doc_id
         WHERE dm.media_id = ? ORDER BY d.updated_at DESC`,
      )
      .all(mediaId) as unknown as { id: string; title: string; trashed_at: string | null }[]
  ).map((d) => ({ id: d.id, title: d.title, trashed: d.trashed_at !== null }));
}

export type DeleteMediaResult =
  | { ok: true; name: string }
  | { ok: false; reason: 'not-found' }
  | { ok: false; reason: 'linked'; docs: { id: string; title: string; trashed: boolean }[]; hiddenDocs: number };

/**
 * Delete one media file owned by `userId`. Refuses while any document still
 * links it (deleting embedded media would break that document — remove it from
 * the document first, Google Drive style). Only titles of documents the caller
 * can open are returned; the rest are counted in `hiddenDocs`.
 */
export async function deleteOwnedMedia(db: DB, uploadsDir: string, userId: string, mediaId: string): Promise<DeleteMediaResult> {
  const row = db.prepare('SELECT id, owner_id, name, path FROM media WHERE id = ?').get(mediaId) as
    | { id: string; owner_id: string; name: string; path: string }
    | undefined;
  if (!row || row.owner_id !== userId) return { ok: false, reason: 'not-found' };
  const all = linkedDocs(db, row.id);
  if (all.length) {
    const docs = all.filter((d) => getDocAccess(db, d.id, userId) !== null);
    return { ok: false, reason: 'linked', docs, hiddenDocs: all.length - docs.length };
  }
  // Re-check the link inside the DELETE so a concurrent upload/link can't race us.
  const r = db
    .prepare('DELETE FROM media WHERE id = ? AND owner_id = ? AND NOT EXISTS (SELECT 1 FROM doc_media WHERE media_id = ?)')
    .run(row.id, userId, row.id);
  if (!Number(r.changes)) {
    const again = linkedDocs(db, row.id);
    if (!again.length) return { ok: false, reason: 'not-found' };
    const docs = again.filter((d) => getDocAccess(db, d.id, userId) !== null);
    return { ok: false, reason: 'linked', docs, hiddenDocs: again.length - docs.length };
  }
  const root = path.resolve(uploadsDir);
  const abs = path.resolve(root, row.path);
  if (abs.startsWith(root + path.sep)) await fsp.rm(abs, { force: true }).catch(() => undefined);
  return { ok: true, name: row.name };
}

export const register: RegisterFn = async (app, ctx) => {
  const { db, config } = ctx;

  app.get('/storage', async (req): Promise<StorageUsage> => {
    const me = requireUser(db, req);
    return storageUsage(db, me.id);
  });

  // Lives here (not routes/media.ts) because it is a storage-management action.
  app.delete('/media/:id', async (req, reply) => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const res = await deleteOwnedMedia(db, config.uploadsDir, me.id, id);
    if (!res.ok && res.reason === 'not-found') throw notFound('Media not found');
    if (!res.ok) {
      const n = res.docs.length + res.hiddenDocs;
      return reply.code(409).send({
        error: `This file is still used in ${n} ${n === 1 ? 'document' : 'documents'}. Remove it from the document first.`,
        docs: res.docs,
        hiddenDocs: res.hiddenDocs,
        details: { docs: res.docs, hiddenDocs: res.hiddenDocs },
      });
    }
    audit(db, { actorId: me.id, action: 'media.delete', targetType: 'user', targetId: me.id, targetLabel: res.name, data: { mediaId: id } });
    return reply.code(204).send();
  });

  let closed = false;
  const runGc = async () => {
    if (closed) return;
    try {
      const ids = await collectOrphanMedia(db, config.uploadsDir, new Date(Date.now() - ORPHAN_GRACE_MS));
      if (ids.length) app.log.info({ count: ids.length }, 'collected orphaned media');
    } catch (e) {
      if (!closed) app.log.error({ err: e }, 'orphan media GC failed');
    }
  };
  const startup = setTimeout(() => void runGc(), 5_000);
  startup.unref();
  const timer = setInterval(() => void runGc(), GC_INTERVAL_MS);
  timer.unref();
  app.addHook('onClose', async () => {
    closed = true;
    clearTimeout(startup);
    clearInterval(timer);
  });
};
