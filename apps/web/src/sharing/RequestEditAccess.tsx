/**
 * "Request edit access" — header button (popover) for viewers/commenters, and the reusable form.
 *
 * The button reflects the server's view of the caller's latest request
 * (GET /docs/:id/access-requests/mine): nothing yet, pending, or declined.
 * A declined request can be sent again (Google Docs lets you ask again too).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, PencilLine } from 'lucide-react';
import type { Role } from '@inkwell/shared';
import { api } from '@/lib/api';
import { Button, Popover, cn, inputClasses } from '@/components/ui';
import { toast } from '@/components/ui/toast';
import { accessKey, errorMessage, myRequestKey, timeAgo, type MyAccessRequest } from './common';

const POLL_MS = 30_000;

export function RequestEditAccessForm({ docId, onSent }: { docId: string; onSent?: () => void }) {
  const qc = useQueryClient();
  const [message, setMessage] = useState('');
  const send = useMutation({
    mutationFn: () => api.post(`/api/docs/${docId}/access-requests`, { role: 'editor', message: message.trim() }),
    onSuccess: () => {
      toast.success('Request sent to the owner');
      void qc.invalidateQueries({ queryKey: accessKey(docId) });
      void qc.invalidateQueries({ queryKey: myRequestKey(docId) });
      setMessage('');
      onSent?.();
    },
    onError: (e) => toast.error(errorMessage(e, 'Couldn’t send the request')),
  });
  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      <p className="text-[13px] text-[var(--text-2)]">Ask the owner for permission to edit this document.</p>
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        maxLength={2000}
        rows={3}
        placeholder="Message (optional)"
        aria-label="Message to the owner"
        className={cn(inputClasses, 'h-auto resize-y py-2')}
        autoFocus
      />
      <div className="flex justify-end">
        <Button type="submit" variant="primary" size="sm" loading={send.isPending}>
          Send request
        </Button>
      </div>
    </form>
  );
}

export function RequestEditAccessButton({ docId, role }: { docId: string; role: Role }) {
  const [open, setOpen] = useState(false);
  const eligible = role === 'viewer' || role === 'commenter';
  const mine = useQuery({
    queryKey: myRequestKey(docId),
    queryFn: () => api.get<{ request: MyAccessRequest | null }>(`/api/docs/${encodeURIComponent(docId)}/access-requests/mine`),
    enabled: eligible,
    // While a request is pending, keep checking so a denial shows up without a reload.
    refetchInterval: (q) => (q.state.data?.request?.status === 'pending' ? POLL_MS : false),
    refetchOnWindowFocus: true,
    staleTime: 5_000,
  });
  if (!eligible) return null;

  const req = mine.data?.request ?? null;
  // Only an editor request counts as "edit access requested"; an approved one
  // that still leaves us below editor (approved as commenter) can be re-asked.
  const pending = req?.status === 'pending' && req.role === 'editor';
  const denied = req?.status === 'denied';

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) void mine.refetch();
      }}
      align="end"
      className="w-[320px]"
      trigger={
        <Button size="sm" variant="secondary" icon={pending ? <Check /> : <PencilLine />}>
          {pending ? 'Edit access requested' : 'Request edit access'}
        </Button>
      }
    >
      <h2 className="mb-1.5 text-[14px] font-semibold">Request edit access</h2>
      {pending && (
        <p className="mb-2 text-[12.5px] text-[var(--muted)]" role="status">
          You asked {timeAgo(req.createdAt)}. Sending again updates your request.
        </p>
      )}
      {denied && (
        <p className="mb-2 text-[12.5px] text-[var(--muted)]" role="status">
          Your last request was declined{req.resolvedAt ? ` ${timeAgo(req.resolvedAt)}` : ''}. You can ask again.
        </p>
      )}
      <RequestEditAccessForm docId={docId} onSent={() => setOpen(false)} />
    </Popover>
  );
}
