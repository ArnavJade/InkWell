import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronRight,
  Clock,
  FilePlus,
  FileUp,
  Folder as FolderIcon,
  FolderOpen,
  FolderPlus,
  House,
  LayoutTemplate,
  Plus,
  Star,
  Trash,
  User as UserIcon,
  Users,
} from 'lucide-react';
import { StorageMeter } from '@/storage';
import type { DocFilter, Folder } from '@inkwell/shared';
import { Button, IconButton, Menu, MenuItem, MenuSeparator, cn } from '@/components/ui';
import { buildChildren } from './dialogs';
import { ItemContextMenu, folderEntries, type DocActions } from './itemMenu';
import { DOC_DRAG_TYPE } from './DocViews';

const NAV: Array<{ filter: DocFilter; label: string; icon: ReactNode }> = [
  { filter: 'all', label: 'Home', icon: <House /> },
  { filter: 'owned', label: 'My documents', icon: <UserIcon /> },
  { filter: 'shared', label: 'Shared with me', icon: <Users /> },
  { filter: 'starred', label: 'Starred', icon: <Star /> },
  { filter: 'recent', label: 'Recent', icon: <Clock /> },
];

export interface SidebarProps {
  filter: DocFilter;
  folderId: string | null;
  folders: Folder[] | undefined;
  foldersLoading: boolean;
  actions: DocActions;
  onNewDoc: () => void;
  onTemplates: () => void;
  onNewFolder: (parentId: string | null) => void;
  onImport: () => void;
  creating: boolean;
  onNavigate?: () => void;
}

const navItem =
  'flex h-8 w-full items-center gap-3 rounded-[var(--radius-md)] px-2.5 text-[13.5px] transition-colors [&_svg]:size-4 [&_svg]:shrink-0';

export function Sidebar(p: SidebarProps) {
  const children = useMemo(() => buildChildren(p.folders ?? []), [p.folders]);
  const ancestors = useMemo(() => {
    const set = new Set<string>();
    const byId = new Map((p.folders ?? []).map((f) => [f.id, f]));
    let cur = p.folderId ? byId.get(p.folderId) : undefined;
    while (cur?.parentId) {
      set.add(cur.parentId);
      cur = byId.get(cur.parentId);
    }
    return set;
  }, [p.folders, p.folderId]);

  return (
    <nav aria-label="Documents" className="flex h-full flex-col">
      <div className="px-3 pb-3 pt-3">
        <Menu
          align="start"
          trigger={
            <Button variant="primary" className="h-10 w-full justify-start gap-2.5 pl-3 text-[13.5px]" loading={p.creating} icon={<Plus />}>
              New
            </Button>
          }
        >
          <MenuItem icon={<FilePlus />} onSelect={p.onNewDoc}>
            Blank document
          </MenuItem>
          <MenuItem icon={<LayoutTemplate />} onSelect={p.onTemplates}>
            From template…
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<FolderPlus />} onSelect={() => p.onNewFolder(p.folderId)}>
            New folder
          </MenuItem>
          <MenuItem icon={<FileUp />} onSelect={p.onImport}>
            Import file…
          </MenuItem>
        </Menu>
      </div>

      <div className="iw-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <ul className="flex flex-col gap-px">
          {NAV.map((n) => {
            const active = !p.folderId && p.filter === n.filter;
            return (
              <li key={n.filter}>
                <Link
                  to={n.filter === 'all' ? '/' : `/?view=${n.filter}`}
                  onClick={p.onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    navItem,
                    active
                      ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent-soft-fg)]'
                      : 'text-[var(--text-2)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] [&_svg]:text-[var(--muted)]',
                  )}
                >
                  {n.icon}
                  {n.label}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="mt-5 flex h-7 items-center justify-between pl-2.5 pr-0.5">
          <h2 className="text-[12px] font-medium text-[var(--muted)]">Folders</h2>
          <IconButton size="xs" aria-label="New folder" tooltip onClick={() => p.onNewFolder(null)}>
            <Plus />
          </IconButton>
        </div>
        {p.foldersLoading ? (
          <div className="space-y-2 px-2.5 pt-1.5" aria-hidden>
            <div className="iw-skeleton h-3 w-3/4" />
            <div className="iw-skeleton h-3 w-1/2" />
          </div>
        ) : (children.get(null)?.length ?? 0) === 0 ? (
          <button
            type="button"
            onClick={() => p.onNewFolder(null)}
            className="mt-0.5 w-full rounded-[var(--radius-md)] px-2.5 py-1.5 text-left text-[12.5px] text-[var(--text-2)] hover:text-[var(--text)]"
          >
            Group documents into folders.
          </button>
        ) : (
          <ul role="tree" aria-label="Folders" className="flex flex-col gap-px">
            {children.get(null)!.map((f) => (
              <FolderNode
                key={f.id}
                folder={f}
                depth={0}
                tree={children}
                currentId={p.folderId}
                ancestors={ancestors}
                actions={p.actions}
                onNavigate={p.onNavigate}
              />
            ))}
          </ul>
        )}

        <div className="mt-5 border-t border-[var(--border)] pt-3">
          <Link
            to="/?view=trash"
            onClick={p.onNavigate}
            aria-current={!p.folderId && p.filter === 'trash' ? 'page' : undefined}
            className={cn(
              navItem,
              !p.folderId && p.filter === 'trash'
                ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent-soft-fg)]'
                : 'text-[var(--text-2)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] [&_svg]:text-[var(--muted)]',
            )}
          >
            <Trash />
            Trash
          </Link>
        </div>

        <div className="mt-auto mb-4 px-3">
          <StorageMeter />
        </div>
      </div>
    </nav>
  );
}

function FolderNode({
  folder,
  depth,
  tree,
  currentId,
  ancestors,
  actions,
  onNavigate,
}: {
  folder: Folder;
  depth: number;
  tree: Map<string | null, Folder[]>;
  currentId: string | null;
  ancestors: Set<string>;
  actions: DocActions;
  onNavigate?: () => void;
}) {
  const kids = tree.get(folder.id) ?? [];
  const [open, setOpen] = useState(ancestors.has(folder.id));
  const expanded = open || ancestors.has(folder.id);
  const active = currentId === folder.id;
  const [dropping, setDropping] = useState(false);

  return (
    <li role="treeitem" aria-expanded={kids.length ? expanded : undefined} aria-selected={active}>
      <ItemContextMenu entries={folderEntries(folder, actions)}>
        <div
          className={cn(
            'group flex h-8 items-center rounded-[var(--radius-md)] pr-1 text-[13.5px] transition-colors',
            active ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent-soft-fg)]' : 'text-[var(--text-2)] hover:bg-[var(--surface-hover)]',
            dropping && 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]',
          )}
          style={{ paddingLeft: 4 + depth * 14 }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(DOC_DRAG_TYPE)) return;
            e.preventDefault();
            setDropping(true);
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={(e) => {
            setDropping(false);
            const id = e.dataTransfer.getData(DOC_DRAG_TYPE);
            if (id) {
              e.preventDefault();
              actions.moveDocToFolder(id, folder.id);
            }
          }}
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label={expanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
            onClick={() => setOpen(!expanded)}
            className={cn('grid size-6 shrink-0 place-items-center rounded text-[var(--faint)] hover:text-[var(--text)]', !kids.length && 'invisible')}
          >
            <ChevronRight className={cn('size-3.5 transition-transform duration-150', expanded && 'rotate-90')} />
          </button>
          <Link
            to={`/folders/${folder.id}`}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' && kids.length && !expanded) (e.preventDefault(), setOpen(true));
              if (e.key === 'ArrowLeft' && expanded) (e.preventDefault(), setOpen(false));
            }}
            className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-sm)] pl-0.5"
          >
            {active || expanded ? (
              <FolderOpen className={cn('size-4 shrink-0', !active && 'text-[var(--muted)]')} />
            ) : (
              <FolderIcon className="size-4 shrink-0 text-[var(--muted)]" />
            )}
            <span className="truncate">{folder.name}</span>
          </Link>
        </div>
      </ItemContextMenu>
      {expanded && kids.length > 0 && (
        <ul role="group" className="flex flex-col gap-px">
          {kids.map((k) => (
            <FolderNode key={k.id} folder={k} depth={depth + 1} tree={tree} currentId={currentId} ancestors={ancestors} actions={actions} onNavigate={onNavigate} />
          ))}
        </ul>
      )}
    </li>
  );
}
