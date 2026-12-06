import './storage.css';
import { Link } from 'react-router-dom';
import { cn } from '@/components/ui/cn';
import { formatBytes, useStorageUsage } from './useStorage';

/** Compact usage bar for the home sidebar; links to /storage. */
export function StorageMeter() {
  const { data } = useStorageUsage({ refetchInterval: 60_000 });
  if (!data) return null;

  const { usedBytes, quotaBytes, fileCount, documentCount } = data;
  const counts = `${documentCount} ${documentCount === 1 ? 'doc' : 'docs'} · ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`;
  const hasQuota = quotaBytes > 0;
  const percent = hasQuota ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0;
  const label = hasQuota ? `${formatBytes(usedBytes)} of ${formatBytes(quotaBytes)} used` : `${formatBytes(usedBytes)} used`;

  return (
    <Link
      to="/storage"
      className={cn(
        'ink-storage-meter',
        hasQuota && 'ink-storage-meter--has-quota',
        percent > 80 && 'ink-storage-meter--warning',
        percent > 95 && 'ink-storage-meter--danger',
      )}
      aria-label={`Storage: ${label}, ${counts}. Manage storage`}
    >
      <div className="ink-storage-meter__bar" aria-hidden>
        <div className="ink-storage-meter__fill" style={{ width: `${hasQuota ? Math.max(percent, usedBytes > 0 ? 1 : 0) : 0}%` }} />
      </div>
      <span className="ink-storage-meter__text">{label}</span>
      <span className="ink-storage-meter__count">{counts}</span>
    </Link>
  );
}
