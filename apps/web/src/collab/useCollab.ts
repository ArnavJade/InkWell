/**
 * Live collaboration session for one document: Hocuspocus provider (cookie
 * auth), IndexedDB offline cache, presence (awareness) and status.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import { HocuspocusProvider, WebSocketStatus } from '@hocuspocus/provider';
import { IndexeddbPersistence } from 'y-indexeddb';
import { COLLAB_PATH, YMETA_MAP, canEdit, type AwarenessUser, type Role, type User } from '@inkwell/shared';

export type CollabStatus = 'connecting' | 'connected' | 'disconnected';
export type PresenceUser = AwarenessUser & { clientId: number };

export interface CollabSession {
  ydoc: Y.Doc;
  provider: HocuspocusProvider;
  status: CollabStatus;
  /** initial server sync done (or content loaded from IndexedDB) */
  synced: boolean;
  /** server said read-only, role < editor, or access was revoked */
  readOnly: boolean;
  /** others present (self excluded, one entry per user id: the most recently active) */
  users: PresenceUser[];
  meta: Y.Map<unknown>;
  /** set when the server refused the connection (e.g. access revoked) */
  error: string | null;
}

export const collabUrl = () => {
  const { protocol, host } = window.location;
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}${COLLAB_PATH}`;
};

/** Extract unique remote users from awareness states (pure; exported for tests). */
export function presenceFromStates(
  states: Map<number, Record<string, unknown>> | Array<[number, Record<string, unknown>]>,
  selfClientId: number,
  selfUserId: string,
  lastUpdated: (clientId: number) => number = () => 0,
): PresenceUser[] {
  const byUser = new Map<string, { u: PresenceUser; at: number }>();
  for (const [clientId, state] of states instanceof Map ? states.entries() : states) {
    if (clientId === selfClientId) continue;
    const u = state?.user as AwarenessUser | undefined;
    if (!u || typeof u.id !== 'string' || u.id === selfUserId) continue;
    // Same person in several tabs: keep the most recently active client.
    const at = lastUpdated(clientId);
    const prev = byUser.get(u.id);
    if (prev && prev.at > at) continue;
    byUser.set(u.id, { u: { ...u, clientId }, at });
  }
  return [...byUser.values()].map((x) => x.u).sort((a, b) => a.name.localeCompare(b.name));
}

const sameUsers = (a: PresenceUser[], b: PresenceUser[]) =>
  a.length === b.length &&
  a.every((u, i) => {
    const o = b[i]!;
    return u.clientId === o.clientId && u.id === o.id && u.name === o.name && u.color === o.color && u.avatarUrl === o.avatarUrl && !!u.aiWriting === !!o.aiWriting;
  });

export function useCollab(docId: string, user: User, role: Role): CollabSession | null {
  const [session, setSession] = useState<{ ydoc: Y.Doc; provider: HocuspocusProvider } | null>(null);
  const [status, setStatus] = useState<CollabStatus>('connecting');
  const [synced, setSynced] = useState(false);
  const [serverReadOnly, setServerReadOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<PresenceUser[]>([]);
  const userRef = useRef(user);
  userRef.current = user;

  useEffect(() => {
    const ydoc = new Y.Doc();
    let disposed = false;
    const idb = new IndexeddbPersistence(`inkwell-${docId}`, ydoc);
    idb.on('synced', () => {
      // Offline: show cached content even if the socket is not up yet.
      if (!disposed && ydoc.getXmlFragment('default').length > 0) setSynced(true);
    });

    const provider = new HocuspocusProvider({
      url: collabUrl(),
      name: docId,
      document: ydoc,
      token: 'cookie',
      onStatus: ({ status: s }) => {
        if (disposed) return;
        setStatus(s === WebSocketStatus.Connected ? 'connected' : s === WebSocketStatus.Connecting ? 'connecting' : 'disconnected');
      },
      onSynced: ({ state }) => !disposed && state && setSynced(true),
      onAuthenticated: ({ scope }) => {
        if (disposed) return;
        setError(null);
        setServerReadOnly(scope === 'readonly');
      },
      onAuthenticationFailed: ({ reason }) => {
        if (disposed) return;
        setServerReadOnly(true);
        setError(reason === 'unauthorized' ? 'Your session expired. Sign in again to keep editing.' : 'You no longer have access to this document.');
      },
    });

    const u = userRef.current;
    provider.setAwarenessField('user', { id: u.id, name: u.name, color: u.color, avatarUrl: u.avatarUrl } satisfies AwarenessUser);

    const awareness = provider.awareness!;
    const onAwareness = () => {
      const next = presenceFromStates(awareness.getStates() as Map<number, Record<string, unknown>>, ydoc.clientID, userRef.current.id);
      setUsers((prev) => (sameUsers(prev, next) ? prev : next));
    };
    awareness.on('change', onAwareness);

    setSession({ ydoc, provider });
    setStatus('connecting');
    setSynced(false);
    setServerReadOnly(false);
    setError(null);
    setUsers([]);

    return () => {
      disposed = true;
      awareness.off('change', onAwareness);
      provider.destroy();
      void idb.destroy();
      ydoc.destroy();
      setSession(null);
    };
  }, [docId]);

  // Keep identity in sync if the profile changes mid-session.
  useEffect(() => {
    session?.provider.setAwarenessField('user', { id: user.id, name: user.name, color: user.color, avatarUrl: user.avatarUrl });
  }, [session, user.id, user.name, user.color, user.avatarUrl]);

  return useMemo(() => {
    if (!session) return null;
    return {
      ydoc: session.ydoc,
      provider: session.provider,
      status,
      synced,
      readOnly: !canEdit(role) || serverReadOnly || !!error,
      users,
      meta: session.ydoc.getMap(YMETA_MAP),
      error,
    };
  }, [session, status, synced, role, serverReadOnly, error, users]);
}

/** Subscribe to one key of the Y meta map (re-renders only when it changes). */
export function useMetaValue<T = unknown>(meta: Y.Map<unknown> | null | undefined, key: string): T | undefined {
  const [value, setValue] = useState<T | undefined>(() => meta?.get(key) as T | undefined);
  useEffect(() => {
    if (!meta) return;
    setValue(meta.get(key) as T | undefined);
    const fn = (e: Y.YMapEvent<unknown>) => {
      if (e.keysChanged.has(key)) setValue(meta.get(key) as T | undefined);
    };
    meta.observe(fn);
    return () => meta.unobserve(fn);
  }, [meta, key]);
  return value;
}
