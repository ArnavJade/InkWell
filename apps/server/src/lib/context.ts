import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Hocuspocus } from '@hocuspocus/server';
import type { Config } from '../config.ts';
import type { DB } from '../db/index.ts';

/**
 * Shared application context passed to every feature module's `register` fn.
 * Feature modules: auth, docs, folders, sharing, versions, comments, media,
 * io (import/export), ai, collab.
 */
export interface AppContext {
  config: Config;
  db: DB;
  /** set by the collab module during registration */
  hocuspocus?: Hocuspocus;
  /** live-document operations, implemented by collab/server.ts (no-op safe if absent) */
  live?: LiveDocs;
}

/**
 * Operations on documents that may currently be loaded in memory by Hocuspocus.
 * Always go through these instead of touching documents.ydoc_state directly
 * when the doc might be open, otherwise edits can be lost.
 */
export interface LiveDocs {
  /** Latest full Yjs state (in-memory if loaded, else from DB). */
  getState(docId: string): Promise<Uint8Array | null>;
  /** Apply a change to the live doc (or DB state if not loaded) and persist. */
  transact(docId: string, fn: (doc: import('yjs').Doc) => void): Promise<void>;
  /** Update the synced title (Y meta map) of a loaded doc. */
  setTitle(docId: string, title: string): Promise<void>;
  /** Re-check permissions of connected clients (after share change / trash). */
  refreshAccess(docId: string): void;
  /** M2: re-check every live connection of a user (suspension, deletion). */
  refreshUser(userId: string): void;
  /** M2: ids of docs currently loaded + total connection count (admin stats). */
  stats(): { documents: number; connections: number };
}

export type RegisterFn = (app: FastifyInstance, ctx: AppContext) => void | Promise<void>;

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}
export const badRequest = (m = 'Bad request', d?: unknown) => new HttpError(400, m, d);
export const unauthorized = (m = 'Not signed in') => new HttpError(401, m);
export const forbidden = (m = 'You do not have access') => new HttpError(403, m);
export const notFound = (m = 'Not found') => new HttpError(404, m);

/** Parse with a zod schema, throwing a 400 with issues on failure. */
export function parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: unknown } } }, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw badRequest('Invalid input', r.error.issues);
  return r.data;
}

export type Req = FastifyRequest;
export type Res = FastifyReply;
