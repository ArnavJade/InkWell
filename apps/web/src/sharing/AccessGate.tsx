/**
 * Full-page "You need access" gate (D1). Shows the signed-in account with a
 * "Switch account" link, lets the user request access with a role and a
 * message, and polls /access every 15 s so it can hand over as soon as the
 * owner approves.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Lock } from 'lucide-react';
import type { ShareRole } from '@inkwell/shared';
import { ApiError, api } from '@/lib/api';
import { meKey, useMe } from '@/lib/auth';
import { Avatar, Button, Logo, Select, Spinner, cn, inputClasses } from '@/components/ui';
import { toast } from '@/components/ui/toast';
import { ROLE_LABEL, accessKey, errorMessage, fetchAccess, timeAgo } from './common';

export interface AccessGateProps {
  docId: string;
  /** called once the user gains access (e.g. request approved while waiting) */
  onGranted: () => void;
}

const POLL_MS = 15_000;

export function AccessGate({ docId, onGranted }: AccessGateProps) {
  const qc = useQueryClient();
  const me = useMe().data?.user ?? null;
  const navigate = useNavigate();
  const loc = useLocation();
  const [role, setRole] = useState<ShareRole>('viewer');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState(false);

  const access = useQuery({
    queryKey: accessKey(docId),
    queryFn: () => fetchAccess(docId),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: (n, e) => !(e instanceof ApiError && (e.status === 404 || e.status === 401)) && n < 2,
  });

  const grantedOnce = useRef(false);
  useEffect(() => {
    if (access.data?.access === 'granted' && !grantedOnce.current) {
      grantedOnce.current = true;
      onGranted();
    }
  }, [access.data, onGranted]);

  const request = useMutation({
    mutationFn: () => api.post(`/api/docs/${docId}/access-requests`, { role, message: message.trim() }),
    onSuccess: () => {
      setEditing(false);
      void qc.invalidateQueries({ queryKey: accessKey(docId) });
    },
    onError: (e) => toast.error(errorMessage(e, 'Couldn’t send the request')),
  });

  async function switchAccount() {
    try {
      await api.post('/api/auth/logout');
    } catch {
      /* ignore: we navigate to login anyway */
    }
    qc.setQueryData(meKey, { user: null });
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== meKey[0] && q.queryKey[0] !== 'auth-config' });
    navigate(`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`, { replace: true });
  }

  const data = access.data;
  const notFound = access.error instanceof ApiError && access.error.status === 404;
  const pending = data?.access === 'none' ? data.pendingRequest : null;

  let content;
  if (access.isLoading) {
    content = (
      <div className="grid place-items-center py-10">
        <Spinner size={24} label="Checking access" />
      </div>
    );
  } else if (notFound) {
    content = (
      <>
        <h1 className="text-[22px] font-semibold tracking-[-0.01em]">Document not found</h1>
        <p className="mt-2 text-[14px] text-[var(--muted)]">It may have been deleted, or the link is wrong.</p>
        <Button className="mt-6" variant="primary" onClick={() => navigate('/')}>
          Go to Inkwell home
        </Button>
      </>
    );
  } else if (access.isError || !data) {
    content = (
      <>
        <h1 className="text-[22px] font-semibold tracking-[-0.01em]">Something went wrong</h1>
        <p className="mt-2 text-[14px] text-[var(--muted)]">{errorMessage(access.error, 'We couldn’t check your access.')}</p>
        <Button className="mt-6" onClick={() => void access.refetch()}>
          Try again
        </Button>
      </>
    );
  } else if (data.access === 'granted') {
    content = (
      <div className="grid place-items-center py-10">
        <Spinner size={24} label="Opening document" />
      </div>
    );
  } else if (pending && !editing) {
    content = (
      <>
        <span className="mb-4 grid size-12 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]" aria-hidden>
          <Check className="size-6" />
        </span>
        <h1 className="text-[22px] font-semibold tracking-[-0.01em]">Request sent</h1>
        <p className="mt-2 text-[14px] text-[var(--muted)]" role="status">
          You asked for {ROLE_LABEL[pending.role].toLowerCase()} access {timeAgo(pending.createdAt)}. You’ll get a notification when the owner
          responds. This page opens the document automatically once you’re approved.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button
            onClick={() => {
              setRole(pending.role);
              setEditing(true);
            }}
          >
            Change request
          </Button>
          <Button variant="ghost" onClick={() => navigate('/')}>
            Go to Inkwell home
          </Button>
        </div>
      </>
    );
  } else {
    content = (
      <>
        <span className="mb-4 grid size-12 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--muted)]" aria-hidden>
          <Lock className="size-6" />
        </span>
        <h1 className="text-[22px] font-semibold tracking-[-0.01em]">You need access</h1>
        <p className="mt-2 text-[14px] text-[var(--muted)]">Ask for access, or switch to an account with access.</p>
        {data.requestable ? (
          <form
            className="mt-6 flex w-full flex-col gap-3 text-left"
            onSubmit={(e) => {
              e.preventDefault();
              request.mutate();
            }}
          >
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="Message (optional)"
              aria-label="Message to the owner"
              className={cn(inputClasses, 'h-auto resize-y py-2')}
            />
            <div className="flex items-center justify-between gap-3">
              <Select<ShareRole>
                aria-label="Access to request"
                value={role}
                onValueChange={setRole}
                prefix="Ask for:"
                options={[
                  { value: 'viewer', label: 'Viewer' },
                  { value: 'commenter', label: 'Commenter' },
                  { value: 'editor', label: 'Editor' },
                ]}
              />
              <div className="flex gap-2">
                {editing && (
                  <Button variant="ghost" onClick={() => setEditing(false)}>
                    Cancel
                  </Button>
                )}
                <Button type="submit" variant="primary" loading={request.isPending}>
                  Request access
                </Button>
              </div>
            </div>
          </form>
        ) : (
          <p className="mt-4 text-[13px] text-[var(--muted)]">Access can’t be requested for this document.</p>
        )}
      </>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--app-bg)] text-[var(--text)]">
      <header className="flex h-14 items-center px-4">
        <Link to="/" aria-label="Inkwell home" className="rounded-[var(--radius-sm)]">
          <Logo size={26} />
        </Link>
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-[10vh]">
        <div className="flex w-full max-w-[460px] flex-col items-center rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-6 py-8 text-center shadow-[var(--shadow-md)] sm:px-8">
          {content}
          {me && (
            <div className="mt-8 flex w-full items-center gap-3 border-t border-[var(--border)] pt-5 text-left">
              <Avatar name={me.name} src={me.avatarUrl} color={me.color} size={32} />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] text-[var(--muted)]">You’re signed in as</div>
                <div className="truncate text-[13.5px] font-medium">{me.email}</div>
              </div>
              <button type="button" onClick={switchAccount} className="shrink-0 text-[13px] font-medium text-[var(--accent)] hover:underline">
                Switch account
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
