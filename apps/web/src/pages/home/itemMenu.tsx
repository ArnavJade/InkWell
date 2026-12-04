import type { ReactNode } from 'react';
import {
  Copy,
  ExternalLink,
  FileText,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Pencil,
  RotateCcw,
  Star,
  StarOff,
  Trash,
  UserPlus,
} from 'lucide-react';
import type { DocMeta, Folder } from '@inkwell/shared';
import { ContextMenu, ContextMenuItem, ContextMenuSeparator, MenuItem, MenuSeparator } from '@/components/ui';

export interface DocActions {
  open: (doc: DocMeta, newTab?: boolean) => void;
  rename: (doc: DocMeta) => void;
  toggleStar: (doc: DocMeta) => void;
  move: (doc: DocMeta) => void;
  duplicate: (doc: DocMeta) => void;
  share: (doc: DocMeta) => void;
  trash: (doc: DocMeta) => void;
  restore: (doc: DocMeta) => void;
  deleteForever: (doc: DocMeta) => void;
  openFolder: (f: Folder) => void;
  renameFolder: (f: Folder) => void;
  newSubfolder: (f: Folder) => void;
  moveFolder: (f: Folder) => void;
  deleteFolder: (f: Folder) => void;
  moveDocToFolder: (docId: string, folderId: string | null) => void;
}

type Entry = { label: string; icon: ReactNode; onSelect: () => void; danger?: boolean; shortcut?: string } | 'sep';

export function docEntries(doc: DocMeta, a: DocActions): Entry[] {
  if (doc.trashedAt) {
    return [
      { label: 'Restore', icon: <RotateCcw />, onSelect: () => a.restore(doc) },
      'sep',
      { label: 'Delete forever', icon: <Trash />, onSelect: () => a.deleteForever(doc), danger: true },
    ];
  }
  const owner = doc.role === 'owner';
  const editor = owner || doc.role === 'editor';
  const out: Entry[] = [
    { label: 'Open', icon: <FileText />, onSelect: () => a.open(doc) },
    { label: 'Open in new tab', icon: <ExternalLink />, onSelect: () => a.open(doc, true) },
    'sep',
  ];
  if (owner) out.push({ label: 'Share', icon: <UserPlus />, onSelect: () => a.share(doc) });
  if (editor) out.push({ label: 'Rename', icon: <Pencil />, onSelect: () => a.rename(doc), shortcut: 'F2' });
  out.push({
    label: doc.starred ? 'Remove from starred' : 'Add to starred',
    icon: doc.starred ? <StarOff /> : <Star />,
    onSelect: () => a.toggleStar(doc),
  });
  if (owner) out.push({ label: 'Move to folder', icon: <FolderInput />, onSelect: () => a.move(doc) });
  out.push({ label: 'Make a copy', icon: <Copy />, onSelect: () => a.duplicate(doc) });
  if (owner) {
    out.push('sep');
    out.push({ label: 'Move to trash', icon: <Trash />, onSelect: () => a.trash(doc), danger: true, shortcut: 'Del' });
  }
  return out;
}

export function folderEntries(f: Folder, a: DocActions): Entry[] {
  return [
    { label: 'Open', icon: <FolderOpen />, onSelect: () => a.openFolder(f) },
    { label: 'New folder inside', icon: <FolderPlus />, onSelect: () => a.newSubfolder(f) },
    'sep',
    { label: 'Rename', icon: <Pencil />, onSelect: () => a.renameFolder(f) },
    { label: 'Move to folder', icon: <FolderInput />, onSelect: () => a.moveFolder(f) },
    'sep',
    { label: 'Delete folder', icon: <Trash />, onSelect: () => a.deleteFolder(f), danger: true },
  ];
}

export function DropdownEntries({ entries }: { entries: Entry[] }) {
  return (
    <>
      {entries.map((e, i) =>
        e === 'sep' ? (
          <MenuSeparator key={`s${i}`} />
        ) : (
          <MenuItem key={e.label} icon={e.icon} onSelect={e.onSelect} danger={e.danger} shortcut={e.shortcut}>
            {e.label}
          </MenuItem>
        ),
      )}
    </>
  );
}

export function ContextEntries({ entries }: { entries: Entry[] }) {
  return (
    <>
      {entries.map((e, i) =>
        e === 'sep' ? (
          <ContextMenuSeparator key={`s${i}`} />
        ) : (
          <ContextMenuItem key={e.label} icon={e.icon} onSelect={e.onSelect} danger={e.danger} shortcut={e.shortcut}>
            {e.label}
          </ContextMenuItem>
        ),
      )}
    </>
  );
}

/** Wrap an element so right-click opens the doc / folder menu. */
export function ItemContextMenu({ entries, children }: { entries: Entry[]; children: React.ReactElement }) {
  return <ContextMenu content={<ContextEntries entries={entries} />}>{children}</ContextMenu>;
}
