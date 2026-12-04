/**
 * Version snapshot persistence shared by the REST routes (versions.ts) and
 * the auto-versioning in the collab store hook (server.ts).
 */
import { nanoid } from 'nanoid';
import type { VersionMeta } from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { nowIso } from '../db/index.ts';

/** Auto snapshots are cut at most this often per document. */
export const AUTO_VERSION_INTERVAL_MS = 10 * 60_000;
/** Older automatic snapshots beyond this count are pruned (named ones are kept). */
export const MAX_AUTO_VERSIONS = 50;

interface VersionRow {
  id: string;
  doc_id: string;
  name: string | null;
  auto: number;
  author_id: string | null;
  author_name: string | null;
  created_at: string;
}

const SELECT = `SELECT v.id, v.doc_id, v.name, v.auto, v.author_id, u.name AS author_name, v.created_at
FROM doc_versions v LEFT JOIN users u ON u.id = v.author_id`;

export const toVersionMeta = (r: VersionRow): VersionMeta => ({
  id: r.id,
  docId: r.doc_id,
  name: r.name,
  authorId: r.author_id,
  authorName: r.author_name,
  createdAt: r.created_at,
  auto: !!r.auto,
});

export function listVersions(db: DB, docId: string): VersionMeta[] {
  const rows = db.prepare(`${SELECT} WHERE v.doc_id = ? ORDER BY v.created_at DESC, v.rowid DESC`).all(docId) as unknown as VersionRow[];
  return rows.map(toVersionMeta);
}

export function getVersion(db: DB, docId: string, versionId: string): VersionMeta | null {
  const row = db.prepare(`${SELECT} WHERE v.doc_id = ? AND v.id = ?`).get(docId, versionId) as unknown as VersionRow | undefined;
  return row ? toVersionMeta(row) : null;
}

export function getVersionState(db: DB, docId: string, versionId: string): Uint8Array | null {
  const row = db.prepare('SELECT ydoc_state FROM doc_versions WHERE doc_id = ? AND id = ?').get(docId, versionId) as
    | { ydoc_state: Uint8Array }
    | undefined;
  return row?.ydoc_state ?? null;
}

export function latestVersion(db: DB, docId: string): { id: string; createdAt: string; state: Uint8Array } | null {
  const row = db
    .prepare('SELECT id, created_at, ydoc_state FROM doc_versions WHERE doc_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
    .get(docId) as { id: string; created_at: string; ydoc_state: Uint8Array } | undefined;
  return row ? { id: row.id, createdAt: row.created_at, state: row.ydoc_state } : null;
}

export function insertVersion(
  db: DB,
  docId: string,
  state: Uint8Array,
  opts: { name?: string | null; auto: boolean; authorId: string | null },
): VersionMeta {
  const id = nanoid();
  db.prepare('INSERT INTO doc_versions (id, doc_id, ydoc_state, name, auto, author_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id,
    docId,
    state,
    opts.name ?? null,
    opts.auto ? 1 : 0,
    opts.authorId,
    nowIso(),
  );
  if (opts.auto) pruneAutoVersions(db, docId);
  return getVersion(db, docId, id)!;
}

export function pruneAutoVersions(db: DB, docId: string, keep = MAX_AUTO_VERSIONS) {
  db.prepare(
    `DELETE FROM doc_versions WHERE id IN (
       SELECT id FROM doc_versions WHERE doc_id = ? AND auto = 1 ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?
     )`,
  ).run(docId, keep);
}
