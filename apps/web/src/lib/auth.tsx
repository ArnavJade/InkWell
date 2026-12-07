import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthConfig, MeResponse, User } from '@inkwell/shared';
import { Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { ApiError, api } from './api';

export const meKey = ['me'] as const;

/**
 * Auth endpoints never fail for a signed-out user (/me answers `{ user: null }`), so a network
 * error or 5xx means the server is down or still booting: keep retrying rather than treat the
 * user as signed out and bounce them to /login.
 */
export const retryUntilServerUp = (_failures: number, err: unknown) => !(err instanceof ApiError && err.status < 500);

export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: () => api.get<MeResponse>('/api/auth/me'),
    staleTime: 5 * 60_000,
    retry: retryUntilServerUp,
  });
}

export function useAuthConfig() {
  return useQuery({
    queryKey: ['auth-config'],
    queryFn: () => api.get<AuthConfig>('/api/auth/config'),
    staleTime: Infinity,
    retry: retryUntilServerUp,
  });
}

export function useSetMe() {
  const qc = useQueryClient();
  return (user: User | null) => qc.setQueryData<MeResponse>(meKey, { user });
}

/** Gate for authenticated routes. Redirects to /login?next=... */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { data, isLoading } = useMe();
  const loc = useLocation();
  if (isLoading) return <FullPageSpinner />;
  if (!data?.user) {
    const next = encodeURIComponent(loc.pathname + loc.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <>{children}</>;
}

export function FullPageSpinner() {
  return (
    <div className="grid h-dvh place-items-center" role="status" aria-label="Loading">
      <div className="size-8 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600" />
    </div>
  );
}
