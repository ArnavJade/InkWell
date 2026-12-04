import type { ReactNode } from 'react';
import { Activity, FileText, HardDrive, Link2, ShieldCheck, Trash2, UserPlus, Users, UserX, Wifi } from 'lucide-react';
import { Button, Skeleton } from '@/components/ui';
import { useAdminStats } from './api';
import { PanelHeader, errorMessage, formatBytes } from './ui';

function Stat({ icon, label, value, hint }: { icon: ReactNode; label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)]">
      <dt className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--muted)] [&_svg]:size-4">
        {icon}
        {label}
      </dt>
      <dd className="mt-2 text-2xl font-semibold tabular-nums tracking-[-0.02em] text-[var(--text)]">{value}</dd>
      {hint && <dd className="mt-0.5 text-[12px] text-[var(--muted)]">{hint}</dd>}
    </div>
  );
}

export default function OverviewPanel() {
  const { data: s, isLoading, error, refetch } = useAdminStats();
  return (
    <section aria-labelledby="admin-overview-h">
      <PanelHeader title="Overview" description="Live platform health. Refreshes every 30 seconds." />
      <h2 id="admin-overview-h" className="sr-only">
        Platform statistics
      </h2>
      {error ? (
        <div role="alert" className="flex items-center gap-3 text-[13px] text-[var(--danger-fg)]">
          {errorMessage(error)}
          <Button size="sm" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : isLoading || !s ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3" aria-busy>
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-[98px] rounded-[var(--radius-lg)]" />
          ))}
        </div>
      ) : (
        <dl className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
          <Stat icon={<Users />} label="Users" value={s.users} hint={`${s.signupsLast7d} new in the last 7 days`} />
          <Stat icon={<ShieldCheck />} label="Administrators" value={s.admins} />
          <Stat icon={<UserX />} label="Suspended" value={s.suspended} />
          <Stat icon={<Activity />} label="Active sessions" value={s.activeSessions} />
          <Stat icon={<FileText />} label="Documents" value={s.documents} hint={`${s.trashed} in trash`} />
          <Stat icon={<Link2 />} label="Shared by link" value={s.sharedByLink} />
          <Stat icon={<HardDrive />} label="Storage" value={formatBytes(s.storageBytes)} hint={`${s.mediaFiles} media files`} />
          <Stat icon={<Wifi />} label="Live now" value={s.liveConnections} hint={`${s.liveDocuments} open documents`} />
          <Stat icon={<UserPlus />} label="Sign-ups (7 days)" value={s.signupsLast7d} />
          <Stat icon={<Trash2 />} label="Trashed documents" value={s.trashed} />
        </dl>
      )}
    </section>
  );
}
