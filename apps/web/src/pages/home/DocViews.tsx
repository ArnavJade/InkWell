import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { EllipsisVertical, FileText, Folder as FolderIcon, Star, Users } from 'lucide-react';
import type { DocMeta, Folder } from '@inkwell/shared';
import { IconButton, Menu, Skeleton, Tooltip, cn } from '@/components/ui';
import { displayTitle, fullDate, relativeTime } from './format';
import { DropdownEntries, ItemContextMenu, docEntries, folderEntries, type DocActions } from './itemMenu';

export const DOC_DRAG_TYPE = 'application/x-inkwell-doc';

type Row = { kind: 'folder'; folder: Folder } | { kind: 'doc'; doc: DocMeta };

interface ViewProps {
  folders: Folder[];
  docs: DocMeta[];
  actions: DocActions;
  meId: string;
  scrollRef: RefObject<HTMLElement | null>;
  timeField: 'updatedAt' | 'lastOpenedAt' | 'createdAt';
}

const timeLabel = { updatedAt: 'Last modified', lastOpenedAt: 'Last opened by me', createdAt: 'Created' } as const;

// ------------------------------------------------------------ keyboard navigation

function useRovingFocus(count: number, columns: number, onActivate: (i: number, e: KeyboardEvent) => void, scrollTo?: (i: number) => void) {
  const [active, setActive] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<number | null>(null);

  useEffect(() => {
    if (active >= count) setActive(Math.max(0, count - 1));
  }, [count, active]);

  const focusIndex = useCallback(
    (i: number) => {
      const clamped = Math.max(0, Math.min(count - 1, i));
      setActive(clamped);
      scrollTo?.(clamped);
      pendingFocus.current = clamped;
    },
    [count, scrollTo],
  );

  useLayoutEffect(() => {
    if (pendingFocus.current == null) return;
    const el = containerRef.current?.querySelector<HTMLElement>(`[data-index="${pendingFocus.current}"] [data-roving]`);
    if (el) {
      el.focus({ preventScroll: !!scrollTo });
      pendingFocus.current = null;
    }
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (!target.hasAttribute('data-roving')) return;
    const map: Record<string, number> = {
      ArrowDown: columns,
      ArrowUp: -columns,
      ArrowRight: columns > 1 ? 1 : 0,
      ArrowLeft: columns > 1 ? -1 : 0,
    };
    if (e.key in map && map[e.key]) {
      e.preventDefault();
      focusIndex(active + map[e.key]!);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusIndex(count - 1);
    } else if (e.key === 'Enter' || e.key === 'F2' || e.key === 'Delete') {
      onActivate(active, e);
    }
  };

  return { active, setActive, containerRef, onKeyDown };
}

function useRowKeys(rows: Row[], actions: DocActions) {
  return (i: number, e: KeyboardEvent) => {
    const row = rows[i];
    if (!row) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (row.kind === 'folder') actions.openFolder(row.folder);
      else actions.open(row.doc, e.metaKey || e.ctrlKey);
    } else if (e.key === 'F2') {
      e.preventDefault();
      if (row.kind === 'folder') actions.renameFolder(row.folder);
      else if (!row.doc.trashedAt && (row.doc.role === 'owner' || row.doc.role === 'editor')) actions.rename(row.doc);
    } else if (e.key === 'Delete' && row.kind === 'doc' && row.doc.role === 'owner') {
      e.preventDefault();
      if (row.doc.trashedAt) actions.deleteForever(row.doc);
      else actions.trash(row.doc);
    }
  };
}

function onDocDragStart(e: React.DragEvent, doc: DocMeta) {
  if (doc.role !== 'owner' || doc.trashedAt) return e.preventDefault();
  e.dataTransfer.setData(DOC_DRAG_TYPE, doc.id);
  e.dataTransfer.setData('text/plain', displayTitle(doc.title));
  e.dataTransfer.effectAllowed = 'move';
}

// ------------------------------------------------------------ star button

const StarButton = memo(function StarButton({ doc, onToggle, className }: { doc: DocMeta; onToggle: () => void; className?: string }) {
  if (doc.trashedAt) return null;
  return (
    <IconButton
      size="xs"
      aria-label={doc.starred ? 'Remove from starred' : 'Add to starred'}
      tooltip
      tabIndex={-1}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={cn(
        'size-7',
        doc.starred ? '!text-[var(--star)]' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100',
        className,
      )}
    >
      <Star fill={doc.starred ? 'currentColor' : 'none'} />
    </IconButton>
  );
});

function Kebab({ entries, label }: { entries: ReturnType<typeof docEntries>; label: string }) {
  // React events from the portalled menu bubble through the component tree; stop them
  // here so selecting an item doesn't also trigger the row's click-to-open.
  return (
    <span className="contents" onClick={(e) => e.stopPropagation()} onAuxClick={(e) => e.stopPropagation()}>
      <Menu
        align="end"
        trigger={
          <IconButton size="xs" aria-label={`More actions for ${label}`} tabIndex={-1} className="size-7">
            <EllipsisVertical />
          </IconButton>
        }
      >
        <DropdownEntries entries={entries} />
      </Menu>
    </span>
  );
}

function SharedBadge({ doc, meId }: { doc: DocMeta; meId: string }) {
  if (doc.ownerId === meId && !doc.linkRole) return null;
  const tip = doc.ownerId !== meId ? `Shared with you by ${doc.ownerName}` : 'Anyone with the link can open';
  return (
    <Tooltip content={tip}>
      <Users className="size-3.5 shrink-0 text-[var(--faint)]" aria-label={tip} />
    </Tooltip>
  );
}

// ------------------------------------------------------------ list view (virtualized)

const ROW_H = 44;

export function ListView({ folders, docs, actions, meId, scrollRef, timeField }: ViewProps) {
  const rows: Row[] = [...folders.map((f) => ({ kind: 'folder' as const, folder: f })), ...docs.map((d) => ({ kind: 'doc' as const, doc: d }))];
  const listRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);

  useLayoutEffect(() => {
    const el = listRef.current;
    const sc = scrollRef.current;
    if (!el || !sc) return;
    const measure = () => setOffset(el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(sc.firstElementChild ?? sc);
    return () => ro.disconnect();
  }, [scrollRef]);

  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 10,
    scrollMargin: offset,
    getItemKey: (i) => (rows[i]!.kind === 'folder' ? `f:${(rows[i] as { folder: Folder }).folder.id}` : `d:${(rows[i] as { doc: DocMeta }).doc.id}`),
  });
  const scrollTo = useCallback((i: number) => virt.scrollToIndex(i, { align: 'auto' }), [virt]);
  const { active, setActive, containerRef, onKeyDown } = useRovingFocus(rows.length, 1, useRowKeys(rows, actions), scrollTo);

  return (
    <div className="min-w-0">
      <div className="sticky top-0 z-10 grid h-9 grid-cols-[minmax(0,1fr)_76px] items-center gap-3 border-b border-[var(--border)] bg-[var(--app-bg)] px-3 text-[12px] font-medium text-[var(--muted)] md:grid-cols-[minmax(0,1fr)_160px_150px_76px]">
        <span>Name</span>
        <span className="hidden md:block">Owner</span>
        <span className="hidden md:block">{timeLabel[timeField]}</span>
        <span className="sr-only">Actions</span>
      </div>
      <div
        ref={(el) => {
          listRef.current = el;
          containerRef.current = el;
        }}
        role="list"
        aria-label="Documents"
        onKeyDown={onKeyDown}
        className="relative"
        style={{ height: virt.getTotalSize() }}
      >
        {virt.getVirtualItems().map((vi) => {
          const row = rows[vi.index]!;
          const top = vi.start - virt.options.scrollMargin;
          const common = {
            'data-index': vi.index,
            role: 'listitem',
            className: 'absolute inset-x-0',
            style: { top, height: ROW_H },
          } as const;
          if (row.kind === 'folder') {
            const f = row.folder;
            return (
              <div key={vi.key} {...common}>
                <ItemContextMenu entries={folderEntries(f, actions)}>
                  <div
                    data-roving
                    tabIndex={active === vi.index ? 0 : -1}
                    onFocus={() => setActive(vi.index)}
                    onClick={() => actions.openFolder(f)}
                    onDragOver={(e) => e.dataTransfer.types.includes(DOC_DRAG_TYPE) && (e.preventDefault(), (e.currentTarget.dataset.drop = '1'))}
                    onDragLeave={(e) => delete e.currentTarget.dataset.drop}
                    onDrop={(e) => {
                      delete e.currentTarget.dataset.drop;
                      const id = e.dataTransfer.getData(DOC_DRAG_TYPE);
                      if (id) (e.preventDefault(), actions.moveDocToFolder(id, f.id));
                    }}
                    className="group grid h-full cursor-pointer grid-cols-[minmax(0,1fr)_76px] items-center gap-3 rounded-[var(--radius-md)] px-3 text-[13.5px] hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2 data-[drop]:bg-[var(--accent-soft)] md:grid-cols-[minmax(0,1fr)_160px_150px_76px]"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <FolderIcon className="size-[18px] shrink-0 text-[var(--muted)]" fill="var(--surface-3)" />
                      <span className="truncate font-medium text-[var(--text)]">{f.name}</span>
                    </span>
                    <span className="hidden truncate text-[var(--muted)] md:block">me</span>
                    <span className="hidden truncate text-[var(--muted)] md:block" title={fullDate(f.updatedAt)}>
                      {relativeTime(f.updatedAt)}
                    </span>
                    <span className="flex justify-end opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100">
                      <Kebab entries={folderEntries(f, actions)} label={f.name} />
                    </span>
                  </div>
                </ItemContextMenu>
              </div>
            );
          }
          const d = row.doc;
          const entries = docEntries(d, actions);
          const title = displayTitle(d.title);
          return (
            <div key={vi.key} {...common}>
              <ItemContextMenu entries={entries}>
                <div
                  data-roving
                  tabIndex={active === vi.index ? 0 : -1}
                  onFocus={() => setActive(vi.index)}
                  draggable={d.role === 'owner' && !d.trashedAt}
                  onDragStart={(e) => onDocDragStart(e, d)}
                  onClick={(e) => (d.trashedAt ? undefined : actions.open(d, e.metaKey || e.ctrlKey))}
                  onAuxClick={(e) => e.button === 1 && !d.trashedAt && actions.open(d, true)}
                  aria-label={title}
                  className={cn(
                    'group grid h-full grid-cols-[minmax(0,1fr)_76px] items-center gap-3 rounded-[var(--radius-md)] px-3 text-[13.5px] hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2 md:grid-cols-[minmax(0,1fr)_160px_150px_76px]',
                    d.trashedAt ? 'cursor-default' : 'cursor-pointer',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <FileText className="size-[18px] shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                    <span className="truncate text-[var(--text)]">{title}</span>
                    <SharedBadge doc={d} meId={meId} />
                  </span>
                  <span className="hidden truncate text-[var(--muted)] md:block">{d.ownerId === meId ? 'me' : d.ownerName}</span>
                  <span className="hidden truncate text-[var(--muted)] md:block" title={fullDate(d[timeField])}>
                    {relativeTime(d[timeField])}
                  </span>
                  <span className="flex items-center justify-end gap-0.5">
                    <StarButton doc={d} onToggle={() => actions.toggleStar(d)} />
                    <span className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 has-[[data-state=open]]:opacity-100 max-md:opacity-100">
                      <Kebab entries={entries} label={title} />
                    </span>
                  </span>
                </div>
              </ItemContextMenu>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ grid view

function useColumns(ref: RefObject<HTMLElement | null>, min: number, gap: number) {
  const [cols, setCols] = useState(4);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = entry!.contentRect.width;
      setCols(Math.max(1, Math.floor((w + gap) / (min + gap))));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, min, gap]);
  return cols;
}

export function GridView({ folders, docs, actions, meId, timeField }: ViewProps) {
  const rows: Row[] = [...folders.map((f) => ({ kind: 'folder' as const, folder: f })), ...docs.map((d) => ({ kind: 'doc' as const, doc: d }))];
  const measureRef = useRef<HTMLDivElement>(null);
  const cols = useColumns(measureRef, 184, 16);
  // folders render in their own grid but share the roving index space; use the doc column count for both
  const { active, setActive, containerRef, onKeyDown } = useRovingFocus(rows.length, cols, useRowKeys(rows, actions));

  return (
    <div
      ref={(el) => {
        measureRef.current = el;
        containerRef.current = el;
      }}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-6 pt-3"
    >
      {folders.length > 0 && (
        <div>
          <h3 className="mb-2 text-[12px] font-medium text-[var(--muted)]">Folders</h3>
          <ul className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-label="Folders">
            {folders.map((f, i) => (
              <li key={f.id} data-index={i}>
                <ItemContextMenu entries={folderEntries(f, actions)}>
                  <div
                    data-roving
                    tabIndex={active === i ? 0 : -1}
                    onFocus={() => setActive(i)}
                    onClick={() => actions.openFolder(f)}
                    onDragOver={(e) => e.dataTransfer.types.includes(DOC_DRAG_TYPE) && (e.preventDefault(), (e.currentTarget.dataset.drop = '1'))}
                    onDragLeave={(e) => delete e.currentTarget.dataset.drop}
                    onDrop={(e) => {
                      delete e.currentTarget.dataset.drop;
                      const id = e.dataTransfer.getData(DOC_DRAG_TYPE);
                      if (id) (e.preventDefault(), actions.moveDocToFolder(id, f.id));
                    }}
                    className="group flex h-12 cursor-pointer items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] pl-3 pr-1 text-[13.5px] shadow-[var(--shadow-sm)] transition-colors hover:border-[var(--border-strong)] data-[drop]:border-[var(--accent)] data-[drop]:bg-[var(--accent-soft)]"
                  >
                    <FolderIcon className="size-[18px] shrink-0 text-[var(--muted)]" fill="var(--surface-3)" />
                    <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
                    <span className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100">
                      <Kebab entries={folderEntries(f, actions)} label={f.name} />
                    </span>
                  </div>
                </ItemContextMenu>
              </li>
            ))}
          </ul>
        </div>
      )}
      {docs.length > 0 && (
        <div>
          {folders.length > 0 && <h3 className="mb-2 text-[12px] font-medium text-[var(--muted)]">Documents</h3>}
          <ul className="grid gap-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-label="Documents">
            {docs.map((d, j) => {
              const i = folders.length + j;
              const entries = docEntries(d, actions);
              const title = displayTitle(d.title);
              return (
                <li key={d.id} data-index={i} className="min-w-0">
                  <ItemContextMenu entries={entries}>
                    <div
                      data-roving
                      tabIndex={active === i ? 0 : -1}
                      onFocus={() => setActive(i)}
                      draggable={d.role === 'owner' && !d.trashedAt}
                      onDragStart={(e) => onDocDragStart(e, d)}
                      onClick={(e) => (d.trashedAt ? undefined : actions.open(d, e.metaKey || e.ctrlKey))}
                      onAuxClick={(e) => e.button === 1 && !d.trashedAt && actions.open(d, true)}
                      aria-label={title}
                      className={cn(
                        'group flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-sm)] transition-[border-color,box-shadow] duration-150',
                        'hover:border-[var(--border-strong)] hover:shadow-[var(--shadow-md)]',
                        d.trashedAt ? 'cursor-default' : 'cursor-pointer',
                      )}
                    >
                      <div className="relative h-[148px] overflow-hidden border-b border-[var(--border)] bg-[var(--canvas)] px-5 pt-4">
                        <div className="iw-mini-page h-[160px] rounded-t-[3px] px-3.5 pt-3">
                          <div className="mb-1.5 truncate font-serif text-[9.5px] font-semibold text-[var(--text)]">{title}</div>
                          {d.textPreview ? (
                            <p className="line-clamp-[9] break-words font-serif text-[7.5px] leading-[1.55] text-[var(--muted)]">{d.textPreview}</p>
                          ) : (
                            <div className="space-y-[5px] pt-0.5">
                              <div className="h-[3px] w-[85%] rounded-full bg-[var(--paper-line)]" />
                              <div className="h-[3px] w-[70%] rounded-full bg-[var(--paper-line)]" />
                            </div>
                          )}
                        </div>
                        <span className="absolute right-1.5 top-1.5">
                          <StarButton doc={d} onToggle={() => actions.toggleStar(d)} className="bg-[var(--surface)]/85 shadow-[var(--shadow-sm)] backdrop-blur-sm" />
                        </span>
                      </div>
                      <div className="flex items-center gap-2 py-2 pl-3 pr-1">
                        <FileText className="size-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-medium text-[var(--text)]">{title}</div>
                          <div className="flex items-center gap-1 truncate text-[11.5px] text-[var(--muted)]" title={fullDate(d[timeField])}>
                            <span className="truncate">
                              {timeField === 'lastOpenedAt' ? 'Opened' : timeField === 'createdAt' ? 'Created' : 'Edited'} {relativeTime(d[timeField])}
                            </span>
                            <SharedBadge doc={d} meId={meId} />
                          </div>
                        </div>
                        <Kebab entries={entries} label={title} />
                      </div>
                    </div>
                  </ItemContextMenu>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ skeletons

export function ListSkeleton() {
  return (
    <div className="pt-9" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex h-11 items-center gap-3 px-3">
          <Skeleton className="size-[18px]" />
          <Skeleton className="h-3" style={{ width: `${30 + ((i * 17) % 35)}%` }} />
          <Skeleton className="ml-auto hidden h-3 w-24 md:block" />
          <Skeleton className="hidden h-3 w-20 md:block" />
        </div>
      ))}
    </div>
  );
}

export function GridSkeleton() {
  return (
    <div className="grid gap-4 pt-3 [grid-template-columns:repeat(auto-fill,minmax(184px,1fr))]" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]">
          <Skeleton className="h-[148px] rounded-none" />
          <div className="space-y-2 p-3">
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-2.5 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}
