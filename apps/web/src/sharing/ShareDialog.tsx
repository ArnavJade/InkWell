/**
 * Google-style share dialog (D1): add people, people with access, pending
 * requests, general access (restricted / anyone with the link), owner
 * settings (gear) and copy link. Users who can't share get a read-only view.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  Globe,
  Link2,
  Lock,
  Settings,
  X,
} from 'lucide-react';
import type { AccessRequest, Collaborator, DocMeta, Role, ShareRole, SharingInfo, User } from '@inkwell/shared';
import { api, qs } from '@/lib/api';
import { useMe } from '@/lib/auth';
import {
  Avatar,
  Button,
  Dialog,
  IconButton,
  Menu,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  Select,
  Spinner,
  cn,
  inputClasses,
} from '@/components/ui';
import { toast } from '@/components/ui/toast';
import {
  ROLE_LABEL,
  SHARE_ROLES,
  accessKey,
  daysFromNow,
  docLink,
  endOfLocalDay,
  errorMessage,
  fetchAccess,
  formatDate,
  localDateInput,
  roleAbove,
  sharingKey,
  timeAgo,
} from './common';
import { RequestEditAccessForm } from './RequestEditAccess';

export interface ShareDialogProps {
  docId: string;
  docTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type View = { kind: 'main' } | { kind: 'settings' } | { kind: 'transfer'; person: Collaborator } | { kind: 'request' };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ShareDialog({ docId, docTitle, open, onOpenChange }: ShareDialogProps) {
  const qc = useQueryClient();
  const me = useMe().data?.user ?? null;
  const [view, setView] = useState<View>({ kind: 'main' });
  useEffect(() => {
    if (open) setView({ kind: 'main' });
  }, [open]);

  const sharing = useQuery({
    queryKey: sharingKey(docId),
    queryFn: () => api.get<SharingInfo>(`/api/docs/${docId}/sharing`),
    enabled: open,
    staleTime: 0,
  });
  const access = useQuery({ queryKey: accessKey(docId), queryFn: () => fetchAccess(docId), enabled: open, staleTime: 10_000 });
  const myRole: Role | null = access.data?.access === 'granted' ? access.data.doc.role : null;

  /** Apply a fresh SharingInfo and refresh anything else that shows this doc. */
  const applyInfo = (info: SharingInfo) => {
    qc.setQueryData(sharingKey(docId), info);
    invalidateDoc();
  };
  const invalidateDoc = () => {
    void qc.invalidateQueries({
      predicate: (q) => q.queryKey[0] !== 'sharing' && q.queryKey.some((k) => k === docId),
    });
    void qc.invalidateQueries({ queryKey: ['docs'] });
  };

  const title = docTitle.trim() || 'Untitled document';
  const info = sharing.data;
  const canShare = !!info?.canShare;

  let body: ReactNode;
  let heading: ReactNode = `Share “${title}”`;
  if (sharing.isLoading) {
    body = (
      <div className="grid h-40 place-items-center">
        <Spinner label="Loading sharing settings" />
      </div>
    );
  } else if (sharing.isError || !info) {
    body = (
      <div className="flex flex-col items-start gap-3 py-6">
        <p className="text-[var(--danger-fg)]">{errorMessage(sharing.error, 'Couldn’t load sharing settings.')}</p>
        <Button size="sm" onClick={() => void sharing.refetch()}>
          Try again
        </Button>
      </div>
    );
  } else if (view.kind === 'settings') {
    heading = (
      <BackHeading onBack={() => setView({ kind: 'main' })}>Settings for “{title}”</BackHeading>
    );
    body = <SettingsView docId={docId} info={info} onDone={invalidateDoc} />;
  } else if (view.kind === 'transfer') {
    heading = <BackHeading onBack={() => setView({ kind: 'main' })}>Transfer ownership?</BackHeading>;
    body = (
      <TransferView
        docId={docId}
        person={view.person}
        onCancel={() => setView({ kind: 'main' })}
        onDone={() => {
          void sharing.refetch();
          void access.refetch();
          invalidateDoc();
          setView({ kind: 'main' });
        }}
      />
    );
  } else if (view.kind === 'request') {
    heading = <BackHeading onBack={() => setView({ kind: 'main' })}>Request edit access</BackHeading>;
    body = (
      <div className="pb-2">
        <RequestEditAccessForm docId={docId} onSent={() => setView({ kind: 'main' })} />
      </div>
    );
  } else {
    body = (
      <MainView
        docId={docId}
        info={info}
        me={me}
        myRole={myRole}
        canShare={canShare}
        applyInfo={applyInfo}
        onTransfer={(person) => setView({ kind: 'transfer', person })}
        onRequestEdit={() => setView({ kind: 'request' })}
      />
    );
  }

  const isOwner = myRole === 'owner';
  const showFooter = view.kind === 'main' && !!info;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate">{heading}</span>
          {view.kind === 'main' && isOwner && (
            <IconButton aria-label="Sharing settings" tooltip size="xs" onClick={() => setView({ kind: 'settings' })}>
              <Settings />
            </IconButton>
          )}
        </span>
      }
      footer={
        showFooter ? (
          <div className="flex w-full items-center justify-between gap-2">
            <CopyLinkButton docId={docId} />
            <Button variant="primary" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        ) : undefined
      }
    >
      {body}
    </Dialog>
  );
}

function BackHeading({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <IconButton aria-label="Back" size="xs" onClick={onBack}>
        <ArrowLeft />
      </IconButton>
      <span className="truncate">{children}</span>
    </span>
  );
}

function CopyLinkButton({ docId }: { docId: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <Button
      icon={copied ? <Check /> : <Link2 />}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(docLink(docId));
          setCopied(true);
          toast.success('Link copied');
        } catch {
          toast.error('Couldn’t copy the link');
        }
      }}
    >
      {copied ? 'Copied' : 'Copy link'}
    </Button>
  );
}

// ------------------------------------------------------------ main view

function MainView({
  docId,
  info,
  me,
  myRole,
  canShare,
  applyInfo,
  onTransfer,
  onRequestEdit,
}: {
  docId: string;
  info: SharingInfo;
  me: User | null;
  myRole: Role | null;
  canShare: boolean;
  applyInfo: (i: SharingInfo) => void;
  onTransfer: (p: Collaborator) => void;
  onRequestEdit: () => void;
}) {
  return (
    <div className="flex flex-col gap-5 pb-1">
      {canShare && <AddPeople docId={docId} info={info} myRole={myRole} applyInfo={applyInfo} />}
      {!canShare && (
        <div className="rounded-[var(--radius-md)] bg-[var(--surface-2)] px-3 py-2.5 text-[13px] text-[var(--text-2)]">
          {myRole === 'editor'
            ? 'The owner has turned off sharing for editors.'
            : 'You can see who has access, but only people with edit access can share.'}{' '}
          {myRole && roleAbove('editor', myRole) && (
            <button type="button" className="font-medium text-[var(--accent)] hover:underline" onClick={onRequestEdit}>
              Request edit access
            </button>
          )}
        </div>
      )}
      {canShare && !!info.requests?.length && <PendingRequests docId={docId} requests={info.requests} myRole={myRole} applyInfo={applyInfo} />}
      <PeopleWithAccess docId={docId} info={info} me={me} myRole={myRole} canShare={canShare} applyInfo={applyInfo} onTransfer={onTransfer} />
      <GeneralAccess docId={docId} info={info} myRole={myRole} canShare={canShare} applyInfo={applyInfo} />
    </div>
  );
}

const SectionTitle = ({ children, id }: { children: ReactNode; id?: string }) => (
  <h3 id={id} className="mb-2 text-[13px] font-semibold text-[var(--text)]">
    {children}
  </h3>
);

function roleOptions(myRole: Role | null, max: ShareRole = 'editor') {
  return SHARE_ROLES.map((r) => ({
    value: r,
    label: ROLE_LABEL[r],
    disabled: roleAbove(r, max) || (myRole !== 'owner' && !!myRole && roleAbove(r, myRole)),
  }));
}

// ------------------------------------------------------------ add people

interface Chip {
  email: string;
  name?: string;
  avatarUrl?: string | null;
}

function AddPeople({ docId, info, myRole, applyInfo }: { docId: string; info: SharingInfo; myRole: Role | null; applyInfo: (i: SharingInfo) => void }) {
  const [chips, setChips] = useState<Chip[]>([]);
  const [text, setText] = useState('');
  const [role, setRole] = useState<ShareRole>('editor');
  const [notifyPeople, setNotifyPeople] = useState(true);
  const [message, setMessage] = useState('');
  const [expiry, setExpiry] = useState('');
  const [active, setActive] = useState(0);
  const [debounced, setDebounced] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), 200);
    return () => clearTimeout(t);
  }, [text]);

  const existing = useMemo(
    () => new Set([info.owner?.email, ...info.collaborators.map((c) => c.email), ...chips.map((c) => c.email)].filter(Boolean) as string[]),
    [info, chips],
  );
  const search = useQuery({
    queryKey: ['user-search', debounced],
    queryFn: ({ signal }) =>
      fetch(`/api/users/search${qs({ q: debounced })}`, { credentials: 'same-origin', signal }).then((r) => (r.ok ? (r.json() as Promise<User[]>) : [])),
    enabled: debounced.length >= 1,
    staleTime: 30_000,
  });
  const suggestions = (search.data ?? []).filter((u) => !existing.has(u.email));
  const showList = text.trim().length > 0 && suggestions.length > 0;

  const domains = info.policy?.allowedShareDomains ?? [];
  const domainOk = (email: string) => {
    if (!domains.length) return true;
    const d = email.split('@')[1]?.toLowerCase() ?? '';
    return domains.some((x) => d === x || d.endsWith(`.${x}`));
  };

  const addChip = (c: Chip) => {
    const email = c.email.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      setError('Enter a valid email address');
      return;
    }
    if (existing.has(email)) {
      setText('');
      return;
    }
    if (!domainOk(email)) {
      setError('Sharing with that domain is not allowed by your administrator');
      return;
    }
    setChips((cs) => [...cs, { ...c, email }]);
    setText('');
    setActive(0);
    setError(null);
    inputRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && showList) {
      e.preventDefault();
      setActive((a) => (a + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp' && showList) {
      e.preventDefault();
      setActive((a) => (a - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === 'Enter' || e.key === ',' || e.key === 'Tab') {
      if (!text.trim()) return;
      e.preventDefault();
      const s = showList ? suggestions[active] : undefined;
      if (s) addChip({ email: s.email, name: s.name, avatarUrl: s.avatarUrl });
      else addChip({ email: text });
    } else if (e.key === 'Backspace' && !text && chips.length) {
      setChips((cs) => cs.slice(0, -1));
    } else if (e.key === 'Escape' && text) {
      e.stopPropagation();
      setText('');
    }
  };

  const send = useMutation({
    mutationFn: async () => {
      const pending = [...chips];
      if (text.trim()) pending.push({ email: text.trim().toLowerCase() });
      const expiresAt = expiry ? endOfLocalDay(expiry) : null;
      let last: SharingInfo | null = null;
      const failed: { chip: Chip; msg: string }[] = [];
      for (const chip of pending) {
        try {
          last = await api.post<SharingInfo>(`/api/docs/${docId}/sharing`, {
            email: chip.email,
            role,
            expiresAt,
            notify: notifyPeople,
            message: notifyPeople && message.trim() ? message.trim() : undefined,
          });
        } catch (e) {
          failed.push({ chip, msg: errorMessage(e) });
        }
      }
      return { last, failed, count: pending.length };
    },
    onSuccess: ({ last, failed, count }) => {
      if (last) applyInfo(last);
      if (failed.length) {
        setChips(failed.map((f) => f.chip));
        setText('');
        setError(failed.map((f) => `${f.chip.email}: ${f.msg}`).join(' · '));
      } else {
        setChips([]);
        setText('');
        setMessage('');
        setExpiry('');
        setError(null);
      }
      const ok = count - failed.length;
      if (ok > 0) toast.success(ok === 1 ? 'Shared' : `Shared with ${ok} people`);
    },
  });

  const hasTargets = chips.length > 0 || EMAIL_RE.test(text.trim());

  return (
    <section aria-labelledby={`${listId}-h`}>
      <SectionTitle id={`${listId}-h`}>Add people</SectionTitle>
      <div className="flex items-start gap-2">
        <div className="relative min-w-0 flex-1">
          <div
            className={cn(inputClasses, 'flex h-auto min-h-9 flex-wrap items-center gap-1 py-1 pl-1.5 focus-within:border-[var(--ring)]')}
            onClick={() => inputRef.current?.focus()}
          >
            {chips.map((c) => (
              <span key={c.email} className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--surface-2)] py-0.5 pl-0.5 pr-1 text-[12.5px]">
                <Avatar name={c.name || c.email} src={c.avatarUrl} size={20} />
                <span className="truncate">{c.name || c.email}</span>
                <button
                  type="button"
                  aria-label={`Remove ${c.email}`}
                  className="grid size-4 place-items-center rounded-full text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  onClick={(e) => {
                    e.stopPropagation();
                    setChips((cs) => cs.filter((x) => x.email !== c.email));
                  }}
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setActive(0);
                setError(null);
              }}
              onKeyDown={onKeyDown}
              onBlur={() => {
                if (EMAIL_RE.test(text.trim()) && !showList) addChip({ email: text });
              }}
              placeholder={chips.length ? '' : 'Add people by name or email'}
              aria-label="Add people by name or email"
              role="combobox"
              aria-expanded={showList}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={showList ? `${listId}-${active}` : undefined}
              className="h-7 min-w-[10ch] flex-1 bg-transparent px-1.5 text-sm outline-none placeholder:text-[var(--faint)]"
            />
          </div>
          {showList && (
            <ul
              id={listId}
              role="listbox"
              aria-label="Suggestions"
              className="absolute inset-x-0 top-full z-10 mt-1 max-h-60 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-1 shadow-[var(--shadow-lg)]"
            >
              {suggestions.map((u, i) => (
                <li
                  key={u.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    addChip({ email: u.email, name: u.name, avatarUrl: u.avatarUrl });
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={cn('flex cursor-pointer items-center gap-2.5 rounded-[var(--radius-sm)] px-2 py-1.5', i === active && 'bg-[var(--surface-hover)]')}
                >
                  <Avatar name={u.name} src={u.avatarUrl} color={u.color} size={28} />
                  <span className="min-w-0">
                    <span className="block truncate text-[13.5px]">{u.name}</span>
                    <span className="block truncate text-[12px] text-[var(--muted)]">{u.email}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {hasTargets && (
          <Select<ShareRole> aria-label="Role for new people" value={role} onValueChange={setRole} options={roleOptions(myRole)} align="end" className="w-[130px] shrink-0" />
        )}
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger-fg)]">
          {error}
        </p>
      )}
      {domains.length > 0 && !error && (
        <p className="mt-1.5 text-[12px] text-[var(--muted)]">Your administrator only allows sharing with {domains.join(', ')}.</p>
      )}
      {hasTargets && (
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="inline-flex items-center gap-2 text-[13px]">
              <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={notifyPeople} onChange={(e) => setNotifyPeople(e.target.checked)} />
              Notify people
            </label>
            <label className="inline-flex items-center gap-2 text-[13px]">
              <Clock className="size-4 text-[var(--muted)]" aria-hidden />
              <span>Access expires</span>
              <input
                type="date"
                value={expiry}
                min={localDateInput(1)}
                onChange={(e) => setExpiry(e.target.value)}
                className={cn(inputClasses, 'h-8 w-auto px-2 text-[13px]')}
                aria-label="Access expiration date (optional)"
              />
              {expiry && (
                <IconButton aria-label="Clear expiration" size="xs" onClick={() => setExpiry('')}>
                  <X />
                </IconButton>
              )}
            </label>
          </div>
          {notifyPeople && (
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="Message (optional)"
              aria-label="Message"
              className={cn(inputClasses, 'h-auto resize-y py-2')}
            />
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setChips([]);
                setText('');
                setError(null);
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" loading={send.isPending} onClick={() => send.mutate()}>
              {notifyPeople ? 'Send' : 'Share'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------ pending requests

function PendingRequests({
  docId,
  requests,
  myRole,
  applyInfo,
}: {
  docId: string;
  requests: AccessRequest[];
  myRole: Role | null;
  applyInfo: (i: SharingInfo) => void;
}) {
  return (
    <section aria-label="Pending access requests">
      <SectionTitle>Pending requests</SectionTitle>
      <ul className="flex flex-col gap-1">
        {requests.map((r) => (
          <RequestRow key={r.id} docId={docId} request={r} myRole={myRole} applyInfo={applyInfo} />
        ))}
      </ul>
    </section>
  );
}

function RequestRow({ docId, request, myRole, applyInfo }: { docId: string; request: AccessRequest; myRole: Role | null; applyInfo: (i: SharingInfo) => void }) {
  const [role, setRole] = useState<ShareRole>(request.role);
  const resolve = useMutation({
    mutationFn: async (approve: boolean) => {
      await api.patch(`/api/docs/${docId}/access-requests/${request.id}`, approve ? { approve, role } : { approve });
      return api.get<SharingInfo>(`/api/docs/${docId}/sharing`);
    },
    onSuccess: (info, approve) => {
      applyInfo(info);
      toast.success(approve ? `${request.name} can now ${role === 'viewer' ? 'view' : role === 'commenter' ? 'comment' : 'edit'}` : 'Request denied');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <li className="rounded-[var(--radius-md)] border border-[var(--border)] px-3 py-2.5">
      <div className="flex items-center gap-3">
        <Avatar name={request.name} src={request.avatarUrl} size={32} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-medium">{request.name}</div>
          <div className="truncate text-[12px] text-[var(--muted)]">
            {request.email} · asked for {ROLE_LABEL[request.role].toLowerCase()} access {timeAgo(request.createdAt)}
          </div>
        </div>
      </div>
      {request.message && <p className="mt-2 whitespace-pre-wrap rounded-[var(--radius-sm)] bg-[var(--surface-2)] px-2.5 py-1.5 text-[13px]">{request.message}</p>}
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        <Select<ShareRole> size="sm" aria-label={`Role for ${request.name}`} value={role} onValueChange={setRole} options={roleOptions(myRole)} />
        <Button size="sm" variant="ghost" disabled={resolve.isPending} onClick={() => resolve.mutate(false)}>
          Deny
        </Button>
        <Button size="sm" variant="primary" loading={resolve.isPending && resolve.variables === true} onClick={() => resolve.mutate(true)}>
          Approve
        </Button>
      </div>
    </li>
  );
}

// ------------------------------------------------------------ people with access

function PeopleWithAccess({
  docId,
  info,
  me,
  myRole,
  canShare,
  applyInfo,
  onTransfer,
}: {
  docId: string;
  info: SharingInfo;
  me: User | null;
  myRole: Role | null;
  canShare: boolean;
  applyInfo: (i: SharingInfo) => void;
  onTransfer: (p: Collaborator) => void;
}) {
  const owner = info.owner;
  return (
    <section aria-label="People with access">
      <SectionTitle>People with access</SectionTitle>
      <ul className="flex flex-col">
        {owner && (
          <PersonRow
            name={owner.name}
            email={owner.email}
            avatarUrl={owner.avatarUrl}
            isMe={owner.userId === me?.id}
            right={<span className="px-2 text-[13px] text-[var(--muted)]">Owner</span>}
          />
        )}
        {info.collaborators.map((c) => (
          <PersonRow
            key={c.userId}
            name={c.name}
            email={c.email}
            avatarUrl={c.avatarUrl}
            isMe={c.userId === me?.id}
            expiresAt={c.expiresAt ?? null}
            right={
              canShare && !(myRole && roleAbove(c.role, myRole)) ? (
                <CollaboratorMenu docId={docId} person={c} myRole={myRole} applyInfo={applyInfo} onTransfer={onTransfer} />
              ) : (
                <span className="px-2 text-[13px] text-[var(--muted)]">{ROLE_LABEL[c.role]}</span>
              )
            }
          />
        ))}
      </ul>
    </section>
  );
}

function PersonRow({
  name,
  email,
  avatarUrl,
  isMe,
  expiresAt,
  right,
}: {
  name: string;
  email: string;
  avatarUrl: string | null;
  isMe: boolean;
  expiresAt?: string | null;
  right: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 rounded-[var(--radius-md)] px-1 py-1.5">
      <Avatar name={name} src={avatarUrl} size={32} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] font-medium">
          {name}
          {isMe && <span className="font-normal text-[var(--muted)]"> (you)</span>}
        </div>
        <div className="flex items-center gap-1.5 truncate text-[12px] text-[var(--muted)]">
          <span className="truncate">{email}</span>
          {expiresAt && (
            <span className="inline-flex shrink-0 items-center gap-1" title={`Access expires ${formatDate(expiresAt)}`}>
              <Clock className="size-3" aria-hidden />
              Expires {formatDate(expiresAt)}
            </span>
          )}
        </div>
      </div>
      <div className="shrink-0">{right}</div>
    </li>
  );
}

function CollaboratorMenu({
  docId,
  person,
  myRole,
  applyInfo,
  onTransfer,
}: {
  docId: string;
  person: Collaborator;
  myRole: Role | null;
  applyInfo: (i: SharingInfo) => void;
  onTransfer: (p: Collaborator) => void;
}) {
  const update = useMutation({
    mutationFn: (body: { role?: ShareRole | null; expiresAt?: string | null }) => api.patch<SharingInfo>(`/api/docs/${docId}/sharing/${person.userId}`, body),
    onSuccess: (info, body) => {
      applyInfo(info);
      if (body.role === null) toast.success(`Removed ${person.name}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const [customOpen, setCustomOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const opts = roleOptions(myRole);

  return (
    <>
      <Menu
        align="end"
        className="min-w-[220px]"
        trigger={
          <Button size="sm" variant="ghost" aria-label={`Access for ${person.name}: ${ROLE_LABEL[person.role]}`} iconRight={<ChevronDown className="!size-3.5" />}>
            {update.isPending ? <Spinner size={12} label="Saving" /> : null}
            {ROLE_LABEL[person.role]}
          </Button>
        }
      >
        <MenuRadioGroup<string> value={person.role} onValueChange={(v) => update.mutate({ role: v as ShareRole })}>
          {opts.map((o) => (
            <MenuRadioItem key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator />
        {person.expiresAt ? (
          <>
            <MenuLabel>Expires {formatDate(person.expiresAt)}</MenuLabel>
            <MenuItem icon={<Clock />} onSelect={() => update.mutate({ expiresAt: null })}>
              Remove expiration
            </MenuItem>
          </>
        ) : null}
        <MenuSub label={person.expiresAt ? 'Change expiration' : 'Add expiration'} icon={person.expiresAt ? <span className="w-4" /> : <Clock />}>
          <MenuItem onSelect={() => update.mutate({ expiresAt: daysFromNow(1) })}>1 day</MenuItem>
          <MenuItem onSelect={() => update.mutate({ expiresAt: daysFromNow(7) })}>7 days</MenuItem>
          <MenuItem onSelect={() => update.mutate({ expiresAt: daysFromNow(30) })}>30 days</MenuItem>
          <MenuItem
            onSelect={() => {
              setCustom(localDateInput(7));
              setCustomOpen(true);
            }}
          >
            Pick a date…
          </MenuItem>
        </MenuSub>
        {myRole === 'owner' && (
          <MenuItem onSelect={() => onTransfer(person)}>Transfer ownership</MenuItem>
        )}
        <MenuSeparator />
        <MenuItem danger onSelect={() => update.mutate({ role: null })}>
          Remove access
        </MenuItem>
      </Menu>
      <Dialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        size="sm"
        title={`Access for ${person.name} expires`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCustomOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!endOfLocalDay(custom)}
              onClick={() => {
                const iso = endOfLocalDay(custom);
                if (iso) update.mutate({ expiresAt: iso });
                setCustomOpen(false);
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <input
          type="date"
          value={custom}
          min={localDateInput(0)}
          onChange={(e) => setCustom(e.target.value)}
          className={cn(inputClasses)}
          aria-label="Expiration date"
          autoFocus
        />
      </Dialog>
    </>
  );
}

// ------------------------------------------------------------ general access

type General = 'restricted' | 'link';

function GeneralAccess({
  docId,
  info,
  myRole,
  canShare,
  applyInfo,
}: {
  docId: string;
  info: SharingInfo;
  myRole: Role | null;
  canShare: boolean;
  applyInfo: (i: SharingInfo) => void;
}) {
  const policy = info.policy ?? { linkSharingAllowed: true, maxLinkRole: 'editor' as ShareRole, allowedShareDomains: [] };
  const linkRole = info.linkRole && info.linkRole !== 'owner' ? info.linkRole : null;
  const general: General = linkRole ? 'link' : 'restricted';
  // The role the link effectively grants after the admin cap.
  const effective: ShareRole | null = !linkRole || !policy.linkSharingAllowed ? null : roleAbove(linkRole, policy.maxLinkRole) ? policy.maxLinkRole : linkRole;

  const setLink = useMutation({
    mutationFn: (role: ShareRole | null) => api.put<SharingInfo>(`/api/docs/${docId}/link`, { role }),
    onSuccess: (i) => applyInfo(i),
    onError: (e) => toast.error(errorMessage(e)),
  });

  let helper: string;
  if (general === 'restricted') helper = 'Only people with access can open with the link';
  else if (!policy.linkSharingAllowed) helper = 'Link sharing is turned off by your administrator, so the link currently gives no access';
  else
    helper = `Anyone signed in with the link can ${effective === 'editor' ? 'edit' : effective === 'commenter' ? 'comment' : 'view'}`;

  const generalOptions = [
    { value: 'restricted' as General, label: 'Restricted' },
    { value: 'link' as General, label: 'Anyone with the link', disabled: !policy.linkSharingAllowed },
  ];
  const linkOptions = roleOptions(myRole, policy.maxLinkRole);

  return (
    <section aria-label="General access">
      <SectionTitle>General access</SectionTitle>
      <div className="flex items-center gap-3 px-1">
        <span
          className={cn(
            'grid size-8 shrink-0 place-items-center rounded-full',
            general === 'link' ? 'bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]' : 'bg-[var(--surface-2)] text-[var(--muted)]',
          )}
          aria-hidden
        >
          {general === 'link' ? <Globe className="size-4" /> : <Lock className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          {canShare ? (
            <Select<General>
              variant="ghost"
              size="sm"
              aria-label="General access"
              value={general}
              disabled={setLink.isPending}
              onValueChange={(v) => {
                if (v === general) return;
                setLink.mutate(v === 'restricted' ? null : 'viewer');
              }}
              options={generalOptions}
              className="-ml-2.5 font-medium"
            />
          ) : (
            <div className="text-[13.5px] font-medium">{general === 'link' ? 'Anyone with the link' : 'Restricted'}</div>
          )}
          <p className="text-[12px] text-[var(--muted)]">{helper}</p>
          {!policy.linkSharingAllowed && general === 'restricted' && canShare && (
            <p className="text-[12px] text-[var(--muted)]">Your administrator has disabled link sharing.</p>
          )}
        </div>
        {general === 'link' && linkRole && (
          <div className="shrink-0">
            {canShare ? (
              <Select<ShareRole>
                size="sm"
                variant="ghost"
                align="end"
                aria-label="Link role"
                value={linkRole as ShareRole}
                disabled={setLink.isPending || !policy.linkSharingAllowed}
                onValueChange={(r) => setLink.mutate(r)}
                options={linkOptions}
              />
            ) : (
              <span className="px-2 text-[13px] text-[var(--muted)]">{ROLE_LABEL[linkRole]}</span>
            )}
          </div>
        )}
      </div>
      {canShare && general === 'link' && policy.maxLinkRole !== 'editor' && (
        <p className="mt-1 px-1 text-[12px] text-[var(--muted)]">Your administrator limits link access to {ROLE_LABEL[policy.maxLinkRole].toLowerCase()}.</p>
      )}
    </section>
  );
}

// ------------------------------------------------------------ settings (gear)

function SettingsView({ docId, info, onDone }: { docId: string; info: SharingInfo; onDone: () => void }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: { editorsCanShare?: boolean; restrictDownload?: boolean }) => api.put<DocMeta>(`/api/docs/${docId}/settings`, body),
    // Optimistic: the checkbox reflects the click immediately and rolls back on failure.
    onMutate: (body) => {
      const prev = qc.getQueryData<SharingInfo>(sharingKey(docId));
      qc.setQueryData<SharingInfo>(sharingKey(docId), (old) => (old ? { ...old, ...body } : old));
      return { prev };
    },
    onSuccess: () => onDone(),
    onError: (e, _body, c) => {
      if (c?.prev) qc.setQueryData(sharingKey(docId), c.prev);
      toast.error(errorMessage(e));
    },
  });
  return (
    <div className="flex flex-col gap-4 pb-3">
      <Toggle
        checked={!!info.editorsCanShare}
        disabled={save.isPending}
        onChange={(v) => save.mutate({ editorsCanShare: v })}
        label="Editors can change permissions and share"
        hint="When off, only you can add people, change roles or change general access."
      />
      <Toggle
        checked={!info.restrictDownload}
        disabled={save.isPending}
        onChange={(v) => save.mutate({ restrictDownload: !v })}
        label="Viewers and commenters can see the option to download, print, and copy"
        hint="When off, people without edit access can’t export this document."
      />
    </div>
  );
}

function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      <div>
        <label htmlFor={id} className="text-[13.5px]">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-[12px] text-[var(--muted)]">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ transfer ownership

function TransferView({ docId, person, onCancel, onDone }: { docId: string; person: Collaborator; onCancel: () => void; onDone: () => void }) {
  const transfer = useMutation({
    mutationFn: () => api.post<DocMeta>(`/api/docs/${docId}/transfer`, { userId: person.userId }),
    onSuccess: () => {
      toast.success(`${person.name} is now the owner`);
      onDone();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="flex flex-col gap-4 pb-3">
      <div className="flex items-center gap-3">
        <Avatar name={person.name} src={person.avatarUrl} size={36} />
        <div className="min-w-0">
          <div className="truncate font-medium">{person.name}</div>
          <div className="truncate text-[12px] text-[var(--muted)]">{person.email}</div>
        </div>
      </div>
      <p className="text-[13px] leading-relaxed text-[var(--text-2)]">
        {person.name} will become the owner of this document. You’ll stay on as an editor, but you won’t be able to delete it or change ownership
        again. The document will move out of your folders.
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="danger" loading={transfer.isPending} onClick={() => transfer.mutate()}>
          Transfer ownership
        </Button>
      </div>
    </div>
  );
}
