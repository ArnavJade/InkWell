/**
 * In-app notifications (written via lib/platform.ts `notify`).
 *  - GET  /notifications?unread=1&limit=50  → AppNotification[] (newest first)
 *  - GET  /notifications/count              → { unread }
 *  - POST /notifications/read               → markNotificationsSchema ({ids} or {all:true}) → { unread }
 */
import { z } from 'zod';
import { markNotificationsSchema, type AppNotification, type NotificationKind } from '@inkwell/shared';
import { nowIso } from '../db/index.ts';
import { requireUser } from '../auth/session.ts';
import { badRequest, parse, type RegisterFn } from '../lib/context.ts';

const listQuery = z.object({
  unread: z.enum(['0', '1', 'true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

interface Row {
  id: string;
  kind: NotificationKind;
  doc_id: string | null;
  doc_title: string | null;
  actor_id: string | null;
  actor_name: string | null;
  actor_avatar: string | null;
  data: string;
  read_at: string | null;
  created_at: string;
}

function parseData(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export const register: RegisterFn = async (app, ctx) => {
  const { db } = ctx;
  const unreadCount = (userId: string) =>
    (db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId) as { n: number }).n;

  app.get('/notifications', async (req): Promise<AppNotification[]> => {
    const me = requireUser(db, req);
    const q = parse(listQuery, req.query);
    const unreadOnly = q.unread === '1' || q.unread === 'true';
    const rows = db
      .prepare(
        `SELECT n.id, n.kind, n.doc_id, d.title AS doc_title, n.actor_id, u.name AS actor_name, u.avatar_url AS actor_avatar,
                n.data, n.read_at, n.created_at
         FROM notifications n
         LEFT JOIN documents d ON d.id = n.doc_id
         LEFT JOIN users u ON u.id = n.actor_id
         WHERE n.user_id = ? ${unreadOnly ? 'AND n.read_at IS NULL' : ''}
         ORDER BY n.created_at DESC, n.rowid DESC
         LIMIT ?`,
      )
      .all(me.id, q.limit) as unknown as Row[];
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      docId: r.doc_id,
      docTitle: r.doc_title,
      actorId: r.actor_id,
      actorName: r.actor_name,
      actorAvatar: r.actor_avatar,
      data: parseData(r.data),
      readAt: r.read_at,
      createdAt: r.created_at,
    }));
  });

  app.get('/notifications/count', async (req): Promise<{ unread: number }> => {
    const me = requireUser(db, req);
    return { unread: unreadCount(me.id) };
  });

  app.post('/notifications/read', async (req): Promise<{ unread: number }> => {
    const me = requireUser(db, req);
    const input = parse(markNotificationsSchema, req.body ?? {});
    const now = nowIso();
    if (input.all) {
      db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now, me.id);
    } else if (input.ids?.length) {
      const stmt = db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL');
      for (const id of input.ids) stmt.run(now, id, me.id);
    } else {
      throw badRequest('Pass ids or all');
    }
    return { unread: unreadCount(me.id) };
  });
};
