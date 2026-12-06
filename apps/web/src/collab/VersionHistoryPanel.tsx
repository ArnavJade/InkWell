/**
 * Version history: full-screen modal in the style of Google Docs.
 *
 *  ┌ top bar: ← close · selected version title · [Restore this version] ┐
 *  │ read-only page preview (left)        │ versions grouped by day (right) │
 *  └──────────────────────────────────────┴─────────────────────────────────┘
 *
 * REST (apps/server/src/collab/versions.ts): list, create (POST {name}),
 * rename (PATCH {name|null}), content (GET → { json }), restore, delete (owner
 * only: versions count toward the owner's storage). The preview is rendered from the snapshot's ProseMirror JSON
 * through the shared schema (./previewRender), never from server HTML.
 *
 * "Show changes" (default on) compares the selected version with the one saved
 * before it, git-diff style (./versionDiff): added words/blocks/media in green,
 * removed ones struck through in red, both shown in place.
 *
 * Accessibility: Radix Dialog gives the focus trap, Escape-to-close and focus
 * return to the opener; the restore confirmation is a nested Radix Dialog.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react';
import * as D from '@radix-ui/react-dialog';
import type { JSONContent } from '@tiptap/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bookmark, Check, FileClock, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import type * as Y from 'yjs';
import { YMETA_MAP, type Role, type VersionMeta } from '@inkwell/shared';
import { api } from '@/lib/api';
import { Avatar, Button, Dialog, IconButton, Spinner, cn, toast } from '@/components/ui';
import { isTextblock, renderVersion } from './previewRender';
import { diffDocs } from './versionDiff';

export interface VersionHistoryPanelProps {
  docId: string;
  ydoc: Y.Doc;
  role: Role;
  onClose: () => void;
}

interface VersionContent {
  json: JSONContent;
}

// ---------------------------------------------------------------- date helpers
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function dayLabel(d: Date): string {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(d) === dayKey(today)) return 'Today';
  if (dayKey(d) === dayKey(yesterday)) return 'Yesterday';
  return d.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
}

const timeLabel = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

const fullLabel = (d: Date) =>
  d.toLocaleString(undefined, {
    month: 'long',
    day: 'numeric',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/** Links in the preview open in a new tab instead of navigating away from the editor. */
function openPreviewLink(e: MouseEvent<HTMLElement>) {
  const a = (e.target as HTMLElement).closest('a[href]');
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute('href');
  if (href) window.open(href, '_blank', 'noopener,noreferrer');
}

const versionTitle = (v: VersionMeta) => v.name ?? fullLabel(new Date(v.createdAt));

interface DayGroup {
  key: string;
  label: string;
  items: VersionMeta[];
}

function groupByDay(versions: VersionMeta[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const v of versions) {
    const d = new Date(v.createdAt);
    const key = dayKey(d);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(v);
    else groups.push({ key, label: dayLabel(d), items: [v] });
  }
  return groups;
}

// ---------------------------------------------------------------- component
export function VersionHistoryPanel({ docId, ydoc, role, onClose }: VersionHistoryPanelProps) {
  const queryClient = useQueryClient();
  const canManage = role === 'owner' || role === 'editor';
  const versionsKey = useMemo(() => ['versions', docId] as const, [docId]);

  const [chosenId, setChosenId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [namingCurrent, setNamingCurrent] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [toDelete, setToDelete] = useState<VersionMeta | null>(null);
  const [showChanges, setShowChanges] = useState(true);
  const isOwner = role === 'owner';
  const listRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLElement>(null);

  const versionsQuery = useQuery({
    queryKey: versionsKey,
    queryFn: () => api.get<VersionMeta[]>(`/api/docs/${docId}/versions`),
  });
  const versions = versionsQuery.data;

  // Newest version is selected by default (and if the chosen one disappears).
  const selected = useMemo(() => {
    if (!versions?.length) return null;
    return versions.find((v) => v.id === chosenId) ?? versions[0]!;
  }, [versions, chosenId]);
  const selectedId = selected?.id ?? null;

  // Versions are newest first: the one saved before the selected one is next in the list.
  const previous = (selected && versions?.[versions.indexOf(selected) + 1]) || null;
  const previousId = showChanges ? (previous?.id ?? null) : null;

  const contentOf = (id: string | null) => ({
    queryKey: ['version-content', docId, id],
    queryFn: () => api.get<VersionContent>(`/api/docs/${docId}/versions/${id}/content`),
    enabled: !!id,
    staleTime: Infinity, // snapshots are immutable
  });
  const contentQuery = useQuery(contentOf(selectedId));
  const previousQuery = useQuery(contentOf(previousId));
  const previousJson = previousId ? previousQuery.data?.json : undefined;

  // If the older version can't be loaded, fall back to the plain preview.
  const compared = useMemo(() => {
    const json = contentQuery.data?.json;
    if (!json) return null;
    if (!previousJson) return { doc: json, diff: null };
    const diff = diffDocs(previousJson, json, isTextblock);
    return { doc: diff.doc, diff };
  }, [contentQuery.data, previousJson]);
  const preview = useMemo(() => (compared ? renderVersion(compared.doc) : null), [compared]);
  const loadingPreview = contentQuery.isPending || (!!previousId && previousQuery.isPending);

  // Bring the first change into view (long documents).
  useEffect(() => {
    if (!compared?.diff) return;
    previewRef.current?.querySelector('.ink-diff-ins, .ink-diff-del, [data-diff]')?.scrollIntoView({ block: 'center' });
  }, [compared, preview]);

  // Another collaborator restored a version: refresh the list.
  useEffect(() => {
    const meta = ydoc.getMap(YMETA_MAP);
    const onMeta = (e: Y.YMapEvent<unknown>) => {
      if (e.keysChanged.has('versionRev')) void queryClient.invalidateQueries({ queryKey: versionsKey });
    };
    meta.observe(onMeta);
    return () => meta.unobserve(onMeta);
  }, [ydoc, queryClient, versionsKey]);

  const focusItem = useCallback((id: string) => {
    requestAnimationFrame(() => {
      listRef.current?.querySelector<HTMLButtonElement>(`[data-version-id="${CSS.escape(id)}"]`)?.focus();
    });
  }, []);

  // ---- mutations
  const createVersion = useMutation({
    mutationFn: (name: string) => api.post<VersionMeta>(`/api/docs/${docId}/versions`, { name }),
    onSuccess: (v) => {
      setNamingCurrent(false);
      setChosenId(v.id);
      void queryClient.invalidateQueries({ queryKey: versionsKey });
      toast.success(`Saved version “${v.name ?? 'Untitled'}”`);
      focusItem(v.id);
    },
    onError: (e: Error) => toast.error(`Couldn't name the current version: ${e.message}`),
  });

  const renameVersion = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string | null }) =>
      api.patch<VersionMeta>(`/api/docs/${docId}/versions/${id}`, { name }),
    onSuccess: (v) => {
      queryClient.setQueryData<VersionMeta[]>(versionsKey, (old) => old?.map((o) => (o.id === v.id ? v : o)));
      void queryClient.invalidateQueries({ queryKey: versionsKey });
    },
    onError: (e: Error) => toast.error(`Couldn't rename the version: ${e.message}`),
  });

  const restoreVersion = useMutation({
    mutationFn: (id: string) => api.post<VersionMeta>(`/api/docs/${docId}/versions/${id}/restore`),
    onSuccess: () => {
      toast.success(selected ? `Restored “${versionTitle(selected)}”` : 'Version restored');
      void queryClient.invalidateQueries({ queryKey: versionsKey });
      setConfirmRestore(false);
      onClose();
    },
    onError: (e: Error) => toast.error(`Couldn't restore the version: ${e.message}`),
  });

  const deleteVersion = useMutation({
    mutationFn: (id: string) => api.del(`/api/docs/${docId}/versions/${id}`),
    onSuccess: () => {
      toast.success('Version deleted');
      setToDelete(null);
      void queryClient.invalidateQueries({ queryKey: versionsKey });
      void queryClient.invalidateQueries({ queryKey: ['storage'] });
    },
    onError: (e: Error) => toast.error(`Couldn't delete the version: ${e.message}`),
  });

  const submitRename = (v: VersionMeta, raw: string) => {
    const name = raw.trim() || null;
    setRenamingId(null);
    focusItem(v.id);
    if (name !== v.name) renameVersion.mutate({ id: v.id, name });
  };

  const groups = useMemo(() => (versions ? groupByDay(versions) : []), [versions]);

  // Arrow-key navigation between versions (selection follows focus).
  const onListKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const target = e.target as HTMLElement;
    if (!target.dataset.versionId) return;
    const buttons = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-version-id]') ?? []);
    const i = buttons.indexOf(target as HTMLButtonElement);
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : Math.min(buttons.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
    const btn = buttons[next];
    if (!btn) return;
    e.preventDefault();
    btn.focus();
    setChosenId(btn.dataset.versionId!);
  };

  const editing = renamingId !== null || namingCurrent;

  return (
    <D.Root open onOpenChange={(open) => !open && onClose()}>
      <D.Portal>
        <div className="ink-version-history">
          <D.Overlay className="ink-version-history__overlay" />
          <D.Content
            className="ink-version-history__panel"
            aria-describedby={undefined}
            onEscapeKeyDown={(e) => {
              // Escape inside an inline name field cancels the edit, not the modal.
              if (editing) {
                e.preventDefault();
                const id = renamingId;
                setRenamingId(null);
                setNamingCurrent(false);
                if (id) focusItem(id);
              }
            }}
          >
            {/* ------------------------------------------------ top bar */}
            <header className="ink-version-history__topbar">
              <button type="button" className="ink-version-history__back" onClick={onClose} aria-label="Close version history" title="Close (Esc)">
                <ArrowLeft className="size-5" aria-hidden />
              </button>
              <div className="ink-version-history__topbar-title" aria-live="polite">
                {selected ? (
                  <>
                    <span className="ink-version-history__topbar-name">{versionTitle(selected)}</span>
                    {selected.name && <span className="ink-version-history__topbar-date">{fullLabel(new Date(selected.createdAt))}</span>}
                  </>
                ) : (
                  <span className="ink-version-history__topbar-name">Version history</span>
                )}
              </div>
              {previous && (
                <label className="ink-version-history__changes-toggle">
                  <input type="checkbox" checked={showChanges} onChange={(e) => setShowChanges(e.target.checked)} />
                  Show changes
                </label>
              )}
              {canManage && (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<RotateCcw aria-hidden />}
                  disabled={!selected || !preview || 'error' in preview}
                  onClick={() => setConfirmRestore(true)}
                >
                  Restore this version
                </Button>
              )}
            </header>

            <div className="ink-version-history__body">
              {/* ------------------------------------------------ preview */}
              <section className="ink-version-history__preview" aria-label="Version preview" tabIndex={0}>
                {!selected ? (
                  versionsQuery.isPending ? null : (
                    <div className="ink-version-preview__empty">
                      <FileClock className="size-12" aria-hidden />
                      <p>No versions yet</p>
                    </div>
                  )
                ) : loadingPreview ? (
                  <div className="ink-version-preview__loading">
                    <Spinner size={20} label="Loading preview" /> Loading preview…
                  </div>
                ) : contentQuery.isError || !preview || 'error' in preview ? (
                  <div className="ink-version-preview__empty ink-version-preview__error" role="alert">
                    <p>Couldn't load this version{contentQuery.error ? `: ${contentQuery.error.message}` : ''}.</p>
                    <Button size="sm" onClick={() => void contentQuery.refetch()}>
                      Try again
                    </Button>
                  </div>
                ) : (
                  <>
                    {compared?.diff && previous && (
                      <p className="ink-version-diff-summary" role="status">
                        {compared.diff.added || compared.diff.removed ? (
                          <>
                            <span className="ink-version-diff-summary__ins">+{compared.diff.added}</span>
                            <span className="ink-version-diff-summary__del">−{compared.diff.removed}</span>
                            <span>
                              compared with {versionTitle(previous)}
                            </span>
                          </>
                        ) : (
                          <span>No changes since {versionTitle(previous)}</span>
                        )}
                      </p>
                    )}
                    <article
                      ref={previewRef}
                      className="ink-version-preview"
                      aria-label={`Contents of ${versionTitle(selected)}`}
                      onClick={openPreviewLink}
                      // Generated from ProseMirror JSON through the shared schema; never raw server HTML.
                      dangerouslySetInnerHTML={{ __html: preview.html }}
                    />
                  </>
                )}
              </section>

              {/* ------------------------------------------------ version list */}
              <aside className="ink-version-history__list" aria-label="Versions">
                <div className="ink-version-history__list-header">
                  <D.Title className="ink-version-history__title">Version history</D.Title>
                  {canManage && !namingCurrent && (
                    <Button size="sm" variant="ghost" icon={<Bookmark aria-hidden />} onClick={() => setNamingCurrent(true)}>
                      Name current version
                    </Button>
                  )}
                </div>
                {canManage && namingCurrent && (
                  <NameForm
                    label="Name for the current version"
                    initial=""
                    busy={createVersion.isPending}
                    onSubmit={(name) => name && createVersion.mutate(name)}
                    onCancel={() => setNamingCurrent(false)}
                    className="ink-version-history__name-current"
                  />
                )}

                <div ref={listRef} className="ink-version-history__scroll" onKeyDown={onListKeyDown}>
                  {versionsQuery.isPending ? (
                    <div className="ink-version-history__loading">
                      <Spinner size={16} label="Loading versions" /> Loading versions…
                    </div>
                  ) : versionsQuery.isError ? (
                    <div className="ink-version-history__loading" role="alert">
                      <p>Couldn't load versions.</p>
                      <Button size="sm" onClick={() => void versionsQuery.refetch()}>
                        Try again
                      </Button>
                    </div>
                  ) : groups.length === 0 ? (
                    <p className="ink-version-history__loading">
                      Versions are saved automatically as you edit{canManage ? ', or name the current version to keep it.' : '.'}
                    </p>
                  ) : (
                    groups.map((g) => (
                      <section key={g.key} className="ink-version-history__day-group" aria-label={g.label}>
                        <h3 className="ink-version-history__day-label">{g.label}</h3>
                        <ul className="ink-version-history__items">
                          {g.items.map((v) => {
                            const isSelected = v.id === selectedId;
                            const created = new Date(v.createdAt);
                            return (
                              <li key={v.id} className={cn('ink-version-history__item', isSelected && 'is-selected')}>
                                {renamingId === v.id ? (
                                  <NameForm
                                    label="Version name"
                                    initial={v.name ?? ''}
                                    busy={renameVersion.isPending}
                                    onSubmit={(name) => submitRename(v, name)}
                                    onCancel={() => {
                                      setRenamingId(null);
                                      focusItem(v.id);
                                    }}
                                    submitOnBlur
                                    className="ink-version-history__rename"
                                  />
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      className="ink-version-history__item-main"
                                      data-version-id={v.id}
                                      aria-current={isSelected ? 'true' : undefined}
                                      onClick={() => setChosenId(v.id)}
                                    >
                                      <span className={cn('ink-version-history__item-name', !v.name && 'ink-version-history__item-name--unnamed')}>
                                        {v.name ?? timeLabel(created)}
                                      </span>
                                      {v.name && (
                                        <time className="ink-version-history__item-time" dateTime={v.createdAt}>
                                          {timeLabel(created)}
                                        </time>
                                      )}
                                      <span className="ink-version-history__item-author">
                                        <Avatar name={v.authorName ?? '?'} size={16} />
                                        <span>{v.authorName ?? 'Unknown author'}</span>
                                        {v.auto && <span className="ink-version-history__badge">Auto-saved</span>}
                                      </span>
                                    </button>
                                    {canManage && (
                                      <IconButton
                                        size="xs"
                                        className="ink-version-history__item-rename"
                                        aria-label={v.name ? `Rename “${v.name}”` : `Name version from ${fullLabel(created)}`}
                                        onClick={() => setRenamingId(v.id)}
                                      >
                                        <Pencil aria-hidden />
                                      </IconButton>
                                    )}
                                    {isOwner && (
                                      <IconButton
                                        size="xs"
                                        className="ink-version-history__item-rename"
                                        aria-label={`Delete version ${versionTitle(v)}`}
                                        onClick={() => setToDelete(v)}
                                      >
                                        <Trash2 aria-hidden />
                                      </IconButton>
                                    )}
                                  </>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ))
                  )}
                </div>
              </aside>
            </div>

            {canManage && selected && (
              <Dialog
                open={confirmRestore}
                onOpenChange={(o) => !restoreVersion.isPending && setConfirmRestore(o)}
                title="Restore this version?"
                description={`The document will be replaced with “${versionTitle(selected)}”. Your current content is saved as a “Before restore” version first, so nothing is lost.`}
                size="sm"
                footer={
                  <>
                    <Button variant="ghost" onClick={() => setConfirmRestore(false)} disabled={restoreVersion.isPending}>
                      Cancel
                    </Button>
                    <Button variant="primary" loading={restoreVersion.isPending} onClick={() => restoreVersion.mutate(selected.id)}>
                      Restore
                    </Button>
                  </>
                }
              />
            )}
            {isOwner && (
              <Dialog
                open={!!toDelete}
                onOpenChange={(o) => !o && !deleteVersion.isPending && setToDelete(null)}
                title="Delete this version?"
                description={toDelete ? `“${versionTitle(toDelete)}” will be permanently deleted and free up storage. The current document is not changed. This can’t be undone.` : undefined}
                size="sm"
                footer={
                  <>
                    <Button variant="ghost" onClick={() => setToDelete(null)} disabled={deleteVersion.isPending}>
                      Cancel
                    </Button>
                    <Button variant="danger" icon={<Trash2 />} loading={deleteVersion.isPending} onClick={() => toDelete && deleteVersion.mutate(toDelete.id)}>
                      Delete
                    </Button>
                  </>
                }
              />
            )}
          </D.Content>
        </div>
      </D.Portal>
    </D.Root>
  );
}

// ---------------------------------------------------------------- inline name form
interface NameFormProps {
  label: string;
  initial: string;
  busy: boolean;
  onSubmit: (name: string) => void;
  onCancel: () => void;
  submitOnBlur?: boolean;
  className?: string;
}

function NameForm({ label, initial, busy, onSubmit, onCancel, submitOnBlur, className }: NameFormProps) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    // Rename commits once (Enter and the following blur must not both fire);
    // the create form stays usable so a failed request can be retried.
    if (submitOnBlur) {
      if (done.current) return;
      done.current = true;
    }
    onSubmit(value.trim());
  };

  return (
    <form className={cn('ink-version-history__name-form', className)} onSubmit={submit}>
      <input
        ref={inputRef}
        className="ink-version-history__name-input"
        aria-label={label}
        placeholder={submitOnBlur ? 'Untitled version' : 'Version name'}
        value={value}
        maxLength={120}
        disabled={busy}
        onChange={(e) => setValue(e.target.value)}
        onBlur={(e) => {
          // Moving focus to this form's own buttons is not a blur-commit.
          if (e.currentTarget.form?.contains(e.relatedTarget as Node | null)) return;
          if (submitOnBlur) submit();
        }}
      />
      <IconButton type="submit" size="xs" aria-label="Save name" disabled={busy || (!submitOnBlur && !value.trim())}>
        <Check aria-hidden />
      </IconButton>
      <IconButton
        size="xs"
        aria-label="Cancel"
        onClick={() => {
          done.current = true;
          onCancel();
        }}
      >
        <X aria-hidden />
      </IconButton>
    </form>
  );
}
