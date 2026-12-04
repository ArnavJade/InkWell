/**
 * Per-document access (D1, Google model + request access):
 *  - GET  /docs/:id/access                 "do I have access?" without leaking the title
 *  - PUT  /docs/:id/settings               owner settings (editors can share, restrict download)
 *  - POST /docs/:id/access-requests        request access / edit access
 *  - GET  /docs/:id/access-requests        pending requests (sharers)
 *  - PATCH /docs/:id/access-requests/:rid  approve / deny (sharers)
 *  - POST /docs/:id/transfer               transfer ownership (owner)
 * plus a periodic sweep that removes expired grants and downgrades live sessions.
 */
import { nanoid } from 'nanoid';
import {
  docSettingsSchema,
  requestAccessSchema,
  resolveRequestSchema,
  roleRank,
  transferOwnershipSchema,
  type AccessRequest,
  type DocAccessResponse,
  type DocMeta,
  type Role,
  type ShareRole,
} from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { nowIso, tx } from '../db/index.ts';
import { requireUser } from '../auth/session.ts';
import { HttpError, badRequest, notFound, parse, type AppContext, type RegisterFn } from '../lib/context.ts';
import { getDocAccess, isExpired, requireCanShare, requireDocRole } from '../lib/permissions.ts';
import { audit, notify } from '../lib/platform.ts';
import { getDocMeta } from './docs.ts';
import { approvePendingFor, assertCanGrant, onGrantsChanged, pendingRequests, upsertGrant } from './sharing.ts';

export const EXPIRY_SWEEP_INTERVAL_MS = 5 * 60_000;

/** GET /docs/:id/access-requests/mine response item. */
export interface MyAccessRequest {
  role: ShareRole;
  status: AccessRequest['status'];
  createdAt: string;
  resolvedAt: string | null;
}

/** Per-route rate limit for access requests; effectively disabled under test. */
const requestRateLimit = {
  rateLimit: { max: process.env.NODE_ENV === 'test' ? 10_000 : 10, timeWindow: '1 minute' },
};

interface DocRow {
  id: string;
  owner_id: string;
  title: string;
  trashed_at: string | null;
  editors_can_share: number;
}

const docRow = (db: DB, id: string) =>
  db.prepare('SELECT id, owner_id, title, trashed_at, editors_can_share FROM documents WHERE id = ?').get(id) as DocRow | undefined;

/** Delete expired grants; returns the affected document ids. */
export function sweepExpiredGrants(db: DB, now = new Date()): string[] {
  const iso = now.toISOString();
  const rows = db
    .prepare('SELECT DISTINCT doc_id FROM doc_permissions WHERE expires_at IS NOT NULL AND expires_at <= ?')
    .all(iso) as unknown as { doc_id: string }[];
  if (!rows.length) return [];
  db.prepare('DELETE FROM doc_permissions WHERE expires_at IS NOT NULL AND expires_at <= ?').run(iso);
  return rows.map((r) => r.doc_id);
}

/** Users who should hear about an access request: the owner, plus unexpired editors when editors can share. */
function sharers(db: DB, doc: DocRow): string[] {
  const ids = [doc.owner_id];
  if (doc.editors_can_share) {
    const eds = db
      .prepare(
        `SELECT p.user_id, p.expires_at FROM doc_permissions p JOIN users u ON u.id = p.user_id
         WHERE p.doc_id = ? AND p.role = 'editor' AND u.suspended_at IS NULL`,
      )
      .all(doc.id) as unknown as { user_id: string; expires_at: string | null }[];
    for (const e of eds) if (!isExpired(e.expires_at)) ids.push(e.user_id);
  }
  return ids;
}

export const register: RegisterFn = async (app, ctx: AppContext) => {
  const { db } = ctx;

  // ------------------------------------------------------------ expiry sweep
  let precise: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  const runSweep = () => {
    if (closed) return;
    try {
      for (const id of sweepExpiredGrants(db)) ctx.live?.refreshAccess(id);
    } catch (e) {
      app.log.error({ err: e }, 'grant expiry sweep failed');
    }
    scheduleNext();
  };
  /** Fire exactly at the next expiry when it falls before the next periodic sweep. */
  const scheduleNext = () => {
    if (closed) return;
    if (precise) clearTimeout(precise);
    precise = null;
    let next: { t: string | null } | undefined;
    try {
      next = db.prepare('SELECT MIN(expires_at) AS t FROM doc_permissions WHERE expires_at IS NOT NULL').get() as { t: string | null } | undefined;
    } catch {
      return; // db closed
    }
    if (!next?.t) return;
    const delay = Math.max(0, new Date(next.t).getTime() - Date.now()) + 50;
    if (delay >= EXPIRY_SWEEP_INTERVAL_MS) return;
    precise = setTimeout(runSweep, delay);
    precise.unref();
  };
  onGrantsChanged(db, scheduleNext);
  runSweep();
  const sweepTimer = setInterval(runSweep, EXPIRY_SWEEP_INTERVAL_MS);
  sweepTimer.unref();
  app.addHook('onClose', async () => {
    closed = true;
    clearInterval(sweepTimer);
    if (precise) clearTimeout(precise);
  });

  // ------------------------------------------------------------ access check
  app.get('/docs/:id/access', async (req): Promise<DocAccessResponse> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const doc = docRow(db, id);
    if (!doc || (doc.trashed_at && doc.owner_id !== me.id)) throw notFound('Document not found');
    const meta: DocMeta | null = getDocMeta(db, id, me.id);
    if (meta) return { access: 'granted', doc: meta };
    const pending = db
      .prepare(`SELECT role, created_at FROM access_requests WHERE doc_id = ? AND user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1`)
      .get(id, me.id) as { role: ShareRole; created_at: string } | undefined;
    return { access: 'none', requestable: true, pendingRequest: pending ? { role: pending.role, createdAt: pending.created_at } : null };
  });

  // ------------------------------------------------------------ owner settings
  app.put('/docs/:id/settings', async (req): Promise<DocMeta> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const doc = requireDocRole(db, id, me.id, 'owner');
    const input = parse(docSettingsSchema, req.body ?? {});
    if (input.editorsCanShare !== undefined) db.prepare('UPDATE documents SET editors_can_share = ? WHERE id = ?').run(input.editorsCanShare ? 1 : 0, id);
    if (input.restrictDownload !== undefined) db.prepare('UPDATE documents SET restrict_download = ? WHERE id = ?').run(input.restrictDownload ? 1 : 0, id);
    ctx.live?.refreshAccess(id);
    audit(db, { actorId: me.id, action: 'doc.settings', targetType: 'doc', targetId: id, targetLabel: doc.title, data: { ...input } });
    return getDocMeta(db, id, me.id)!;
  });

  // ------------------------------------------------------------ access requests
  app.post('/docs/:id/access-requests', { config: requestRateLimit }, async (req, reply) => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const doc = docRow(db, id);
    if (!doc || doc.trashed_at) throw notFound('Document not found');
    const input = parse(requestAccessSchema, req.body ?? {});
    const access = getDocAccess(db, id, me.id);
    if (access && roleRank[access.role] >= roleRank[input.role]) throw badRequest('You already have this access');

    const existing = db
      .prepare(`SELECT id, role FROM access_requests WHERE doc_id = ? AND user_id = ? AND status = 'pending'`)
      .get(id, me.id) as { id: string; role: ShareRole } | undefined;
    let requestId: string;
    let shouldNotify: boolean;
    if (existing) {
      requestId = existing.id;
      shouldNotify = existing.role !== input.role;
      db.prepare('UPDATE access_requests SET role = ?, message = ? WHERE id = ?').run(input.role, input.message, existing.id);
    } else {
      requestId = nanoid();
      shouldNotify = true;
      db.prepare(
        `INSERT INTO access_requests (id, doc_id, user_id, role, message, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      ).run(requestId, id, me.id, input.role, input.message, nowIso());
    }
    if (shouldNotify) {
      for (const uid of sharers(db, doc)) {
        notify(db, { userId: uid, kind: 'access-request', docId: id, actorId: me.id, data: { requestId, role: input.role, message: input.message } });
      }
    }
    const row = db.prepare('SELECT role, created_at FROM access_requests WHERE id = ?').get(requestId) as { role: ShareRole; created_at: string };
    return reply.code(existing ? 200 : 201).send({ pendingRequest: { role: row.role, createdAt: row.created_at } });
  });

  /**
   * The caller's own most recent request on this doc (any status), so the
   * requester's UI can show "requested", "declined — ask again" etc. Reveals
   * nothing about the document beyond what the caller already submitted.
   */
  app.get('/docs/:id/access-requests/mine', async (req): Promise<{ request: MyAccessRequest | null }> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const doc = docRow(db, id);
    if (!doc || (doc.trashed_at && doc.owner_id !== me.id)) throw notFound('Document not found');
    const r = db
      .prepare(
        `SELECT role, status, created_at, resolved_at FROM access_requests WHERE doc_id = ? AND user_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(id, me.id) as { role: ShareRole; status: AccessRequest['status']; created_at: string; resolved_at: string | null } | undefined;
    return { request: r ? { role: r.role, status: r.status, createdAt: r.created_at, resolvedAt: r.resolved_at } : null };
  });

  app.get('/docs/:id/access-requests', async (req): Promise<AccessRequest[]> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    requireCanShare(db, id, me.id);
    return pendingRequests(db, id);
  });

  app.patch('/docs/:id/access-requests/:rid', async (req): Promise<AccessRequest[]> => {
    const me = requireUser(db, req);
    const { id, rid } = req.params as { id: string; rid: string };
    const doc = requireCanShare(db, id, me.id);
    const input = parse(resolveRequestSchema, req.body ?? {});
    const r = db.prepare('SELECT id, user_id, role, status FROM access_requests WHERE id = ? AND doc_id = ?').get(rid, id) as
      | { id: string; user_id: string; role: ShareRole; status: string }
      | undefined;
    if (!r) throw notFound('Request not found');
    if (r.status !== 'pending') throw new HttpError(409, 'This request was already resolved');

    if (input.approve) {
      const role = input.role ?? r.role;
      assertCanGrant(doc.role, role);
      const requester = db.prepare('SELECT suspended_at FROM users WHERE id = ?').get(r.user_id) as { suspended_at: string | null } | undefined;
      if (!requester || requester.suspended_at) throw badRequest('That account is no longer active');
      tx(db, () => {
        const cur = getDocAccess(db, id, r.user_id);
        // Never downgrade an existing higher direct grant by approving a lower request.
        const curDirect = db.prepare('SELECT role, expires_at FROM doc_permissions WHERE doc_id = ? AND user_id = ?').get(id, r.user_id) as
          | { role: Role; expires_at: string | null }
          | undefined;
        const keep = curDirect && !isExpired(curDirect.expires_at) && roleRank[curDirect.role] > roleRank[role];
        if (!keep && cur?.role !== 'owner') upsertGrant(db, id, r.user_id, role, me.id, null);
        approvePendingFor(db, id, r.user_id, me.id);
      });
      notify(db, { userId: r.user_id, kind: 'access-resolved', docId: id, actorId: me.id, data: { approved: true, role } });
      audit(db, { actorId: me.id, action: 'access.approve', targetType: 'doc', targetId: id, targetLabel: doc.title, data: { userId: r.user_id, role } });
      ctx.live?.refreshAccess(id);
    } else {
      db.prepare(`UPDATE access_requests SET status = 'denied', resolved_by = ?, resolved_at = ? WHERE id = ?`).run(me.id, nowIso(), rid);
      notify(db, { userId: r.user_id, kind: 'access-resolved', docId: id, actorId: me.id, data: { approved: false, role: r.role } });
      audit(db, { actorId: me.id, action: 'access.deny', targetType: 'doc', targetId: id, targetLabel: doc.title, data: { userId: r.user_id, role: r.role } });
    }
    return pendingRequests(db, id);
  });

  // ------------------------------------------------------------ ownership transfer
  app.post('/docs/:id/transfer', async (req): Promise<DocMeta> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const doc = requireDocRole(db, id, me.id, 'owner');
    const input = parse(transferOwnershipSchema, req.body ?? {});
    if (input.userId === me.id) throw badRequest('You already own this document');
    const target = db
      .prepare(
        `SELECT u.id, u.suspended_at, p.expires_at FROM doc_permissions p JOIN users u ON u.id = p.user_id
         WHERE p.doc_id = ? AND p.user_id = ?`,
      )
      .get(id, input.userId) as { id: string; suspended_at: string | null; expires_at: string | null } | undefined;
    if (!target || target.suspended_at || isExpired(target.expires_at)) {
      throw badRequest('Ownership can only be transferred to an active collaborator on this document');
    }
    tx(db, () => {
      db.prepare('UPDATE documents SET owner_id = ?, folder_id = NULL WHERE id = ?').run(target.id, id);
      db.prepare('DELETE FROM doc_permissions WHERE doc_id = ? AND user_id = ?').run(id, target.id);
      db.prepare(
        `INSERT INTO doc_permissions (doc_id, user_id, role, created_at, expires_at, granted_by) VALUES (?, ?, 'editor', ?, NULL, ?)
         ON CONFLICT (doc_id, user_id) DO UPDATE SET role = 'editor', expires_at = NULL, granted_by = excluded.granted_by`,
      ).run(id, me.id, nowIso(), target.id);
      // Any pending request from the new owner is moot.
      approvePendingFor(db, id, target.id, me.id);
    });
    notify(db, { userId: target.id, kind: 'ownership', docId: id, actorId: me.id, data: {} });
    audit(db, { actorId: me.id, action: 'doc.transfer', targetType: 'doc', targetId: id, targetLabel: doc.title, data: { from: me.id, to: target.id } });
    ctx.live?.refreshAccess(id);
    return getDocMeta(db, id, me.id)!;
  });
};
