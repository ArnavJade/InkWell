/**
 * Per-user sharing and anyone-with-link ("general") access — Google model (D1).
 *
 * Reads need viewer access. Every mutation requires `requireCanShare`
 * (owner, or an editor when the owner left "editors can share" on). Admin
 * policy (link sharing, max link role, allowed share domains) is enforced
 * here. After each change connected clients are re-checked via ctx.live.
 */
import {
  linkShareSchema,
  roleRank,
  shareSchema,
  updateGrantSchema,
  type AccessRequest,
  type Collaborator,
  type Role,
  type ShareRole,
  type SharingInfo,
} from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { nowIso, tx } from '../db/index.ts';
import { requireUser } from '../auth/session.ts';
import { badRequest, forbidden, notFound, parse, type AppContext, type RegisterFn } from '../lib/context.ts';
import { getDocAccess, isExpired, requireCanShare, requireDocRole } from '../lib/permissions.ts';
import { audit, domainAllowed, getSettings, notify } from '../lib/platform.ts';

interface AccessRequestRow {
  id: string;
  doc_id: string;
  user_id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  role: ShareRole;
  message: string;
  status: AccessRequest['status'];
  created_at: string;
}

export const toAccessRequest = (r: AccessRequestRow): AccessRequest => ({
  id: r.id,
  docId: r.doc_id,
  userId: r.user_id,
  name: r.name,
  email: r.email,
  avatarUrl: r.avatar_url,
  role: r.role,
  message: r.message,
  status: r.status,
  createdAt: r.created_at,
});

/** Pending access requests for a document, oldest first. */
export function pendingRequests(db: DB, docId: string): AccessRequest[] {
  const rows = db
    .prepare(
      `SELECT r.id, r.doc_id, r.user_id, u.name, u.email, u.avatar_url, r.role, r.message, r.status, r.created_at
       FROM access_requests r JOIN users u ON u.id = r.user_id
       WHERE r.doc_id = ? AND r.status = 'pending' AND u.suspended_at IS NULL
       ORDER BY r.created_at`,
    )
    .all(docId) as unknown as AccessRequestRow[];
  return rows.map(toAccessRequest);
}

/**
 * Sharing state of a document as seen by `viewerId`. Expired grants are
 * hidden (they no longer give access and are purged by the expiry sweep).
 * Pending requests are only included for callers who can share.
 */
export function getSharingInfo(db: DB, docId: string, viewerId?: string | null): SharingInfo {
  const doc = db
    .prepare(
      `SELECT d.link_role, d.editors_can_share, d.restrict_download, u.id AS owner_id, u.email AS owner_email,
              u.name AS owner_name, u.avatar_url AS owner_avatar
       FROM documents d JOIN users u ON u.id = d.owner_id WHERE d.id = ?`,
    )
    .get(docId) as
    | {
        link_role: Role | null;
        editors_can_share: number;
        restrict_download: number;
        owner_id: string;
        owner_email: string;
        owner_name: string;
        owner_avatar: string | null;
      }
    | undefined;
  if (!doc) throw notFound('Document not found');
  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.avatar_url, p.role, p.expires_at FROM doc_permissions p
       JOIN users u ON u.id = p.user_id WHERE p.doc_id = ?
       ORDER BY p.created_at`,
    )
    .all(docId) as unknown as { id: string; email: string; name: string; avatar_url: string | null; role: Role; expires_at: string | null }[];
  const collaborators: Collaborator[] = rows
    .filter((r) => !isExpired(r.expires_at))
    .map((r) => ({ userId: r.id, email: r.email, name: r.name, avatarUrl: r.avatar_url, role: r.role, expiresAt: r.expires_at }));
  const access = viewerId ? getDocAccess(db, docId, viewerId) : null;
  const canShare = !!access?.canShare;
  const s = getSettings(db);
  return {
    collaborators,
    linkRole: doc.link_role,
    owner: { userId: doc.owner_id, email: doc.owner_email, name: doc.owner_name, avatarUrl: doc.owner_avatar },
    editorsCanShare: !!doc.editors_can_share,
    restrictDownload: !!doc.restrict_download,
    requests: canShare ? pendingRequests(db, docId) : [],
    canShare,
    policy: { linkSharingAllowed: s.linkSharingAllowed, maxLinkRole: s.maxLinkRole, allowedShareDomains: s.allowedShareDomains },
  };
}

/** Throws unless `role` can be granted by the caller (editors may grant at most editor). */
export function assertCanGrant(callerRole: Role, role: ShareRole) {
  const ceiling: Role = callerRole === 'owner' ? 'editor' : callerRole;
  if (roleRank[role] > roleRank[ceiling]) throw forbidden('You can’t grant a role higher than your own');
}

/** Insert or update a direct grant. Returns the previous role (if any). */
export function upsertGrant(db: DB, docId: string, userId: string, role: ShareRole, grantedBy: string, expiresAt: string | null): Role | null {
  const prev = db.prepare('SELECT role, expires_at FROM doc_permissions WHERE doc_id = ? AND user_id = ?').get(docId, userId) as
    | { role: Role; expires_at: string | null }
    | undefined;
  db.prepare(
    `INSERT INTO doc_permissions (doc_id, user_id, role, created_at, expires_at, granted_by) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (doc_id, user_id) DO UPDATE SET role = excluded.role, expires_at = excluded.expires_at, granted_by = excluded.granted_by`,
  ).run(docId, userId, role, nowIso(), expiresAt, grantedBy);
  return prev && !isExpired(prev.expires_at) ? prev.role : null;
}

/** Mark any pending request of `userId` on `docId` as approved by `by`. */
export function approvePendingFor(db: DB, docId: string, userId: string, by: string) {
  db.prepare(
    `UPDATE access_requests SET status = 'approved', resolved_by = ?, resolved_at = ? WHERE doc_id = ? AND user_id = ? AND status = 'pending'`,
  ).run(by, nowIso(), docId, userId);
}

const futureExpiry = (expiresAt: string | null | undefined): string | null => {
  if (!expiresAt) return null;
  const t = new Date(expiresAt).getTime();
  if (!Number.isFinite(t) || t <= Date.now()) throw badRequest('Expiration must be in the future');
  return new Date(t).toISOString();
};

/** Hooks other modules can register (e.g. the access module's expiry scheduler). */
const grantChangeListeners = new WeakMap<DB, () => void>();
export const onGrantsChanged = (db: DB, fn: () => void) => grantChangeListeners.set(db, fn);
const grantsChanged = (db: DB) => grantChangeListeners.get(db)?.();

export const register: RegisterFn = async (app, ctx: AppContext) => {
  const { db } = ctx;

  app.get('/docs/:id/sharing', async (req): Promise<SharingInfo> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    requireDocRole(db, id, me.id, 'viewer');
    return getSharingInfo(db, id, me.id);
  });

  app.post('/docs/:id/sharing', async (req): Promise<SharingInfo> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const doc = requireCanShare(db, id, me.id);
    const input = parse(shareSchema, req.body);
    const target = db.prepare('SELECT id, suspended_at FROM users WHERE email = ?').get(input.email) as
      | { id: string; suspended_at: string | null }
      | undefined;
    if (!target) throw notFound('No Inkwell user with that email');
    if (target.id === doc.ownerId) throw badRequest('The owner already has full access');
    if (target.suspended_at) throw badRequest('That account is suspended');
    if (!domainAllowed(getSettings(db), input.email)) throw forbidden('Sharing with that domain is not allowed by your administrator');
    assertCanGrant(doc.role, input.role);
    const expiresAt = futureExpiry(input.expiresAt);

    tx(db, () => {
      upsertGrant(db, id, target.id, input.role, me.id, expiresAt);
      approvePendingFor(db, id, target.id, me.id);
    });
    if (input.notify !== false) {
      notify(db, { userId: target.id, kind: 'share', docId: id, actorId: me.id, data: { role: input.role, message: input.message ?? '' } });
    }
    audit(db, { actorId: me.id, action: 'share.add', targetType: 'doc', targetId: id, targetLabel: doc.title, data: { userId: target.id, role: input.role, expiresAt } });
    ctx.live?.refreshAccess(id);
    if (expiresAt) grantsChanged(db);
    return getSharingInfo(db, id, me.id);
  });

  app.patch('/docs/:id/sharing/:userId', async (req): Promise<SharingInfo> => {
    const me = requireUser(db, req);
    const { id, userId } = req.params as { id: string; userId: string };
    const doc = requireCanShare(db, id, me.id);
    const input = parse(updateGrantSchema, req.body ?? {});
    if (input.role === undefined && input.expiresAt === undefined) throw badRequest('Nothing to update');

    if (input.role === null) {
      db.prepare('DELETE FROM doc_permissions WHERE doc_id = ? AND user_id = ?').run(id, userId);
      audit(db, { actorId: me.id, action: 'share.remove', targetType: 'doc', targetId: id, targetLabel: doc.title, data: { userId } });
    } else {
      const cur = db.prepare('SELECT role, expires_at FROM doc_permissions WHERE doc_id = ? AND user_id = ?').get(id, userId) as
        | { role: Role; expires_at: string | null }
        | undefined;
      if (!cur || isExpired(cur.expires_at)) throw notFound('Collaborator not found');
      // An editor-sharer can't modify someone above their own level (no-op today, future-proof).
      if (roleRank[cur.role] > roleRank[doc.role]) throw forbidden();
      const role = input.role ?? (cur.role as ShareRole);
      assertCanGrant(doc.role, role);
      const expiresAt = input.expiresAt === undefined ? cur.expires_at : futureExpiry(input.expiresAt);
      db.prepare('UPDATE doc_permissions SET role = ?, expires_at = ?, granted_by = ? WHERE doc_id = ? AND user_id = ?').run(
        role,
        expiresAt,
        me.id,
        id,
        userId,
      );
      audit(db, { actorId: me.id, action: 'share.update', targetType: 'doc', targetId: id, targetLabel: doc.title, data: { userId, role, expiresAt } });
      if (expiresAt) grantsChanged(db);
    }
    ctx.live?.refreshAccess(id);
    return getSharingInfo(db, id, me.id);
  });

  app.put('/docs/:id/link', async (req): Promise<SharingInfo> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    // Google: anyone who can share may change general access.
    const doc = requireCanShare(db, id, me.id);
    const input = parse(linkShareSchema, req.body);
    if (input.role) {
      const s = getSettings(db);
      if (!s.linkSharingAllowed) throw forbidden('Link sharing is disabled by your administrator');
      if (roleRank[input.role] > roleRank[s.maxLinkRole]) throw badRequest(`Your administrator limits link access to ${s.maxLinkRole}`);
      assertCanGrant(doc.role, input.role);
    }
    db.prepare('UPDATE documents SET link_role = ? WHERE id = ?').run(input.role, id);
    audit(db, { actorId: me.id, action: 'share.link', targetType: 'doc', targetId: id, targetLabel: doc.title, data: { role: input.role } });
    ctx.live?.refreshAccess(id);
    return getSharingInfo(db, id, me.id);
  });
};
