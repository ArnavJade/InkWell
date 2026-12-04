/**
 * Open (unresolved) comment-thread count for the editor's header badge.
 *
 * Shares the `['comments', docId]` query with CommentsPanel, so opening the
 * panel reuses the cache. The server bumps `meta.commentsRev` in the Y.Doc
 * after every comment mutation (apps/server/src/collab/comments.ts), and this
 * hook refetches when that value changes.
 */
import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { CommentThread } from '@inkwell/shared';
import { api } from '@/lib/api';

export const commentsKey = (docId: string) => ['comments', docId] as const;

/**
 * @param commentsRev current `meta.commentsRev` (e.g. from `useMetaValue(session.meta, 'commentsRev')`).
 * @returns the number of unresolved threads, or null while loading / on error.
 */
export function useCommentCount(docId: string, commentsRev: unknown): number | null {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: commentsKey(docId),
    queryFn: () => api.get<CommentThread[]>(`/api/docs/${docId}/comments`),
    enabled: !!docId,
    select: (threads) => threads.filter((t) => !t.resolved).length,
    staleTime: 30_000,
  });

  const lastRev = useRef(commentsRev);
  useEffect(() => {
    if (lastRev.current === commentsRev) return;
    lastRev.current = commentsRev;
    void qc.invalidateQueries({ queryKey: commentsKey(docId) });
  }, [qc, docId, commentsRev]);

  return data ?? null;
}
