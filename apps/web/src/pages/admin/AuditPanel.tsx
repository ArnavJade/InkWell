import { useSearchParams } from 'react-router-dom';
import { ScrollText } from 'lucide-react';
import type { AuditEntry } from '@inkwell/shared';
import { Button, EmptyState, Select } from '@/components/ui';
import { useAdminAudit } from './api';
import { DataTable, PanelHeader, Pagination, Toolbar, fmtDateTime, tdClass, Badge } from './ui';

const PAGE_SIZE = 50;

const ACTION_OPTIONS = [
  { value: 'all', label: 'All actions' },
  { value: 'user.register', label: 'Registrations' },
  { value: 'user.suspend', label: 'Suspensions' },
  { value: 'user.restore', label: 'Restorations' },
  { value: 'user.admin', label: 'Admin role changes' },
  { value: 'user.quota', label: 'Quota changes' },
  { value: 'user.sessions', label: 'Session revocations' },
  { value: 'user.transfer', label: 'Document transfers (user)' },
  { value: 'user.delete', label: 'User deletions' },
  { value: 'doc', label: 'Document actions' },
  { value: 'share', label: 'Sharing changes' },
  { value: 'access', label: 'Access requests' },
  { value: 'settings', label: 'Policy changes' },
] as const;
type ActionFilter = (typeof ACTION_OPTIONS)[number]['value'];

const TYPE_OPTIONS = [
  { value: 'all', label: 'All targets' },
  { value: 'user', label: 'Users' },
  { value: 'doc', label: 'Documents' },
  { value: 'settings', label: 'Settings' },
  { value: 'system', label: 'System' },
] as const;
type TypeFilter = (typeof TYPE_OPTIONS)[number]['value'];

const COLUMNS = [
  { key: 'when', label: 'When' },
  { key: 'actor', label: 'Actor' },
  { key: 'action', label: 'Action' },
  { key: 'target', label: 'Target' },
  { key: 'details', label: 'Details' },
];

const ACTION_LABELS: Record<string, string> = {
  'user.register': 'Registered',
  'user.suspend': 'Suspended user',
  'user.restore': 'Restored user',
  'user.admin.grant': 'Made administrator',
  'user.admin.revoke': 'Removed administrator',
  'user.quota': 'Changed quota',
  'user.rename': 'Renamed user',
  'user.sessions.revoke': 'Signed out everywhere',
  'user.transfer': 'Transferred documents',
  'user.delete': 'Deleted user',
  'doc.link.disable': 'Disabled link',
  'doc.trash': 'Trashed document',
  'doc.restore': 'Restored document',
  'doc.transfer': 'Transferred document',
  'doc.settings': 'Changed document settings',
  'share.add': 'Shared document',
  'share.update': 'Changed sharing',
  'share.remove': 'Removed access',
  'share.link': 'Changed link access',
  'access.approve': 'Approved access request',
  'access.deny': 'Denied access request',
  'media.delete': 'Deleted file',
  'settings.update': 'Updated policy',
};

function details(e: AuditEntry): string {
  const entries = Object.entries(e.data ?? {});
  if (!entries.length) return '';
  return entries
    .map(([k, v]) => {
      if (v && typeof v === 'object' && 'from' in v && 'to' in v) {
        const o = v as { from: unknown; to: unknown };
        return `${k}: ${JSON.stringify(o.from)} → ${JSON.stringify(o.to)}`;
      }
      return `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`;
    })
    .join(' · ');
}

export default function AuditPanel() {
  const [params, setParams] = useSearchParams();
  const action = (ACTION_OPTIONS.find((o) => o.value === params.get('action'))?.value ?? 'all') as ActionFilter;
  const targetType = (TYPE_OPTIONS.find((o) => o.value === params.get('type'))?.value ?? 'all') as TypeFilter;
  const actor = params.get('actor') ?? undefined;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, isLoading, isFetching, error, refetch } = useAdminAudit({
    action: action === 'all' ? '' : action,
    targetType: targetType === 'all' ? undefined : targetType,
    actor,
    page,
    pageSize: PAGE_SIZE,
  });

  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    setParams(next, { replace: true });
  };
  const actorName = actor ? data?.items.find((e) => e.actorId === actor)?.actorName : null;

  return (
    <section>
      <PanelHeader title="Audit log" description="Every administrative and security-relevant action, newest first." />
      <Toolbar>
        <Select<ActionFilter>
          aria-label="Filter by action"
          value={action}
          onValueChange={(v) => setParam({ action: v === 'all' ? null : v, page: null })}
          options={ACTION_OPTIONS}
        />
        <Select<TypeFilter>
          aria-label="Filter by target type"
          value={targetType}
          onValueChange={(v) => setParam({ type: v === 'all' ? null : v, page: null })}
          options={TYPE_OPTIONS}
        />
        {actor && (
          <Button size="sm" variant="ghost" onClick={() => setParam({ actor: null, page: null })}>
            Actor: {actorName ?? 'selected'} ✕<span className="sr-only">Clear actor filter</span>
          </Button>
        )}
      </Toolbar>
      <DataTable
        caption="Audit log"
        columns={COLUMNS}
        loading={isLoading}
        fetching={isFetching}
        error={error}
        onRetry={() => void refetch()}
        empty={<EmptyState compact icon={<ScrollText />} title="No audit entries" description="Nothing matches these filters." />}
      >
        {(data?.items ?? []).map((e) => (
          <tr key={e.id} className="hover:bg-[var(--surface-hover)]">
            <td className={`${tdClass} whitespace-nowrap tabular-nums`}>
              <time dateTime={e.createdAt}>{fmtDateTime(e.createdAt)}</time>
            </td>
            <td className={`${tdClass} max-w-48`}>
              {e.actorId ? (
                <button
                  type="button"
                  className="max-w-full truncate text-left hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                  title="Show only this actor"
                  onClick={() => setParam({ actor: e.actorId, page: null })}
                >
                  {e.actorName ?? 'Unknown'}
                </button>
              ) : (
                <span className="text-[var(--muted)]">{e.actorName ?? 'System / deleted user'}</span>
              )}
            </td>
            <th scope="row" className={`${tdClass} whitespace-nowrap font-normal`}>
              {ACTION_LABELS[e.action] ?? e.action}
              <div className="font-mono text-[11px] text-[var(--faint)]">{e.action}</div>
            </th>
            <td className={`${tdClass} max-w-64`}>
              <div className="flex items-center gap-1.5">
                <Badge>{e.targetType}</Badge>
                <span className="truncate" title={e.targetLabel ?? e.targetId ?? ''}>
                  {e.targetLabel ?? e.targetId ?? '—'}
                </span>
              </div>
            </td>
            <td className={`${tdClass} max-w-96 text-[12px] text-[var(--muted)]`}>
              <span className="line-clamp-2 break-all" title={details(e)}>
                {details(e)}
              </span>
            </td>
          </tr>
        ))}
      </DataTable>
      {data && <Pagination label="Audit log" page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParam({ page: String(p) })} />}
    </section>
  );
}
