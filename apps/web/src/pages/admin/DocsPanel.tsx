import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowRightLeft, FileText, Link2Off, MoreHorizontal, RotateCcw, Search, Trash2 } from 'lucide-react';
import type { AdminDoc, AdminUser } from '@inkwell/shared';
import { Button, Dialog, EmptyState, IconButton, Input, Menu, MenuItem, Select, toast } from '@/components/ui';
import { useAdminDocs, useUpdateDoc, type DocStatus } from './api';
import { UserPicker } from './UserPicker';
import {
  Badge,
  ConfirmDialog,
  DataTable,
  returnFocusToRow,
  PanelHeader,
  Pagination,
  Toolbar,
  errorMessage,
  fmtDate,
  fmtDateTime,
  formatBytes,
  tdClass,
  useDebounced,
  type ConfirmState,
} from './ui';

const PAGE_SIZE = 25;
const STATUS_OPTIONS = [
  { value: 'all', label: 'All documents' },
  { value: 'active', label: 'Not in trash' },
  { value: 'link', label: 'Shared by link' },
  { value: 'trashed', label: 'In trash' },
] as const;

const COLUMNS = [
  { key: 'title', label: 'Title' },
  { key: 'owner', label: 'Owner' },
  { key: 'sharing', label: 'Sharing' },
  { key: 'size', label: 'Size', align: 'right' as const },
  { key: 'updated', label: 'Updated' },
  { key: 'actions', label: 'Actions', srOnly: true },
];

const LINK_LABEL: Record<string, string> = { viewer: 'Link: viewer', commenter: 'Link: commenter', editor: 'Link: editor', owner: 'Link' };

export default function DocsPanel() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const status = (STATUS_OPTIONS.find((o) => o.value === params.get('status'))?.value ?? 'all') as DocStatus;
  const owner = params.get('owner') ?? undefined;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const dq = useDebounced(q.trim(), 250);
  const { data, isLoading, isFetching, error, refetch } = useAdminDocs({ q: dq, status, owner, page, pageSize: PAGE_SIZE });
  const update = useUpdateDoc();
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [transferDoc, setTransferDoc] = useState<AdminDoc | null>(null);

  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    setParams(next, { replace: true });
  };

  const items = data?.items ?? [];
  const title = (d: AdminDoc) => d.title.trim() || 'Untitled document';

  return (
    <section>
      <PanelHeader
        title="Documents"
        description="Metadata only. Administrators cannot open document content unless it is shared with them."
      />
      <Toolbar>
        <Input
          aria-label="Search documents"
          placeholder="Search title or owner"
          leading={<Search />}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setParam({ q: e.target.value.trim() || null, page: null });
          }}
          className="w-72 max-w-full"
        />
        <Select<DocStatus>
          aria-label="Filter documents"
          value={status}
          onValueChange={(v) => setParam({ status: v === 'all' ? null : v, page: null })}
          options={STATUS_OPTIONS}
        />
        {owner && (
          <Button size="sm" variant="ghost" onClick={() => setParam({ owner: null, page: null })}>
            Clear owner filter
          </Button>
        )}
      </Toolbar>
      <DataTable
        caption="Documents"
        columns={COLUMNS}
        loading={isLoading}
        fetching={isFetching}
        error={error}
        onRetry={() => void refetch()}
        empty={<EmptyState compact icon={<FileText />} title="No documents found" />}
      >
        {items.map((d) => (
          <tr key={d.id} className="hover:bg-[var(--surface-hover)]">
            <th scope="row" className={`${tdClass} max-w-72 font-normal`}>
              <div className="truncate font-medium" title={title(d)}>
                {title(d)}
              </div>
              <div className="text-[12px] text-[var(--muted)]">Created {fmtDate(d.createdAt)}</div>
            </th>
            <td className={`${tdClass} max-w-56`}>
              <button
                type="button"
                className="block max-w-full truncate text-left hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                onClick={() => setParam({ owner: d.ownerId, page: null })}
                title={`Show documents owned by ${d.ownerEmail}`}
              >
                {d.ownerName}
              </button>
              <div className="truncate text-[12px] text-[var(--muted)]">{d.ownerEmail}</div>
            </td>
            <td className={tdClass}>
              <div className="flex flex-wrap gap-1">
                {d.trashedAt && <Badge tone="danger">In trash</Badge>}
                {d.linkRole ? <Badge tone="accent">{LINK_LABEL[d.linkRole]}</Badge> : <Badge>Restricted</Badge>}
                {d.collaboratorCount > 0 && <Badge>{d.collaboratorCount} people</Badge>}
              </div>
            </td>
            <td className={`${tdClass} whitespace-nowrap text-right tabular-nums`}>
              {formatBytes(d.sizeBytes)}
              {d.mediaBytes > 0 && <div className="text-[11.5px] text-[var(--muted)]">+ {formatBytes(d.mediaBytes)} media</div>}
              {d.versionBytes > 0 && <div className="text-[11.5px] text-[var(--muted)]">+ {formatBytes(d.versionBytes)} versions</div>}
            </td>
            <td className={`${tdClass} whitespace-nowrap`} title={fmtDateTime(d.updatedAt)}>
              {fmtDate(d.updatedAt)}
            </td>
            <td className={`${tdClass} w-10 text-right`}>
              <Menu
                align="end"
                trigger={
                  <IconButton aria-label={`Actions for ${title(d)}`} data-row-actions={d.id}>
                    <MoreHorizontal />
                  </IconButton>
                }
              >
                <MenuItem
                  icon={<Link2Off />}
                  disabled={!d.linkRole}
                  onSelect={() =>
                    setConfirm({
                      returnFocusTo: d.id,
                      title: 'Disable link sharing?',
                      description: `"${title(d)}" will become restricted. People using the link lose access immediately; direct shares are kept.`,
                      confirmLabel: 'Disable link',
                      danger: true,
                      run: async () => {
                        await update.mutateAsync({ id: d.id, patch: { linkRole: null } });
                        toast.success('Link sharing disabled');
                      },
                    })
                  }
                >
                  Disable link
                </MenuItem>
                {d.trashedAt ? (
                  <MenuItem
                    icon={<RotateCcw />}
                    onSelect={() =>
                      setConfirm({
                      returnFocusTo: d.id,
                        title: 'Restore document?',
                        description: `"${title(d)}" will be moved out of the owner's trash.`,
                        confirmLabel: 'Restore',
                        run: async () => {
                          await update.mutateAsync({ id: d.id, patch: { trashed: false } });
                          toast.success('Document restored');
                        },
                      })
                    }
                  >
                    Restore
                  </MenuItem>
                ) : (
                  <MenuItem
                    icon={<Trash2 />}
                    danger
                    onSelect={() =>
                      setConfirm({
                      returnFocusTo: d.id,
                        title: 'Move to trash?',
                        description: `"${title(d)}" will be moved to ${d.ownerName}'s trash. Only the owner can see trashed documents.`,
                        confirmLabel: 'Move to trash',
                        danger: true,
                        run: async () => {
                          await update.mutateAsync({ id: d.id, patch: { trashed: true } });
                          toast.success('Document moved to trash');
                        },
                      })
                    }
                  >
                    Move to trash
                  </MenuItem>
                )}
                <MenuItem icon={<ArrowRightLeft />} onSelect={() => setTransferDoc(d)}>
                  Transfer ownership…
                </MenuItem>
              </Menu>
            </td>
          </tr>
        ))}
      </DataTable>
      {data && <Pagination label="Documents" page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParam({ page: String(p) })} />}
      <ConfirmDialog state={confirm} onClose={() => setConfirm(null)} />
      {transferDoc && <TransferDocDialog doc={transferDoc} onClose={() => setTransferDoc(null)} />}
    </section>
  );
}

function TransferDocDialog({ doc, onClose }: { doc: AdminDoc; onClose: () => void }) {
  const update = useUpdateDoc();
  const [to, setTo] = useState<AdminUser | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      onCloseAutoFocus={returnFocusToRow(doc.id)}
      title="Transfer ownership"
      description={`"${doc.title.trim() || 'Untitled document'}" is owned by ${doc.ownerName}. They will keep editor access.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!to}
            loading={update.isPending}
            onClick={async () => {
              if (!to) return;
              try {
                await update.mutateAsync({ id: doc.id, patch: { ownerId: to.id } });
                toast.success(`Ownership transferred to ${to.name}`);
                onClose();
              } catch (e) {
                toast.error(errorMessage(e));
              }
            }}
          >
            Transfer
          </Button>
        </>
      }
    >
      <UserPicker value={to} onChange={setTo} excludeIds={[doc.ownerId]} label="New owner" />
    </Dialog>
  );
}
