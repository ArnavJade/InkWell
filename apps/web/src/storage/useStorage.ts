/**
 * Shared storage-usage query (GET /api/storage) used by the sidebar meter and
 * the /storage page, plus small formatting helpers. Kept free of editor imports
 * so the home chunk stays light.
 */
import { useEffect } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { StorageUsage } from '@inkwell/shared';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';

export const storageKey = ['storage'] as const;

/** Fired on `window` by the editor's media upload (editor/media.ts) after a successful upload. */
export const STORAGE_CHANGED_EVENT = 'inkwell:storage-changed';

export const invalidateStorage = (qc: QueryClient) => qc.invalidateQueries({ queryKey: storageKey });

export type StorageFile = StorageUsage['largest'][number];
export type StorageKind = keyof StorageUsage['byKind'];

export function useStorageUsage(opts: { refetchInterval?: number } = {}) {
  const { data: me } = useMe();
  const qc = useQueryClient();
  useEffect(() => {
    const onChange = () => void invalidateStorage(qc);
    window.addEventListener(STORAGE_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(STORAGE_CHANGED_EVENT, onChange);
  }, [qc]);
  return useQuery({
    queryKey: storageKey,
    queryFn: () => api.get<StorageUsage>('/api/storage'),
    enabled: !!me?.user,
    staleTime: 15_000,
    refetchInterval: opts.refetchInterval,
  });
}

export const KINDS: Array<{ kind: StorageKind; label: string }> = [
  { kind: 'image', label: 'Images' },
  { kind: 'video', label: 'Videos' },
  { kind: 'audio', label: 'Audio' },
  { kind: 'file', label: 'PDFs & files' },
];

export const kindOfMime = (mime: string): StorageKind =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'file';

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  let v = n;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} ${UNITS[i]}`;
}
