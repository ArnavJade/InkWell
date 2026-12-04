/**
 * Folders are private to their owner and form a tree (parent_id).
 * Deleting a folder deletes its subfolders (FK cascade) and moves every doc
 * in that subtree back to the root (rather than deleting documents).
 */
import { nanoid } from 'nanoid';
import { createFolderSchema, updateFolderSchema, type Folder } from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { nowIso, tx } from '../db/index.ts';
import { requireUser } from '../auth/session.ts';
import { badRequest, notFound, parse, type RegisterFn } from '../lib/context.ts';

interface FolderRow {
  id: string;
  owner_id: string;
  parent_id: string | null;
  name: string;
  created_at: string;
  updated_at: string;
}

const toFolder = (r: FolderRow): Folder => ({
  id: r.id,
  name: r.name,
  parentId: r.parent_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

function getOwnFolder(db: DB, id: string, userId: string): FolderRow {
  const row = db.prepare('SELECT * FROM folders WHERE id = ? AND owner_id = ?').get(id, userId) as FolderRow | undefined;
  if (!row) throw notFound('Folder not found');
  return row;
}

/** Ids of `rootId` and all of its descendants. */
function subtreeIds(db: DB, rootId: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT ? UNION SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id
       ) SELECT id FROM sub`,
    )
    .all(rootId) as unknown as { id: string }[];
  return rows.map((r) => r.id);
}

export const register: RegisterFn = async (app, { db }) => {
  app.get('/folders', async (req): Promise<Folder[]> => {
    const me = requireUser(db, req);
    const rows = db.prepare('SELECT * FROM folders WHERE owner_id = ? ORDER BY name COLLATE NOCASE').all(me.id) as unknown as FolderRow[];
    return rows.map(toFolder);
  });

  app.post('/folders', async (req, reply) => {
    const me = requireUser(db, req);
    const input = parse(createFolderSchema, req.body);
    if (input.parentId) getOwnFolder(db, input.parentId, me.id);
    const id = nanoid();
    const now = nowIso();
    db.prepare('INSERT INTO folders (id, owner_id, parent_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      me.id,
      input.parentId ?? null,
      input.name,
      now,
      now,
    );
    return reply.code(201).send(toFolder(getOwnFolder(db, id, me.id)));
  });

  app.patch('/folders/:id', async (req): Promise<Folder> => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    const input = parse(updateFolderSchema, req.body ?? {});
    const folder = getOwnFolder(db, id, me.id);
    if (input.parentId) {
      getOwnFolder(db, input.parentId, me.id);
      // Moving into itself or one of its descendants would create a cycle.
      if (subtreeIds(db, folder.id).includes(input.parentId)) throw badRequest('Cannot move a folder into itself');
    }
    db.prepare(
      'UPDATE folders SET name = COALESCE(?, name), parent_id = CASE WHEN ? THEN ? ELSE parent_id END, updated_at = ? WHERE id = ?',
    ).run(input.name ?? null, input.parentId !== undefined ? 1 : 0, input.parentId ?? null, nowIso(), id);
    return toFolder(getOwnFolder(db, id, me.id));
  });

  app.delete('/folders/:id', async (req, reply) => {
    const me = requireUser(db, req);
    const { id } = req.params as { id: string };
    getOwnFolder(db, id, me.id);
    tx(db, () => {
      const ids = subtreeIds(db, id);
      const move = db.prepare('UPDATE documents SET folder_id = NULL WHERE folder_id = ?');
      for (const fid of ids) move.run(fid);
      db.prepare('DELETE FROM folders WHERE id = ?').run(id); // subfolders cascade
    });
    return reply.code(204).send();
  });
};
