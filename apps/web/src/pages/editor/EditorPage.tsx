/**
 * /d/:docId — the document editor.
 *
 * Three layers, so every hook runs unconditionally in its own component:
 *  1. EditorPage   – resolves access (AccessGate / not found / granted).
 *  2. EditorShell  – owns the live collaboration session (Yjs + Hocuspocus).
 *  3. EditorView   – owns the Tiptap editor and renders the full Docs-style chrome.
 */
import { Suspense, forwardRef, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import { common, createLowlight } from 'lowlight';
import {
  Clock,
  Cloud,
  CloudCheck,
  CloudOff,
  CloudUpload,
  Eye,
  FileQuestion,
  LogOut,
  MessageSquare,
  MessageSquarePlus,
  MoreVertical,
  Share2,
  ShieldCheck,
  Star,
  Home,
} from 'lucide-react';
import { canComment as roleCanComment, canEdit as roleCanEdit, type DocMeta, type Role, type User } from '@inkwell/shared';

import { ApiError, api } from '@/lib/api';
import { meKey, useAuthConfig, useMe, FullPageSpinner } from '@/lib/auth';
import { Avatar, Button, Dialog, IconButton, LogoMark, Menu, MenuItem, MenuSeparator, ThemeToggle, cn } from '@/components/ui';
import { toast } from '@/components/ui/toast';

import { MenuBar } from '@/editor/MenuBar';
import { Toolbar } from '@/editor/Toolbar';
import { FindBar } from '@/editor/FindBar';
import { StatusBar } from '@/editor/StatusBar';
import { Outline } from '@/editor/Outline';
import { EditorDialogs } from '@/editor/dialogs/EditorDialogs';
import { FootnotesSection } from '@/editor/nodeviews/FootnoteView';
import { buildExtensions } from '@/editor/extensions';
import { editorUi, useEditorUi, useEffectiveZoom } from '@/editor/store';
import { normalizePageSetup, pageInches, renderTokens } from '@/editor/pageSetup';
import { applySuggestionMode } from '@/editor/integrations';
import { RESTRICTED_MESSAGE } from '@/editor/actions';
import { DEFAULT_TITLE, deriveTitle } from '@/editor/autoTitle';
import { useCollab, useCommentCount, useMetaValue, type CollabSession } from '@/collab';
import { PresenceAvatars } from '@/collab/PresenceAvatars';
import { AccessGate, NotificationsBell, RequestEditAccessButton } from '@/sharing';
import { accessKey, fetchAccess } from '@/sharing/common';
import { AiBubbleItems, AiCommandPalette, AiInlinePreview } from '@/ai';
import { formatBytes, useStorageUsage } from '@/storage/useStorage';
import '@/editor/editor.css';

const CommentsPanel = lazy(() => import('@/collab/CommentsPanel').then((m) => ({ default: m.CommentsPanel })));
const SuggestionsPanel = lazy(() => import('@/collab/SuggestionsPanel').then((m) => ({ default: m.SuggestionsPanel })));
const VersionHistoryPanel = lazy(() => import('@/collab/VersionHistoryPanel').then((m) => ({ default: m.VersionHistoryPanel })));
const AiChatPanel = lazy(() => import('@/ai/AiChatPanel').then((m) => ({ default: m.AiChatPanel })));

const lowlight = createLowlight(common);
/** Top-level blocks (~200 pages) above which off-screen rendering is skipped. */
const LARGE_DOC_BLOCKS = 1000;
/** ~500 words of 11pt text on a Letter page (measured: 3,180 chars/page). */
const CHARS_PER_PAGE = 3000;

// ------------------------------------------------------------------ 1. access

export default function EditorPage() {
  const { docId = '' } = useParams<{ docId: string }>();
  const me = useMe().data?.user ?? null;
  const qc = useQueryClient();

  const access = useQuery({
    queryKey: accessKey(docId),
    queryFn: () => fetchAccess(docId),
    enabled: !!docId && !!me,
    retry: (n, e) => !(e instanceof ApiError && (e.status === 404 || e.status === 401 || e.status === 403)) && n < 2,
    refetchOnWindowFocus: false,
  });

  const onGranted = useCallback(() => {
    void qc.invalidateQueries({ queryKey: accessKey(docId) });
  }, [qc, docId]);

  if (!me) return <FullPageSpinner />;
  if (access.isPending) return <FullPageSpinner />;
  if (access.isError) {
    const status = access.error instanceof ApiError ? access.error.status : 0;
    return <NotFound message={status === 404 ? undefined : access.error.message} />;
  }
  if (access.data.access === 'none') return <AccessGate docId={docId} onGranted={onGranted} />;
  return <EditorShell key={docId} docId={docId} initialDoc={access.data.doc} user={me} />;
}

function NotFound({ message }: { message?: string }) {
  return (
    <div className="grid h-dvh place-items-center bg-[var(--app-bg)] p-6">
      <div className="max-w-sm text-center">
        <FileQuestion className="mx-auto mb-4 size-10 text-[var(--muted)]" aria-hidden />
        <h1 className="mb-2 text-xl font-semibold">{message ? 'Couldn’t open this document' : 'Document not found'}</h1>
        <p className="mb-6 text-[14px] text-[var(--muted)]">
          {message ?? 'It may have been deleted, or the link is wrong. Check the address and try again.'}
        </p>
        <Link to="/" className="inline-flex h-9 items-center rounded-[var(--radius-md)] bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]">
          Go to Inkwell home
        </Link>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 2. session

function EditorShell({ docId, initialDoc, user }: { docId: string; initialDoc: DocMeta; user: User }) {
  // Fresh editor UI state for every document.
  useState(() => {
    editorUi().reset();
    return null;
  });

  const meta = useQuery({
    queryKey: ['doc-meta', docId],
    queryFn: () => api.get<DocMeta>(`/api/docs/${docId}`),
    initialData: initialDoc,
    staleTime: 0,
  });
  const doc = meta.data ?? initialDoc;
  const session = useCollab(docId, user, doc.role);

  if (!session) return <FullPageSpinner />;
  return <EditorView docId={docId} doc={doc} user={user} session={session} />;
}

// ------------------------------------------------------------------ 3. editor

interface ViewProps {
  docId: string;
  doc: DocMeta;
  user: User;
  session: CollabSession;
}

function EditorView({ docId, doc, user, session }: ViewProps) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const aiEnabled = useAuthConfig().data?.ai?.enabled ?? false;

  const role: Role = doc.role;
  const canEdit = roleCanEdit(role);
  const canComment = roleCanComment(role);
  const isOwner = role === 'owner';
  const canShare = doc.canShare ?? isOwner;
  const restricted = !!doc.restrictDownload && !canEdit;

  const mode = useEditorUi((s) => s.mode);
  const rightPanel = useEditorUi((s) => s.rightPanel);
  const setRightPanel = useEditorUi((s) => s.setRightPanel);
  const historyOpen = useEditorUi((s) => s.historyOpen);
  const setHistoryOpen = useEditorUi((s) => s.setHistoryOpen);
  const composerOpen = useEditorUi((s) => s.composerOpen);
  const zoom = useEffectiveZoom();
  const pageCount = useEditorUi((s) => s.pageCount);

  // ---- editor instance (rebuilt only when the collab session changes)
  const extensions = useMemo(
    () => buildExtensions({ docId, ydoc: session.ydoc, provider: session.provider, user, lowlight }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [docId, session.ydoc, session.provider],
  );
  const editable = canEdit && !session.readOnly && mode !== 'viewing';
  const editor = useEditor(
    {
      extensions,
      editable,
      shouldRerenderOnTransaction: false,
      editorProps: {
        // A function of state so the "large" class lands in the same DOM update as the content:
        // adding content-visibility to blocks that were already laid out costs ~0.5 ms each
        // (≈20 s+ for a 7,700-page doc).
        attributes: (state) => ({
          class: state.doc.childCount > LARGE_DOC_BLOCKS ? 'ink-prose ink-prose--large' : 'ink-prose',
          spellcheck: 'true',
          'aria-label': 'Document body',
          'aria-multiline': 'true',
          role: 'textbox',
        }),
      },
    },
    [extensions],
  );

  useEffect(() => {
    if (editor && !editor.isDestroyed && editor.isEditable !== editable) editor.setEditable(editable);
  }, [editor, editable]);

  // Suggesting mode ↔ plugin; non-editors can never be in editing/suggesting.
  const prevCanEdit = useRef(canEdit);
  useEffect(() => {
    if (!canEdit && mode !== 'viewing') editorUi().setMode('viewing');
    // Live upgrade (request approved / grant added): switch into editing like Docs does.
    if (canEdit && !prevCanEdit.current) {
      editorUi().setMode('editing');
      toast.success('You can now edit this document');
    }
    prevCanEdit.current = canEdit;
  }, [canEdit, mode]);
  useEffect(() => {
    if (editor && !editor.isDestroyed) applySuggestionMode(editor, mode === 'suggesting' && editable);
  }, [editor, mode, editable]);

  // ---- restrictions (viewers/commenters on "restrict download" docs)
  useEffect(() => {
    editorUi().setRestricted(restricted);
  }, [restricted]);
  useEffect(() => {
    if (!editor || !restricted) return;
    const dom = editor.view.dom;
    const block = (e: Event) => {
      e.preventDefault();
      toast.info(RESTRICTED_MESSAGE);
    };
    dom.addEventListener('copy', block);
    dom.addEventListener('cut', block);
    return () => {
      dom.removeEventListener('copy', block);
      dom.removeEventListener('cut', block);
    };
  }, [editor, restricted]);

  // ---- live role changes: the server re-authenticates the socket after a grant/revoke.
  useEffect(() => {
    const refresh = () => {
      void qc.invalidateQueries({ queryKey: ['doc-meta', docId] });
      void qc.invalidateQueries({ queryKey: accessKey(docId) });
    };
    session.provider.on('authenticated', refresh);
    session.provider.on('authenticationFailed', refresh);
    return () => {
      session.provider.off('authenticated', refresh);
      session.provider.off('authenticationFailed', refresh);
    };
  }, [session.provider, qc, docId]);
  useEffect(() => {
    if (session.error) toast.error(session.error);
  }, [session.error]);

  // ---- ?share=1 opens the share dialog (used by "Share" from the home list)
  useEffect(() => {
    if (params.get('share') === '1') {
      if (canShare) editorUi().openDialog('share');
      const next = new URLSearchParams(params);
      next.delete('share');
      setParams(next, { replace: true });
    }
  }, [params, setParams, canShare]);
  // ?comment=<threadId> (notification deep link): open the comments panel; CommentsPanel focuses the thread.
  useEffect(() => {
    if (params.get('comment')) editorUi().setRightPanel('comments');
  }, [params]);

  // New comment → reveal the comments panel.
  useEffect(() => {
    if (composerOpen && rightPanel !== 'comments') setRightPanel('comments');
  }, [composerOpen, rightPanel, setRightPanel]);

  // Global shortcuts that must work even when the editor isn't focused.
  const [savePulse, setSavePulse] = useState(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 's' && !e.shiftKey && !e.altKey) {
        // Saving is automatic: point at the live indicator instead of the browser's "Save page" dialog.
        e.preventDefault();
        setSavePulse((n) => n + 1);
      } else if (k === 'p') {
        e.preventDefault();
        if (editorUi().restricted) toast.info(RESTRICTED_MESSAGE);
        else window.print();
      } else if (e.altKey && e.shiftKey && k === 'h') {
        e.preventDefault();
        editorUi().setHistoryOpen(true);
      } else if (e.altKey && !e.shiftKey && e.code === 'KeyM' && canComment) {
        // ProseMirror ignores keydown in read-only views, so commenters need this global binding.
        e.preventDefault();
        editorUi().setComposerOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canComment]);

  // ---- page setup & title (live from the Y meta map)
  const rawSetup = useMetaValue<unknown>(session.meta, 'pageSetup');
  const pageSetup = useMemo(() => normalizePageSetup(rawSetup), [rawSetup]);
  const liveTitle = useMetaValue<string>(session.meta, 'title');
  const commentsRev = useMetaValue<unknown>(session.meta, 'commentsRev');
  const openComments = useCommentCount(docId, commentsRev);
  const title = (typeof liveTitle === 'string' && liveTitle.trim()) || doc.title;

  const togglePageless = useCallback(() => {
    session.meta.set('pageSetup', { ...pageSetup, pageless: !pageSetup.pageless });
  }, [session.meta, pageSetup]);

  // ---- page count estimate (page view)
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pageRef.current;
    if (!el || pageSetup.pageless) return;
    const measure = () => {
      const doc = editor && !editor.isDestroyed ? editor.state.doc : null;
      // large docs skip off-screen layout, so their height is a placeholder: estimate from text size
      if (doc && doc.childCount > LARGE_DOC_BLOCKS) return editorUi().setPageCount(Math.max(1, Math.round(doc.content.size / CHARS_PER_PAGE)));
      const minH = parseFloat(getComputedStyle(el).minHeight) || 1;
      editorUi().setPageCount(Math.max(1, Math.ceil(el.scrollHeight / minH - 0.01)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pageSetup, editor]);

  // ---- fit-to-width: shrink the sheet when the window is narrower than the page (Docs does the same).
  const canvasRef = useRef<HTMLElement>(null);
  const pageWidthIn = pageInches(pageSetup).w;
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    if (pageSetup.pageless) {
      editorUi().setFitScale(1);
      return;
    }
    const measure = () => {
      const cs = getComputedStyle(el);
      const avail = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      editorUi().setFitScale(avail > 0 ? avail / (pageWidthIn * 96) : 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pageSetup.pageless, pageWidthIn, editor]);

  // ---- title rename
  const titleRef = useRef<HTMLInputElement>(null);

  // Auto-title (Word/Notes style): until someone names the doc, its title follows the Title-styled block
  // or first line. 'autoTitle' remembers the last derived value, so any rename (here, the home list,
  // copy, import) makes the title differ from it and auto-naming stops; clearing the title resumes it.
  useEffect(() => {
    if (!editor || !canEdit || session.readOnly) return;
    const meta = session.meta;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      if (editor.isDestroyed || document.activeElement === titleRef.current) return;
      const cur = (meta.get('title') as string | undefined)?.trim() || DEFAULT_TITLE;
      if (cur !== DEFAULT_TITLE && cur !== meta.get('autoTitle')) return;
      const next = deriveTitle(editor.state.doc) || DEFAULT_TITLE;
      if (next === cur) return;
      session.ydoc.transact(() => {
        meta.set('title', next);
        meta.set('autoTitle', next);
      });
    };
    const onUpdate = () => {
      clearTimeout(timer);
      timer = setTimeout(apply, 800);
    };
    editor.on('update', onUpdate);
    return () => {
      clearTimeout(timer);
      editor.off('update', onUpdate);
    };
  }, [editor, canEdit, session.readOnly, session.meta, session.ydoc]);

  const renameTo = useCallback(
    async (next: string) => {
      const t = next.trim() || DEFAULT_TITLE;
      if (t === title) return;
      try {
        await api.patch(`/api/docs/${docId}`, { title: t });
        if (session.meta.get('title') !== t) session.meta.set('title', t);
        qc.setQueryData<DocMeta>(['doc-meta', docId], (d) => (d ? { ...d, title: t } : d));
        void qc.invalidateQueries({ queryKey: ['docs'] });
      } catch (e) {
        toast.error(`Couldn't rename: ${(e as Error).message}`);
      }
    },
    [docId, title, session.meta, qc],
  );

  const toggleStar = useCallback(async () => {
    try {
      const next = !doc.starred;
      qc.setQueryData<DocMeta>(['doc-meta', docId], (d) => (d ? { ...d, starred: next } : d));
      await api.patch(`/api/docs/${docId}`, { starred: next });
      void qc.invalidateQueries({ queryKey: ['docs'] });
    } catch (e) {
      void qc.invalidateQueries({ queryKey: ['doc-meta', docId] });
      toast.error(`Couldn't update star: ${(e as Error).message}`);
    }
  }, [doc.starred, docId, qc]);

  const [confirmTrash, setConfirmTrash] = useState(false);
  const trash = useCallback(async () => {
    try {
      await api.patch(`/api/docs/${docId}`, { trashed: true });
      void qc.invalidateQueries({ queryKey: ['docs'] });
      toast.success('Moved to trash');
      navigate('/');
    } catch (e) {
      toast.error(`Couldn't move to trash: ${(e as Error).message}`);
    }
  }, [docId, qc, navigate]);

  if (!editor) return <FullPageSpinner />;

  const dims = pageInches(pageSetup);
  const pageStyle = {
    '--page-w': `${dims.w}in`,
    '--page-h': `${dims.h}in`,
    '--m-top': `${pageSetup.margins.top}in`,
    '--m-right': `${pageSetup.margins.right}in`,
    '--m-bottom': `${pageSetup.margins.bottom}in`,
    '--m-left': `${pageSetup.margins.left}in`,
    zoom,
  } as CSSProperties;
  const tokenVars = { page: 1, pages: pageCount, title };

  return (
    <div className={cn('ink-editor-page', restricted && 'ink-editor-page--restricted')}>
      {/* ---------------------------------------------------------------- header */}
      <header className="ink-editor__header no-print">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <Link to="/" aria-label="Inkwell home" title="Inkwell home" className="mt-1 shrink-0 rounded-[var(--radius-sm)]">
            <LogoMark size={34} />
          </Link>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1">
              <TitleInput key={title} ref={titleRef} value={title} disabled={!canEdit} onCommit={renameTo} />
              <IconButton size="xs" aria-label={doc.starred ? 'Remove star' : 'Star'} tooltip active={doc.starred} onClick={toggleStar}>
                <Star className={cn(doc.starred && 'fill-[var(--star)] text-[var(--star)]')} />
              </IconButton>
              <SaveStatus session={session} pulse={savePulse} />
            </div>
            <MenuBar
              editor={editor}
              doc={{ ...doc, title }}
              canEdit={canEdit}
              canComment={canComment}
              isOwner={isOwner}
              canShare={canShare}
              pageless={pageSetup.pageless}
              onTogglePageless={togglePageless}
              onRename={() => {
                titleRef.current?.focus();
                titleRef.current?.select();
              }}
              onTrash={() => setConfirmTrash(true)}
              aiEnabled={aiEnabled}
            />
          </div>
        </div>

        <div className="ink-editor__actions flex shrink-0 items-center gap-1.5">
          <div className="ink-header-wide">
            <PresenceAvatars session={session} onFollow={(userId) => followUser(editor, session, userId)} />
          </div>
          <IconButton className="ink-header-wide" aria-label="Version history" shortcut="Mod+Alt+Shift+H" tooltip onClick={() => setHistoryOpen(true)}>
            <Clock />
          </IconButton>
          <Menu
            align="end"
            trigger={
              <IconButton className="ink-header-narrow" aria-label="More actions">
                <MoreVertical />
              </IconButton>
            }
          >
            <MenuItem icon={<Clock />} onSelect={() => setHistoryOpen(true)}>
              Version history
            </MenuItem>
            {session.users.length > 0 && <MenuSeparator />}
            {session.users.map((u) => (
              <MenuItem key={u.clientId} icon={<Avatar name={u.name} color={u.color} size={18} />} onSelect={() => followUser(editor, session, u.id)}>
                Go to {u.name}
              </MenuItem>
            ))}
          </Menu>
          <IconButton
            className="relative"
            aria-label={openComments ? `Comments (${openComments} open)` : 'Comments'}
            tooltip
            active={rightPanel === 'comments'}
            onClick={() => editorUi().toggleRightPanel('comments')}
          >
            <MessageSquare />
            {!!openComments && (
              <span className="ink-count-badge" aria-hidden>
                {openComments > 99 ? '99+' : openComments}
              </span>
            )}
          </IconButton>
          <RequestEditAccessButton docId={docId} role={role} />
          <Button
            variant="primary"
            size="sm"
            icon={<Share2 />}
            disabled={!canShare}
            title={canShare ? 'Share' : 'Only the owner (or editors, if allowed) can share'}
            onClick={() => editorUi().openDialog('share')}
            className="ink-editor__share rounded-full px-4"
            aria-label="Share"
          >
            <span className="ink-editor__share-label">Share</span>
          </Button>
          <NotificationsBell />
          <AccountMenu user={user} />
        </div>
      </header>

      <Toolbar editor={editor} canEdit={canEdit && !session.readOnly} canComment={canComment} />
      {isOwner && <OverQuotaNotice />}

      {/* ---------------------------------------------------------------- body */}
      <div className="ink-editor__body">
        <Outline editor={editor} />

        <main ref={canvasRef} className="ink-editor__canvas" aria-label="Document">
          {/* Zero-height sticky dock: keeps the find bar pinned while the canvas scrolls. */}
          <div className="ink-find-dock">
            <FindBar editor={editor} canEdit={editable} />
          </div>
          <div
            ref={pageRef}
            className={cn('ink-editor__page', pageSetup.pageless && 'ink-editor__page--pageless')}
            style={pageStyle}
          >
            {!pageSetup.pageless && pageSetup.header && (
              <div className="ink-editor__page-header" aria-hidden>
                {renderTokens(pageSetup.header, tokenVars)}
              </div>
            )}
            <EditorContent editor={editor} />
            <FootnotesSection editor={editor} />
            {!pageSetup.pageless && (pageSetup.footer || pageSetup.pageNumbers) && (
              <div className="ink-editor__page-footer" aria-hidden>
                {pageSetup.footer ? renderTokens(pageSetup.footer, tokenVars) : ''}
                {pageSetup.pageNumbers && <span className="ml-auto">{pageCount > 1 ? `1 of ${pageCount}` : '1'}</span>}
              </div>
            )}
          </div>
        </main>

        {rightPanel && (
          <aside className="ink-editor__sidepanel no-print" aria-label="Side panel">
            <Suspense fallback={<div className="grid flex-1 place-items-center p-6 text-sm text-[var(--muted)]">Loading…</div>}>
              {rightPanel === 'comments' && (
                <CommentsPanel editor={editor} docId={docId} role={role} user={user} open onClose={() => setRightPanel(null)} />
              )}
              {rightPanel === 'suggestions' && <SuggestionsPanel editor={editor} onClose={() => setRightPanel(null)} />}
              {rightPanel === 'ai' && aiEnabled && (
                <AiChatPanel editor={editor} docId={docId} open onClose={() => setRightPanel(null)} />
              )}
            </Suspense>
          </aside>
        )}
      </div>

      <StatusBar editor={editor} pageless={pageSetup.pageless} />

      {/* ---------------------------------------------------------------- floating UI */}
      <SelectionBubble editor={editor} docId={docId} canComment={canComment} aiEnabled={aiEnabled && editable} />
      {aiEnabled && editable && (
        <>
          <AiInlinePreview editor={editor} user={{ id: user.id, name: user.name }} />
          <AiCommandPalette editor={editor} docId={docId} />
        </>
      )}

      <EditorDialogs editor={editor} docId={docId} docTitle={title} meta={session.meta} canEdit={canEdit} />

      {historyOpen && (
        <Suspense fallback={null}>
          <VersionHistoryPanel docId={docId} ydoc={session.ydoc} role={role} onClose={() => setHistoryOpen(false)} />
        </Suspense>
      )}

      <Dialog
        open={confirmTrash}
        onOpenChange={setConfirmTrash}
        title="Move to trash?"
        description={`“${title}” will be moved to trash. You can restore it from Trash for 30 days.`}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmTrash(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmTrash(false);
                void trash();
              }}
            >
              Move to trash
            </Button>
          </>
        }
      />
    </div>
  );
}

// ------------------------------------------------------------------ pieces

/** Soft quota (user decision S7): editing continues, but the owner is told what is blocked. */
function OverQuotaNotice() {
  const { data } = useStorageUsage();
  if (!data || !data.quotaBytes || data.usedBytes < data.quotaBytes) return null;
  return (
    <div className="ink-editor__quota no-print" role="status">
      Your storage is full ({formatBytes(data.usedBytes)} of {formatBytes(data.quotaBytes)}). You can keep editing, but you can’t create, copy or import
      documents, upload files or save named versions. <Link to="/storage">Manage storage</Link>
    </div>
  );
}

const TitleInput = forwardRef<HTMLInputElement, { value: string; disabled: boolean; onCommit: (v: string) => void }>(function TitleInput(
  { value, disabled, onCommit },
  ref,
) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      ref={ref}
      type="text"
      className="ink-editor__title"
      value={draft}
      disabled={disabled}
      maxLength={200}
      aria-label="Document title"
      placeholder="Untitled document"
      size={Math.min(48, Math.max(8, draft.length + 1))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setDraft(value);
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
      }}
    />
  );
});

function SaveStatus({ session, pulse }: { session: CollabSession; pulse: number }) {
  const [unsynced, setUnsynced] = useState(0);
  useEffect(() => {
    const p = session.provider as unknown as {
      on: (ev: string, fn: (d: { number: number }) => void) => void;
      off: (ev: string, fn: (d: { number: number }) => void) => void;
    };
    const fn = (d: { number: number }) => setUnsynced(d?.number ?? 0);
    p.on('unsyncedChanges', fn);
    return () => p.off('unsyncedChanges', fn);
  }, [session.provider]);

  let label: string;
  let Icon = CloudCheck;
  let state = 'saved';
  if (session.status === 'disconnected') [label, Icon, state] = ['Offline · changes saved on this device', CloudOff, 'offline'];
  else if (session.status === 'connecting' || !session.synced) [label, Icon, state] = ['Connecting…', Cloud, 'pending'];
  else if (unsynced > 0) [label, Icon, state] = ['Saving…', CloudUpload, 'pending'];
  else label = 'Saved to Inkwell';
  if (session.readOnly && session.status === 'connected') [label, Icon, state] = [session.error ?? 'View only', Eye, 'saved'];

  return (
    // key: remounting restarts the Ctrl+S flash animation.
    <span
      key={pulse}
      className={cn('ink-editor__save-status', pulse > 0 && 'ink-editor__save-status--pulse')}
      data-state={state}
      role="status"
      aria-live="polite"
      title={label}
    >
      <Icon aria-hidden />
      <span className="ink-editor__save-label">{label}</span>
    </span>
  );
}

function AccountMenu({ user }: { user: User }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const signOut = async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      toast.error('Couldn’t sign out. Try again.');
      return;
    }
    qc.setQueryData(meKey, { user: null });
    navigate('/login', { replace: true });
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== meKey[0] && q.queryKey[0] !== 'auth-config' });
  };
  return (
    <Menu
      align="end"
      className="min-w-[240px]"
      trigger={
        <button type="button" aria-label={`Account: ${user.name}`} className="ml-1 rounded-full">
          <Avatar name={user.name} src={user.avatarUrl} color={user.color} size={32} />
        </button>
      }
    >
      <div className="flex items-center gap-3 px-2 py-2">
        <Avatar name={user.name} src={user.avatarUrl} color={user.color} size={36} />
        <div className="min-w-0">
          <div className="truncate text-[13.5px] font-medium">{user.name}</div>
          <div className="truncate text-[12px] text-[var(--muted)]">{user.email}</div>
        </div>
      </div>
      <div className="flex items-center justify-between px-2 pb-2 pt-1">
        <span className="text-[12.5px] text-[var(--muted)]">Theme</span>
        <ThemeToggle variant="segmented" />
      </div>
      <MenuSeparator />
      <MenuItem icon={<Home />} onSelect={() => navigate('/')}>
        All documents
      </MenuItem>
      {user.isAdmin && (
        <MenuItem icon={<ShieldCheck />} onSelect={() => navigate('/admin')}>
          Admin console
        </MenuItem>
      )}
      <MenuItem icon={<LogOut />} onSelect={signOut}>
        Sign out
      </MenuItem>
    </Menu>
  );
}

/** Floating toolbar on text selection: comment + AI actions. */
function SelectionBubble({ editor, docId, canComment, aiEnabled }: { editor: Editor; docId: string; canComment: boolean; aiEnabled: boolean }) {
  const show = useEditorState({ editor, selector: ({ editor: e }) => !e.state.selection.empty });
  if (!canComment && !aiEnabled) return null;
  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: 'top', offset: 8 }}
      shouldShow={({ editor: e, state }) => !state.selection.empty && e.view.hasFocus() && !e.isActive('image')}
    >
      {show && (
        <div className="ink-editor__bubble no-print" role="toolbar" aria-label="Selection actions">
          {canComment && (
            <IconButton size="xs" aria-label="Add comment" shortcut="Mod+Alt+M" tooltip tooltipSide="top" onClick={() => editorUi().setComposerOpen(true)}>
              <MessageSquarePlus />
            </IconButton>
          )}
          {aiEnabled && <AiBubbleItems editor={editor} docId={docId} />}
        </div>
      )}
    </BubbleMenu>
  );
}

/** Scroll to a collaborator's caret (rendered by CollaborationCaret with the user's name as label). */
function followUser(editor: Editor, session: CollabSession, userId: string) {
  const u = session.users.find((x) => x.id === userId);
  const label = u
    ? [...editor.view.dom.querySelectorAll<HTMLElement>('.collaboration-carets__label, .collaboration-cursor__label')].find((el) => el.textContent?.trim() === u.name)
    : undefined;
  if (label) label.scrollIntoView({ block: 'center', behavior: 'smooth' });
  else toast.info('That person isn’t in the document right now.');
}