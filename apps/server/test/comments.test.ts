import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYDoc } from '@tiptap/y-tiptap';
import { YDOC_FIELD, YMETA_MAP } from '@inkwell/shared';
import { setup } from './helpers.ts';
import { schema, ydocFromState, ydocToJSON, type PMJson } from '../src/lib/ydoc.ts';
import { applyCommentAnchor, commentAttrKey, removeCommentMarks, setCommentMarksResolved } from '../src/collab/commentMarks.ts';

const firstText = (doc: Y.Doc) => {
  const p = doc.getXmlFragment(YDOC_FIELD).get(0) as Y.XmlElement;
  return p.get(0) as Y.XmlText;
};
const anchorFor = (t: Y.XmlText, from: number, to: number) => ({
  from: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(t, from, 0)),
  to: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(t, to, -1)),
});
const collectMarks = (json: PMJson) => {
  const out: { text: string; marks: { type: string; attrs?: Record<string, unknown> }[] }[] = [];
  const walk = (n: any) => {
    if (n.type === 'text') out.push({ text: n.text, marks: n.marks ?? [] });
    (n.content ?? []).forEach(walk);
  };
  walk(json);
  return out;
};

describe('commentMarks (Y.XmlText formatting)', () => {
  it('uses the same attribute key as y-tiptap for comment marks', () => {
    const json = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi', marks: [{ type: 'comment', attrs: { threadId: 't-123456', resolved: false } }] }] }],
    };
    const doc = prosemirrorJSONToYDoc(schema, json, YDOC_FIELD);
    const delta = firstText(doc).toDelta() as { attributes?: Record<string, unknown> }[];
    const keys = Object.keys(delta[0]!.attributes ?? {});
    expect(keys).toEqual([commentAttrKey('t-123456').key]);
  });

  it('applies, resolves and removes a mark from relative positions', () => {
    const doc = prosemirrorJSONToYDoc(
      schema,
      { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello brave world' }] }] },
      YDOC_FIELD,
    );
    const t = firstText(doc);
    const anchor = anchorFor(t, 6, 11);
    // concurrent edit before the anchor: relative positions must follow the text
    t.insert(0, '>> ');
    expect(applyCommentAnchor(doc, 'thread-1', anchor)).toBe(true);
    let runs = collectMarks(ydocToJSON(doc));
    const marked = runs.filter((r) => r.marks.some((m) => m.type === 'comment'));
    expect(marked.map((r) => r.text).join('')).toBe('brave');
    expect(marked[0]!.marks[0]!.attrs).toMatchObject({ threadId: 'thread-1', resolved: false });

    expect(setCommentMarksResolved(doc, 'thread-1', true)).toBeGreaterThan(0);
    runs = collectMarks(ydocToJSON(doc));
    expect(runs.find((r) => r.text === 'brave')!.marks[0]!.attrs).toMatchObject({ resolved: true });

    expect(removeCommentMarks(doc, 'thread-1')).toBeGreaterThan(0);
    expect(collectMarks(ydocToJSON(doc)).every((r) => r.marks.length === 0)).toBe(true);
  });

  it('spans multiple paragraphs and rejects bad anchors', () => {
    const doc = prosemirrorJSONToYDoc(
      schema,
      {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'first para' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'second para' }] },
        ],
      },
      YDOC_FIELD,
    );
    const frag = doc.getXmlFragment(YDOC_FIELD);
    const a = (frag.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    const b = (frag.get(1) as Y.XmlElement).get(0) as Y.XmlText;
    const anchor = {
      from: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(a, 6, 0)),
      to: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(b, 6, -1)),
    };
    expect(applyCommentAnchor(doc, 'multi', anchor)).toBe(true);
    const marked = collectMarks(ydocToJSON(doc)).filter((r) => r.marks.length);
    expect(marked.map((r) => r.text)).toEqual(['para', 'second']);
    expect(applyCommentAnchor(doc, 'x', { from: anchor.to, to: anchor.from })).toBe(false);
    expect(applyCommentAnchor(doc, 'x', { from: 'garbage', to: null })).toBe(false);
  });
});

describe('comments REST', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  let owner: Awaited<ReturnType<typeof t.register>>;
  let commenter: Awaited<ReturnType<typeof t.register>>;
  let viewer: Awaited<ReturnType<typeof t.register>>;
  let docId: string;

  beforeAll(async () => {
    t = await setup();
    owner = await t.register('owner');
    commenter = await t.register('commenter');
    viewer = await t.register('viewer');
    const res = await t.app.inject({ method: 'POST', url: '/api/docs', headers: owner.headers, payload: { title: 'C', html: '<p>Hello brave world</p>' } });
    expect(res.statusCode).toBe(201);
    docId = res.json().id;
    for (const [u, role] of [
      [commenter, 'commenter'],
      [viewer, 'viewer'],
    ] as const) {
      const r = await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/sharing`, headers: owner.headers, payload: { email: u.email, role } });
      expect(r.statusCode).toBe(200);
    }
  });
  afterAll(async () => t.close());

  const state = async () => ydocFromState((await t.ctx.live!.getState(docId))!);

  it('commenter creates a thread with an anchor; server applies the mark and bumps commentsRev', async () => {
    const doc = await state();
    const anchor = anchorFor(firstText(doc), 6, 11);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/docs/${docId}/comments`,
      headers: commenter.headers,
      payload: { id: 'thread-abc', quote: 'brave', body: 'Nice word', anchor },
    });
    expect(res.statusCode).toBe(201);
    const thread = res.json();
    expect(thread).toMatchObject({ id: 'thread-abc', quote: 'brave', resolved: false });
    expect(thread.comments[0]).toMatchObject({ body: 'Nice word', authorName: 'commenter' });

    const after = await state();
    expect(after.getMap(YMETA_MAP).get('commentsRev')).toBeTypeOf('number');
    const marked = collectMarks(ydocToJSON(after)).filter((r) => r.marks.some((m) => m.type === 'comment'));
    expect(marked.map((r) => r.text).join('')).toBe('brave');
  });

  it('viewer cannot comment, unauthenticated is 401', async () => {
    const r1 = await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/comments`, headers: viewer.headers, payload: { id: 'thread-v1', quote: '', body: 'x' } });
    expect(r1.statusCode).toBe(403);
    const r2 = await t.app.inject({ method: 'GET', url: `/api/docs/${docId}/comments` });
    expect(r2.statusCode).toBe(401);
    const r3 = await t.app.inject({ method: 'GET', url: `/api/docs/${docId}/comments`, headers: viewer.headers });
    expect(r3.statusCode).toBe(200);
    expect(r3.json()).toHaveLength(1);
  });

  it('replies, edits (own only), resolves', async () => {
    const reply = await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/comments/thread-abc/replies`, headers: owner.headers, payload: { body: 'Agreed' } });
    expect(reply.statusCode).toBe(201);
    const ownerMsg = reply.json().comments[1];
    expect(ownerMsg.body).toBe('Agreed');

    const editOther = await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/comments/thread-abc/${ownerMsg.id}`, headers: commenter.headers, payload: { body: 'hacked' } });
    expect(editOther.statusCode).toBe(403);
    const editOwn = await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/comments/thread-abc/${ownerMsg.id}`, headers: owner.headers, payload: { body: 'Agreed!' } });
    expect(editOwn.statusCode).toBe(200);
    expect(editOwn.json().comments[1].body).toBe('Agreed!');

    const resolve = await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/comments/thread-abc`, headers: commenter.headers, payload: { resolved: true } });
    expect(resolve.statusCode).toBe(200);
    expect(resolve.json().resolved).toBe(true);
    const marks = collectMarks(ydocToJSON(await state())).flatMap((r) => r.marks);
    expect(marks.find((m) => m.type === 'comment')?.attrs).toMatchObject({ resolved: true });
  });

  it('only owner / thread author can delete a thread; deleting removes marks', async () => {
    await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/comments`, headers: owner.headers, payload: { id: 'thread-own', quote: '', body: 'mine' } });
    const forbidden = await t.app.inject({ method: 'DELETE', url: `/api/docs/${docId}/comments/thread-own`, headers: commenter.headers });
    expect(forbidden.statusCode).toBe(403);
    const ok = await t.app.inject({ method: 'DELETE', url: `/api/docs/${docId}/comments/thread-abc`, headers: owner.headers });
    expect(ok.statusCode).toBe(204);
    const list = (await t.app.inject({ method: 'GET', url: `/api/docs/${docId}/comments`, headers: owner.headers })).json();
    expect(list.map((x: { id: string }) => x.id)).toEqual(['thread-own']);
    expect(collectMarks(ydocToJSON(await state())).every((r) => r.marks.length === 0)).toBe(true);
  });
});

describe('comment notifications (@{userId} mentions and replies)', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  let owner: Awaited<ReturnType<typeof t.register>>;
  let alice: Awaited<ReturnType<typeof t.register>>;
  let bob: Awaited<ReturnType<typeof t.register>>;
  let outsider: Awaited<ReturnType<typeof t.register>>;
  let docId: string;

  type Row = { user_id: string; kind: string; doc_id: string; actor_id: string; data: string };
  const notes = (userId: string, kind?: string) =>
    (t.ctx.db
      .prepare(`SELECT user_id, kind, doc_id, actor_id, data FROM notifications WHERE user_id = ?${kind ? ' AND kind = ?' : ''} ORDER BY created_at, rowid`)
      .all(...(kind ? [userId, kind] : [userId])) as unknown as Row[]).map((r) => ({ ...r, data: JSON.parse(r.data) as Record<string, unknown> }));
  const clear = () => t.ctx.db.prepare('DELETE FROM notifications').run();
  const post = (who: typeof owner, url: string, payload: unknown) =>
    t.app.inject({ method: 'POST', url: `/api/docs/${docId}${url}`, headers: who.headers, payload: payload as Record<string, unknown> });

  beforeAll(async () => {
    t = await setup();
    owner = await t.register('owner');
    alice = await t.register('alice');
    bob = await t.register('bob');
    outsider = await t.register('outsider');
    const res = await t.app.inject({ method: 'POST', url: '/api/docs', headers: owner.headers, payload: { title: 'N', html: '<p>Some text</p>' } });
    docId = res.json().id;
    for (const [u, role] of [
      [alice, 'commenter'],
      [bob, 'editor'],
    ] as const) {
      await t.app.inject({ method: 'POST', url: `/api/docs/${docId}/sharing`, headers: owner.headers, payload: { email: u.email, role } });
    }
  });
  afterAll(async () => t.close());

  it('notifies each mentioned user once, never the author or people without access', async () => {
    clear();
    const body = `Hey @{${alice.user.id}} and @{${bob.user.id}}, also @{${alice.user.id}} @{${owner.user.id}} @{${outsider.user.id}} @{nope123}`;
    const res = await post(owner, '/comments', { id: 'thread-m1', quote: 'Some', body });
    expect(res.statusCode).toBe(201);
    // the response resolves token ids to names for the UI (unknown ids are dropped)
    expect(res.json().comments[0].mentions).toEqual([
      { id: alice.user.id, name: 'alice' },
      { id: bob.user.id, name: 'bob' },
      { id: owner.user.id, name: 'owner' },
      { id: outsider.user.id, name: 'outsider' },
    ]);
    const a = notes(alice.user.id);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: 'mention', doc_id: docId, actor_id: owner.user.id });
    expect(a[0]!.data).toMatchObject({ threadId: 'thread-m1', quote: 'Some' });
    // tokens are rendered as names in the excerpt
    expect(a[0]!.data.excerpt).toBe(`Hey @alice and @bob, also @alice @owner @outsider @{nope123}`);
    expect(notes(bob.user.id, 'mention')).toHaveLength(1);
    expect(notes(owner.user.id)).toHaveLength(0);
    expect(notes(outsider.user.id)).toHaveLength(0);
    // a new thread produces no comment-reply notices
    expect(t.ctx.db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE kind = 'comment-reply'`).get()).toEqual({ n: 0 });
  });

  it('notifies earlier thread participants with comment-reply (excluding the author)', async () => {
    clear();
    await post(alice, '/comments/thread-m1/replies', { body: 'First reply' });
    // owner created the thread; alice is the replier
    expect(notes(owner.user.id, 'comment-reply')).toHaveLength(1);
    expect(notes(alice.user.id)).toHaveLength(0);
    // bob was only mentioned, never commented: not a participant
    expect(notes(bob.user.id, 'comment-reply')).toHaveLength(0);

    clear();
    await post(bob, '/comments/thread-m1/replies', { body: 'Second reply' });
    const ownerNotes = notes(owner.user.id, 'comment-reply');
    expect(ownerNotes).toHaveLength(1);
    expect(ownerNotes[0]).toMatchObject({ actor_id: bob.user.id });
    expect(ownerNotes[0]!.data).toMatchObject({ threadId: 'thread-m1', excerpt: 'Second reply' });
    expect(notes(alice.user.id, 'comment-reply')).toHaveLength(1);
    expect(notes(bob.user.id)).toHaveLength(0);
  });

  it('a mentioned participant gets a single mention (not also comment-reply)', async () => {
    clear();
    await post(bob, '/comments/thread-m1/replies', { body: `@{${alice.user.id}} what do you think?` });
    expect(notes(alice.user.id).map((n) => n.kind)).toEqual(['mention']);
    expect(notes(owner.user.id).map((n) => n.kind)).toEqual(['comment-reply']);
  });

  it('editing a comment notifies only newly mentioned users', async () => {
    const thread = (await post(owner, '/comments', { id: 'thread-m2', quote: '', body: `cc @{${alice.user.id}}` })).json();
    clear();
    const cid = thread.comments[0].id as string;
    const res = await t.app.inject({
      method: 'PATCH',
      url: `/api/docs/${docId}/comments/thread-m2/${cid}`,
      headers: owner.headers,
      payload: { body: `cc @{${alice.user.id}} @{${bob.user.id}}` },
    });
    expect(res.statusCode).toBe(200);
    expect(notes(alice.user.id)).toHaveLength(0);
    expect(notes(bob.user.id).map((n) => n.kind)).toEqual(['mention']);
  });

  it('revoked or suspended users are not notified', async () => {
    await t.app.inject({ method: 'PATCH', url: `/api/docs/${docId}/sharing/${alice.user.id}`, headers: owner.headers, payload: { role: null } });
    t.ctx.db.prepare('UPDATE users SET suspended_at = ? WHERE id = ?').run(new Date().toISOString(), bob.user.id);
    clear();
    await post(owner, '/comments/thread-m1/replies', { body: `@{${alice.user.id}} @{${bob.user.id}} ping` });
    expect(notes(alice.user.id)).toHaveLength(0);
    expect(notes(bob.user.id)).toHaveLength(0);
  });
});
