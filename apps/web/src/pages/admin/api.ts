/** TanStack Query hooks for the admin console (all under /api/admin). */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdminDoc, AdminSettings, AdminStats, AdminUser, AuditEntry, Page } from '@inkwell/shared';
import { api, qs } from '@/lib/api';

export const adminKeys = {
  all: ['admin'] as const,
  stats: ['admin', 'stats'] as const,
  users: (p: UsersParams) => ['admin', 'users', p] as const,
  docs: (p: DocsParams) => ['admin', 'docs', p] as const,
  settings: ['admin', 'settings'] as const,
  audit: (p: AuditParams) => ['admin', 'audit', p] as const,
};

export type UserStatus = 'all' | 'active' | 'suspended' | 'admins';
export interface UsersParams {
  q: string;
  status: UserStatus;
  page: number;
  pageSize: number;
}
export type DocStatus = 'all' | 'active' | 'trashed' | 'link';
export interface DocsParams {
  q: string;
  status: DocStatus;
  owner?: string;
  page: number;
  pageSize: number;
}
export interface AuditParams {
  action: string;
  actor?: string;
  targetType?: AuditEntry['targetType'];
  page: number;
  pageSize: number;
}

export const useAdminStats = () =>
  useQuery({ queryKey: adminKeys.stats, queryFn: () => api.get<AdminStats>('/api/admin/stats'), refetchInterval: 30_000 });

export const useAdminUsers = (p: UsersParams) =>
  useQuery({
    queryKey: adminKeys.users(p),
    queryFn: () => api.get<Page<AdminUser>>(`/api/admin/users${qs({ ...p })}`),
    placeholderData: keepPreviousData,
  });

export const useAdminDocs = (p: DocsParams) =>
  useQuery({
    queryKey: adminKeys.docs(p),
    queryFn: () => api.get<Page<AdminDoc>>(`/api/admin/docs${qs({ ...p })}`),
    placeholderData: keepPreviousData,
  });

export const useAdminSettings = () =>
  useQuery({ queryKey: adminKeys.settings, queryFn: () => api.get<AdminSettings>('/api/admin/settings') });

export const useAdminAudit = (p: AuditParams) =>
  useQuery({
    queryKey: adminKeys.audit(p),
    queryFn: () => api.get<Page<AuditEntry>>(`/api/admin/audit${qs({ ...p })}`),
    placeholderData: keepPreviousData,
  });

/** Every admin mutation invalidates the whole admin cache (stats, lists, audit). */
function useAdminMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => qc.invalidateQueries({ queryKey: adminKeys.all }),
  });
}

export const useUpdateUser = () =>
  useAdminMutation((v: { id: string; patch: { isAdmin?: boolean; suspended?: boolean; quotaBytes?: number | null; name?: string } }) =>
    api.patch<AdminUser>(`/api/admin/users/${encodeURIComponent(v.id)}`, v.patch),
  );

export const useRevokeSessions = () =>
  useAdminMutation((id: string) => api.post<AdminUser>(`/api/admin/users/${encodeURIComponent(id)}/revoke-sessions`));

export const useTransferDocs = () =>
  useAdminMutation((v: { id: string; toUserId: string }) =>
    api.post<{ moved: number }>(`/api/admin/users/${encodeURIComponent(v.id)}/transfer-docs`, { toUserId: v.toUserId }),
  );

export const useDeleteUser = () =>
  useAdminMutation((v: { id: string; transferTo: string | null }) =>
    api.del(`/api/admin/users/${encodeURIComponent(v.id)}${qs({ transferTo: v.transferTo })}`),
  );

export const useUpdateDoc = () =>
  useAdminMutation((v: { id: string; patch: { linkRole?: null; trashed?: boolean; ownerId?: string } }) =>
    api.patch<AdminDoc>(`/api/admin/docs/${encodeURIComponent(v.id)}`, v.patch),
  );

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: Partial<AdminSettings>) => api.put<AdminSettings>('/api/admin/settings', s),
    onSuccess: (s) => {
      qc.setQueryData(adminKeys.settings, s);
      // The public auth config exposes signupAllowed.
      void qc.invalidateQueries({ queryKey: ['auth-config'] });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: adminKeys.all }),
  });
}
