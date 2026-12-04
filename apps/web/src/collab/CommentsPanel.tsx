import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, useEditorState, type Editor } from '@tiptap/react';
import { X, ChevronDown, ChevronUp, RotateCcw, Flag, MessageSquare, MoreVertical, AtSign, Reply } from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { toast } from '@/components/ui/toast';
import { cn } from '@/components/ui/cn';
import { DropdownMenuPrimitive as M } from '@/components/ui';
import { useCollab, commentFocusKey, getCommentFocus, type CommentMsg, type CommentThread } from '@/collab';
import { CommentFocus } from '@/collab/commentFocus';
import { nanoid } from 'nanoid';
import { useSearchParams } from 'react-router-dom';
import * as Y from 'yjs';
import { absolutePositionToRelativePosition, ySyncPluginKey } from '@tiptap/y-tiptap';
import { useEditorUi } from '@/editor/store';
import { type User } from '@inkwell/shared';
import { CommentBody, MentionTextarea, deserializeMentions, serializeMentions, type PickedMention } from './mentions';

interface CommentsPanelProps {
  editor: Editor;
  docId: string;
  role: 'owner' | 'editor' | 'commenter' | 'viewer';
  user: User;
  open: boolean;
  onClose: () => void;
}

const canComment = (r: string) => r !== 'viewer';

export function CommentsPanel({ editor, docId, role, user, open, onClose }: CommentsPanelProps) {
  const queryClient = useQueryClient();
  const composerOpen = useEditorUi(s => s.composerOpen);
  const setComposerOpen = useEditorUi(s => s.setComposerOpen);
  const [threads, setThreads] = useState<CommentThread[]>([]);
  const [showResolved, setShowResolved] = useState(false);
  const [composerThreadId, setComposerThreadId] = useState<string | null>(null);
  const [composerAnchor, setComposerAnchor] = useState<{ from: number; to: number } | null>(null);
  const [composerQuote, setComposerQuote] = useState('');

  const { data: fetchedThreads, isLoading, refetch } = useQuery({
    queryKey: ['comments', docId],
    queryFn: () => api.get<CommentThread[]>(`/api/docs/${docId}/comments`),
    enabled: open,
    refetchInterval: 5000,
  });

  useEffect(() => {
    if (fetchedThreads) setThreads(fetchedThreads);
  }, [fetchedThreads]);

  // Deep link from a notification: /d/:id?comment=<threadId>
  const [params, setParams] = useSearchParams();
  const linkedThread = params.get('comment');
  const [targetThread, setTargetThread] = useState<string | null>(null);
  // 1) consume the query param once threads are known
  useEffect(() => {
    if (!linkedThread || !fetchedThreads) return;
    const t = fetchedThreads.find(x => x.id === linkedThread);
    const next = new URLSearchParams(params);
    next.delete('comment');
    setParams(next, { replace: true });
    if (!t) {
      toast.info('That comment was deleted');
      return;
    }
    if (t.resolved) setShowResolved(true);
    setTargetThread(t.id);
  }, [linkedThread, fetchedThreads, params, setParams]);
  // 2) focus its anchor; it may only appear once the collaborative doc has synced, so retry on updates
  useEffect(() => {
    if (!targetThread) return;
    const reveal = () =>
      document.querySelector<HTMLElement>(`[data-thread-id="${CSS.escape(targetThread)}"]`)?.scrollIntoView({ block: 'nearest' });
    const done = () => {
      setTargetThread(null);
      requestAnimationFrame(reveal);
    };
    if (editor.commands.focusCommentThread(targetThread)) {
      done();
      return;
    }
    const onUpdate = () => {
      if (editor.commands.focusCommentThread(targetThread)) done();
    };
    const timer = setTimeout(done, 8000);
    editor.on('update', onUpdate);
    return () => {
      clearTimeout(timer);
      editor.off('update', onUpdate);
    };
  }, [targetThread, editor]);

  const createThread = useMutation({
    mutationFn: (input: { id: string; quote: string; body: string; anchor?: { from: any; to: any } }) =>
      api.post(`/api/docs/${docId}/comments`, input),
    onSuccess: () => {
      refetch();
      setComposerOpen(false);
      setComposerThreadId(null);
      setComposerAnchor(null);
      setComposerQuote('');
    },
    onError: (e: Error) => toast.error(`Couldn't add comment: ${e.message}`),
  });

  const reply = useMutation({
    mutationFn: (input: { threadId: string; body: string }) =>
      api.post(`/api/docs/${docId}/comments/${input.threadId}/replies`, { body: input.body }),
    onSuccess: () => refetch(),
    onError: (e: Error) => toast.error(`Couldn't reply: ${e.message}`),
  });

  const updateThread = useMutation({
    mutationFn: (input: { threadId: string; resolved: boolean }) =>
      api.patch(`/api/docs/${docId}/comments/${input.threadId}`, { resolved: input.resolved }),
    onSuccess: () => refetch(),
    onError: (e: Error) => toast.error(`Couldn't update: ${e.message}`),
  });

  const deleteThread = useMutation({
    mutationFn: (threadId: string) => api.del(`/api/docs/${docId}/comments/${threadId}`),
    onSuccess: () => refetch(),
    onError: (e: Error) => toast.error(`Couldn't delete: ${e.message}`),
  });

  const deleteComment = useMutation({
    mutationFn: (input: { threadId: string; commentId: string }) =>
      api.del(`/api/docs/${docId}/comments/${input.threadId}/${input.commentId}`),
    onSuccess: () => refetch(),
    onError: (e: Error) => toast.error(`Couldn't delete: ${e.message}`),
  });

  const editComment = useMutation({
    mutationFn: (input: { threadId: string; commentId: string; body: string }) =>
      api.patch(`/api/docs/${docId}/comments/${input.threadId}/${input.commentId}`, { body: input.body }),
    onSuccess: () => refetch(),
    onError: (e: Error) => toast.error(`Couldn't edit: ${e.message}`),
  });

  const startComposer = useCallback((threadId?: string, anchor?: { from: number; to: number }, quote?: string) => {
    setComposerThreadId(threadId ?? null);
    setComposerAnchor(anchor ?? null);
    setComposerQuote(quote ?? '');
    setComposerOpen(true);
  }, [setComposerOpen]);

  const handleAddComment = useCallback(async () => {
    if (!composerThreadId) {
      const threadId = nanoid();
      const sel = editor.state.selection;
      const anchor = { from: sel.from, to: sel.to };
      const quote = editor.state.doc.textBetween(sel.from, sel.to, ' ');
      createThread.mutate({ id: threadId, quote, body: '', anchor: relativeAnchor(editor, anchor.from, anchor.to) });
    } else {
      reply.mutate({ threadId: composerThreadId, body: '' });
    }
  }, [composerThreadId, editor, createThread, reply]);

  const focusThread = useCallback((threadId: string, from: number, to: number) => {
    editor.commands.focusComment(threadId, from, to);
  }, [editor]);

  if (!open) return null;

  const visibleThreads = threads.filter(t => showResolved || !t.resolved);

  return (
    <div className="ink-comments-panel">
      <div className="ink-comments-panel__header">
        <h2>Comments</h2>
        <div className="flex items-center gap-2">
          <label className="ink-comments-panel__toggle">
            <input
              type="checkbox"
              checked={showResolved}
              onChange={e => setShowResolved(e.target.checked)}
            />
            <span>Show resolved</span>
          </label>
          <button
            type="button"
            className="ink-btn ink-btn--ghost ink-btn--xs"
            onClick={() => startComposer()}
            disabled={!canComment(role)}
          >
            <MessageSquare className="size-3.5" />
            <span>New</span>
          </button>
          <button
            type="button"
            className="ink-btn ink-btn--ghost ink-btn--xs"
            onClick={onClose}
            aria-label="Close comments"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {composerOpen && (
        <Composer
          editor={editor}
          docId={docId}
          role={role}
          user={user}
          threadId={composerThreadId}
          anchor={composerAnchor}
          quote={composerQuote}
          onCancel={() => { setComposerOpen(false); setComposerThreadId(null); setComposerAnchor(null); setComposerQuote(''); }}
          onSubmit={async (body) => {
            if (composerThreadId) {
              await reply.mutateAsync({ threadId: composerThreadId, body });
            } else {
              const threadId = nanoid();
              const anchor = composerAnchor ?? { from: editor.state.selection.from, to: editor.state.selection.to };
              const quote = composerQuote || editor.state.doc.textBetween(anchor.from, anchor.to, ' ');
              await createThread.mutateAsync({ id: threadId, quote, body, anchor: relativeAnchor(editor, anchor.from, anchor.to) });
            }
          }}
        />
      )}

      <div className="ink-comments-panel__list" role="list" aria-label="Comment threads">
        {isLoading ? (
          <div className="ink-comments-panel__loading">Loading comments…</div>
        ) : visibleThreads.length === 0 ? (
          <div className="ink-comments-panel__empty">
            {showResolved ? 'No comments yet.' : 'No comments yet. Start a discussion!'}
          </div>
        ) : (
          visibleThreads.map(thread => (
            <CommentThreadItem
              key={thread.id}
              thread={thread}
              editor={editor}
              docId={docId}
              role={role}
              user={user}
              onFocus={focusThread}
              onReply={() => startComposer(thread.id)}
              onResolve={resolved => updateThread.mutate({ threadId: thread.id, resolved })}
              onDelete={() => { if (confirm('Delete this thread?')) deleteThread.mutate(thread.id); }}
              onEditComment={editComment.mutate}
              onDeleteComment={deleteComment.mutate}
            />
          ))
        )}
      </div>
    </div>
  );
}

interface ComposerProps {
  editor: Editor;
  docId: string;
  role: string;
  user: User;
  threadId: string | null;
  anchor: { from: number; to: number } | null;
  quote: string;
  onCancel: () => void;
  onSubmit: (body: string) => Promise<void>;
}

function Composer({ docId, user, threadId, quote, onCancel, onSubmit }: ComposerProps) {
  const [body, setBody] = useState('');
  const [picked, setPicked] = useState<PickedMention[]>([]);
  const [sending, setSending] = useState(false);

  const submit = async () => {
    const text = body.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await onSubmit(serializeMentions(text, picked));
    } catch {
      /* the mutation's onError already toasted */
    } finally {
      setSending(false);
    }
  };

  /** Insert "@" at the caret and let the picker take over. */
  const startMention = () => {
    const ta = document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null;
    setBody((b) => (b && !/\s$/.test(b) ? `${b} @` : `${b}@`));
    requestAnimationFrame(() => {
      const el = (ta ?? document.querySelector<HTMLTextAreaElement>('.ink-comment-composer__textarea'));
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      el.dispatchEvent(new Event('select', { bubbles: true }));
    });
  };

  return (
    <form
      className="ink-comment-composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="ink-comment-composer__header">
        <div className="flex items-center gap-2">
          <img src={user.avatarUrl ?? undefined} alt="" className="ink-comment-composer__avatar" />
          <span className="ink-comment-composer__name">{user.name}</span>
          {threadId && <span className="ink-comment-composer__reply-badge">Replying</span>}
        </div>
        <button type="button" className="ink-btn ink-btn--ghost ink-btn--xs" onClick={onCancel}>Cancel</button>
      </div>
      <div className="ink-comment-composer__quote">{quote}</div>
      <MentionTextarea
        docId={docId}
        value={body}
        onChange={setBody}
        picked={picked}
        onPickedChange={setPicked}
        onSubmit={() => void submit()}
        onCancel={onCancel}
        placeholder={threadId ? 'Reply or add others with @' : 'Comment or add others with @'}
        aria-label={threadId ? 'Reply' : 'Comment'}
        className="ink-comment-composer__textarea"
        autoFocus
      />
      <div className="ink-comment-composer__actions">
        <button type="button" className="ink-btn ink-btn--ghost ink-btn--xs" onMouseDown={(e) => e.preventDefault()} onClick={startMention}>
          <AtSign className="size-3.5" aria-hidden />
          <span>Mention</span>
        </button>
        <div className="flex-1" />
        <button type="submit" className="ink-btn ink-btn--primary ink-btn--sm" disabled={!body.trim() || sending}>
          {threadId ? 'Reply' : 'Comment'}
        </button>
      </div>
    </form>
  );
}

interface CommentThreadItemProps {
  thread: CommentThread;
  editor: Editor;
  docId: string;
  role: string;
  user: User;
  onFocus: (threadId: string, from: number, to: number) => void;
  onReply: () => void;
  onResolve: (resolved: boolean) => void;
  onDelete: () => void;
  onEditComment: (input: { threadId: string; commentId: string; body: string }) => void;
  onDeleteComment: (input: { threadId: string; commentId: string }) => void;
}

function CommentThreadItem({
  thread,
  editor,
  docId,
  role,
  user,
  onFocus,
  onReply,
  onResolve,
  onDelete,
  onEditComment,
  onDeleteComment,
}: CommentThreadItemProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [showMenu, setShowMenu] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);

  const isAuthor = (comment: CommentMsg) => comment.authorId === user.id;
  const canDeleteThread = role === 'owner' || thread.comments[0]?.authorId === user.id;
  const canResolve = role !== 'viewer';

  const isActive = useEditorState({ editor, selector: ({ editor: e }) => getCommentFocus(e).threadId === thread.id });

  const handleFocus = (e: React.MouseEvent) => {
    // Don't steal clicks meant for the thread's own controls.
    if ((e.target as HTMLElement).closest('button, a, input, textarea, [role="menuitem"]')) return;
    if (editor.commands.focusCommentThread(thread.id)) return;
    const commentFocus = getCommentFocus(editor);
    if (commentFocus.threadId === thread.id) onFocus(thread.id, commentFocus.from, commentFocus.to);
  };

  useEffect(() => {
    if (isActive) threadRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [isActive]);

  return (
    <article
      ref={threadRef}
      className={cn('ink-comment-thread', thread.resolved && 'ink-comment-thread--resolved', isActive && 'is-active')}
      data-thread-id={thread.id}
      aria-current={isActive || undefined}
      onClick={handleFocus}
    >
      {thread.comments.map(comment => (
        <div key={comment.id} className="ink-comment">
          <div className="ink-comment__header">
            <img src={comment.authorAvatar ?? undefined} alt="" className="ink-comment__avatar" />
            <div className="ink-comment__meta">
              <span className="ink-comment__author">{comment.authorName}</span>
              <time className="ink-comment__time" dateTime={comment.createdAt}>
                {new Date(comment.createdAt).toLocaleString()}
              </time>
            </div>
            {isAuthor(comment) && (
              <M.Root>
                <M.Trigger asChild>
                  <button type="button" className="ink-comment__menu-btn" aria-label="Comment options">
                    <MoreVertical className="size-3.5" />
                  </button>
                </M.Trigger>
                <M.Portal>
                  <M.Content className="ink-dropdown" align="end">
                    {!editingId && (
                      <>
                        <M.Item onSelect={() => { setEditingId(comment.id); setEditBody(deserializeMentions(comment.body, comment.mentions)); }}>
                          <RotateCcw className="size-3.5" /> Edit
                        </M.Item>
                        <M.Item onSelect={() => { if (confirm('Delete this comment?')) onDeleteComment({ threadId: thread.id, commentId: comment.id }); }}>
                          <Flag className="size-3.5" /> Delete
                        </M.Item>
                      </>
                    )}
                    {editingId === comment.id && (
                      <>
                        <M.Item onSelect={() => { onEditComment({ threadId: thread.id, commentId: comment.id, body: reserialize(editBody, comment) }); setEditingId(null); }}>
                          <RotateCcw className="size-3.5" /> Save
                        </M.Item>
                        <M.Item onSelect={() => setEditingId(null)}><X className="size-3.5" /> Cancel</M.Item>
                      </>
                    )}
                  </M.Content>
                </M.Portal>
              </M.Root>
            )}
          </div>
          {editingId === comment.id ? (
            <textarea
              value={editBody}
              onChange={e => setEditBody(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onEditComment({ threadId: thread.id, commentId: comment.id, body: reserialize(editBody, comment) }); setEditingId(null); } else if (e.key === 'Escape') setEditingId(null); }}
              aria-label="Edit comment"
              className="ink-comment__edit-textarea"
              autoFocus
              rows={3}
            />
          ) : (
            <div className={cn('ink-comment__body', comment.mentions?.length && 'ink-comment__body--has-mentions')}>
              <CommentBody body={comment.body} mentions={comment.mentions} />
            </div>
          )}
          <div className="ink-comment__actions">
            <button type="button" className="ink-comment__action-btn" onClick={onReply}>
              <Reply className="size-3.5" /> Reply
            </button>
          </div>
        </div>
      ))}
      {canResolve && (
        <div className="ink-comment-thread__resolve">
          <button
            type="button"
            className={cn('ink-btn ink-btn--ghost ink-btn--xs', thread.resolved && 'ink-btn--primary')}
            onClick={() => onResolve(!thread.resolved)}
          >
            {thread.resolved ? (
              <>
                <RotateCcw className="size-3.5" />
                <span>Reopen</span>
              </>
            ) : (
              <>
                <Flag className="size-3.5" />
                <span>Resolve</span>
              </>
            )}
          </button>
        </div>
      )}
      {canDeleteThread && (
        <div className="ink-comment-thread__delete">
          <button type="button" className="ink-btn ink-btn--ghost ink-btn--xs ink-btn--danger" onClick={onDelete}>
            <Flag className="size-3.5" /> Delete thread
          </button>
        </div>
      )}
    </article>
  );
}

/**
 * The server writes the thread's `comment` mark into the Y.Doc (so commenters,
 * who are read-only, can anchor too). It needs Yjs relative positions
 * (Y.relativePositionToJSON), not ProseMirror offsets.
 */
export function relativeAnchor(editor: Editor, from: number, to: number): { from: unknown; to: unknown } | undefined {
  const binding = ySyncPluginKey.getState(editor.state)?.binding;
  if (!binding || from >= to) return undefined;
  return {
    from: Y.relativePositionToJSON(absolutePositionToRelativePosition(from, binding.type, binding.mapping)),
    to: Y.relativePositionToJSON(absolutePositionToRelativePosition(to, binding.type, binding.mapping)),
  };
}

/** Edited text shows "@Name"; turn the comment's existing mentions back into tokens. */
function reserialize(text: string, comment: CommentMsg): string {
  return serializeMentions(text, (comment.mentions ?? []).map((m) => ({ ...m, email: '' })));
}

export function useAddComment(editor: Editor, docId: string, role: string) {
  return useCallback(async (body: string) => {
    if (role === 'viewer') return;
    const { from, to } = editor.state.selection;
    const threadId = nanoid();
    const quote = editor.state.doc.textBetween(from, to, ' ');
    const anchor = relativeAnchor(editor, from, to);
    await api.post(`/api/docs/${docId}/comments`, { id: threadId, quote, body, anchor });
  }, [editor, docId, role]);
}