/**
 * Comment @-mentions.
 *
 * Storage format (parsed by apps/server/src/collab/comments.ts): a mention is
 * the token `@{userId}` inside the plain-text comment body. While composing,
 * the user sees `@Name`; `serializeMentions` turns the picked names back into
 * tokens on submit and `deserializeMentions` does the reverse for editing.
 *
 * `CommentBody` renders a stored body as text (never HTML): tokens become
 * "@Name" chips and only http(s) URLs are linkified.
 */
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SharingInfo, User } from '@inkwell/shared';
import { api, qs } from '@/lib/api';
import { Avatar, cn } from '@/components/ui';
import { toast } from '@/components/ui/toast';

/** Same pattern as the server's MENTION_RE. */
const MENTION_RE = /@\{([A-Za-z0-9_-]{1,64})\}/g;
const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

export interface PickedMention {
  id: string;
  name: string;
  email: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `@Name` (for picked people) → `@{id}`. Longest names first so "Ann Lee" wins over "Ann". */
export function serializeMentions(text: string, picked: readonly PickedMention[]): string {
  let out = text;
  const byLen = [...picked].sort((a, b) => b.name.length - a.name.length);
  for (const m of byLen) {
    out = out.replace(new RegExp(`@${escapeRe(m.name)}(?![\\p{L}\\p{N}_])`, 'gu'), `@{${m.id}}`);
  }
  return out;
}

/** `@{id}` → `@Name` using the names the server resolved; unknown ids stay as tokens. */
export function deserializeMentions(body: string, mentions: readonly { id: string; name: string }[] | undefined): string {
  const names = new Map((mentions ?? []).map((m) => [m.id, m.name]));
  return body.replace(MENTION_RE, (tok, id: string) => (names.has(id) ? `@${names.get(id)}` : tok));
}

function linkify(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    out.push(
      <a key={`${keyBase}-u${i}`} href={m[0]} target="_blank" rel="noopener noreferrer nofollow" className="text-[var(--accent)] underline">
        {m[0]}
      </a>,
    );
    last = i + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Safe renderer for a stored comment body. */
export function CommentBody({ body, mentions }: { body: string; mentions?: readonly { id: string; name: string }[] }) {
  const names = useMemo(() => new Map((mentions ?? []).map((m) => [m.id, m.name])), [mentions]);
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of body.matchAll(MENTION_RE)) {
    const i = m.index ?? 0;
    if (i > last) parts.push(<Fragment key={`t${i}`}>{linkify(body.slice(last, i), `t${i}`)}</Fragment>);
    const name = names.get(m[1]!);
    parts.push(
      <span key={`m${i}`} className="ink-comment__mention" data-user-id={m[1]}>
        @{name ?? 'unknown user'}
      </span>,
    );
    last = i + m[0].length;
  }
  if (last < body.length) parts.push(<Fragment key="tail">{linkify(body.slice(last), 'tail')}</Fragment>);
  return <span className="whitespace-pre-wrap">{parts}</span>;
}

// ---------------------------------------------------------------- composer textarea

interface Candidate {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  color?: string;
}

const sharingKey = (docId: string) => ['sharing', docId] as const;

/** People who can open the doc: owner, unexpired collaborators, or everyone when the link grants access. */
function hasAccess(info: SharingInfo | undefined, userId: string): boolean | null {
  if (!info) return null;
  if (info.owner?.userId === userId) return true;
  if (info.collaborators.some((c) => c.userId === userId)) return true;
  if (info.linkRole && info.policy?.linkSharingAllowed !== false) return true;
  return false;
}

/** Text before the caret that is an in-progress mention: "@que" → "que". */
function activeQuery(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)@([^\s@{}]{0,40})$/.exec(text.slice(0, caret));
  if (!m) return null;
  return { start: caret - m[2]!.length - 1, query: m[2]! };
}

export interface MentionTextareaProps {
  docId: string;
  value: string;
  onChange: (value: string) => void;
  picked: PickedMention[];
  onPickedChange: (picked: PickedMention[]) => void;
  /** Ctrl/Cmd+Enter */
  onSubmit: () => void;
  onCancel: () => void;
  placeholder: string;
  className?: string;
  autoFocus?: boolean;
  'aria-label': string;
}

export function MentionTextarea({
  docId,
  value,
  onChange,
  picked,
  onPickedChange,
  onSubmit,
  onCancel,
  placeholder,
  className,
  autoFocus,
  'aria-label': ariaLabel,
}: MentionTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const [q, setQ] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q?.query ?? ''), 150);
    return () => clearTimeout(t);
  }, [q?.query]);

  const sharing = useQuery({
    queryKey: sharingKey(docId),
    queryFn: () => api.get<SharingInfo>(`/api/docs/${docId}/sharing`),
    staleTime: 30_000,
  });
  const search = useQuery({
    queryKey: ['user-search', debounced],
    queryFn: ({ signal }) =>
      fetch(`/api/users/search${qs({ q: debounced })}`, { credentials: 'same-origin', signal }).then((r) => (r.ok ? (r.json() as Promise<User[]>) : [])),
    enabled: !!q && debounced.length >= 1,
    staleTime: 30_000,
  });

  const candidates = useMemo<Candidate[]>(() => {
    if (!q) return [];
    const needle = q.query.toLowerCase();
    const seen = new Set<string>();
    const out: Candidate[] = [];
    const add = (c: Candidate) => {
      if (seen.has(c.id)) return;
      if (needle && !c.name.toLowerCase().includes(needle) && !c.email.toLowerCase().startsWith(needle)) return;
      seen.add(c.id);
      out.push(c);
    };
    // People on the document first (like Docs), then everyone else matching.
    const info = sharing.data;
    if (info?.owner) add({ id: info.owner.userId, name: info.owner.name, email: info.owner.email, avatarUrl: info.owner.avatarUrl });
    for (const c of info?.collaborators ?? []) add({ id: c.userId, name: c.name, email: c.email, avatarUrl: c.avatarUrl });
    for (const u of search.data ?? []) add({ id: u.id, name: u.name, email: u.email, avatarUrl: u.avatarUrl, color: u.color });
    return out.slice(0, 8);
  }, [q, sharing.data, search.data]);

  const open = !!q && candidates.length > 0;
  const activeIdx = Math.min(active, Math.max(0, candidates.length - 1));

  const sync = (el: HTMLTextAreaElement) => {
    setQ(activeQuery(el.value, el.selectionStart ?? el.value.length));
    setActive(0);
  };

  const choose = (c: Candidate) => {
    if (!q) return;
    const before = value.slice(0, q.start);
    const after = value.slice(q.start + 1 + q.query.length);
    const insert = `@${c.name} `;
    const next = before + insert + after.replace(/^ /, '');
    onChange(next);
    if (!picked.some((p) => p.id === c.id)) onPickedChange([...picked, { id: c.id, name: c.name, email: c.email }]);
    setQ(null);
    const caret = before.length + insert.length;
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(caret, caret);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((activeIdx + 1) % candidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((activeIdx - 1 + candidates.length) % candidates.length);
        return;
      }
      if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === 'Tab') {
        e.preventDefault();
        choose(candidates[activeIdx]!);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setQ(null);
        return;
      }
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onSubmit();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      onCancel();
    }
  };

  // Mentioned people (still present in the text) who can't open the document.
  const present = picked.filter((p) => new RegExp(`@${escapeRe(p.name)}(?![\\p{L}\\p{N}_])`, 'u').test(value));
  const noAccess = present.filter((p) => hasAccess(sharing.data, p.id) === false);

  return (
    <div className="relative">
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          sync(e.target);
        }}
        onSelect={(e) => sync(e.currentTarget)}
        onBlur={() => setTimeout(() => setQ(null), 120)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        rows={3}
        className={className}
        aria-label={ariaLabel}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${activeIdx}` : undefined}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Mention someone"
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-1 shadow-[var(--shadow-lg)]"
        >
          {candidates.map((c, i) => (
            <li
              key={c.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === activeIdx}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(c);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn('flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1.5', i === activeIdx && 'bg-[var(--surface-hover)]')}
            >
              <Avatar name={c.name} src={c.avatarUrl} color={c.color} size={24} />
              <span className="min-w-0">
                <span className="block truncate text-[13px]">{c.name}</span>
                <span className="block truncate text-[11.5px] text-[var(--muted)]">{c.email}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {noAccess.length > 0 && <NoAccessNotice docId={docId} people={noAccess} canShare={!!sharing.data?.canShare} />}
    </div>
  );
}

/** Google Docs asks before notifying someone who can't open the doc; we offer to share as commenter. */
function NoAccessNotice({ docId, people, canShare }: { docId: string; people: PickedMention[]; canShare: boolean }) {
  const qc = useQueryClient();
  const names = people.map((p) => p.name).join(', ');
  const share = useMutation({
    mutationFn: async () => {
      let last: SharingInfo | null = null;
      for (const p of people) last = await api.post<SharingInfo>(`/api/docs/${docId}/sharing`, { email: p.email, role: 'commenter', notify: true });
      return last;
    },
    onSuccess: (info) => {
      if (info) qc.setQueryData(sharingKey(docId), info);
      toast.success(people.length === 1 ? `${people[0]!.name} can now comment` : `Shared with ${people.length} people`);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Couldn’t share'),
  });
  return (
    <div role="alert" className="mt-2 rounded-[var(--radius-md)] bg-[var(--warning-soft,var(--surface-2))] px-2.5 py-2 text-[12.5px] text-[var(--text-2)]">
      {people.length === 1 ? `${names} doesn’t` : `${names} don’t`} have access to this document
      {canShare ? '.' : ' and won’t be notified. Ask the owner to share it.'}
      {canShare && (
        <button
          type="button"
          className="ml-1 font-medium text-[var(--accent)] hover:underline disabled:opacity-60"
          disabled={share.isPending}
          onClick={() => share.mutate()}
        >
          {share.isPending ? 'Sharing…' : 'Give comment access'}
        </button>
      )}
    </div>
  );
}
