import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import * as D from '@radix-ui/react-dialog';
import {
  ChevronRight,
  FileText,
  FileUp,
  LayoutGrid,
  List as ListIcon,
  Search,
  Star,
  Trash,
  Users,
  Clock,
  FolderOpen,
  X,
} from 'lucide-react';
import type { DocFilter, DocMeta, Folder, TemplateId } from '@inkwell/shared';
import { useMe } from '@/lib/auth';
import { Button, Dialog, EmptyState, IconButton, Select, Spinner, cn } from '@/components/ui';
import { toast } from '@/components/ui/toast';
import {
  uploadImport,
  useCreateDoc,
  useCreateFolder,
  useDeleteDoc,
  useDeleteFolder,
  useDocs,
  useDuplicateDoc,
  useEmptyTrash,
  useFolders,
  useUpdateDoc,
  useUpdateFolder,
  type SortKey,
} from './data';
import { IMPORT_EXTS, SORTS, TEMPLATE_IDS, TEMPLATE_LABELS, VIEW_LABELS, isFilter, isImportable, isSort } from './constants';
import { displayTitle } from './format';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { TemplateGallery, TemplatePreview } from './TemplateGallery';
import { GridSkeleton, GridView, ListSkeleton, ListView } from './DocViews';
import { ConfirmDialog, MoveDialog, NameDialog } from './dialogs';
import type { DocActions } from './itemMenu';

type Layout = 'list' | 'grid';
const LAYOUT_KEY = 'iw-home-layout';
const GALLERY_KEY = 'iw-home-templates';

function readLS<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeLS(key: string, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* ignore */
  }
}

type DialogState =
  | { type: 'rename-doc'; doc: DocMeta }
  | { type: 'move-doc'; doc: DocMeta }
  | { type: 'delete-doc'; doc: DocMeta }
  | { type: 'new-folder'; parentId: string | null }
  | { type: 'rename-folder'; folder: Folder }
  | { type: 'move-folder'; folder: Folder }
  | { type: 'delete-folder'; folder: Folder }
  | { type: 'empty-trash' }
  | { type: 'templates' }
  | null;

export default function HomePage() {
  const { data: meData } = useMe();
  const me = meData!.user!;
  const navigate = useNavigate();
  const { folderId: routeFolderId } = useParams();
  const [params, setParams] = useSearchParams();

  const folderId = routeFolderId ?? null;
  const viewParam = params.get('view');
  const filter: DocFilter = folderId ? 'all' : isFilter(viewParam) ? viewParam : 'all';
  const sortParam = params.get('sort');
  const sort: SortKey = isSort(sortParam) ? sortParam : filter === 'recent' ? 'opened' : 'updated';
  const q = params.get('q') ?? '';

  const [layout, setLayoutState] = useState<Layout>(() => readLS(LAYOUT_KEY, ['list', 'grid'] as const, 'list'));
  const setLayout = (l: Layout) => {
    setLayoutState(l);
    writeLS(LAYOUT_KEY, l);
  };
  const [galleryOpen, setGalleryOpen] = useState(() => readLS(GALLERY_KEY, ['open', 'closed'] as const, 'open') === 'open');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [pendingTemplate, setPendingTemplate] = useState<TemplateId | null>(null);

  const docsQuery = useDocs({ filter, folderId: folderId ?? undefined, q: q || undefined, sort });
  const foldersQuery = useFolders();
  const folders = foldersQuery.data;

  const updateDoc = useUpdateDoc();
  const createDoc = useCreateDoc();
  const duplicateDoc = useDuplicateDoc();
  const deleteDoc = useDeleteDoc();
  const emptyTrash = useEmptyTrash();
  const createFolder = useCreateFolder();
  const updateFolder = useUpdateFolder();
  const deleteFolder = useDeleteFolder();

  const scrollRef = useRef<HTMLElement>(null);

  // ---------------------------------------------------------------- URL helpers
  const setParam = useCallback(
    (key: string, value: string | null) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value) next.set(key, value);
          else next.delete(key);
          return next;
        },
        { replace: key === 'q' },
      );
    },
    [setParams],
  );
  const onSearch = useCallback((v: string) => setParam('q', v.trim() || null), [setParam]);

  // ---------------------------------------------------------------- folder helpers
  const folderById = useMemo(() => new Map((folders ?? []).map((f) => [f.id, f])), [folders]);
  const currentFolder = folderId ? folderById.get(folderId) : undefined;
  const breadcrumb = useMemo(() => {
    const out: Folder[] = [];
    let cur = currentFolder;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      out.unshift(cur);
      cur = cur.parentId ? folderById.get(cur.parentId) : undefined;
    }
    return out;
  }, [currentFolder, folderById]);

  const showFolders = !q && (folderId !== null || filter === 'all' || filter === 'owned');
  const visibleFolders = useMemo(() => {
    if (!showFolders || !folders) return [];
    const list = folders.filter((f) => (f.parentId ?? null) === folderId);
    return list.sort((a, b) =>
      sort === 'title' || sort === 'opened'
        ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
        : sort === 'created'
          ? b.createdAt.localeCompare(a.createdAt)
          : b.updatedAt.localeCompare(a.updatedAt),
    );
  }, [showFolders, folders, folderId, sort]);

  // ---------------------------------------------------------------- title
  const heading = q ? `Results for “${q}”` : currentFolder ? currentFolder.name : VIEW_LABELS[filter];
  useEffect(() => {
    document.title = `${q ? 'Search' : currentFolder?.name ?? VIEW_LABELS[filter]} · Inkwell`;
  }, [q, currentFolder, filter]);

  // folder deleted / unknown → back home once folders have loaded
  useEffect(() => {
    if (folderId && folders && !folderById.has(folderId)) navigate('/', { replace: true });
  }, [folderId, folders, folderById, navigate]);

  // ---------------------------------------------------------------- create
  const newDoc = useCallback(
    (template?: TemplateId) => {
      if (createDoc.isPending) return;
      setPendingTemplate(template ?? 'blank');
      createDoc.mutate(
        { template: template && template !== 'blank' ? template : undefined, folderId },
        {
          onSuccess: (doc) => navigate(`/d/${doc.id}`),
          onSettled: () => setPendingTemplate(null),
        },
      );
    },
    [createDoc, folderId, navigate],
  );

  // ---------------------------------------------------------------- import
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState<{ name: string; progress: number } | null>(null);
  const doImport = useCallback(
    async (file: File) => {
      if (!isImportable(file)) {
        toast.error(`Can’t import “${file.name}”. Use ${IMPORT_EXTS.join(', ')}.`);
        return;
      }
      if (importing) return;
      setImporting({ name: file.name, progress: 0 });
      try {
        const doc = await uploadImport(file, folderId, (p) => setImporting({ name: file.name, progress: p }));
        toast.success(`Imported “${displayTitle(doc.title)}”`);
        navigate(`/d/${doc.id}`);
      } catch (e) {
        toast.error(e instanceof Error && e.message ? e.message : 'Import failed');
      } finally {
        setImporting(null);
      }
    },
    [folderId, importing, navigate],
  );

  const [dragDepth, setDragDepth] = useState(0);
  const isFileDrag = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  const dropHandlers = {
    onDragEnter: (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setDragDepth((d) => d + 1);
    },
    onDragOver: (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      setDragDepth((d) => Math.max(0, d - 1));
    },
    onDrop: (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setDragDepth(0);
      const file = e.dataTransfer.files[0];
      if (file) void doImport(file);
      if (e.dataTransfer.files.length > 1) toast.info('Imported the first file only');
    },
  };

  // ---------------------------------------------------------------- item actions
  const actions: DocActions = useMemo(
    () => ({
      open: (doc, newTab) => {
        if (newTab) window.open(`/d/${doc.id}`, '_blank', 'noopener');
        else navigate(`/d/${doc.id}`);
      },
      rename: (doc) => setDialog({ type: 'rename-doc', doc }),
      toggleStar: (doc) => updateDoc.mutate({ id: doc.id, patch: { starred: !doc.starred } }),
      move: (doc) => setDialog({ type: 'move-doc', doc }),
      duplicate: (doc) =>
        duplicateDoc.mutate(doc.id, {
          onSuccess: (copy) =>
            toast.success(`Created “${displayTitle(copy.title)}”`, { label: 'Open', onClick: () => navigate(`/d/${copy.id}`) }),
        }),
      share: (doc) => navigate(`/d/${doc.id}?share=1`),
      trash: (doc) =>
        updateDoc.mutate(
          { id: doc.id, patch: { trashed: true } },
          {
            onSuccess: () =>
              toast.info(`“${displayTitle(doc.title)}” moved to trash`, {
                label: 'Undo',
                onClick: () => updateDoc.mutate({ id: doc.id, patch: { trashed: false } }),
              }),
          },
        ),
      restore: (doc) =>
        updateDoc.mutate({ id: doc.id, patch: { trashed: false } }, { onSuccess: () => toast.success(`Restored “${displayTitle(doc.title)}”`) }),
      deleteForever: (doc) => setDialog({ type: 'delete-doc', doc }),
      openFolder: (f) => navigate(`/folders/${f.id}`),
      renameFolder: (f) => setDialog({ type: 'rename-folder', folder: f }),
      newSubfolder: (f) => setDialog({ type: 'new-folder', parentId: f.id }),
      moveFolder: (f) => setDialog({ type: 'move-folder', folder: f }),
      deleteFolder: (f) => setDialog({ type: 'delete-folder', folder: f }),
      moveDocToFolder: (docId, target) => {
        const f = target ? folderById.get(target) : null;
        updateDoc.mutate(
          { id: docId, patch: { folderId: target } },
          { onSuccess: () => toast.success(`Moved to ${f ? `“${f.name}”` : 'My documents'}`) },
        );
      },
    }),
    [navigate, updateDoc, duplicateDoc, folderById],
  );

  // ---------------------------------------------------------------- render helpers
  const docs = docsQuery.data ?? [];
  const loading = docsQuery.isPending;
  const isEmpty = !loading && !docsQuery.isError && docs.length === 0 && visibleFolders.length === 0;
  const timeField = sort === 'opened' ? 'lastOpenedAt' : sort === 'created' ? 'createdAt' : 'updatedAt';
  const showGallery = filter === 'all' && !folderId && !q;

  const sidebar = (
    <Sidebar
      filter={filter}
      folderId={folderId}
      folders={folders}
      foldersLoading={foldersQuery.isPending}
      actions={actions}
      creating={createDoc.isPending}
      onNewDoc={() => newDoc('blank')}
      onTemplates={() => setDialog({ type: 'templates' })}
      onNewFolder={(parentId) => setDialog({ type: 'new-folder', parentId })}
      onImport={() => fileInputRef.current?.click()}
      onNavigate={() => setDrawerOpen(false)}
    />
  );

  return (
    <div className="flex h-dvh flex-col bg-[var(--app-bg)]" {...dropHandlers}>
      <Header user={me} q={q} onSearch={onSearch} onOpenDrawer={() => setDrawerOpen(true)} />

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-[248px] shrink-0 border-r border-[var(--border)] bg-[var(--surface)] lg:block">{sidebar}</aside>

        {/* mobile drawer */}
        <D.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
          <D.Portal>
            <D.Overlay className="fixed inset-0 z-[70] bg-[var(--overlay)] animate-fade-in lg:hidden" />
            <D.Content className="fixed inset-y-0 left-0 z-[71] w-[280px] max-w-[85vw] border-r border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-lg)] focus:outline-none lg:hidden">
              <D.Title className="sr-only">Navigation</D.Title>
              <D.Description className="sr-only">Views and folders</D.Description>
              <div className="flex h-14 items-center justify-end border-b border-[var(--border)] px-3">
                <D.Close asChild>
                  <IconButton aria-label="Close navigation">
                    <X />
                  </IconButton>
                </D.Close>
              </div>
              <div className="h-[calc(100%-3.5rem)]">{sidebar}</div>
            </D.Content>
          </D.Portal>
        </D.Root>

        <main ref={scrollRef} className="iw-scroll min-w-0 flex-1 overflow-y-auto" aria-labelledby="home-heading">
          <div>
            {showGallery && (
              <TemplateGallery
                open={galleryOpen}
                onToggle={() => {
                  setGalleryOpen((o) => {
                    writeLS(GALLERY_KEY, o ? 'closed' : 'open');
                    return !o;
                  });
                }}
                onCreate={newDoc}
                pending={pendingTemplate}
              />
            )}

            <div className="mx-auto max-w-[1120px] px-4 pb-16 pt-5 sm:px-8">
              {/* toolbar */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-3">
                <div className="min-w-0 flex-1">
                  {breadcrumb.length > 0 && !q ? (
                    <nav aria-label="Folder path" className="flex min-w-0 items-center gap-1 text-[18px] font-semibold tracking-[-0.015em]">
                      <Link to="/?view=owned" className="shrink-0 rounded px-1 text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]">
                        My documents
                      </Link>
                      {breadcrumb.map((f, i) => (
                        <span key={f.id} className="flex min-w-0 items-center gap-1">
                          <ChevronRight className="size-4 shrink-0 text-[var(--faint)]" />
                          {i === breadcrumb.length - 1 ? (
                            <h1 id="home-heading" className="truncate px-1 text-[var(--text)]" aria-current="page">
                              {f.name}
                            </h1>
                          ) : (
                            <Link to={`/folders/${f.id}`} className="truncate rounded px-1 text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]">
                              {f.name}
                            </Link>
                          )}
                        </span>
                      ))}
                    </nav>
                  ) : (
                    <h1 id="home-heading" className="truncate px-1 text-[18px] font-semibold tracking-[-0.015em] text-[var(--text)]">
                      {heading}
                    </h1>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {filter === 'trash' && docs.length > 0 && (
                    <Button size="sm" variant="ghost" className="text-[var(--danger-fg)]" onClick={() => setDialog({ type: 'empty-trash' })}>
                      Empty trash
                    </Button>
                  )}
                  {filter !== 'recent' && (
                    <Select
                      size="sm"
                      variant="ghost"
                      aria-label="Sort by"
                      align="end"
                      value={sort}
                      onValueChange={(v) => setParam('sort', v === 'updated' ? null : v)}
                      options={SORTS}
                    />
                  )}
                  <div role="radiogroup" aria-label="Layout" className="ml-1 flex rounded-[var(--radius-md)] bg-[var(--surface-2)] p-0.5">
                    {(
                      [
                        ['list', 'List view', ListIcon],
                        ['grid', 'Grid view', LayoutGrid],
                      ] as const
                    ).map(([value, label, Icon]) => (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={layout === value}
                        aria-label={label}
                        title={label}
                        onClick={() => setLayout(value)}
                        className={cn(
                          'grid h-7 w-8 place-items-center rounded-[6px] text-[var(--muted)] transition-colors hover:text-[var(--text)]',
                          layout === value && 'bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-sm)]',
                        )}
                      >
                        <Icon className="size-4" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {filter === 'trash' && !isEmpty && (
                <p className="mb-2 rounded-[var(--radius-md)] bg-[var(--surface-2)] px-3 py-2 text-[12.5px] text-[var(--muted)]">
                  Documents in the trash are deleted forever after 30 days.
                </p>
              )}

              {docsQuery.isError ? (
                <EmptyState
                  title="Couldn’t load your documents"
                  description={docsQuery.error instanceof Error ? docsQuery.error.message : 'Something went wrong.'}
                  action={
                    <Button onClick={() => docsQuery.refetch()} loading={docsQuery.isFetching}>
                      Try again
                    </Button>
                  }
                />
              ) : loading ? (
                layout === 'list' ? (
                  <ListSkeleton />
                ) : (
                  <GridSkeleton />
                )
              ) : isEmpty ? (
                <HomeEmpty
                  filter={filter}
                  q={q}
                  inFolder={!!folderId}
                  onNew={() => newDoc('blank')}
                  onImport={() => fileInputRef.current?.click()}
                  onClearSearch={() => onSearch('')}
                />
              ) : layout === 'list' ? (
                <ListView folders={visibleFolders} docs={docs} actions={actions} meId={me.id} scrollRef={scrollRef} timeField={timeField} />
              ) : (
                <GridView folders={visibleFolders} docs={docs} actions={actions} meId={me.id} scrollRef={scrollRef} timeField={timeField} />
              )}
              {docsQuery.isFetching && !loading && (
                <div className="pointer-events-none fixed right-4 top-[68px] text-[var(--muted)]" aria-hidden>
                  <Spinner size={14} />
                </div>
              )}
            </div>
          </div>
        </main>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        hidden
        accept={IMPORT_EXTS.join(',')}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void doImport(f);
        }}
      />

      {/* drop overlay */}
      {dragDepth > 0 && (
        <div className="pointer-events-none fixed inset-0 z-[95] grid place-items-center bg-[var(--accent)]/8 p-6 animate-fade-in">
          <div className="absolute inset-3 rounded-[16px] border-2 border-dashed border-[var(--accent)]" />
          <div className="flex flex-col items-center gap-2 rounded-[var(--radius-lg)] bg-[var(--surface)] px-6 py-5 text-center shadow-[var(--shadow-lg)]">
            <FileUp className="size-6 text-[var(--accent)]" />
            <div className="text-[14px] font-semibold">Drop to import</div>
            <div className="text-[12.5px] text-[var(--muted)]">
              {IMPORT_EXTS.filter((x) => x !== '.markdown' && x !== '.htm').join('  ')}
              {currentFolder ? ` · into “${currentFolder.name}”` : ''}
            </div>
          </div>
        </div>
      )}

      {/* import progress */}
      {importing && (
        <div role="status" className="fixed bottom-4 right-4 z-[96] w-72 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow-lg)] animate-pop-in">
          <div className="flex items-center gap-2 text-[13px]">
            <Spinner size={14} className="text-[var(--accent)]" />
            <span className="min-w-0 flex-1 truncate">
              {importing.progress < 1 ? 'Uploading' : 'Converting'} <span className="font-medium">{importing.name}</span>
            </span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--surface-3)]">
            <div
              className="h-full origin-left rounded-full bg-[var(--accent)] transition-transform duration-200"
              style={{ transform: `scaleX(${Math.max(0.04, importing.progress)})` }}
            />
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------- dialogs */}
      <NameDialog
        open={dialog?.type === 'rename-doc'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Rename document"
        label="Title"
        initial={dialog?.type === 'rename-doc' ? dialog.doc.title : ''}
        submitLabel="Rename"
        allowEmpty
        onSubmit={(title) => dialog?.type === 'rename-doc' && title !== dialog.doc.title && updateDoc.mutate({ id: dialog.doc.id, patch: { title } })}
      />
      <NameDialog
        open={dialog?.type === 'new-folder'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog?.type === 'new-folder' && dialog.parentId ? `New folder in “${folderById.get(dialog.parentId)?.name ?? ''}”` : 'New folder'}
        label="Folder name"
        initial="Untitled folder"
        submitLabel="Create"
        maxLength={120}
        onSubmit={(name) => {
          if (dialog?.type !== 'new-folder') return;
          createFolder.mutate({ name, parentId: dialog.parentId });
        }}
      />
      <NameDialog
        open={dialog?.type === 'rename-folder'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Rename folder"
        label="Folder name"
        initial={dialog?.type === 'rename-folder' ? dialog.folder.name : ''}
        submitLabel="Rename"
        maxLength={120}
        onSubmit={(name) => dialog?.type === 'rename-folder' && updateFolder.mutate({ id: dialog.folder.id, patch: { name } })}
      />
      <MoveDialog
        open={dialog?.type === 'move-doc'}
        onOpenChange={(o) => !o && setDialog(null)}
        folders={folders ?? []}
        currentFolderId={dialog?.type === 'move-doc' ? dialog.doc.folderId : null}
        itemName={dialog?.type === 'move-doc' ? displayTitle(dialog.doc.title) : ''}
        onMove={(target) => dialog?.type === 'move-doc' && actions.moveDocToFolder(dialog.doc.id, target)}
      />
      <MoveDialog
        open={dialog?.type === 'move-folder'}
        onOpenChange={(o) => !o && setDialog(null)}
        folders={folders ?? []}
        excludeId={dialog?.type === 'move-folder' ? dialog.folder.id : undefined}
        currentFolderId={dialog?.type === 'move-folder' ? dialog.folder.parentId : null}
        itemName={dialog?.type === 'move-folder' ? dialog.folder.name : ''}
        onMove={(target) => dialog?.type === 'move-folder' && updateFolder.mutate({ id: dialog.folder.id, patch: { parentId: target } })}
      />
      <ConfirmDialog
        open={dialog?.type === 'delete-doc'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Delete forever?"
        description={
          dialog?.type === 'delete-doc' ? (
            <>
              “{displayTitle(dialog.doc.title)}” and its version history will be permanently deleted. This can’t be undone.
            </>
          ) : null
        }
        confirmLabel="Delete forever"
        onConfirm={() => dialog?.type === 'delete-doc' && deleteDoc.mutate(dialog.doc.id)}
      />
      <ConfirmDialog
        open={dialog?.type === 'empty-trash'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Empty trash?"
        description={`All ${docs.length} ${docs.length === 1 ? 'document' : 'documents'} in the trash will be permanently deleted. This can’t be undone.`}
        confirmLabel="Empty trash"
        onConfirm={() => emptyTrash.mutate()}
      />
      <ConfirmDialog
        open={dialog?.type === 'delete-folder'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Delete folder?"
        description={
          dialog?.type === 'delete-folder' ? (
            <>“{dialog.folder.name}” and its subfolders will be removed. Documents inside move back to My documents.</>
          ) : null
        }
        confirmLabel="Delete folder"
        onConfirm={() => {
          if (dialog?.type !== 'delete-folder') return;
          const id = dialog.folder.id;
          if (folderId && (folderId === id || breadcrumb.some((f) => f.id === id))) navigate('/?view=owned');
          deleteFolder.mutate(id);
        }}
      />
      <Dialog
        open={dialog?.type === 'templates'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Start from a template"
        size="xl"
      >
        <ul className="grid grid-cols-2 gap-4 pb-4 sm:grid-cols-3 md:grid-cols-5">
          {TEMPLATE_IDS.map((id) => (
            <li key={id}>
              <button
                type="button"
                onClick={() => {
                  setDialog(null);
                  newDoc(id);
                }}
                className="group flex w-full flex-col gap-2 rounded-[var(--radius-md)] text-left"
              >
                <span className="iw-mini-page block aspect-[8.5/11] w-full overflow-hidden rounded-[4px] transition-shadow group-hover:shadow-[0_0_0_1.5px_var(--accent),var(--shadow-md)]">
                  <TemplatePreview id={id} />
                </span>
                <span className="truncate text-[12.5px] font-medium">{TEMPLATE_LABELS[id]}</span>
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
    </div>
  );
}

function HomeEmpty({
  filter,
  q,
  inFolder,
  onNew,
  onImport,
  onClearSearch,
}: {
  filter: DocFilter;
  q: string;
  inFolder: boolean;
  onNew: () => void;
  onImport: () => void;
  onClearSearch: () => void;
}) {
  if (q)
    return (
      <EmptyState
        icon={<Search />}
        title="No matching documents"
        description={`Nothing matches “${q}” in titles or text. Try a shorter or different word.`}
        action={<Button onClick={onClearSearch}>Clear search</Button>}
      />
    );
  if (inFolder)
    return (
      <EmptyState
        icon={<FolderOpen />}
        title="This folder is empty"
        description="Create a document here, or drag documents onto this folder in the sidebar."
        action={
          <>
            <Button variant="primary" onClick={onNew}>
              New document
            </Button>
            <Button onClick={onImport}>Import file</Button>
          </>
        }
      />
    );
  const map: Record<DocFilter, { icon: React.ReactNode; title: string; description: string; cta?: boolean }> = {
    all: { icon: <FileText />, title: 'No documents yet', description: 'Start with a blank page or a template, or drop a .docx, .md or .html file anywhere here to import it.', cta: true },
    owned: { icon: <FileText />, title: 'You haven’t created any documents', description: 'Documents you create will show up here.', cta: true },
    shared: { icon: <Users />, title: 'Nothing shared with you yet', description: 'When someone shares a document with you, it shows up here.' },
    starred: { icon: <Star />, title: 'No starred documents', description: 'Star the documents you open often to keep them one click away.' },
    recent: { icon: <Clock />, title: 'No recent documents', description: 'Documents you open will be listed here, most recent first.' },
    trash: { icon: <Trash />, title: 'Trash is empty', description: 'Documents you move to the trash stay here for 30 days before they’re deleted.' },
  };
  const s = map[filter];
  return (
    <EmptyState
      icon={s.icon}
      title={s.title}
      description={s.description}
      action={
        s.cta ? (
          <>
            <Button variant="primary" onClick={onNew}>
              New document
            </Button>
            <Button onClick={onImport}>Import file</Button>
          </>
        ) : undefined
      }
    />
  );
}
