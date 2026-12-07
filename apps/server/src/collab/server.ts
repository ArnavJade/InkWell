/**
 * Real-time collaboration: a Hocuspocus v4 core instance attached to Fastify's
 * HTTP server (WebSocket upgrade on /collab), cookie-session auth, SQLite
 * persistence with auto-versioning, and the `ctx.live` API used by other
 * modules to edit documents that may be open.
 */
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import * as Y from 'yjs';
import { WebSocketServer, type WebSocket, type RawData } from 'ws';
import { Hocuspocus, type Connection, type Document, type WebSocketLike } from '@hocuspocus/server';
import { COLLAB_PATH, YMETA_MAP, canEdit, type Role, type User } from '@inkwell/shared';
import { nowIso } from '../db/index.ts';
import type { DB } from '../db/index.ts';
import { tokenFromCookieHeader, userFromToken } from '../auth/session.ts';
import { canDownload, getDocAccess, type DocAccess } from '../lib/permissions.ts';
import type { AppContext, LiveDocs, RegisterFn } from '../lib/context.ts';
import { stateToJSON, textPreview, ydocToJSON } from '../lib/ydoc.ts';
import { linkDocMediaFromJSON } from '../lib/mediaRefs.ts';
import { AUTO_VERSION_INTERVAL_MS, insertVersion, latestVersion } from './versionStore.ts';

export interface CollabContext {
  user: User;
  role: Role;
  /** Session cookie the socket authenticated with: the socket closes once that session ends. */
  token?: string;
  /** Capabilities the client derived its UI from (see accessFingerprint). */
  fingerprint?: string;
}

/**
 * Everything about a user's access that changes the editor UI: role, whether
 * they may share, and whether download/print/copy is allowed. When any of it
 * changes the socket is re-authenticated so the client refetches its meta.
 */
export const accessFingerprint = (a: DocAccess) => `${a.role}|${a.canShare ? 1 : 0}|${canDownload(a) ? 1 : 0}`;

/** Close code sent when a client's access changed; the provider reconnects and re-authenticates. */
export const ACCESS_CHANGED_CLOSE_CODE = 4000;
const MAX_PAYLOAD = 16 * 1024 * 1024;
const PING_INTERVAL_MS = 25_000;

/** An error Hocuspocus turns into a permission-denied message without logging it. */
const denied = (reason: string) => Object.assign(new Error(''), { reason });

function headersFrom(req: IncomingMessage): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    try {
      h.set(k, Array.isArray(v) ? v.join(', ') : v);
    } catch {
      /* skip headers undici refuses */
    }
  }
  return h;
}

function isAllowedOrigin(origin: string | undefined, host: string | undefined, webOrigin: string): boolean {
  if (!origin) return true; // non-browser clients; the session cookie is still required
  return origin === webOrigin || origin === `http://${host}` || origin === `https://${host}`;
}

function rejectUpgrade(socket: Duplex, status: number, text: string) {
  try {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } finally {
    socket.destroy();
  }
}

function loadState(db: DB, docId: string): { state: Uint8Array | null; title: string } | null {
  const row = db.prepare('SELECT ydoc_state, title FROM documents WHERE id = ?').get(docId) as
    | { ydoc_state: Uint8Array | null; title: string }
    | undefined;
  return row ? { state: row.ydoc_state, title: row.title } : null;
}

/** Persist a document (state, preview, title from meta) and cut an auto version when due. */
export function persistDocument(db: DB, docId: string, doc: Y.Doc, lastEditorId: string | null) {
  const state = Y.encodeStateAsUpdate(doc);
  const metaTitle = doc.getMap(YMETA_MAP).get('title');
  const now = nowIso();
  const row = db.prepare('SELECT title FROM documents WHERE id = ?').get(docId) as { title: string } | undefined;
  if (!row) return; // deleted meanwhile
  const title = typeof metaTitle === 'string' && metaTitle.trim() ? metaTitle.trim().slice(0, 200) : row.title;
  db.prepare('UPDATE documents SET ydoc_state = ?, text_preview = ?, title = ?, updated_at = ? WHERE id = ?').run(
    state,
    textPreview(doc),
    title,
    now,
    docId,
  );
  linkDocMediaFromJSON(db, docId, ydocToJSON(doc), lastEditorId); // storage: track media referenced by this doc (never unlinks)
  maybeAutoVersion(db, docId, doc, state, lastEditorId);
}

function maybeAutoVersion(db: DB, docId: string, doc: Y.Doc, state: Uint8Array, authorId: string | null) {
  const last = latestVersion(db, docId);
  if (last && Date.now() - new Date(last.createdAt).getTime() < AUTO_VERSION_INTERVAL_MS) return;
  const current = JSON.stringify(ydocToJSON(doc));
  if (last && JSON.stringify(stateToJSON(last.state)) === current) return;
  if (!last && current === JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] })) return;
  const author = authorId && db.prepare('SELECT 1 FROM users WHERE id = ?').get(authorId) ? authorId : null;
  insertVersion(db, docId, state, { auto: true, authorId: author });
}

export const register: RegisterFn = async (app, ctx: AppContext) => {
  const { db, config } = ctx;
  const lastEditor = new Map<string, string>();

  const hocuspocus = new Hocuspocus<CollabContext>({
    name: 'inkwell',
    quiet: true,
    debounce: 2000,
    maxDebounce: 10_000,

    async onAuthenticate({ requestHeaders, documentName, connectionConfig }) {
      const token = tokenFromCookieHeader(requestHeaders.get('cookie'));
      const user = userFromToken(db, token);
      if (!user || !token) throw denied('unauthorized');
      const access = getDocAccess(db, documentName, user.id);
      if (!access) throw denied('forbidden');
      if (!canEdit(access.role)) connectionConfig.readOnly = true;
      return { user, role: access.role, token, fingerprint: accessFingerprint(access) } satisfies CollabContext;
    },

    async onLoadDocument({ document, documentName }) {
      const row = loadState(db, documentName);
      if (!row) throw denied('not-found');
      if (row.state && row.state.length) Y.applyUpdate(document, row.state);
      // DB title is authoritative while the doc is unloaded (REST renames).
      const meta = document.getMap(YMETA_MAP);
      if (meta.get('title') !== row.title) meta.set('title', row.title);
      return document;
    },

    async onChange({ documentName, context }) {
      const uid = (context as Partial<CollabContext> | undefined)?.user?.id;
      if (uid) lastEditor.set(documentName, uid);
    },

    async onStoreDocument({ document, documentName }) {
      try {
        persistDocument(db, documentName, document, lastEditor.get(documentName) ?? null);
      } catch (e) {
        if (!(e instanceof Error && /not open|closed/i.test(e.message))) throw e;
      }
    },

    async afterUnloadDocument({ documentName }) {
      lastEditor.delete(documentName);
    },

    /** Awareness is client-authored: re-stamp identity from the authenticated session. */
    async beforeHandleAwareness({ context, states }) {
      const c = context as CollabContext | undefined;
      if (!c?.user) return;
      for (const state of states.values()) {
        const u = state.user as Record<string, unknown> | undefined;
        if (!u || typeof u !== 'object') continue;
        state.user = {
          ...u,
          id: c.user.id,
          name: c.user.name,
          avatarUrl: c.user.avatarUrl,
          color: typeof u.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(u.color) ? u.color : c.user.color,
        };
      }
    },
  });

  // ---------------------------------------------------------------- WebSocket transport (ws, noServer)
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  const alive = new WeakMap<WebSocket, boolean>();

  app.server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== COLLAB_PATH && path !== `${COLLAB_PATH}/`) {
      // Not ours. If nobody else handles upgrades, don't leave the socket hanging.
      if (app.server.listenerCount('upgrade') <= 1) socket.destroy();
      return;
    }
    if (!isAllowedOrigin(req.headers.origin, req.headers.host, config.webOrigin)) {
      return rejectUpgrade(socket, 403, 'Forbidden');
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? COLLAB_PATH}`, {
        headers: headersFrom(req),
      });
      const client = hocuspocus.handleConnection(ws as unknown as WebSocketLike, request);
      alive.set(ws, true);
      ws.on('message', (data: RawData) => {
        const buf = Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : data;
        client.handleMessage(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
      });
      ws.on('pong', () => {
        alive.set(ws, true);
        client.touch();
      });
      ws.on('close', (code: number, reason: Buffer) => client.handleClose({ code, reason: reason.toString() }));
      ws.on('error', (err) => app.log.warn({ err }, 'collab websocket error'));
    });
  });

  // Protocol-level keep-alive so proxies don't drop idle sockets and dead peers get reaped.
  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      try {
        ws.ping();
      } catch {
        /* ignore */
      }
    }
    // Sign-in lifetime also applies to editors left open: drop sockets whose session ended.
    hocuspocus.documents.forEach((doc) => live.refreshAccess(doc.name));
  }, PING_INTERVAL_MS);
  pinger.unref();

  // ---------------------------------------------------------------- live document API
  const live: LiveDocs = {
    async getState(docId) {
      const doc = hocuspocus.documents.get(docId);
      if (doc && !doc.isLoading) return Y.encodeStateAsUpdate(doc);
      return loadState(db, docId)?.state ?? null;
    },

    async transact(docId, fn) {
      if (!loadState(db, docId)) throw new Error(`Document ${docId} not found`);
      const conn = await hocuspocus.openDirectConnection(docId, {} as CollabContext);
      try {
        await conn.transact((doc: Document) => fn(doc));
      } finally {
        // Persists immediately; unloads only if nobody else is connected.
        await conn.disconnect();
      }
    },

    async setTitle(docId, title) {
      const doc = hocuspocus.documents.get(docId);
      if (!doc) return; // not loaded: documents.title is authoritative and is applied on next load
      if (doc.getMap(YMETA_MAP).get('title') === title) return;
      await live.transact(docId, (d) => d.getMap(YMETA_MAP).set('title', title));
    },

    refreshUser(userId) {
      hocuspocus.documents.forEach((doc) => {
        const affected = (doc.getConnections() as Connection<CollabContext>[]).some((c) => c.context?.user?.id === userId);
        if (affected) live.refreshAccess(doc.name);
      });
    },

    stats() {
      let connections = 0;
      hocuspocus.documents.forEach((doc) => {
        connections += doc.getConnectionsCount();
      });
      return { documents: hocuspocus.documents.size, connections };
    },

    refreshAccess(docId) {
      const doc = hocuspocus.documents.get(docId);
      if (!doc) return;
      for (const connection of doc.getConnections() as Connection<CollabContext>[]) {
        const { user, token } = connection.context ?? {};
        // Suspended users (or deleted ones) lose every connection.
        const row = user ? (db.prepare('SELECT suspended_at FROM users WHERE id = ?').get(user.id) as { suspended_at: string | null } | undefined) : undefined;
        // So does a socket whose session expired or was signed out; its reconnect is refused.
        const sessionOk = !token || !!userFromToken(db, token);
        const access = user && row && !row.suspended_at && sessionOk ? getDocAccess(db, docId, user.id) : null;
        if (access && access.role === connection.context.role && accessFingerprint(access) === (connection.context.fingerprint ?? accessFingerprint(access))) continue;
        // Role changed or revoked: drop the socket; the provider reconnects and
        // re-authenticates (getting a new read-only scope or a permission-denied).
        try {
          connection.webSocket.close(ACCESS_CHANGED_CLOSE_CODE, access ? 'access-changed' : 'access-revoked');
        } catch {
          connection.close({ code: ACCESS_CHANGED_CLOSE_CODE, reason: 'access-changed' });
        }
      }
    },
  };

  ctx.hocuspocus = hocuspocus;
  ctx.live = live;

  // preClose runs before onClose hooks (where the DB is closed): flush pending stores first.
  app.addHook('preClose', async () => {
    clearInterval(pinger);
    const pending: Promise<unknown>[] = [];
    hocuspocus.documents.forEach((doc) => {
      const id = `onStoreDocument-${doc.name}`;
      if (!doc.isLoading && hocuspocus.debouncer.isDebounced(id)) pending.push(Promise.resolve(hocuspocus.debouncer.executeNow(id)));
    });
    await Promise.allSettled(pending);
    for (const ws of wss.clients) ws.terminate();
    hocuspocus.closeConnections();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  });
};
