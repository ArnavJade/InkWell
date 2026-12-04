/**
 * Comment threads REST API (see docs/API.md). Thread/comment bodies live in
 * SQL; the text anchor is a `comment` mark inside the Y.Doc. Every mutation
 * bumps meta.commentsRev through ctx.live so connected clients refetch.
 */
import { nanoid } from 'nanoid';
import type * as Y from 'yjs';
import {
  YMETA_MAP,
  canEdit,
  createThreadSchema,
  editCommentSchema,
  replySchema,
  updateThreadSchema,
  type CommentMsg,
  type CommentThread,
} from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { nowIso, tx } from '../db/index.ts';
import { requireUser } from '../auth/session.ts';
import { HttpError, forbidden, notFound, parse, type AppContext, type RegisterFn } from '../lib/context.ts';
import { getDocAccess, requireDocRole } from '../lib/permissions.ts';
import { notify } from '../lib/platform.ts';
import { applyCommentAnchor, removeCommentMarks, setCommentMarksResolved } from './commentMarks.ts';

// ---------------------------------------------------------------- mentions & notifications

/**
 * Mentions are encoded in comment bodies as `@{userId}` tokens (the web
 * composer inserts them; the UI renders them as "@Name").
 */
const MENTION_RE = /@\{([A-Za-z0-9_-]{1,64})\}/g;

/** Unique user ids mentioned in a comment body, in order of appearance. */
export function parseMentions(body: string): string[] {
  const ids = new Set<string>();
  for (const m of body.matchAll(MENTION_RE)) ids.add(m[1]!);
  return [...ids];
}

/** Body with `@{userId}` tokens replaced by `@Name` (for notification excerpts). */
function plainBody(db: DB, body: string): string {
  const names = new Map<string, string>();
  for (const id of parseMentions(body)) {
    const u = db.prepare('SELECT name FROM users WHERE id = ?').get(id) as { name: string } | undefined;
    if (u) names.set(id, u.name);
  }
  return body.replace(MENTION_RE, (tok, id: string) => (names.has(id) ? `@${names.get(id)}` : tok));
}

const excerpt = (s: string, max = 200) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * After a new thread or reply: `mention` for every mentioned user who can
 * open the doc, and `comment-reply` for earlier thread participants (thread
 * creator + previous comment authors). The author is never notified, and a
 * user who is mentioned only gets the `mention` notification.
 */
function notifyCommentActivity(
  db: DB,
  e: {
    docId: string;
    threadId: string;
    commentId: string;
    authorId: string;
    body: string;
    quote: string;
    isReply: boolean;
    /** restrict mention notices to these user ids (comment edits) */
    only?: Set<string>;
  },
) {
  const data = { threadId: e.threadId, commentId: e.commentId, excerpt: excerpt(plainBody(db, e.body)), quote: excerpt(e.quote, 120) };
  const notified = new Set<string>([e.authorId]);
  // Only notify active people who can actually open the document.
  const reachable = (userId: string) => {
    const u = db.prepare('SELECT suspended_at FROM users WHERE id = ?').get(userId) as { suspended_at: string | null } | undefined;
    return !!u && !u.suspended_at && !!getDocAccess(db, e.docId, userId);
  };
  for (const userId of parseMentions(e.body)) {
    if (notified.has(userId) || (e.only && !e.only.has(userId))) continue;
    if (!reachable(userId)) continue;
    notified.add(userId);
    notify(db, { userId, kind: 'mention', docId: e.docId, actorId: e.authorId, data });
  }
  if (!e.isReply) return;
  const participants = db
    .prepare(
      `SELECT created_by AS uid FROM comment_threads WHERE id = ? AND created_by IS NOT NULL
       UNION SELECT author_id AS uid FROM comments WHERE thread_id = ? AND id <> ? AND author_id IS NOT NULL`,
    )
    .all(e.threadId, e.threadId, e.commentId) as unknown as { uid: string }[];
  for (const { uid } of participants) {
    if (notified.has(uid)) continue;
    if (!reachable(uid)) continue;
    notified.add(uid);
    notify(db, { userId: uid, kind: 'comment-reply', docId: e.docId, actorId: e.authorId, data });
  }
}

interface ThreadRow {
  id: string;
  doc_id: string;
  quote: string;
  resolved: number;
  created_by: string | null;
  created_at: string;
}
interface CommentRow {
  id: string;
  thread_id: string;
  author_id: string | null;
  author_name: string | null;
  author_avatar: string | null;
  body: string;
  created_at: string;
  updated_at: string;
}

const COMMENT_SELECT = `SELECT c.id, c.thread_id, c.author_id, u.name AS author_name, u.avatar_url AS author_avatar,
  c.body, c.created_at, c.updated_at FROM comments c LEFT JOIN users u ON u.id = c.author_id`;

const toMsg = (r: CommentRow): CommentMsg => ({
  id: r.id,
  threadId: r.thread_id,
  authorId: r.author_id ?? '',
  authorName: r.author_name ?? 'Deleted user',
  authorAvatar: r.author_avatar,
  body: r.body,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toThread = (t: ThreadRow, comments: CommentMsg[]): CommentThread => ({
  id: t.id,
  docId: t.doc_id,
  quote: t.quote,
  resolved: !!t.resolved,
  createdAt: t.created_at,
  comments,
});

/** Fill `mentions` ({id,name}) for every `@{userId}` token, in one query. */
function withMentions(db: DB, msgs: CommentMsg[]): CommentMsg[] {
  const ids = new Set<string>();
  for (const m of msgs) for (const id of parseMentions(m.body)) ids.add(id);
  if (!ids.size) return msgs;
  const list = [...ids];
  const rows = db.prepare(`SELECT id, name FROM users WHERE id IN (${list.map(() => '?').join(',')})`).all(...list) as unknown as {
    id: string;
    name: string;
  }[];
  const names = new Map(rows.map((r) => [r.id, r.name]));
  return msgs.map((m) => {
    const mentions = parseMentions(m.body)
      .filter((id) => names.has(id))
      .map((id) => ({ id, name: names.get(id)! }));
    return mentions.length ? { ...m, mentions } : m;
  });
}

export function listThreads(db: DB, docId: string): CommentThread[] {
  const threads = db.prepare('SELECT * FROM comment_threads WHERE doc_id = ? ORDER BY created_at ASC').all(docId) as unknown as ThreadRow[];
  const comments = db
    .prepare(`${COMMENT_SELECT} JOIN comment_threads t ON t.id = c.thread_id WHERE t.doc_id = ? ORDER BY c.created_at ASC, c.rowid ASC`)
    .all(docId) as unknown as CommentRow[];
  const byThread = new Map<string, CommentMsg[]>();
  for (const c of withMentions(db, comments.map(toMsg))) {
    const list = byThread.get(c.threadId) ?? [];
    list.push(c);
    byThread.set(c.threadId, list);
  }
  return threads.map((t) => toThread(t, byThread.get(t.id) ?? []));
}

function getThreadRow(db: DB, docId: string, threadId: string): ThreadRow {
  const t = db.prepare('SELECT * FROM comment_threads WHERE id = ? AND doc_id = ?').get(threadId, docId) as ThreadRow | undefined;
  if (!t) throw notFound('Comment thread not found');
  return t;
}

function getThread(db: DB, docId: string, threadId: string): CommentThread {
  const t = getThreadRow(db, docId, threadId);
  const comments = db
    .prepare(`${COMMENT_SELECT} WHERE c.thread_id = ? ORDER BY c.created_at ASC, c.rowid ASC`)
    .all(threadId) as unknown as CommentRow[];
  return toThread(t, withMentions(db, comments.map(toMsg)));
}

/** Run a Y change (optional) and bump commentsRev so clients refetch. */
async function broadcast(ctx: AppContext, docId: string, fn?: (doc: Y.Doc) => void) {
  if (!ctx.live) return;
  try {
    await ctx.live.transact(docId, (doc) => {
      doc.transact(() => {
        fn?.(doc);
        doc.getMap(YMETA_MAP).set('commentsRev', Date.now());
      }, 'comments');
    });
  } catch (err) {
    // The SQL change is already committed; a failed broadcast only delays sync.
    console.error('[comments] live broadcast failed', err);
  }
}

type DocParams = { id: string };
type ThreadParams = { id: string; threadId: string };
type CommentParams = { id: string; threadId: string; commentId: string };

export const register: RegisterFn = async (app, ctx) => {
  const { db } = ctx;

  app.get<{ Params: DocParams }>('/docs/:id/comments', async (req): Promise<CommentThread[]> => {
    const user = requireUser(db, req);
    requireDocRole(db, req.params.id, user.id, 'viewer');
    return listThreads(db, req.params.id);
  });

  app.post<{ Params: DocParams }>('/docs/:id/comments', async (req, reply) => {
    const user = requireUser(db, req);
    const docId = req.params.id;
    requireDocRole(db, docId, user.id, 'commenter');
    const input = parse(createThreadSchema, req.body);
    if (db.prepare('SELECT 1 FROM comment_threads WHERE id = ?').get(input.id)) throw new HttpError(409, 'Thread id already exists');
    const now = nowIso();
    const commentId = nanoid();
    tx(db, () => {
      db.prepare('INSERT INTO comment_threads (id, doc_id, quote, resolved, created_by, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)').run(
        input.id,
        docId,
        input.quote,
        user.id,
        now,
        now,
      );
      db.prepare('INSERT INTO comments (id, thread_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        commentId,
        input.id,
        user.id,
        input.body,
        now,
        now,
      );
    });
    // Read-only callers (commenters) can't write the mark themselves. Editors
    // apply it locally; if they also send an anchor, re-applying is idempotent
    // (same attribute key/value).
    const anchor = input.anchor;
    await broadcast(ctx, docId, anchor ? (doc) => void applyCommentAnchor(doc, input.id, anchor) : undefined);
    notifyCommentActivity(db, { docId, threadId: input.id, commentId, authorId: user.id, body: input.body, quote: input.quote, isReply: false });
    return reply.code(201).send(getThread(db, docId, input.id));
  });

  app.post<{ Params: ThreadParams }>('/docs/:id/comments/:threadId/replies', async (req, reply) => {
    const user = requireUser(db, req);
    const { id: docId, threadId } = req.params;
    requireDocRole(db, docId, user.id, 'commenter');
    const threadRow = getThreadRow(db, docId, threadId);
    const input = parse(replySchema, req.body);
    const now = nowIso();
    const commentId = nanoid();
    tx(db, () => {
      db.prepare('INSERT INTO comments (id, thread_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        commentId,
        threadId,
        user.id,
        input.body,
        now,
        now,
      );
      // Replying to a resolved thread re-opens it (Google Docs behaviour).
      db.prepare('UPDATE comment_threads SET resolved = 0, updated_at = ? WHERE id = ?').run(now, threadId);
    });
    await broadcast(ctx, docId, (doc) => void setCommentMarksResolved(doc, threadId, false));
    notifyCommentActivity(db, { docId, threadId, commentId, authorId: user.id, body: input.body, quote: threadRow.quote, isReply: true });
    return reply.code(201).send(getThread(db, docId, threadId));
  });

  app.patch<{ Params: ThreadParams }>('/docs/:id/comments/:threadId', async (req): Promise<CommentThread> => {
    const user = requireUser(db, req);
    const { id: docId, threadId } = req.params;
    const access = requireDocRole(db, docId, user.id, 'commenter');
    const thread = getThreadRow(db, docId, threadId);
    if (!canEdit(access.role) && thread.created_by !== user.id) throw forbidden('Only editors or the thread author can resolve');
    const input = parse(updateThreadSchema, req.body);
    db.prepare('UPDATE comment_threads SET resolved = ?, updated_at = ? WHERE id = ?').run(input.resolved ? 1 : 0, nowIso(), threadId);
    await broadcast(ctx, docId, (doc) => void setCommentMarksResolved(doc, threadId, input.resolved));
    return getThread(db, docId, threadId);
  });

  app.patch<{ Params: CommentParams }>('/docs/:id/comments/:threadId/:commentId', async (req): Promise<CommentThread> => {
    const user = requireUser(db, req);
    const { id: docId, threadId, commentId } = req.params;
    requireDocRole(db, docId, user.id, 'commenter');
    getThreadRow(db, docId, threadId);
    const c = db.prepare('SELECT author_id, body FROM comments WHERE id = ? AND thread_id = ?').get(commentId, threadId) as
      | { author_id: string | null; body: string }
      | undefined;
    if (!c) throw notFound('Comment not found');
    if (c.author_id !== user.id) throw forbidden('You can only edit your own comments');
    const input = parse(editCommentSchema, req.body);
    db.prepare('UPDATE comments SET body = ?, updated_at = ? WHERE id = ?').run(input.body, nowIso(), commentId);
    await broadcast(ctx, docId);
    // Only people newly mentioned by the edit are notified (no reply notices).
    const before = new Set(parseMentions(c.body));
    const added = parseMentions(input.body).filter((id) => !before.has(id));
    if (added.length) {
      const quote = (db.prepare('SELECT quote FROM comment_threads WHERE id = ?').get(threadId) as { quote: string }).quote;
      notifyCommentActivity(db, {
        docId,
        threadId,
        commentId,
        authorId: user.id,
        body: input.body,
        quote,
        isReply: false,
        only: new Set(added),
      });
    }
    return getThread(db, docId, threadId);
  });

  app.delete<{ Params: ThreadParams }>('/docs/:id/comments/:threadId', async (req, reply) => {
    const user = requireUser(db, req);
    const { id: docId, threadId } = req.params;
    const access = requireDocRole(db, docId, user.id, 'commenter');
    const thread = getThreadRow(db, docId, threadId);
    if (access.role !== 'owner' && thread.created_by !== user.id) throw forbidden('Only the document owner or thread author can delete a thread');
    db.prepare('DELETE FROM comment_threads WHERE id = ?').run(threadId);
    await broadcast(ctx, docId, (doc) => void removeCommentMarks(doc, threadId));
    return reply.code(204).send();
  });

  app.delete<{ Params: CommentParams }>('/docs/:id/comments/:threadId/:commentId', async (req, reply) => {
    const user = requireUser(db, req);
    const { id: docId, threadId, commentId } = req.params;
    const access = requireDocRole(db, docId, user.id, 'commenter');
    getThreadRow(db, docId, threadId);
    const c = db.prepare('SELECT author_id FROM comments WHERE id = ? AND thread_id = ?').get(commentId, threadId) as
      | { author_id: string | null }
      | undefined;
    if (!c) throw notFound('Comment not found');
    if (c.author_id !== user.id && access.role !== 'owner') throw forbidden('You can only delete your own comments');
    db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
    // Deleting the last (or first) message removes the whole thread.
    const remaining = (db.prepare('SELECT COUNT(*) AS n FROM comments WHERE thread_id = ?').get(threadId) as { n: number }).n;
    if (remaining === 0) {
      db.prepare('DELETE FROM comment_threads WHERE id = ?').run(threadId);
      await broadcast(ctx, docId, (doc) => void removeCommentMarks(doc, threadId));
    } else {
      await broadcast(ctx, docId);
    }
    return reply.code(204).send();
  });
};
