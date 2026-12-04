/**
 * Header bell: unread badge (polls /notifications/count every 30 s), a
 * popover list with actor avatar, text and time, click-to-open (marks read)
 * and "Mark all read".
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff } from 'lucide-react';
import type { AppNotification } from '@inkwell/shared';
import { api } from '@/lib/api';
import { Avatar, Button, IconButton, Popover, Spinner, cn } from '@/components/ui';
import { errorMessage, notificationsCountKey, notificationsListKey, timeAgo } from './common';

const POLL_MS = 30_000;

const roleVerb = (r: unknown) => (r === 'editor' ? 'edit' : r === 'commenter' ? 'comment on' : 'view');
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Human sentence for a notification. Exported for reuse/tests. */
export function describeNotification(n: AppNotification): { text: string; detail?: string } {
  const who = n.actorName ?? 'Someone';
  const doc = n.docTitle ? `“${n.docTitle}”` : 'a document';
  switch (n.kind) {
    case 'share':
      return { text: `${who} shared ${doc} with you (can ${roleVerb(n.data.role)})`, detail: str(n.data.message) || undefined };
    case 'access-request':
      return { text: `${who} is asking to ${roleVerb(n.data.role)} ${doc}`, detail: str(n.data.message) || undefined };
    case 'access-resolved':
      return n.data.approved
        ? { text: `${who} gave you access to ${roleVerb(n.data.role)} ${doc}` }
        : { text: `${who} declined your request to access ${doc}` };
    case 'mention':
      return { text: `${who} mentioned you in ${doc}`, detail: str(n.data.excerpt) || str(n.data.text) || undefined };
    case 'comment-reply':
      return { text: `${who} replied to a comment in ${doc}`, detail: str(n.data.excerpt) || str(n.data.body) || undefined };
    case 'ownership':
      return { text: `${who} made you the owner of ${doc}` };
    default:
      return { text: `${who} updated ${doc}` };
  }
}

/** Where clicking a notification goes. */
function hrefFor(n: AppNotification): string | null {
  if (!n.docId) return null;
  if (n.kind === 'access-request') return `/d/${n.docId}?share=1`;
  if ((n.kind === 'mention' || n.kind === 'comment-reply') && typeof n.data.threadId === 'string') {
    return `/d/${n.docId}?comment=${encodeURIComponent(n.data.threadId)}`;
  }
  return `/d/${n.docId}`;
}

export function NotificationsBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const count = useQuery({
    queryKey: notificationsCountKey,
    queryFn: () => api.get<{ unread: number }>('/api/notifications/count'),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  });
  const list = useQuery({
    queryKey: notificationsListKey,
    queryFn: () => api.get<AppNotification[]>('/api/notifications?limit=50'),
    enabled: open,
    staleTime: 0,
  });

  const mark = useMutation({
    mutationFn: (body: { ids?: string[]; all?: boolean }) => api.post<{ unread: number }>('/api/notifications/read', body),
    onMutate: (body) => {
      const now = new Date().toISOString();
      qc.setQueryData<AppNotification[]>(notificationsListKey, (old) =>
        old?.map((n) => (body.all || body.ids?.includes(n.id) ? { ...n, readAt: n.readAt ?? now } : n)),
      );
    },
    onSuccess: (r) => qc.setQueryData(notificationsCountKey, r),
    onSettled: () => void qc.invalidateQueries({ queryKey: notificationsListKey }),
  });

  const unread = count.data?.unread ?? 0;
  const badge = unread > 99 ? '99+' : String(unread);

  // New notifications may resolve an access request or grant access: refresh
  // anything that shows request/access state so the UI reacts without a reload.
  const prevUnread = useRef(unread);
  useEffect(() => {
    if (unread > prevUnread.current) {
      void qc.invalidateQueries({ queryKey: notificationsListKey });
      void qc.invalidateQueries({ queryKey: ['my-access-request'] });
      void qc.invalidateQueries({ queryKey: ['doc-access'] });
      void qc.invalidateQueries({ queryKey: ['docs'] });
    }
    prevUnread.current = unread;
  }, [unread, qc]);

  const onOpen = (o: boolean) => {
    setOpen(o);
    if (o) void count.refetch();
  };

  const onClick = (n: AppNotification) => {
    if (!n.readAt) mark.mutate({ ids: [n.id] });
    const href = hrefFor(n);
    setOpen(false);
    if (href) navigate(href);
  };

  return (
    <Popover
      open={open}
      onOpenChange={onOpen}
      align="end"
      className="w-[min(380px,calc(100vw-1rem))] p-0"
      trigger={
        <IconButton aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} tooltip="Notifications" className="relative">
          <Bell />
          {unread > 0 && (
            <span
              aria-hidden
              className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--danger)] px-1 text-[10px] font-semibold leading-none text-white"
            >
              {badge}
            </span>
          )}
        </IconButton>
      }
    >
      <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2.5">
        <h2 className="text-[14px] font-semibold">Notifications</h2>
        <Button size="sm" variant="ghost" disabled={!unread || mark.isPending} onClick={() => mark.mutate({ all: true })}>
          Mark all read
        </Button>
      </div>
      <div className="iw-scroll max-h-[60vh] overflow-y-auto">
        {list.isLoading ? (
          <div className="grid h-28 place-items-center">
            <Spinner label="Loading notifications" />
          </div>
        ) : list.isError ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-[13px]">
            <p className="text-[var(--danger-fg)]">{errorMessage(list.error, 'Couldn’t load notifications')}</p>
            <Button size="sm" onClick={() => void list.refetch()}>
              Try again
            </Button>
          </div>
        ) : !list.data?.length ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-[13px] text-[var(--muted)]">
            <BellOff className="size-5" aria-hidden />
            You’re all caught up
          </div>
        ) : (
          <ul aria-label="Notifications" className="py-1">
            {list.data.map((n) => {
              const d = describeNotification(n);
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => onClick(n)}
                    className={cn(
                      'flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-[var(--surface-hover)] focus-visible:bg-[var(--surface-hover)] focus-visible:outline-none',
                      !n.readAt && 'bg-[var(--accent-soft)]/40',
                    )}
                  >
                    <Avatar name={n.actorName ?? '?'} src={n.actorAvatar} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-[13px] leading-snug', !n.readAt && 'font-medium')}>{d.text}</span>
                      {d.detail && <span className="mt-0.5 line-clamp-2 block text-[12.5px] text-[var(--muted)]">“{d.detail}”</span>}
                      <span className="mt-0.5 block text-[11.5px] text-[var(--faint)]">{timeAgo(n.createdAt)}</span>
                    </span>
                    {!n.readAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-[var(--accent)]" aria-label="Unread" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Popover>
  );
}
