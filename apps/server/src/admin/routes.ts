/**
 * Admin console API (M2, decision D4: metadata-only admin model).
 *
 * Every route requires a platform admin (`requireAdmin`). Admins manage users,
 * policy and the audit log, and see document *metadata*; they never get
 * document content from here (and have no implicit access via permissions.ts).
 * Every mutation runs in a transaction and writes an audit entry.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  adminDeleteUserSchema,
  adminDocUpdateSchema,
  adminSettingsSchema,
  adminTransferSchema,
  adminUpdateUserSchema,
  type AdminDoc,
  type AdminSettings,
  type AdminStats,
  type AdminUser,
  type AuditEntry,
  type Page,
  type Role,
} from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { nowIso, tx } from '../db/index.ts';
import { requireAdmin } from '../auth/session.ts';
import { HttpError, badRequest, notFound, parse, type AppContext, type RegisterFn } from '../lib/context.ts';
import { audit, getSettings, saveSettings } from '../lib/platform.ts';
import { usedBytesSql } from '../lib/mediaRefs.ts';
import { ACCESS_CHANGED_CLOSE_CODE } from '../collab/server.ts';

// ---------------------------------------------------------------- query schemas

const pageFields = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};
const usersQuery = z.object({
  q: z.string().trim().max(200).default(''),
  status: z.enum(['all', 'active', 'suspended', 'admins']).default('all'),
  ...pageFields,
});
const docsQuery = z.object({
  q: z.string().trim().max(200).default(''),
  owner: z.string().trim().max(100).optional(),
  status: z.enum(['all', 'active', 'trashed', 'link']).default('all'),
  ...pageFields,
});
const auditQuery = z.object({
  action: z.string().trim().max(100).optional(),
  actor: z.string().trim().max(100).optional(),
  targetType: z.enum(['user', 'doc', 'settings', 'system']).optional(),
  targetId: z.string().trim().max(100).optional(),
  ...pageFields,
});

const conflict = (m: string) => new HttpError(409, m);
const LAST_ADMIN = 'This is the last administrator. Make someone else an administrator first.';
const likeEscape = (s: string) => `%${s.toLowerCase().replace(/[\\%_]/g, (c) => '\\' + c)}%`;

// ---------------------------------------------------------------- row types

interface UserRowLite {
  id: string;
  email: string;
  name: string;
  is_admin: number;
  suspended_at: string | null;
  quota_bytes: number | null;
}

interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  is_admin: number;
  suspended_at: string | null;
  created_at: string;
  last_login_at: string | null;
  quota_bytes: number | null;
  doc_count: number;
  used_bytes: number;
  active_sessions: number;
}

interface AdminDocRow {
  id: string;
  title: string;
  owner_id: string;
  owner_name: string;
  owner_email: string;
  link_role: Role | null;
  collaborator_count: number;
  size_bytes: number;
  media_bytes: number;
  version_bytes: number;
  trashed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface AuditRow {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  target_type: AuditEntry['targetType'];
  target_id: string | null;
  target_label: string | null;
  data: string;
  created_at: string;
}

// ---------------------------------------------------------------- helpers

function getUserRow(db: DB, id: string): UserRowLite {
  const row = db.prepare('SELECT id, email, name, is_admin, suspended_at, quota_bytes FROM users WHERE id = ?').get(id) as
    | UserRowLite
    | undefined;
  if (!row) throw notFound('User not found');
  return row;
}

/** Number of admins that can still act (not suspended), excluding `exceptId`. */
function otherActiveAdmins(db: DB, exceptId: string): number {
  const r = db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1 AND suspended_at IS NULL AND id != ?').get(exceptId) as { n: number };
  return Number(r.n);
}

const USER_SELECT = `
  SELECT u.id, u.email, u.name, u.avatar_url, u.is_admin, u.suspended_at, u.created_at, u.last_login_at, u.quota_bytes,
    (SELECT COUNT(*) FROM documents d WHERE d.owner_id = u.id) AS doc_count,
    ${usedBytesSql('u.id')} AS used_bytes,
    (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS active_sessions
  FROM users u`;

const toAdminUser = (r: AdminUserRow): AdminUser => ({
  id: r.id,
  email: r.email,
  name: r.name,
  avatarUrl: r.avatar_url,
  isAdmin: !!r.is_admin,
  suspended: !!r.suspended_at,
  createdAt: r.created_at,
  lastLoginAt: r.last_login_at,
  docCount: Number(r.doc_count),
  usedBytes: Number(r.used_bytes),
  quotaBytes: r.quota_bytes === null || r.quota_bytes === undefined ? null : Number(r.quota_bytes),
  activeSessions: Number(r.active_sessions),
});

function getAdminUser(db: DB, id: string): AdminUser {
  const row = db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(nowIso(), id) as AdminUserRow | undefined;
  if (!row) throw notFound('User not found');
  return toAdminUser(row);
}

const DOC_SELECT = `
  SELECT d.id, d.title, d.owner_id, u.name AS owner_name, u.email AS owner_email, d.link_role, d.trashed_at, d.created_at, d.updated_at,
    (SELECT COUNT(*) FROM doc_permissions p WHERE p.doc_id = d.id) AS collaborator_count,
    COALESCE(length(d.ydoc_state), 0) AS size_bytes,
    (SELECT COALESCE(SUM(length(v.ydoc_state)), 0) FROM doc_versions v WHERE v.doc_id = d.id) AS version_bytes,
    (SELECT COALESCE(SUM(m.size), 0) FROM media m
       WHERE m.id IN (SELECT dm.media_id FROM doc_media dm WHERE dm.doc_id = d.id) OR m.doc_id = d.id) AS media_bytes
  FROM documents d JOIN users u ON u.id = d.owner_id`;

const toAdminDoc = (r: AdminDocRow): AdminDoc => ({
  id: r.id,
  title: r.title,
  ownerId: r.owner_id,
  ownerName: r.owner_name,
  ownerEmail: r.owner_email,
  linkRole: r.link_role,
  collaboratorCount: Number(r.collaborator_count),
  sizeBytes: Number(r.size_bytes),
  versionBytes: Number(r.version_bytes),
  mediaBytes: Number(r.media_bytes),
  trashedAt: r.trashed_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

function getAdminDoc(db: DB, id: string): AdminDoc {
  const row = db.prepare(`${DOC_SELECT} WHERE d.id = ?`).get(id) as AdminDocRow | undefined;
  if (!row) throw notFound('Document not found');
  return toAdminDoc(row);
}

/**
 * Move one document to a new owner (inside a transaction). The previous owner
 * keeps editor access; the new owner's direct grant (now redundant) is removed.
 * The doc leaves the old owner's folder tree.
 */
function moveDoc(db: DB, docId: string, fromId: string, toId: string, actorId: string) {
  const now = nowIso();
  db.prepare('UPDATE documents SET owner_id = ?, folder_id = NULL WHERE id = ?').run(toId, docId);
  db.prepare('DELETE FROM doc_permissions WHERE doc_id = ? AND user_id = ?').run(docId, toId);
  db.prepare(
    `INSERT INTO doc_permissions (doc_id, user_id, role, created_at, expires_at, granted_by) VALUES (?, ?, 'editor', ?, NULL, ?)
     ON CONFLICT (doc_id, user_id) DO UPDATE SET role = 'editor', expires_at = NULL`,
  ).run(docId, fromId, now, actorId);
}

function assertTransferTarget(db: DB, fromId: string, toId: string): UserRowLite {
  if (fromId === toId) throw badRequest('Choose a different user to receive the documents');
  const to = getUserRow(db, toId);
  if (to.suspended_at) throw badRequest('Cannot transfer documents to a suspended user');
  return to;
}

function refreshLoadedDocs(ctx: AppContext) {
  const ids: string[] = [];
  ctx.hocuspocus?.documents.forEach((doc) => ids.push(doc.name));
  for (const id of ids) ctx.live?.refreshAccess(id);
}

/** Normalize the domain list: strip "@" and leading dots, dedupe. */
function normalizeDomains(list: string[]): string[] {
  const out = new Set<string>();
  for (const raw of list) {
    const d = raw.trim().toLowerCase().replace(/^@+/, '').replace(/^\.+/, '');
    if (!d) continue;
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) throw badRequest(`Invalid domain: ${raw}`);
    out.add(d);
  }
  return [...out];
}

function changedKeys(before: AdminSettings, after: AdminSettings) {
  const diff: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of Object.keys(after) as (keyof AdminSettings)[]) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) diff[k] = { from: before[k], to: after[k] };
  }
  return diff;
}

// ---------------------------------------------------------------- routes

export const register: RegisterFn = async (app, ctx) => {
  const { db } = ctx;

  // ------------------------------------------------------------ stats
  app.get('/admin/stats', async (req): Promise<AdminStats> => {
    requireAdmin(db, req);
    const now = nowIso();
    const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
    const n = (sql: string, ...args: (string | number)[]) => Number((db.prepare(sql).get(...args) as { n: number | null }).n ?? 0);
    const live = ctx.live?.stats() ?? { documents: 0, connections: 0 };
    return {
      users: n('SELECT COUNT(*) AS n FROM users'),
      admins: n('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1'),
      suspended: n('SELECT COUNT(*) AS n FROM users WHERE suspended_at IS NOT NULL'),
      documents: n('SELECT COUNT(*) AS n FROM documents'),
      trashed: n('SELECT COUNT(*) AS n FROM documents WHERE trashed_at IS NOT NULL'),
      sharedByLink: n('SELECT COUNT(*) AS n FROM documents WHERE link_role IS NOT NULL AND trashed_at IS NULL'),
      // same buckets as per-user usage (usageSql), summed over everyone
      storageBytes: n(`SELECT COALESCE(SUM(${usedBytesSql('u.id')}), 0) AS n FROM users u`),
      mediaFiles: n('SELECT COUNT(*) AS n FROM media'),
      activeSessions: n('SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?', now),
      liveDocuments: live.documents,
      liveConnections: live.connections,
      signupsLast7d: n('SELECT COUNT(*) AS n FROM users WHERE created_at >= ?', weekAgo),
    };
  });

  // ------------------------------------------------------------ users
  app.get('/admin/users', async (req): Promise<Page<AdminUser>> => {
    requireAdmin(db, req);
    const q = parse(usersQuery, req.query ?? {});
    const where: string[] = [];
    const args: string[] = [];
    if (q.q) {
      where.push(`(lower(u.email) LIKE ? ESCAPE '\\' OR lower(u.name) LIKE ? ESCAPE '\\')`);
      args.push(likeEscape(q.q), likeEscape(q.q));
    }
    if (q.status === 'active') where.push('u.suspended_at IS NULL');
    if (q.status === 'suspended') where.push('u.suspended_at IS NOT NULL');
    if (q.status === 'admins') where.push('u.is_admin = 1');
    const w = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const total = Number((db.prepare(`SELECT COUNT(*) AS n FROM users u${w}`).get(...args) as { n: number }).n);
    const rows = db
      .prepare(`${USER_SELECT}${w} ORDER BY u.created_at ASC, u.id LIMIT ? OFFSET ?`)
      .all(nowIso(), ...args, q.pageSize, (q.page - 1) * q.pageSize) as unknown as AdminUserRow[];
    return { items: rows.map(toAdminUser), total, page: q.page, pageSize: q.pageSize };
  });

  app.get('/admin/users/:id', async (req): Promise<AdminUser> => {
    requireAdmin(db, req);
    return getAdminUser(db, (req.params as { id: string }).id);
  });

  app.patch('/admin/users/:id', async (req): Promise<AdminUser> => {
    const me = requireAdmin(db, req);
    const { id } = req.params as { id: string };
    const input = parse(adminUpdateUserSchema, req.body ?? {});
    const target = getUserRow(db, id);
    const isSelf = id === me.id;

    const willSuspend = input.suspended === true && !target.suspended_at;
    const willDemote = input.isAdmin === false && !!target.is_admin;
    // Last-admin check first so a sole admin acting on themselves gets the 409.
    if ((willSuspend || willDemote) && target.is_admin && !target.suspended_at && otherActiveAdmins(db, id) === 0)
      throw conflict(LAST_ADMIN);
    if (isSelf && input.suspended === true) throw badRequest('You cannot suspend your own account');
    if (isSelf && input.isAdmin === false) throw badRequest('You cannot remove your own administrator role');

    let killSessions = false;
    tx(db, () => {
      const label = target.email;
      if (input.suspended !== undefined && input.suspended !== !!target.suspended_at) {
        if (input.suspended) {
          db.prepare('UPDATE users SET suspended_at = ? WHERE id = ?').run(nowIso(), id);
          db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
          killSessions = true;
          audit(db, { actorId: me.id, action: 'user.suspend', targetType: 'user', targetId: id, targetLabel: label });
        } else {
          db.prepare('UPDATE users SET suspended_at = NULL WHERE id = ?').run(id);
          audit(db, { actorId: me.id, action: 'user.restore', targetType: 'user', targetId: id, targetLabel: label });
        }
      }
      if (input.isAdmin !== undefined && input.isAdmin !== !!target.is_admin) {
        db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(input.isAdmin ? 1 : 0, id);
        audit(db, {
          actorId: me.id,
          action: input.isAdmin ? 'user.admin.grant' : 'user.admin.revoke',
          targetType: 'user',
          targetId: id,
          targetLabel: label,
        });
      }
      if (input.quotaBytes !== undefined && input.quotaBytes !== target.quota_bytes) {
        db.prepare('UPDATE users SET quota_bytes = ? WHERE id = ?').run(input.quotaBytes, id);
        audit(db, {
          actorId: me.id,
          action: 'user.quota',
          targetType: 'user',
          targetId: id,
          targetLabel: label,
          data: { from: target.quota_bytes, to: input.quotaBytes },
        });
      }
      if (input.name !== undefined && input.name !== target.name) {
        db.prepare('UPDATE users SET name = ? WHERE id = ?').run(input.name, id);
        audit(db, { actorId: me.id, action: 'user.rename', targetType: 'user', targetId: id, targetLabel: label, data: { from: target.name, to: input.name } });
      }
    });
    if (killSessions) ctx.live?.refreshUser(id);
    return getAdminUser(db, id);
  });

  app.post('/admin/users/:id/revoke-sessions', async (req): Promise<AdminUser> => {
    const me = requireAdmin(db, req);
    const { id } = req.params as { id: string };
    const target = getUserRow(db, id);
    tx(db, () => {
      const r = db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      audit(db, { actorId: me.id, action: 'user.sessions.revoke', targetType: 'user', targetId: id, targetLabel: target.email, data: { sessions: Number(r.changes) } });
    });
    // Sockets authenticate once; drop them so they must re-auth (and fail).
    ctx.live?.refreshUser(id);
    disconnectUser(ctx, id);
    return getAdminUser(db, id);
  });

  app.post('/admin/users/:id/transfer-docs', async (req): Promise<{ moved: number }> => {
    const me = requireAdmin(db, req);
    const { id } = req.params as { id: string };
    const { toUserId } = parse(adminTransferSchema, req.body ?? {});
    const from = getUserRow(db, id);
    const to = assertTransferTarget(db, id, toUserId);
    const docIds = (db.prepare('SELECT id FROM documents WHERE owner_id = ?').all(id) as unknown as { id: string }[]).map((r) => r.id);
    tx(db, () => {
      for (const docId of docIds) moveDoc(db, docId, id, toUserId, me.id);
      audit(db, {
        actorId: me.id,
        action: 'user.transfer',
        targetType: 'user',
        targetId: id,
        targetLabel: from.email,
        data: { toUserId, toEmail: to.email, documents: docIds.length },
      });
    });
    for (const docId of docIds) ctx.live?.refreshAccess(docId);
    return { moved: docIds.length };
  });

  app.delete('/admin/users/:id', async (req, reply) => {
    const me = requireAdmin(db, req);
    const { id } = req.params as { id: string };
    // The web client's DELETE helper carries no body, so accept the query too.
    const { transferTo } = parse(adminDeleteUserSchema, { ...((req.query as object) ?? {}), ...((req.body as object) ?? {}) });
    const target = getUserRow(db, id);
    if (target.is_admin && !target.suspended_at && otherActiveAdmins(db, id) === 0) throw conflict(LAST_ADMIN);
    if (id === me.id) throw badRequest('You cannot delete your own account here');
    if (transferTo) assertTransferTarget(db, id, transferTo);

    const ownedDocs = (db.prepare('SELECT id FROM documents WHERE owner_id = ?').all(id) as unknown as { id: string }[]).map((r) => r.id);
    const touchedDocs = (db.prepare('SELECT doc_id FROM doc_permissions WHERE user_id = ?').all(id) as unknown as { doc_id: string }[]).map((r) => r.doc_id);
    let removedFiles: string[] = [];

    tx(db, () => {
      if (transferTo) {
        for (const docId of ownedDocs) {
          db.prepare('UPDATE documents SET owner_id = ?, folder_id = NULL WHERE id = ?').run(transferTo, docId);
          db.prepare('DELETE FROM doc_permissions WHERE doc_id = ? AND user_id = ?').run(docId, transferTo);
        }
      }
      // Media the user uploaded that is still referenced by a surviving doc
      // (transferred, or a copy owned by someone else) moves to that doc's owner
      // so it is not lost; everything else cascades with the user.
      const media = db
        .prepare(
          `SELECT m.id, m.path,
             (SELECT d.owner_id FROM documents d
                WHERE d.owner_id != ? AND (d.id = m.doc_id OR d.id IN (SELECT dm.doc_id FROM doc_media dm WHERE dm.media_id = m.id))
                LIMIT 1) AS keeper
           FROM media m WHERE m.owner_id = ?`,
        )
        .all(id, id) as unknown as { id: string; path: string; keeper: string | null }[];
      const reassign = db.prepare('UPDATE media SET owner_id = ? WHERE id = ?');
      for (const m of media) if (m.keeper) reassign.run(m.keeper, m.id);
      removedFiles = media.filter((m) => !m.keeper).map((m) => m.path);

      audit(db, {
        actorId: me.id,
        action: 'user.delete',
        targetType: 'user',
        targetId: id,
        targetLabel: target.email,
        data: { name: target.name, transferTo, documents: ownedDocs.length, deletedDocuments: transferTo ? 0 : ownedDocs.length },
      });
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
    });

    // Live sockets: the user is gone, and so are (or changed) their documents.
    ctx.live?.refreshUser(id);
    disconnectUser(ctx, id);
    for (const docId of new Set([...ownedDocs, ...touchedDocs])) ctx.live?.refreshAccess(docId);
    // Best-effort removal of files that no longer have a media row.
    const root = path.resolve(ctx.config.uploadsDir);
    for (const rel of removedFiles) {
      const abs = path.resolve(root, rel);
      if (abs.startsWith(root + path.sep)) fs.promises.rm(abs, { force: true }).catch(() => undefined);
    }
    return reply.code(204).send();
  });

  // ------------------------------------------------------------ documents (metadata only)
  app.get('/admin/docs', async (req): Promise<Page<AdminDoc>> => {
    requireAdmin(db, req);
    const q = parse(docsQuery, req.query ?? {});
    const where: string[] = [];
    const args: string[] = [];
    if (q.q) {
      where.push(`(lower(d.title) LIKE ? ESCAPE '\\' OR lower(u.email) LIKE ? ESCAPE '\\' OR lower(u.name) LIKE ? ESCAPE '\\')`);
      args.push(likeEscape(q.q), likeEscape(q.q), likeEscape(q.q));
    }
    if (q.owner) {
      where.push('d.owner_id = ?');
      args.push(q.owner);
    }
    if (q.status === 'active') where.push('d.trashed_at IS NULL');
    if (q.status === 'trashed') where.push('d.trashed_at IS NOT NULL');
    if (q.status === 'link') where.push('d.link_role IS NOT NULL');
    const w = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const total = Number(
      (db.prepare(`SELECT COUNT(*) AS n FROM documents d JOIN users u ON u.id = d.owner_id${w}`).get(...args) as { n: number }).n,
    );
    const rows = db
      .prepare(`${DOC_SELECT}${w} ORDER BY d.updated_at DESC, d.id LIMIT ? OFFSET ?`)
      .all(...args, q.pageSize, (q.page - 1) * q.pageSize) as unknown as AdminDocRow[];
    return { items: rows.map(toAdminDoc), total, page: q.page, pageSize: q.pageSize };
  });

  app.patch('/admin/docs/:id', async (req): Promise<AdminDoc> => {
    const me = requireAdmin(db, req);
    const { id } = req.params as { id: string };
    const input = parse(adminDocUpdateSchema, req.body ?? {});
    const doc = getAdminDoc(db, id);
    if (input.ownerId !== undefined && input.ownerId !== doc.ownerId) assertTransferTarget(db, doc.ownerId, input.ownerId);
    tx(db, () => {
      const base = { actorId: me.id, targetType: 'doc' as const, targetId: id, targetLabel: doc.title };
      if (input.linkRole === null && doc.linkRole !== null) {
        db.prepare('UPDATE documents SET link_role = NULL WHERE id = ?').run(id);
        audit(db, { ...base, action: 'doc.link.disable', data: { from: doc.linkRole } });
      }
      if (input.trashed !== undefined && input.trashed !== !!doc.trashedAt) {
        db.prepare('UPDATE documents SET trashed_at = ? WHERE id = ?').run(input.trashed ? nowIso() : null, id);
        audit(db, { ...base, action: input.trashed ? 'doc.trash' : 'doc.restore' });
      }
      if (input.ownerId !== undefined && input.ownerId !== doc.ownerId) {
        moveDoc(db, id, doc.ownerId, input.ownerId, me.id);
        audit(db, { ...base, action: 'doc.transfer', data: { fromUserId: doc.ownerId, toUserId: input.ownerId } });
      }
    });
    ctx.live?.refreshAccess(id);
    return getAdminDoc(db, id);
  });

  // ------------------------------------------------------------ settings
  app.get('/admin/settings', async (req): Promise<AdminSettings> => {
    requireAdmin(db, req);
    return getSettings(db);
  });

  app.put('/admin/settings', async (req): Promise<AdminSettings> => {
    const me = requireAdmin(db, req);
    const input = parse(adminSettingsSchema, req.body ?? {});
    const patch: Partial<AdminSettings> = { ...input };
    if (input.allowedShareDomains) patch.allowedShareDomains = normalizeDomains(input.allowedShareDomains);
    const before = getSettings(db);
    const next = tx(db, () => {
      const saved = saveSettings(db, patch);
      const diff = changedKeys(before, saved);
      if (Object.keys(diff).length) audit(db, { actorId: me.id, action: 'settings.update', targetType: 'settings', targetLabel: 'Sharing & policy', data: diff });
      return saved;
    });
    // Link-sharing policy affects everyone connected to any loaded document.
    refreshLoadedDocs(ctx);
    return next;
  });

  // ------------------------------------------------------------ audit log
  app.get('/admin/audit', async (req): Promise<Page<AuditEntry>> => {
    requireAdmin(db, req);
    const q = parse(auditQuery, req.query ?? {});
    const where: string[] = [];
    const args: string[] = [];
    if (q.action) {
      // "user" matches user.*; "user.suspend" matches exactly (and sub-actions).
      where.push(`(a.action = ? OR a.action LIKE ? ESCAPE '\\')`);
      args.push(q.action, `${q.action.replace(/[\\%_]/g, (c) => '\\' + c)}.%`);
    }
    if (q.actor) {
      where.push('a.actor_id = ?');
      args.push(q.actor);
    }
    if (q.targetType) {
      where.push('a.target_type = ?');
      args.push(q.targetType);
    }
    if (q.targetId) {
      where.push('a.target_id = ?');
      args.push(q.targetId);
    }
    const w = where.length ? ` WHERE ${where.join(' AND ')}` : '';
    const total = Number((db.prepare(`SELECT COUNT(*) AS n FROM audit_log a${w}`).get(...args) as { n: number }).n);
    const rows = db
      .prepare(
        `SELECT a.*, u.name AS actor_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id${w}
         ORDER BY a.created_at DESC, a.rowid DESC LIMIT ? OFFSET ?`,
      )
      .all(...args, q.pageSize, (q.page - 1) * q.pageSize) as unknown as AuditRow[];
    return {
      items: rows.map((r) => {
        let data: Record<string, unknown> = {};
        try {
          data = JSON.parse(r.data) as Record<string, unknown>;
        } catch {
          /* keep {} */
        }
        return {
          id: r.id,
          actorId: r.actor_id,
          actorName: r.actor_name,
          action: r.action,
          targetType: r.target_type,
          targetId: r.target_id,
          targetLabel: r.target_label,
          data,
          createdAt: r.created_at,
        };
      }),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  });
};

/**
 * Close every live socket of a user, even when their document role is
 * unchanged (refreshUser only drops connections whose access changed, and a
 * signed-out-everywhere user still has access on paper). Reconnects must
 * re-authenticate with a session cookie, which no longer exists.
 */
function disconnectUser(ctx: AppContext, userId: string) {
  ctx.hocuspocus?.documents.forEach((doc) => {
    for (const conn of doc.getConnections()) {
      const ctxUser = (conn.context as { user?: { id?: string } } | undefined)?.user;
      if (ctxUser?.id !== userId) continue;
      try {
        conn.webSocket.close(ACCESS_CHANGED_CLOSE_CODE, 'access-revoked');
      } catch {
        try {
          conn.close({ code: ACCESS_CHANGED_CLOSE_CODE, reason: 'access-revoked' });
        } catch {
          /* already closed */
        }
      }
    }
  });
}
