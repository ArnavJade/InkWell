import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { ChevronRight, Folder as FolderIcon, FolderOpen, Home } from 'lucide-react';
import type { Folder } from '@inkwell/shared';
import { Button, Dialog, TextField, cn } from '@/components/ui';

// ------------------------------------------------------------ name (rename / new folder)

export function NameDialog({
  open,
  onOpenChange,
  title,
  label,
  initial,
  submitLabel,
  onSubmit,
  maxLength = 200,
  allowEmpty = false,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  label: string;
  initial: string;
  submitLabel: string;
  onSubmit: (value: string) => void;
  maxLength?: number;
  allowEmpty?: boolean;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setValue(initial);
      setError(null);
    }
  }, [open, initial]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const v = value.trim();
    if (!v && !allowEmpty) return setError('Enter a name');
    if (v.length > maxLength) return setError(`Keep it under ${maxLength} characters`);
    onSubmit(v);
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="iw-name-form">
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id="iw-name-form" onSubmit={submit} className="pb-1">
        <TextField
          label={label}
          value={value}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          error={error}
          maxLength={maxLength + 20}
        />
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------ confirm

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  danger = true,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  danger?: boolean;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} autoFocus>
            Cancel
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}

// ------------------------------------------------------------ move to folder

export function buildChildren(folders: Folder[]) {
  const map = new Map<string | null, Folder[]>();
  for (const f of folders) {
    const k = f.parentId ?? null;
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(f);
  }
  for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return map;
}

export function MoveDialog({
  open,
  onOpenChange,
  folders,
  currentFolderId,
  itemName,
  onMove,
  excludeId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  folders: Folder[];
  currentFolderId: string | null;
  itemName: string;
  onMove: (folderId: string | null) => void;
  /** When moving a folder: exclude it and its descendants. */
  excludeId?: string;
}) {
  const [selected, setSelected] = useState<string | null>(currentFolderId);
  useEffect(() => {
    if (open) setSelected(currentFolderId);
  }, [open, currentFolderId]);
  const children = useMemo(() => buildChildren(folders), [folders]);

  const rows: Array<{ f: Folder; depth: number }> = [];
  const walk = (parent: string | null, depth: number) => {
    for (const f of children.get(parent) ?? []) {
      if (f.id === excludeId) continue;
      rows.push({ f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);

  const option = (id: string | null, label: string, icon: ReactNode, depth: number) => {
    const active = selected === id;
    return (
      <button
        key={id ?? 'root'}
        type="button"
        role="option"
        aria-selected={active}
        onClick={() => setSelected(id)}
        onDoubleClick={() => {
          onMove(id);
          onOpenChange(false);
        }}
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-[6px] pr-2 text-left text-[13px] transition-colors',
          active ? 'bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]' : 'text-[var(--text-2)] hover:bg-[var(--surface-hover)]',
        )}
        style={{ paddingLeft: 8 + depth * 16 }}
      >
        <span className={cn('flex [&_svg]:size-4', active ? '' : 'text-[var(--muted)]')}>{icon}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {id === currentFolderId && <span className="text-[11px] text-[var(--faint)]">Current</span>}
      </button>
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Move “${itemName}”`}
      description="Choose a folder. Documents shared with others keep their sharing settings."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={selected === currentFolderId}
            onClick={() => {
              onMove(selected);
              onOpenChange(false);
            }}
          >
            Move here
          </Button>
        </>
      }
    >
      <div role="listbox" aria-label="Folders" className="iw-scroll -mx-1 max-h-72 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border)] p-1">
        {option(null, 'My documents', <Home />, 0)}
        {rows.map(({ f, depth }) => option(f.id, f.name, selected === f.id ? <FolderOpen /> : <FolderIcon />, depth + 1))}
        {rows.length === 0 && (
          <p className="flex items-center gap-1 px-2 py-3 text-[12.5px] text-[var(--muted)]">
            <ChevronRight className="size-3.5" />
            No folders yet. Create one from the sidebar.
          </p>
        )}
      </div>
    </Dialog>
  );
}
