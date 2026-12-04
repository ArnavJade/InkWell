import { roleAtLeast, roleRank, type Role } from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { forbidden, notFound } from './context.ts';
import { getSettings } from './platform.ts';

export interface DocAccess {
  id: string;
  ownerId: string;
  title: string;
  trashedAt: string | null;
  role: Role;
  /** how the role was obtained */
  via: 'owner' | 'direct' | 'link';
  /** may change sharing (owner, or editor when editors_can_share) */
  canShare: boolean;
  editorsCanShare: boolean;
  restrictDownload: boolean;
}

interface DocAclRow {
  id: string;
  owner_id: string;
  title: string;
  link_role: Role | null;
  trashed_at: string | null;
  editors_can_share: number;
  restrict_download: number;
}

/** Effective anyone-with-link role after admin policy is applied. */
export function effectiveLinkRole(db: DB, linkRole: Role | null): Role | null {
  if (!linkRole) return null;
  const s = getSettings(db);
  if (!s.linkSharingAllowed) return null;
  return roleRank[linkRole] > roleRank[s.maxLinkRole] ? s.maxLinkRole : linkRole;
}

/** true when the grant has an expiry in the past */
export const isExpired = (expiresAt: string | null | undefined, now = Date.now()) => !!expiresAt && new Date(expiresAt).getTime() <= now;

/**
 * Resolve the caller's role on a document.
 * owner > max(explicit, unexpired permission, anyone-with-link role) — the
 * highest permission from any source wins (same rule as Google Drive and
 * SharePoint). Returns null if no access. Trashed docs are owner-only.
 * Suspended users never resolve here because their sessions are invalid.
 * Platform admins get NO implicit access (metadata-only admin model).
 */
export function getDocAccess(db: DB, docId: string, userId: string | null): DocAccess | null {
  const doc = db
    .prepare('SELECT id, owner_id, title, link_role, trashed_at, editors_can_share, restrict_download FROM documents WHERE id = ?')
    .get(docId) as DocAclRow | undefined;
  if (!doc || !userId) return null;
  let role: Role | null = null;
  let via: DocAccess['via'] = 'direct';
  if (doc.owner_id === userId) {
    role = 'owner';
    via = 'owner';
  } else {
    const p = db.prepare('SELECT role, expires_at FROM doc_permissions WHERE doc_id = ? AND user_id = ?').get(docId, userId) as
      | { role: Role; expires_at: string | null }
      | undefined;
    if (p && !isExpired(p.expires_at)) role = p.role;
    const link = effectiveLinkRole(db, doc.link_role);
    if (link && (!role || roleRank[link] > roleRank[role])) {
      role = link;
      via = 'link';
    }
  }
  if (!role) return null;
  if (doc.trashed_at && role !== 'owner') return null;
  const editorsCanShare = !!doc.editors_can_share;
  return {
    id: doc.id,
    ownerId: doc.owner_id,
    title: doc.title,
    trashedAt: doc.trashed_at,
    role,
    via,
    canShare: role === 'owner' || (role === 'editor' && editorsCanShare),
    editorsCanShare,
    restrictDownload: !!doc.restrict_download,
  };
}

/** Throws 404 if no access (don't leak existence), 403 if role too low. */
export function requireDocRole(db: DB, docId: string, userId: string, min: Role): DocAccess {
  const a = getDocAccess(db, docId, userId);
  if (!a) throw notFound('Document not found');
  if (!roleAtLeast(a.role, min)) throw forbidden();
  return a;
}

/** Like requireDocRole but requires permission to change sharing. */
export function requireCanShare(db: DB, docId: string, userId: string): DocAccess {
  const a = requireDocRole(db, docId, userId, 'viewer');
  if (!a.canShare) throw forbidden('Only the owner can change sharing for this document');
  return a;
}

/** Download/print/copy allowed? Editors and owners always; others unless restricted. */
export const canDownload = (a: Pick<DocAccess, 'role' | 'restrictDownload'>) => roleAtLeast(a.role, 'editor') || !a.restrictDownload;
