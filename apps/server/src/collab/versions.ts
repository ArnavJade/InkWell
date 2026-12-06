/**
 * Version history REST API (see docs/API.md).
 * Snapshots are full Yjs states; restore writes old content into the live doc
 * as a normal CRDT edit so collaborators receive it and nothing is lost.
 */
import * as Y from 'yjs';
import { YMETA_MAP, createVersionSchema, renameVersionSchema, type VersionMeta } from '@inkwell/shared';
import { requireUser } from '../auth/session.ts';
import { notFound, parse, type AppContext, type RegisterFn } from '../lib/context.ts';
import { requireDocRole } from '../lib/permissions.ts';
import { replaceContent, stateToJSON } from '../lib/ydoc.ts';
import { assertQuota, linkDocMediaFromJSON } from '../lib/mediaRefs.ts';
import { getVersion, getVersionState, insertVersion, listVersions } from './versionStore.ts';

type DocParams = { id: string };
type VersionParams = { id: string; vid: string };

async function currentState(ctx: AppContext, docId: string): Promise<Uint8Array> {
  if (ctx.live) {
    const s = await ctx.live.getState(docId);
    if (s) return s;
  }
  const row = ctx.db.prepare('SELECT ydoc_state FROM documents WHERE id = ?').get(docId) as { ydoc_state: Uint8Array | null } | undefined;
  return row?.ydoc_state ?? Y.encodeStateAsUpdate(new Y.Doc());
}

export const register: RegisterFn = async (app, ctx) => {
  const { db } = ctx;

  app.get<{ Params: DocParams }>('/docs/:id/versions', async (req): Promise<VersionMeta[]> => {
    const user = requireUser(db, req);
    requireDocRole(db, req.params.id, user.id, 'viewer');
    return listVersions(db, req.params.id);
  });

  app.post<{ Params: DocParams }>('/docs/:id/versions', async (req, reply) => {
    const user = requireUser(db, req);
    const access = requireDocRole(db, req.params.id, user.id, 'editor');
    const input = parse(createVersionSchema, req.body ?? {});
    const state = await currentState(ctx, req.params.id);
    // versions are charged to the document owner
    assertQuota(db, access.ownerId, state.length);
    const v = insertVersion(db, req.params.id, state, { name: input.name || null, auto: false, authorId: user.id });
    return reply.code(201).send(v);
  });

  app.patch<{ Params: VersionParams }>('/docs/:id/versions/:vid', async (req): Promise<VersionMeta> => {
    const user = requireUser(db, req);
    requireDocRole(db, req.params.id, user.id, 'editor');
    const input = parse(renameVersionSchema, req.body);
    if (!getVersion(db, req.params.id, req.params.vid)) throw notFound('Version not found');
    const name = input.name ? input.name : null;
    // Naming a version promotes it out of the auto-prune pool.
    db.prepare('UPDATE doc_versions SET name = ?, auto = CASE WHEN ? IS NULL THEN auto ELSE 0 END WHERE id = ? AND doc_id = ?').run(
      name,
      name,
      req.params.vid,
      req.params.id,
    );
    return getVersion(db, req.params.id, req.params.vid)!;
  });

  // Versions are charged to the owner's storage, so the owner can delete them (auto or named).
  app.delete<{ Params: VersionParams }>('/docs/:id/versions/:vid', async (req, reply) => {
    const user = requireUser(db, req);
    requireDocRole(db, req.params.id, user.id, 'owner');
    const r = db.prepare('DELETE FROM doc_versions WHERE id = ? AND doc_id = ?').run(req.params.vid, req.params.id);
    if (!Number(r.changes)) throw notFound('Version not found');
    return reply.code(204).send();
  });

  app.get<{ Params: VersionParams }>('/docs/:id/versions/:vid/content', async (req) => {
    const user = requireUser(db, req);
    requireDocRole(db, req.params.id, user.id, 'viewer');
    const state = getVersionState(db, req.params.id, req.params.vid);
    if (!state) throw notFound('Version not found');
    return { json: stateToJSON(state) };
  });

  app.post<{ Params: VersionParams }>('/docs/:id/versions/:vid/restore', async (req): Promise<VersionMeta> => {
    const user = requireUser(db, req);
    requireDocRole(db, req.params.id, user.id, 'editor');
    const state = getVersionState(db, req.params.id, req.params.vid);
    if (!state) throw notFound('Version not found');
    const json = stateToJSON(state);
    const before = insertVersion(db, req.params.id, await currentState(ctx, req.params.id), {
      name: 'Before restore',
      auto: false,
      authorId: user.id,
    });
    const apply = (doc: Y.Doc) => {
      doc.transact(() => {
        replaceContent(doc, json, 'restore');
        doc.getMap(YMETA_MAP).set('versionRev', Date.now());
      }, 'restore');
    };
    if (ctx.live) await ctx.live.transact(req.params.id, apply);
    else throw new Error('Live document service unavailable');
    // Re-link media referenced by the restored content (links are never removed on edit,
    // but legacy or imported snapshots may predate doc_media).
    linkDocMediaFromJSON(db, req.params.id, json, user.id);
    return before;
  });
};
