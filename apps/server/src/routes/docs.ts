/**
 * Document CRUD, listing filters, per-user state (star / last opened),
 * duplication and trash (with automatic 30-day purge).
 */
import { nanoid } from 'nanoid';
import * as Y from 'yjs';
import {
  YMETA_MAP,
  createDocSchema,
  listDocsQuery,
  roleRank,
  updateDocSchema,
  type DocMeta,
  type Role,
} from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { nowIso, tx } from '../db/index.ts';
import { requireUser } from '../auth/session.ts';
import { forbidden, notFound, parse, type AppContext, type RegisterFn } from '../lib/context.ts';
import { canDownload, effectiveLinkRole, isExpired, requireDocRole } from '../lib/permissions.ts';
import { htmlToYUpdate, textPreview, ydocFromState } from '../lib/ydoc.ts';
import { getTemplate } from './templates.ts';
import { assertDocSize, assertQuota, copyDocMedia, linkDocMediaFromJSON } from '../lib/mediaRefs.ts';
import { stateToJSON } from '../lib/ydoc.ts';

export const TRASH_RETENTION_MS = 30 * 86_400_000;
const PURGE_INTERVAL_MS = 6 * 3_600_000;
const DEFAULT_TITLE = 'Untitled document';

// ---------------------------------------------------------------- row → DocMeta

interface DocRow {
  id: string;
  title: string;
  owner_id: string;
  owner_name: string;
  folder_id: string | null;
  trashed_at: string | null;
  created_at: string;
  updated_at: string;
  text_preview: string;
  link_role: Role | null;
  starred: number;
  last_opened_at: string | null;
  perm_role: Role | null;
  perm_expires: string | null;
  editors_can_share: number;
  restrict_download: number;
}

/** Base SELECT with the caller's per-user state and explicit permission joined. Params: [me, me]. */
const BASE_SELECT = `
SELECT d.id, d.title, d.owner_id, u.name AS owner_name, d.folder_id, d.trashed_at, d.created_at,
       d.updated_at, d.text_preview, d.link_role, d.editors_can_share, d.restrict_download,
       COALESCE(s.starred, 0) AS starred, s.last_opened_at, p.role AS perm_role, p.expires_at AS perm_expires
FROM documents d
JOIN users u ON u.id = d.owner_id
LEFT JOIN doc_user_state s ON s.doc_id = d.id AND s.user_id = ?
LEFT JOIN doc_permissions p ON p.doc_id = d.id AND p.user_id = ?`;

/** Same resolution rules as lib/permissions.ts getDocAccess, applied to a joined row. */
function accessFor(db: DB, row: DocRow, userId: string): { role: Role; via: 'owner' | 'direct' | 'link' } | null {
  if (row.owner_id === userId) return { role: 'owner', via: 'owner' };
  if (row.trashed_at) return null;
  let role: Role | null = row.perm_role && !isExpired(row.perm_expires) ? row.perm_role : null;
  let via: 'direct' | 'link' = 'direct';
  const link = effectiveLinkRole(db, row.link_role);
  if (link && (!role || roleRank[link] > roleRank[role])) {
    role = link;
    via = 'link';
  }
  return role ? { role, via } : null;
}
const roleFor = (db: DB, row: DocRow, userId: string): Role | null => accessFor(db, row, userId)?.role ?? null;

function toMeta(db: DB, row: DocRow, role: Role, via: 'owner' | 'direct' | 'link' = 'direct'): DocMeta {
  const editorsCanShare = !!row.editors_can_share;
  const canShare = role === 'owner' || (role === 'editor' && editorsCanShare);
  return {
    id: row.id,
    title: row.title,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    folderId: row.folder_id,
    starred: !!row.starred,
    trashedAt: row.trashed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastOpenedAt: row.last_opened_at,
    textPreview: row.text_preview,
    role,
    linkRole: row.link_role,
    canShare,
    restrictDownload: !!row.restrict_download,
    editorsCanShare,
    via,
    pendingRequests: canShare
      ? (db.prepare(`SELECT COUNT(*) AS n FROM access_requests WHERE doc_id = ? AND status = 'pending'`).get(row.id) as { n: number }).n
      : undefined,
  };
}

/** DocMeta for one doc from the caller's perspective, or null if no access. */
export function getDocMeta(db: DB, docId: string, userId: string): DocMeta | null {
  const row = db.prepare(`${BASE_SELECT} WHERE d.id = ?`).get(userId, userId, docId) as DocRow | undefined;
  if (!row) return null;
  const a = accessFor(db, row, userId);
  return a ? toMeta(db, row, a.role, a.via) : null;
}

// ---------------------------------------------------------------- creation helpers

/** Build a full Yjs state from HTML with the title set in the meta map. */
export function buildInitialState(html: string, title: string): { state: Uint8Array; preview: string } {
  const doc = ydocFromState(htmlToYUpdate(html));
  doc.getMap(YMETA_MAP).set('title', title);
  const out = { state: Y.encodeStateAsUpdate(doc), preview: textPreview(doc) };
  doc.destroy();
  return out;
}

/** Return a copy of a Yjs state with a new meta title. */
function retitleState(state: Uint8Array | null, title: string): { state: Uint8Array; preview: string } {
  const doc = ydocFromState(state);
  doc.getMap(YMETA_MAP).set('title', title);
  const out = { state: Y.encodeStateAsUpdate(doc), preview: textPreview(doc) };
  doc.destroy();
  return out;
}

function assertOwnFolder(db: DB, folderId: string, userId: string) {
  const f = db.prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ?').get(folderId, userId);
  if (!f) throw notFound('Folder not found');
}

/**
 * Insert a new document owned by `ownerId`. Exported so other modules
 * (e.g. import) can create documents consistently.
 */
export function createDocument(
  db: DB,
  opts: { ownerId: string; title?: string; folderId?: string | null; html?: string; state?: Uint8Array | null },
): string {
  const id = nanoid();
  const title = (opts.title?.trim() || DEFAULT_TITLE).slice(0, 200);
  if (opts.folderId) assertOwnFolder(db, opts.folderId, opts.ownerId);
  const { state, preview } = opts.state ? retitleState(opts.state, title) : buildInitialState(opts.html ?? '<p></p>', title);
  const now = nowIso();
  db.prepare(
    `INSERT INTO documents (id, owner_id, folder_id, title, ydoc_state, text_preview, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, opts.ownerId, opts.folderId ?? null, title, state, preview, now, now);
  return id;
}

// ---------------------------------------------------------------- trash purge

/** Permanently delete docs trashed before `before`. Returns the purged ids. */
export function purgeTrash(db: DB, before: Date): string[] {
  const rows = db.prepare('SELECT id FROM documents WHERE trashed_at IS NOT NULL AND trashed_at < ?').all(before.toISOString()) as unknown as {
    id: string;
  }[];
  if (!rows.length) return [];
  tx(db, () => {
    const del = db.prepare('DELETE FROM documents WHERE id = ?');
    for (const r of rows) del.run(r.id);
  });
  return rows.map((r) => r.id);
}

// ---------------------------------------------------------------- routes

const ORDER_BY: Record<string, string> = {
  updated: 'd.updated_at DESC',
  title: 'd.title COLLATE NOCASE ASC, d.updated_at DESC',
  created: 'd.created_at DESC',
  opened: 's.last_opened_at IS NULL, s.last_opened_at DESC, d.updated_at DESC',
};

const likeEscape = (s: string) => s.toLowerCase().replace(/[\\%_]/g, (c) => '\\' + c);

export const register: RegisterFn = async (app, ctx: AppContext) => {
  const { db } = ctx;

  // Auto-purge old trash on startup and periodically.
  const runPurge = () => {
    try {
      const ids = purgeTrash(db, new Date(Date.now() - TRASH_RETENTION_MS));
      for (const id of ids) ctx.live?.refreshAccess(id);
    } catch (e) {
      app.log.error({ err: e }, 'trash purge failed');
    }
  };
  runPurge();
  const purgeTimer = setInterval(runPurge, PURGE_INTERVAL_MS);
  purgeTimer.unref();
  app.addHook('onClose', async () => clearInterval(purgeTimer));

  app.get('/docs', async (req): Promise<DocMeta[]> => {
    const me = requireUser(db, req);
    const q = parse(listDocsQuery, req.query);
    const where: string[] = [];
    const params: (string | number)[] = [me.id, me.id];
    let order = ORDER_BY[q.sort]!;
    let limit = 500;

    switch (q.filter) {
      case 'all':
        where.push('d.trashed_at IS NULL');
        if (q.folderId) {
          where.push('d.owner_id = ? AND d.folder_id = ?');
          params.push(me.id, q.folderId);
        } else if (q.q) {
          // Searching from the root covers every folder plus shared docs.
          where.push('(d.owner_id = ? OR p.role IS NOT NULL)');
          params.push(me.id);
        } else {
          where.push('((d.owner_id = ? AND d.folder_id IS NULL) OR p.role IS NOT NULL)');
          params.push(me.id);
        }
        break;
      case 'owned':
        where.push('d.trashed_at IS NULL AND d.owner_id = ?');
        params.push(me.id);
        if (q.folderId) {
          where.push('d.folder_id = ?');
          params.push(q.folderId);
        }
        break;
      case 'shared':
        // Directly shared, or opened via an anyone-with-link URL (Google behaviour).
        where.push('d.trashed_at IS NULL AND d.owner_id != ? AND (p.role IS NOT NULL OR (d.link_role IS NOT NULL AND s.last_opened_at IS NOT NULL))');
        params.push(me.id);
        break;
      case 'starred':
        where.push('d.trashed_at IS NULL AND s.starred = 1');
        break;
      case 'recent':
        where.push('d.trashed_at IS NULL AND s.last_opened_at IS NOT NULL');
        order = ORDER_BY.opened!;
        limit = 50;
        break;
      case 'trash':
        where.push('d.trashed_at IS NOT NULL AND d.owner_id = ?');
        params.push(me.id);
        if (q.sort === 'updated') order = 'd.trashed_at DESC';
        break;
    }
    if (q.q?.trim()) {
      const pat = `%${likeEscape(q.q.trim())}%`;
      where.push(`(lower(d.title) LIKE ? ESCAPE '\\' OR lower(d.text_preview) LIKE ? ESCAPE '\\')`);
      params.push(pat, pat);
    }
    const sql = `${BASE_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${limit}`;
    const rows = db.prepare(sql).all(...params) as unknown as DocRow[];
    const out: DocMeta[] = [];
    for (const r of rows) {
      // Starred/recent rows may reference docs the user has since lost access to.
      const a = accessFor(db, r, me.id);
      if (a) out.push(toMeta(db, r, a.role, a.via));
    }
    return out;
  });

  app.post('/docs', async (req, reply) => {
    const me = requireUser(db, req);
    const input = parse(createDocSchema, req.body ?? {});
    const tpl = input.template ? getTemplate(input.template) : null;
    // soft quota: an owner who is already full can't create more (editing existing docs still works)
    assertQuota(db, me.id, (input.html ?? tpl?.html ?? '').length + 1);
    const id = createDocument(db, {
      ownerId: me.id,
      title: input.title || tpl?.title,
      folderId: input.folderId ?? null,
      html: input.html ?? tpl?.html,
    });
    return reply.code(201).send(getDocMeta(db, id, me.id));
  });

  app.get('/docs/:id', async (req): Promise<DocMeta> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    requireDocRole(db, id, me.id, 'viewer');
    db.prepare(
      `INSERT INTO doc_user_state (doc_id, user_id, last_opened_at) VALUES (?, ?, ?)
       ON CONFLICT (doc_id, user_id) DO UPDATE SET last_opened_at = excluded.last_opened_at`,
    ).run(id, me.id, nowIso());
    return getDocMeta(db, id, me.id)!;
  });

  app.patch('/docs/:id', async (req): Promise<DocMeta> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const input = parse(updateDocSchema, req.body ?? {});
    // Check the strictest requirement up front so a mixed patch is all-or-nothing.
    const needsOwner = input.folderId !== undefined || input.trashed !== undefined;
    const needsEditor = input.title !== undefined;
    requireDocRole(db, id, me.id, needsOwner ? 'owner' : needsEditor ? 'editor' : 'viewer');
    if (input.folderId) assertOwnFolder(db, input.folderId, me.id);

    const now = nowIso();
    const title = input.title !== undefined ? input.title || DEFAULT_TITLE : undefined;
    tx(db, () => {
      if (title !== undefined) db.prepare('UPDATE documents SET title = ?, updated_at = ? WHERE id = ?').run(title, now, id);
      if (input.folderId !== undefined) db.prepare('UPDATE documents SET folder_id = ? WHERE id = ?').run(input.folderId, id);
      if (input.trashed !== undefined)
        db.prepare('UPDATE documents SET trashed_at = ? WHERE id = ?').run(input.trashed ? now : null, id);
      if (input.starred !== undefined)
        db.prepare(
          `INSERT INTO doc_user_state (doc_id, user_id, starred) VALUES (?, ?, ?)
           ON CONFLICT (doc_id, user_id) DO UPDATE SET starred = excluded.starred`,
        ).run(id, me.id, input.starred ? 1 : 0);
    });
    if (title !== undefined) await ctx.live?.setTitle(id, title);
    if (input.trashed !== undefined) ctx.live?.refreshAccess(id);
    return getDocMeta(db, id, me.id)!;
  });

  app.delete('/docs/:id', async (req, reply) => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    requireDocRole(db, id, me.id, 'owner');
    db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    ctx.live?.refreshAccess(id);
    return reply.code(204).send();
  });

  app.post('/docs/:id/duplicate', async (req, reply) => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const src = requireDocRole(db, id, me.id, 'viewer');
    // Google Docs: "restrict download, print and copy" also removes "Make a copy" for viewers/commenters.
    if (!canDownload(src)) throw forbidden('Copying is disabled for this document');
    let state: Uint8Array | null = ctx.live ? await ctx.live.getState(id) : null;
    if (!state) {
      const row = db.prepare('SELECT ydoc_state FROM documents WHERE id = ?').get(id) as { ydoc_state: Uint8Array | null } | undefined;
      state = row?.ydoc_state ?? null;
    }
    assertDocSize(state?.length ?? 0);
    assertQuota(db, me.id, state?.length ?? 1);
    const folder = src.role === 'owner'
      ? ((db.prepare('SELECT folder_id FROM documents WHERE id = ?').get(id) as { folder_id: string | null }).folder_id)
      : null;
    const newId = createDocument(db, {
      ownerId: me.id,
      title: `Copy of ${src.title}`,
      folderId: folder,
      state: state ?? htmlToYUpdate('<p></p>'),
    });
    // Storage: the copy references the same media files; link them so they stay
    // readable (and are not GC'd) even after the original is deleted.
    copyDocMedia(db, id, newId);
    linkDocMediaFromJSON(db, newId, stateToJSON(state), me.id);
    return reply.code(201).send(getDocMeta(db, newId, me.id));
  });

  app.delete('/trash', async (req, reply) => {
    const me = requireUser(db, req);
    const ids = (db.prepare('SELECT id FROM documents WHERE owner_id = ? AND trashed_at IS NOT NULL').all(me.id) as unknown as { id: string }[]).map(
      (r) => r.id,
    );
    if (ids.length) {
      tx(db, () => {
        const del = db.prepare('DELETE FROM documents WHERE id = ?');
        for (const id of ids) del.run(id);
      });
      for (const id of ids) ctx.live?.refreshAccess(id);
    }
    return reply.code(204).send();
  });
};
