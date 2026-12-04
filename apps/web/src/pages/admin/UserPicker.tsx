/** Accessible combobox to pick an active user (admin user search). */
import { useId, useState } from 'react';
import { Search } from 'lucide-react';
import type { AdminUser } from '@inkwell/shared';
import { Avatar, Input, Spinner, cn } from '@/components/ui';
import { useAdminUsers } from './api';
import { useDebounced } from './ui';

export function UserPicker({
  value,
  onChange,
  excludeIds = [],
  label = 'Recipient',
}: {
  value: AdminUser | null;
  onChange: (u: AdminUser | null) => void;
  excludeIds?: string[];
  label?: string;
}) {
  const id = useId();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const dq = useDebounced(q.trim(), 200);
  const { data, isFetching } = useAdminUsers({ q: dq, status: 'active', page: 1, pageSize: 8 });
  const options = (data?.items ?? []).filter((u) => !excludeIds.includes(u.id));
  // results still belong to an older query: Enter must not pick from them (wrong recipient)
  const stale = dq !== q.trim() || isFetching;
  const listId = `${id}-list`;

  if (value) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-[var(--text-2)]">{label}</span>
        <div className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border)] px-2.5 py-1.5">
          <Avatar name={value.name} src={value.avatarUrl} size={24} />
          <span className="min-w-0 flex-1 truncate">
            {value.name} <span className="text-[var(--muted)]">{value.email}</span>
          </span>
          <button type="button" className="text-[12.5px] font-medium text-[var(--accent)] hover:underline" onClick={() => onChange(null)}>
            Change
          </button>
        </div>
      </div>
    );
  }

  const pick = (u: AdminUser | undefined) => {
    if (!u) return;
    onChange(u);
    setQ('');
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium text-[var(--text-2)]">
        {label}
      </label>
      <Input
        id={id}
        role="combobox"
        aria-expanded={options.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={options[active] ? `${listId}-${options[active].id}` : undefined}
        placeholder="Search by name or email"
        leading={<Search />}
        trailing={isFetching ? <Spinner size={14} /> : undefined}
        value={q}
        autoComplete="off"
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, options.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (!stale) pick(options[active]);
          }
        }}
      />
      <ul id={listId} role="listbox" aria-label="Users" className="max-h-56 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border)] empty:hidden">
        {options.map((u, i) => (
          <li
            key={u.id}
            id={`${listId}-${u.id}`}
            role="option"
            aria-selected={i === active}
            onMouseEnter={() => setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(u)}
            className={cn('flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-[13px]', i === active && 'bg-[var(--surface-hover)]')}
          >
            <Avatar name={u.name} src={u.avatarUrl} size={22} />
            <span className="min-w-0 flex-1 truncate">
              {u.name} <span className="text-[var(--muted)]">{u.email}</span>
            </span>
          </li>
        ))}
      </ul>
      {!isFetching && options.length === 0 && <p className="text-[12.5px] text-[var(--muted)]">No matching active users.</p>}
    </div>
  );
}
