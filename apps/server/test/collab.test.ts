import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { YDOC_FIELD, YMETA_MAP } from '@inkwell/shared';
import { setup } from './helpers.ts';
import { jsonToText, stateToJSON, ydocToJSON } from '../src/lib/ydoc.ts';

const waitFor = async (fn: () => boolean | Promise<boolean>, timeout = 8000, label = 'condition') => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${label}`);
};

/** `ws` WebSocket that sends the session cookie (and optional Origin) on the upgrade. */
const wsWith = (headers: Record<string, string>) =>
  class extends WebSocket {
    constructor(url: string) {
      super(url, { headers });
    }
  };

interface Client {
  provider: HocuspocusProvider;
  doc: Y.Doc;
  events: { authFailed?: string; scope?: string };
  destroy(): void;
}

describe('collab websocket', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  let url: string;
  let port: number;
  let alice: Awaited<ReturnType<typeof t.register>>;
  let bob: Awaited<ReturnType<typeof t.register>>;
  let vic: Awaited<ReturnType<typeof t.register>>;
  let docId: string;
  const clients: Client[] = [];

  const connect = (cookie: string | null, name = docId, extra: Record<string, string> = {}): Client => {
    const doc = new Y.Doc();
    const events: Client['events'] = {};
    const websocketProvider = new HocuspocusProviderWebsocket({
      url,
      WebSocketPolyfill: wsWith({ ...(cookie ? { cookie } : {}), ...extra }),
      maxAttempts: 1,
      delay: 100,
      minDelay: 100,
    });
    const provider = new HocuspocusProvider({
      websocketProvider,
      name,
      document: doc,
      token: 'cookie',
      onAuthenticationFailed: ({ reason }) => (events.authFailed = reason),
      onAuthenticated: ({ scope }) => (events.scope = scope),
    });
    provider.attach();
    const c = {
      provider,
      doc,
      events,
      destroy() {
        provider.destroy();
        websocketProvider.destroy();
      },
    };
    clients.push(c);
    return c;
  };

  beforeAll(async () => {
    t = await setup();
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    port = (t.app.server.address() as AddressInfo).port;
    url = `ws://127.0.0.1:${port}/collab`;
    alice = await t.register('alice');
    bob = await t.register('bob');
    vic = await t.register('vic');
    const res = await t.app.inject({ method: 'POST', url: '/api/docs', headers: alice.headers, payload: { title: 'Live', html: '<p>Start</p>' } });
    docId = res.json().id;
    await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/sharing`, headers: alice.headers, payload: { email: bob.email, role: 'editor' } });
    await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/sharing`, headers: alice.headers, payload: { email: vic.email, role: 'viewer' } });
  });

  afterAll(async () => {
    for (const c of clients) c.destroy();
    await t.close();
  });

  it('rejects unauthenticated and unauthorized connections', async () => {
    const anon = connect(null);
    await waitFor(() => !!anon.events.authFailed, 5000, 'anon auth failure');
    expect(anon.events.authFailed).toBe('unauthorized');
    anon.destroy();

    const stranger = await t.register('stranger');
    const s = connect(stranger.cookie);
    await waitFor(() => !!s.events.authFailed, 5000, 'stranger auth failure');
    expect(s.events.authFailed).toBe('forbidden');
    s.destroy();
  });

  it('rejects upgrades from foreign origins', async () => {
    const ws = new WebSocket(url, { headers: { cookie: alice.cookie, origin: 'https://evil.example' } });
    const outcome = await new Promise<string>((resolve) => {
      ws.on('open', () => resolve('open'));
      ws.on('unexpected-response', (_req, res) => resolve(String(res.statusCode)));
      ws.on('error', () => resolve('error'));
    });
    expect(outcome).toBe('403');
    ws.terminate();
  });

  it('syncs edits between two editors and persists them', async () => {
    const a = connect(alice.cookie);
    const b = connect(bob.cookie);
    await waitFor(() => a.provider.synced && b.provider.synced, 8000, 'initial sync');
    expect(a.events.scope).toBe('read-write');
    expect(jsonToText(ydocToJSON(a.doc)).trim()).toBe('Start');
    expect(a.doc.getMap(YMETA_MAP).get('title')).toBe('Live');

    const para = a.doc.getXmlFragment(YDOC_FIELD).get(0) as Y.XmlElement;
    (para.get(0) as Y.XmlText).insert(5, ' here');
    await waitFor(() => jsonToText(ydocToJSON(b.doc)).trim() === 'Start here', 5000, 'propagation');

    // title edits through the Y meta map are synced to documents.title on store
    b.doc.getMap(YMETA_MAP).set('title', 'Renamed live');

    // disconnecting the last client flushes the store immediately
    a.destroy();
    b.destroy();
    await waitFor(() => {
      const row = t.ctx.db.prepare('SELECT ydoc_state, title, text_preview FROM documents WHERE id = ?').get(docId) as {
        ydoc_state: Uint8Array;
        title: string;
        text_preview: string;
      };
      return jsonToText(stateToJSON(row.ydoc_state)).trim() === 'Start here' && row.title === 'Renamed live' && row.text_preview === 'Start here';
    }, 8000, 'persistence');
    // an automatic version was cut for the first store
    const versions = t.ctx.db.prepare('SELECT auto FROM doc_versions WHERE doc_id = ?').all(docId) as { auto: number }[];
    expect(versions.some((v) => v.auto === 1)).toBe(true);
  });

  it('viewer is read-only: its edits are not applied', async () => {
    const v = connect(vic.cookie);
    const a = connect(alice.cookie);
    await waitFor(() => v.provider.synced && a.provider.synced, 8000, 'sync');
    expect(v.events.scope).toBe('readonly');
    const para = v.doc.getXmlFragment(YDOC_FIELD).get(0) as Y.XmlElement;
    (para.get(0) as Y.XmlText).insert(0, 'HACK ');
    // give the server time to (not) apply it, then prove the channel works with an editor change
    await new Promise((r) => setTimeout(r, 300));
    a.doc.getMap(YMETA_MAP).set('probe', 1);
    await waitFor(() => v.doc.getMap(YMETA_MAP).get('probe') === 1, 5000, 'probe');
    expect(jsonToText(ydocToJSON(a.doc))).not.toContain('HACK');
    const live = Y.encodeStateAsUpdate(t.ctx.hocuspocus!.documents.get(docId)!);
    expect(jsonToText(stateToJSON(live))).not.toContain('HACK');
    v.destroy();
    a.destroy();
  });

  it('ctx.live.transact reaches connected clients; restore propagates live', async () => {
    const a = connect(alice.cookie);
    await waitFor(() => a.provider.synced, 8000, 'sync');
    const snap = await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/versions`, headers: alice.headers, payload: { name: 'v1' } });
    expect(snap.statusCode).toBe(201);
    const para = a.doc.getXmlFragment(YDOC_FIELD).get(0) as Y.XmlElement;
    (para.get(0) as Y.XmlText).insert(0, 'Changed: ');
    await waitFor(async () => jsonToText(stateToJSON(await t.ctx.live!.getState(docId))).startsWith('Changed'), 5000, 'server got edit');

    const restore = await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/versions/${snap.json().id}/restore`, headers: alice.headers });
    expect(restore.statusCode).toBe(200);
    await waitFor(() => jsonToText(ydocToJSON(a.doc)).trim() === 'Start here', 5000, 'restore propagated');
    expect(a.doc.getMap(YMETA_MAP).get('versionRev')).toBeTypeOf('number');

    await t.ctx.live!.setTitle(docId, 'From REST');
    await waitFor(() => a.doc.getMap(YMETA_MAP).get('title') === 'From REST', 5000, 'title');
    a.destroy();
  });

  it('refreshAccess disconnects users whose access was revoked', async () => {
    const b = connect(bob.cookie);
    await waitFor(() => b.provider.synced, 8000, 'sync');
    const r = await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/sharing/${bob.user.id}`, headers: alice.headers, payload: { role: null } });
    expect(r.statusCode).toBe(200);
    // sharing route calls ctx.live.refreshAccess; make sure even if it didn't we test the API
    t.ctx.live!.refreshAccess(docId);
    // the provider reconnects automatically and is then denied
    await waitFor(() => b.events.authFailed === 'forbidden', 8000, 're-auth denied');
    expect((t.ctx.hocuspocus!.documents.get(docId)?.getConnectionsCount() ?? 0)).toBe(0);
    b.destroy();
  });

  it('an open editor is disconnected when its session ends (sign-out or expiry)', async () => {
    const login = async () => {
      const r = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: alice.email, password: 'password123' } });
      return String(r.headers['set-cookie']).split(';')[0]!;
    };

    // Sign-out in another tab drops that session's socket at once; the reconnect is refused.
    const keep = connect(alice.cookie);
    const tabCookie = await login();
    const tab = connect(tabCookie);
    await waitFor(() => keep.provider.synced && tab.provider.synced, 8000, 'sync');
    const out = await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: tabCookie } });
    expect(out.statusCode).toBe(204);
    await waitFor(() => tab.events.authFailed === 'unauthorized', 8000, 'signed-out socket refused');
    expect(keep.events.authFailed).toBeUndefined(); // alice's other session is untouched
    tab.destroy();

    // Expiry: the periodic check (refreshAccess) closes a socket whose session ran out.
    const lateCookie = await login();
    const late = connect(lateCookie);
    await waitFor(() => late.provider.synced, 8000, 'sync');
    const hash = crypto.createHash('sha256').update(decodeURIComponent(lateCookie.split('=')[1]!)).digest('hex');
    t.ctx.db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id_hash = ?").run(hash);
    t.ctx.live!.refreshAccess(docId);
    await waitFor(() => late.events.authFailed === 'unauthorized', 8000, 'expired socket refused');
    expect(keep.events.authFailed).toBeUndefined();
    late.destroy();
    keep.destroy();
  });
});
