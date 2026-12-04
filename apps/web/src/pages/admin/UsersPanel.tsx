import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowRightLeft,
  HardDrive,
  LogOut,
  MoreHorizontal,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import type { AdminUser } from '@inkwell/shared';
import { Avatar, Button, Dialog, EmptyState, IconButton, Input, Menu, MenuItem, MenuSeparator, Select, TextField, toast } from '@/components/ui';
import { useMe } from '@/lib/auth';
import { useAdminSettings, useAdminUsers, useDeleteUser, useRevokeSessions, useTransferDocs, useUpdateUser, type UserStatus } from './api';
import { UserPicker } from './UserPicker';
import {
  Badge,
  ConfirmDialog,
  DataTable,
  returnFocusToRow,
  GB,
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
  { value: 'all', label: 'All users' },
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'admins', label: 'Administrators' },
] as const;

const COLUMNS = [
  { key: 'user', label: 'User' },
  { key: 'status', label: 'Status' },
  { key: 'docs', label: 'Documents', align: 'right' as const },
  { key: 'storage', label: 'Storage', align: 'right' as const },
  { key: 'sessions', label: 'Sessions', align: 'right' as const },
  { key: 'last', label: 'Last sign-in' },
  { key: 'created', label: 'Joined' },
  { key: 'actions', label: 'Actions', srOnly: true },
];

type DialogKind = { kind: 'quota' | 'transfer' | 'delete'; user: AdminUser } | null;

export default function UsersPanel() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const status = (STATUS_OPTIONS.find((o) => o.value === params.get('status'))?.value ?? 'all') as UserStatus;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const dq = useDebounced(q.trim(), 250);
  const { data, isLoading, isFetching, error, refetch } = useAdminUsers({ q: dq, status, page, pageSize: PAGE_SIZE });
  const me = useMe().data?.user;
  const { data: settings } = useAdminSettings();

  const update = useUpdateUser();
  const revoke = useRevokeSessions();
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);

  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    setParams(next, { replace: true });
  };

  const onSearch = (v: string) => {
    setQ(v);
    setParam({ q: v.trim() || null, page: null });
  };

  const run = (u: AdminUser, title: string, description: string, confirmLabel: string, fn: () => Promise<unknown>, success: string, danger = false) =>
    setConfirm({
      returnFocusTo: u.id,
      title,
      description,
      confirmLabel,
      danger,
      run: async () => {
        await fn();
        toast.success(success);
      },
    });

  const actions = (u: AdminUser) => {
    const self = u.id === me?.id;
    return (
      <Menu
        align="end"
        trigger={
          <IconButton aria-label={`Actions for ${u.name}`} data-row-actions={u.id}>
            <MoreHorizontal />
          </IconButton>
        }
      >
        {u.suspended ? (
          <MenuItem
            icon={<UserCheck />}
            onSelect={() =>
              run(u, 'Restore user?', `${u.name} will be able to sign in again.`, 'Restore', () => update.mutateAsync({ id: u.id, patch: { suspended: false } }), `${u.name} restored`)
            }
          >
            Restore
          </MenuItem>
        ) : (
          <MenuItem
            icon={<UserX />}
            disabled={self}
            danger
            onSelect={() =>
              run(
                u,
                'Suspend user?',
                `${u.name} (${u.email}) will be signed out everywhere immediately, including open documents, and cannot sign in until restored.`,
                'Suspend',
                () => update.mutateAsync({ id: u.id, patch: { suspended: true } }),
                `${u.name} suspended`,
                true,
              )
            }
          >
            Suspend
          </MenuItem>
        )}
        {u.isAdmin ? (
          <MenuItem
            icon={<ShieldOff />}
            disabled={self}
            onSelect={() =>
              run(u, 'Remove administrator?', `${u.name} will lose access to the admin console.`, 'Remove admin', () => update.mutateAsync({ id: u.id, patch: { isAdmin: false } }), `${u.name} is no longer an administrator`)
            }
          >
            Remove admin
          </MenuItem>
        ) : (
          <MenuItem
            icon={<ShieldCheck />}
            onSelect={() =>
              run(
                u,
                'Make administrator?',
                `${u.name} will be able to manage users, policy and the audit log. Administrators cannot read documents that aren't shared with them.`,
                'Make admin',
                () => update.mutateAsync({ id: u.id, patch: { isAdmin: true } }),
                `${u.name} is now an administrator`,
              )
            }
          >
            Make admin
          </MenuItem>
        )}
        <MenuItem icon={<HardDrive />} onSelect={() => setDialog({ kind: 'quota', user: u })}>
          Set storage quota…
        </MenuItem>
        <MenuItem
          icon={<LogOut />}
          onSelect={() =>
            run(
              u,
              'Sign out everywhere?',
              `All of ${u.name}'s sessions and live connections will end. They can sign in again.`,
              'Sign out',
              () => revoke.mutateAsync(u.id),
              `${u.name} was signed out everywhere`,
            )
          }
        >
          Sign out everywhere
        </MenuItem>
        <MenuItem icon={<ArrowRightLeft />} disabled={u.docCount === 0} onSelect={() => setDialog({ kind: 'transfer', user: u })}>
          Transfer documents…
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Trash2 />} danger disabled={self} onSelect={() => setDialog({ kind: 'delete', user: u })}>
          Delete user…
        </MenuItem>
      </Menu>
    );
  };

  const items = data?.items ?? [];
  return (
    <section>
      <PanelHeader title="Users" description="Suspend accounts, manage administrators, quotas and sessions." />
      <Toolbar>
        <Input
          aria-label="Search users"
          placeholder="Search name or email"
          leading={<Search />}
          value={q}
          onChange={(e) => onSearch(e.target.value)}
          className="w-72 max-w-full"
        />
        <Select<UserStatus>
          aria-label="Filter by status"
          value={status}
          onValueChange={(v) => setParam({ status: v === 'all' ? null : v, page: null })}
          options={STATUS_OPTIONS}
        />
      </Toolbar>
      <DataTable
        caption="Users"
        columns={COLUMNS}
        loading={isLoading}
        fetching={isFetching}
        error={error}
        onRetry={() => void refetch()}
        empty={<EmptyState compact icon={<Users />} title="No users found" description="Try a different search or filter." />}
      >
        {items.map((u) => (
          <tr key={u.id} className="hover:bg-[var(--surface-hover)]">
            <th scope="row" className={`${tdClass} font-normal`}>
              <div className="flex min-w-0 items-center gap-2.5">
                <Avatar name={u.name} src={u.avatarUrl} size={28} />
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {u.name}
                    {u.id === me?.id && <span className="ml-1 text-[var(--muted)]">(you)</span>}
                  </div>
                  <div className="truncate text-[12px] text-[var(--muted)]">{u.email}</div>
                </div>
              </div>
            </th>
            <td className={tdClass}>
              <div className="flex flex-wrap gap-1">
                {u.suspended ? <Badge tone="danger">Suspended</Badge> : <Badge tone="success">Active</Badge>}
                {u.isAdmin && <Badge tone="accent">Admin</Badge>}
              </div>
            </td>
            <td className={`${tdClass} text-right tabular-nums`}>{u.docCount}</td>
            <td className={`${tdClass} whitespace-nowrap text-right tabular-nums`}>
              {formatBytes(u.usedBytes)}
              <div className="text-[11.5px] text-[var(--muted)]">
                of {quotaLabel(u.quotaBytes, settings?.defaultQuotaBytes)}
              </div>
            </td>
            <td className={`${tdClass} text-right tabular-nums`}>{u.activeSessions}</td>
            <td className={`${tdClass} whitespace-nowrap`} title={fmtDateTime(u.lastLoginAt)}>
              {u.lastLoginAt ? fmtDate(u.lastLoginAt) : 'Never'}
            </td>
            <td className={`${tdClass} whitespace-nowrap`}>{fmtDate(u.createdAt)}</td>
            <td className={`${tdClass} w-10 text-right`}>{actions(u)}</td>
          </tr>
        ))}
      </DataTable>
      {data && <Pagination label="Users" page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParam({ page: String(p) })} />}

      <ConfirmDialog state={confirm} onClose={() => setConfirm(null)} />
      {dialog?.kind === 'quota' && <QuotaDialog user={dialog.user} defaultQuota={settings?.defaultQuotaBytes} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'transfer' && <TransferDialog user={dialog.user} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && <DeleteDialog user={dialog.user} onClose={() => setDialog(null)} />}
    </section>
  );
}

function quotaLabel(q: number | null, def: number | undefined) {
  if (q === null) return def === undefined ? 'default' : def === 0 ? 'unlimited (default)' : `${formatBytes(def)} (default)`;
  return q === 0 ? 'unlimited' : formatBytes(q);
}

// ---------------------------------------------------------------- dialogs

function QuotaDialog({ user, defaultQuota, onClose }: { user: AdminUser; defaultQuota?: number; onClose: () => void }) {
  const update = useUpdateUser();
  const [mode, setMode] = useState<'default' | 'custom' | 'unlimited'>(
    user.quotaBytes === null ? 'default' : user.quotaBytes === 0 ? 'unlimited' : 'custom',
  );
  const [gb, setGb] = useState(user.quotaBytes ? String(+(user.quotaBytes / GB).toFixed(2)) : '5');
  const n = Number(gb);
  const invalid = mode === 'custom' && (!Number.isFinite(n) || n <= 0 || n > 1_000_000);
  const save = async () => {
    const quotaBytes = mode === 'default' ? null : mode === 'unlimited' ? 0 : Math.round(n * GB);
    try {
      await update.mutateAsync({ id: user.id, patch: { quotaBytes } });
      toast.success(`Quota updated for ${user.name}`);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      onCloseAutoFocus={returnFocusToRow(user.id)}
      title="Storage quota"
      description={`${user.name} is using ${formatBytes(user.usedBytes)}.`}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={update.isPending} disabled={invalid} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) void save();
        }}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-medium text-[var(--text-2)]">Quota</legend>
          {(
            [
              ['default', `Platform default (${defaultQuota === undefined ? '…' : defaultQuota === 0 ? 'unlimited' : formatBytes(defaultQuota)})`],
              ['custom', 'Custom'],
              ['unlimited', 'Unlimited'],
            ] as const
          ).map(([v, l]) => (
            <label key={v} className="flex items-center gap-2 text-[13px]">
              <input type="radio" name="quota-mode" value={v} checked={mode === v} onChange={() => setMode(v)} className="accent-[var(--accent)]" />
              {l}
            </label>
          ))}
        </fieldset>
        {mode === 'custom' && (
          <TextField
            label="Quota in GB"
            type="number"
            min={0.01}
            step="any"
            inputMode="decimal"
            value={gb}
            onChange={(e) => setGb(e.target.value)}
            error={invalid ? 'Enter a positive number of gigabytes' : null}
            autoFocus
          />
        )}
      </form>
    </Dialog>
  );
}

function TransferDialog({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const transfer = useTransferDocs();
  const [to, setTo] = useState<AdminUser | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      onCloseAutoFocus={returnFocusToRow(user.id)}
      title={`Transfer ${user.name}'s documents`}
      description={`All ${user.docCount} documents owned by ${user.email} will move to the selected user. ${user.name} keeps editor access.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!to}
            loading={transfer.isPending}
            onClick={async () => {
              if (!to) return;
              try {
                const r = await transfer.mutateAsync({ id: user.id, toUserId: to.id });
                toast.success(`Moved ${r.moved} document${r.moved === 1 ? '' : 's'} to ${to.name}`);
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
      <UserPicker value={to} onChange={setTo} excludeIds={[user.id]} label="New owner" />
    </Dialog>
  );
}

function DeleteDialog({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const del = useDeleteUser();
  const [mode, setMode] = useState<'transfer' | 'delete'>(user.docCount > 0 ? 'transfer' : 'delete');
  const [to, setTo] = useState<AdminUser | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const ready = (mode === 'delete' || !!to) && confirmText.trim().toLowerCase() === user.email.toLowerCase();
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      onCloseAutoFocus={returnFocusToRow(user.id)}
      title={`Delete ${user.name}?`}
      description="This permanently deletes the account, its sessions and its uploads. It cannot be undone."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="danger"
            disabled={!ready}
            loading={del.isPending}
            onClick={async () => {
              try {
                await del.mutateAsync({ id: user.id, transferTo: mode === 'transfer' ? to!.id : null });
                toast.success(`${user.name} deleted`);
                onClose();
              } catch (e) {
                toast.error(errorMessage(e));
              }
            }}
          >
            Delete user
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {user.docCount > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium text-[var(--text-2)]">
              {user.docCount} owned document{user.docCount === 1 ? '' : 's'}
            </legend>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="radio" name="del-mode" checked={mode === 'transfer'} onChange={() => setMode('transfer')} className="accent-[var(--accent)]" />
              Transfer them to another user
            </label>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="radio" name="del-mode" checked={mode === 'delete'} onChange={() => setMode('delete')} className="accent-[var(--accent)]" />
              Delete them permanently
            </label>
          </fieldset>
        )}
        {mode === 'transfer' && user.docCount > 0 && <UserPicker value={to} onChange={setTo} excludeIds={[user.id]} label="New owner" />}
        <TextField
          label={
            <>
              Type <strong>{user.email}</strong> to confirm
            </>
          }
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          autoComplete="off"
        />
      </div>
    </Dialog>
  );
}
