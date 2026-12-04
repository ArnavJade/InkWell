import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { YDOC_FIELD, type AccessRequest, type AppNotification, type DocAccessResponse, type DocMeta, type SharingInfo } from '@inkwell/shared';
import { setup } from './helpers.ts';
import { jsonToText, ydocToJSON } from '../src/lib/ydoc.ts';
import { saveSettings } from '../src/lib/platform.ts';
import { sweepExpiredGrants } from '../src/routes/access.ts';

const waitFor = async (fn: () => boolean | Promise<boolean>, timeout = 8000, label = 'condition') => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${label}`);
};

const wsWith = (headers: Record<string, string>) =>
  class extends WebSocket {
    constructor(url: string) {
      super(url, { headers });
    }
  };

interface Client {
  provider: HocuspocusProvider;
  doc: Y.Doc;
  events: { authFailed?: string; scope?: string; authCount: number };
  destroy(): void;
}

type T = Awaited<ReturnType<typeof setup>>;
type U = Awaited<ReturnType<T['register']>>;

let t: T;
let url: string;
let alice: U, bob: U, carol: U, dave: U, stranger: U;
const clients: Client[] = [];

const connect = (cookie: string, name: string): Client => {
  const doc = new Y.Doc();
  const events: Client['events'] = { authCount: 0 };
  const websocketProvider = new HocuspocusProviderWebsocket({ url, WebSocketPolyfill: wsWith({ cookie }), maxAttempts: 3, delay: 100, minDelay: 100 });
  const provider = new HocuspocusProvider({
    websocketProvider,
    name,
    document: doc,
    token: 'cookie',
    onAuthenticationFailed: ({ reason }) => (events.authFailed = reason),
    onAuthenticated: ({ scope }) => {
      events.scope = scope;
      events.authCount++;
    },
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

const inject = (who: U | null, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object) =>
  t.app.inject({ method, url: `/api${path}`, headers: who?.headers, payload });

const newDoc = async (owner: U, title: string, html = '<p>Hello</p>') => ((await inject(owner, 'POST', '/docs', { title, html })).json() as DocMeta).id;

beforeAll(async () => {
  t = await setup();
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  url = `ws://127.0.0.1:${(t.app.server.address() as AddressInfo).port}/collab`;
  alice = await t.register('alice');
  bob = await t.register('bob');
  carol = await t.register('carol');
  dave = await t.register('dave');
  stranger = await t.register('stranger');
});

afterAll(async () => {
  for (const c of clients) c.destroy();
  await t.close();
});

describe('link visitors', () => {
  it('a stranger with link=viewer gets viewer, never more, and cannot write over the websocket', async () => {
    const id = await newDoc(alice, 'Linked');
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: bob.email, role: 'editor' });
    await inject(alice, 'PUT', `/docs/${id}/link`, { role: 'viewer' });

    const acc = (await inject(stranger, 'GET', `/docs/${id}/access`)).json() as DocAccessResponse;
    expect(acc).toMatchObject({ access: 'granted', doc: { role: 'viewer', via: 'link', canShare: false } });
    // the stranger can't change sharing, can't edit the title
    expect((await inject(stranger, 'PUT', `/docs/${id}/link`, { role: 'editor' })).statusCode).toBe(403);
    expect((await inject(stranger, 'PATCH', `/docs/${id}`, { title: 'pwned' })).statusCode).toBe(403);

    // opening the doc records the visit so it lands in "Shared with me"
    expect((await inject(stranger, 'GET', `/docs/${id}`)).statusCode).toBe(200);
    const shared = (await inject(stranger, 'GET', '/docs?filter=shared')).json() as DocMeta[];
    expect(shared.map((d) => d.id)).toContain(id);

    const s = connect(stranger.cookie, id);
    const a = connect(bob.cookie, id);
    await waitFor(() => s.provider.synced && a.provider.synced, 8000, 'sync');
    expect(s.events.scope).toBe('readonly');
    ((s.doc.getXmlFragment(YDOC_FIELD).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, 'HACK ');
    await new Promise((r) => setTimeout(r, 300));
    expect(jsonToText(ydocToJSON(a.doc))).not.toContain('HACK');
    s.destroy();
    a.destroy();
  });

  it('a direct grant above the link role wins; link role never upgrades past the admin cap', async () => {
    const id = await newDoc(alice, 'Capped');
    await inject(alice, 'PUT', `/docs/${id}/link`, { role: 'editor' });
    saveSettings(t.ctx.db, { maxLinkRole: 'commenter' });
    try {
      const meta = (await inject(stranger, 'GET', `/docs/${id}`)).json() as DocMeta;
      expect(meta.role).toBe('commenter');
      expect((await inject(alice, 'PUT', `/docs/${id}/link`, { role: 'editor' })).statusCode).toBe(400);
      const info = (await inject(alice, 'GET', `/docs/${id}/sharing`)).json() as SharingInfo;
      expect(info.policy?.maxLinkRole).toBe('commenter');
    } finally {
      saveSettings(t.ctx.db, { maxLinkRole: 'editor' });
    }
  });
});

describe('access requests', () => {
  it('no access: /access hides the title, request reaches the owner, approval works', async () => {
    const id = await newDoc(alice, 'Secret plans');
    const before = await inject(carol, 'GET', `/docs/${id}/access`);
    expect(before.statusCode).toBe(200);
    expect(before.json()).toEqual({ access: 'none', requestable: true, pendingRequest: null });
    expect(before.body).not.toContain('Secret plans');
    expect((await inject(carol, 'GET', `/docs/nope/access`)).statusCode).toBe(404);
    expect((await inject(null, 'GET', `/docs/${id}/access`)).statusCode).toBe(401);

    const req = await inject(carol, 'POST', `/docs/${id}/access-requests`, { message: 'please' });
    expect(req.statusCode).toBe(201);
    // idempotent upsert
    const again = await inject(carol, 'POST', `/docs/${id}/access-requests`, { role: 'commenter', message: 'please!' });
    expect(again.statusCode).toBe(200);
    const after = (await inject(carol, 'GET', `/docs/${id}/access`)).json() as DocAccessResponse;
    expect(after).toMatchObject({ access: 'none', pendingRequest: { role: 'commenter' } });

    const list = (await inject(alice, 'GET', `/docs/${id}/access-requests`)).json() as AccessRequest[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ userId: carol.user.id, role: 'commenter', message: 'please!', status: 'pending' });
    expect((await inject(carol, 'GET', `/docs/${id}/access-requests`)).statusCode).toBe(404);
    const meta = (await inject(alice, 'GET', `/docs/${id}`)).json() as DocMeta;
    expect(meta.pendingRequests).toBe(1);
    const info = (await inject(alice, 'GET', `/docs/${id}/sharing`)).json() as SharingInfo;
    expect(info.requests?.map((r) => r.userId)).toEqual([carol.user.id]);

    // owner was notified
    const notes = (await inject(alice, 'GET', '/notifications')).json() as AppNotification[];
    expect(notes.find((n) => n.kind === 'access-request' && n.docId === id)).toMatchObject({ actorName: 'carol', docTitle: 'Secret plans' });

    const res = await inject(alice, 'PATCH', `/docs/${id}/access-requests/${list[0]!.id}`, { approve: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
    expect(((await inject(carol, 'GET', `/docs/${id}`)).json() as DocMeta).role).toBe('commenter');
    expect((await inject(alice, 'PATCH', `/docs/${id}/access-requests/${list[0]!.id}`, { approve: true })).statusCode).toBe(409);
    const carolNotes = (await inject(carol, 'GET', '/notifications')).json() as AppNotification[];
    expect(carolNotes[0]).toMatchObject({ kind: 'access-resolved', data: { approved: true, role: 'commenter' } });

    // already has that role → 400
    expect((await inject(carol, 'POST', `/docs/${id}/access-requests`, { role: 'viewer' })).statusCode).toBe(400);
  });

  it('deny marks the request denied and notifies', async () => {
    const id = await newDoc(alice, 'Denied doc');
    await inject(dave, 'POST', `/docs/${id}/access-requests`, { role: 'viewer' });
    const [r] = (await inject(alice, 'GET', `/docs/${id}/access-requests`)).json() as AccessRequest[];
    expect((await inject(alice, 'PATCH', `/docs/${id}/access-requests/${r!.id}`, { approve: false })).json()).toEqual([]);
    expect((await inject(dave, 'GET', `/docs/${id}/access`)).json()).toMatchObject({ access: 'none', pendingRequest: null });
    const notes = (await inject(dave, 'GET', '/notifications')).json() as AppNotification[];
    expect(notes[0]).toMatchObject({ kind: 'access-resolved', data: { approved: false } });
  });

  it('a viewer requesting edit access becomes writable after approval (live reconnect)', async () => {
    const id = await newDoc(alice, 'Upgrade me');
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: dave.email, role: 'viewer' });
    const d = connect(dave.cookie, id);
    await waitFor(() => d.provider.synced, 8000, 'sync');
    expect(d.events.scope).toBe('readonly');

    expect((await inject(dave, 'POST', `/docs/${id}/access-requests`, { role: 'editor', message: 'let me fix typos' })).statusCode).toBe(201);
    const [r] = (await inject(alice, 'GET', `/docs/${id}/access-requests`)).json() as AccessRequest[];
    const authsBefore = d.events.authCount;
    await inject(alice, 'PATCH', `/docs/${id}/access-requests/${r!.id}`, { approve: true });

    await waitFor(() => d.events.authCount > authsBefore && d.events.scope === 'read-write', 8000, 'upgraded scope');
    await waitFor(() => d.provider.synced, 8000, 'resync');
    ((d.doc.getXmlFragment(YDOC_FIELD).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, 'Dave: ');
    await waitFor(async () => jsonToText(ydocToJSON(t.ctx.hocuspocus!.documents.get(id)!)).includes('Dave: '), 5000, 'edit applied');
    d.destroy();
  });

  it('editors can approve when "editors can share" is on, capped at editor', async () => {
    const id = await newDoc(alice, 'Team doc');
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: bob.email, role: 'editor' });
    await inject(carol, 'POST', `/docs/${id}/access-requests`, { role: 'editor' });
    // bob (editor) got the request notification
    const bobNotes = (await inject(bob, 'GET', '/notifications')).json() as AppNotification[];
    expect(bobNotes.some((n) => n.kind === 'access-request' && n.docId === id)).toBe(true);
    const [r] = (await inject(bob, 'GET', `/docs/${id}/access-requests`)).json() as AccessRequest[];
    expect((await inject(bob, 'PATCH', `/docs/${id}/access-requests/${r!.id}`, { approve: true })).statusCode).toBe(200);
    expect(((await inject(carol, 'GET', `/docs/${id}`)).json() as DocMeta).role).toBe('editor');
  });
});

describe('grant changes', () => {
  it('an expired grant gives no access and is swept', async () => {
    const id = await newDoc(alice, 'Temporary');
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: bob.email, role: 'editor', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    expect((await inject(bob, 'GET', `/docs/${id}`)).statusCode).toBe(200);
    t.ctx.db.prepare('UPDATE doc_permissions SET expires_at = ? WHERE doc_id = ? AND user_id = ?').run(new Date(Date.now() - 1000).toISOString(), id, bob.user.id);
    expect((await inject(bob, 'GET', `/docs/${id}`)).statusCode).toBe(404);
    expect(((await inject(alice, 'GET', `/docs/${id}/sharing`)).json() as SharingInfo).collaborators).toEqual([]);
    expect(sweepExpiredGrants(t.ctx.db)).toContain(id);
    expect(t.ctx.db.prepare('SELECT 1 FROM doc_permissions WHERE doc_id = ?').get(id)).toBeUndefined();
  });

  it('a short expiry drops the live session when it lapses', async () => {
    const id = await newDoc(alice, 'Lapse');
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: bob.email, role: 'editor', expiresAt: new Date(Date.now() + 1500).toISOString() });
    const b = connect(bob.cookie, id);
    await waitFor(() => b.provider.synced, 8000, 'sync');
    await waitFor(() => b.events.authFailed === 'forbidden', 8000, 'expired session denied');
    b.destroy();
  });

  it('"editors can share" off means an editor cannot share', async () => {
    const id = await newDoc(alice, 'Locked');
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: bob.email, role: 'editor' });
    expect((await inject(bob, 'PUT', `/docs/${id}/settings`, { editorsCanShare: false })).statusCode).toBe(403);
    const s = await inject(alice, 'PUT', `/docs/${id}/settings`, { editorsCanShare: false });
    expect(s.statusCode).toBe(200);
    expect(s.json()).toMatchObject({ editorsCanShare: false });
    expect((await inject(bob, 'POST', `/docs/${id}/sharing`, { email: carol.email, role: 'viewer' })).statusCode).toBe(403);
    expect((await inject(bob, 'PUT', `/docs/${id}/link`, { role: 'viewer' })).statusCode).toBe(403);
    expect((await inject(bob, 'PATCH', `/docs/${id}/sharing/${bob.user.id}`, { role: 'viewer' })).statusCode).toBe(403);
  });

  it('restrict download: viewers get 403 on export, editors do not', async () => {
    const id = await newDoc(alice, 'No copies');
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: carol.email, role: 'viewer' });
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: bob.email, role: 'editor' });
    expect((await inject(carol, 'GET', `/docs/${id}/export?format=txt`)).statusCode).toBe(200);
    await inject(alice, 'PUT', `/docs/${id}/settings`, { restrictDownload: true });
    expect(((await inject(carol, 'GET', `/docs/${id}`)).json() as DocMeta).restrictDownload).toBe(true);
    expect((await inject(carol, 'GET', `/docs/${id}/export?format=txt`)).statusCode).toBe(403);
    expect((await inject(bob, 'GET', `/docs/${id}/export?format=txt`)).statusCode).toBe(200);
    expect((await inject(alice, 'GET', `/docs/${id}/export?format=txt`)).statusCode).toBe(200);
  });
});

describe('session-5 access fixes', () => {
  it('restrict download also blocks "Make a copy" for viewers and commenters, not editors', async () => {
    const id = await newDoc(alice, 'No duplicates');
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: carol.email, role: 'commenter' });
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: bob.email, role: 'editor' });
    expect((await inject(carol, 'POST', `/docs/${id}/duplicate`)).statusCode).toBe(201);
    await inject(alice, 'PUT', `/docs/${id}/settings`, { restrictDownload: true });
    expect((await inject(carol, 'POST', `/docs/${id}/duplicate`)).statusCode).toBe(403);
    expect((await inject(bob, 'POST', `/docs/${id}/duplicate`)).statusCode).toBe(201);
    expect((await inject(stranger, 'POST', `/docs/${id}/duplicate`)).statusCode).toBe(404);
  });

  it('GET /access-requests/mine: null, then pending, then denied', async () => {
    const id = await newDoc(alice, 'Mine');
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: dave.email, role: 'viewer' });
    const mine = async () => {
      const r = await inject(dave, 'GET', `/docs/${id}/access-requests/mine`);
      expect(r.statusCode).toBe(200);
      return r.json().request;
    };
    expect(await mine()).toBeNull();
    await inject(dave, 'POST', `/docs/${id}/access-requests`, { role: 'editor' });
    expect(await mine()).toMatchObject({ role: 'editor', status: 'pending' });
    const [r] = (await inject(alice, 'GET', `/docs/${id}/access-requests`)).json() as AccessRequest[];
    await inject(alice, 'PATCH', `/docs/${id}/access-requests/${r!.id}`, { approve: false });
    const after = await mine();
    expect(after).toMatchObject({ role: 'editor', status: 'denied' });
    expect(after.resolvedAt).toBeTruthy();
    expect((await inject(null, 'GET', `/docs/${id}/access-requests/mine`)).statusCode).toBe(401);
  });

  it('settings changes re-authenticate only the sockets whose access changed', async () => {
    const id = await newDoc(alice, 'Live settings');
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: carol.email, role: 'viewer' });
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: bob.email, role: 'editor' });
    const v = connect(carol.cookie, id);
    const e = connect(bob.cookie, id);
    await waitFor(() => v.provider.synced && e.provider.synced, 8000, 'sync');
    const v0 = v.events.authCount;
    const e0 = e.events.authCount;

    await inject(alice, 'PUT', `/docs/${id}/settings`, { restrictDownload: true });
    await waitFor(() => v.events.authCount > v0, 8000, 'viewer re-auth after restrictDownload');
    await new Promise((r) => setTimeout(r, 300));
    expect(e.events.authCount).toBe(e0); // editors keep download rights → untouched

    await inject(alice, 'PUT', `/docs/${id}/settings`, { editorsCanShare: false });
    await waitFor(() => e.events.authCount > e0, 8000, 'editor re-auth after editorsCanShare');
    v.destroy();
    e.destroy();
  });
});

describe('ownership', () => {
  it('transfers to an existing collaborator', async () => {
    const id = await newDoc(alice, 'Handover');
    expect((await inject(alice, 'POST', `/docs/${id}/transfer`, { userId: carol.user.id })).statusCode).toBe(400);
    await inject(alice, 'POST', `/docs/${id}/sharing`, { email: bob.email, role: 'viewer' });
    expect((await inject(bob, 'POST', `/docs/${id}/transfer`, { userId: bob.user.id })).statusCode).toBe(403);
    const res = await inject(alice, 'POST', `/docs/${id}/transfer`, { userId: bob.user.id });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ role: 'editor', ownerId: bob.user.id });
    expect(((await inject(bob, 'GET', `/docs/${id}`)).json() as DocMeta).role).toBe('owner');
    const info = (await inject(bob, 'GET', `/docs/${id}/sharing`)).json() as SharingInfo;
    expect(info.owner?.userId).toBe(bob.user.id);
    expect(info.collaborators).toEqual([expect.objectContaining({ userId: alice.user.id, role: 'editor' })]);
    const notes = (await inject(bob, 'GET', '/notifications')).json() as AppNotification[];
    expect(notes[0]).toMatchObject({ kind: 'ownership', docId: id });
    const auditRow = t.ctx.db.prepare(`SELECT action FROM audit_log WHERE action = 'doc.transfer' AND target_id = ?`).get(id);
    expect(auditRow).toBeTruthy();
  });
});

describe('admin policy', () => {
  it('blocked domains return 403', async () => {
    const id = await newDoc(alice, 'Domains');
    saveSettings(t.ctx.db, { allowedShareDomains: ['inkwell.test'] });
    try {
      const res = await inject(alice, 'POST', `/docs/${id}/sharing`, { email: bob.email, role: 'viewer' });
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toBe('Sharing with that domain is not allowed by your administrator');
    } finally {
      saveSettings(t.ctx.db, { allowedShareDomains: [] });
    }
  });

  it('linkSharingAllowed=false cancels link access', async () => {
    const id = await newDoc(alice, 'Links off');
    await inject(alice, 'PUT', `/docs/${id}/link`, { role: 'viewer' });
    expect((await inject(stranger, 'GET', `/docs/${id}`)).statusCode).toBe(200);
    saveSettings(t.ctx.db, { linkSharingAllowed: false });
    try {
      expect((await inject(stranger, 'GET', `/docs/${id}`)).statusCode).toBe(404);
      expect((await inject(stranger, 'GET', `/docs/${id}/access`)).json()).toMatchObject({ access: 'none' });
      expect((await inject(alice, 'PUT', `/docs/${id}/link`, { role: 'viewer' })).statusCode).toBe(403);
      // turning links off is always allowed
      expect((await inject(alice, 'PUT', `/docs/${id}/link`, { role: null })).statusCode).toBe(200);
    } finally {
      saveSettings(t.ctx.db, { linkSharingAllowed: true });
    }
  });
});
