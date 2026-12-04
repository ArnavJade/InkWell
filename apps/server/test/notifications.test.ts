import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppNotification, DocMeta } from '@inkwell/shared';
import { setup } from './helpers.ts';
import { notify } from '../src/lib/platform.ts';

type T = Awaited<ReturnType<typeof setup>>;
type U = Awaited<ReturnType<T['register']>>;
let t: T;
let alice: U, bob: U;
let docId: string;

beforeAll(async () => {
  t = await setup();
  alice = await t.register('alice');
  bob = await t.register('bob');
  docId = ((await t.app.inject({ method: 'POST', url: '/api/docs', headers: alice.headers, payload: { title: 'Notes doc' } })).json() as DocMeta).id;
});
afterAll(async () => t.close());

const get = (who: U, url: string) => t.app.inject({ method: 'GET', url, headers: who.headers });
const read = (who: U, payload: object) => t.app.inject({ method: 'POST', url: '/api/notifications/read', headers: who.headers, payload });

describe('notifications', () => {
  it('requires sign-in', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/notifications' })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'GET', url: '/api/notifications/count' })).statusCode).toBe(401);
  });

  it('sharing creates a notification with doc title, actor and message', async () => {
    expect((await get(bob, '/api/notifications/count')).json()).toEqual({ unread: 0 });
    await t.app.inject({
      method: 'POST',
      url: `/api/docs/${docId}/sharing`,
      headers: alice.headers,
      payload: { email: bob.email, role: 'commenter', message: 'Have a look' },
    });
    const list = (await get(bob, '/api/notifications')).json() as AppNotification[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      kind: 'share',
      docId,
      docTitle: 'Notes doc',
      actorId: alice.user.id,
      actorName: 'alice',
      data: { role: 'commenter', message: 'Have a look' },
      readAt: null,
    });
    expect((await get(bob, '/api/notifications/count')).json()).toEqual({ unread: 1 });
    // notify:false suppresses it
    await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/sharing`, headers: alice.headers, payload: { email: bob.email, role: 'viewer', notify: false } });
    expect((await get(bob, '/api/notifications/count')).json()).toEqual({ unread: 1 });
    // nobody is notified about their own actions
    expect((await get(alice, '/api/notifications/count')).json()).toEqual({ unread: 0 });
  });

  it('marks by id (only own) and all; unread filter and limit work', async () => {
    notify(t.ctx.db, { userId: bob.user.id, kind: 'mention', docId, actorId: alice.user.id, data: { x: 1 } });
    notify(t.ctx.db, { userId: bob.user.id, kind: 'comment-reply', docId, actorId: alice.user.id });
    const all = (await get(bob, '/api/notifications')).json() as AppNotification[];
    expect(all).toHaveLength(3);
    expect((await get(bob, '/api/notifications?limit=2')).json()).toHaveLength(2);

    // alice cannot mark bob's notifications
    await read(alice, { ids: [all[0]!.id] });
    expect((await get(bob, '/api/notifications/count')).json()).toEqual({ unread: 3 });

    const r = await read(bob, { ids: [all[0]!.id] });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ unread: 2 });
    const unread = (await get(bob, '/api/notifications?unread=1')).json() as AppNotification[];
    expect(unread.map((n) => n.id)).not.toContain(all[0]!.id);
    expect(unread).toHaveLength(2);

    expect((await read(bob, { all: true })).json()).toEqual({ unread: 0 });
    expect((await get(bob, '/api/notifications?unread=1')).json()).toEqual([]);
    expect(((await get(bob, '/api/notifications')).json() as AppNotification[]).every((n) => n.readAt)).toBe(true);
    expect((await read(bob, {})).statusCode).toBe(400);
  });
});
