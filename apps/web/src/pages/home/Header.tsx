import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { LogOut, Menu as MenuIcon, Search, ShieldCheck, X } from 'lucide-react';
import type { User } from '@inkwell/shared';
import { api } from '@/lib/api';
import { meKey } from '@/lib/auth';
import { Avatar, IconButton, Input, Kbd, Logo, Menu, MenuItem, MenuSeparator, ThemeToggle } from '@/components/ui';
import { toast } from '@/components/ui/toast';
import { NotificationsBell } from '@/sharing';

export function Header({
  user,
  q,
  onSearch,
  onOpenDrawer,
}: {
  user: User;
  q: string;
  onSearch: (q: string) => void;
  onOpenDrawer: () => void;
}) {
  const [value, setValue] = useState(q);
  const inputRef = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const lastSent = useRef(q);

  // keep the box in sync with external URL changes (back/forward, nav links)
  useEffect(() => {
    if (q !== lastSent.current) {
      setValue(q);
      lastSent.current = q;
    }
  }, [q]);

  // debounce typing → URL
  useEffect(() => {
    if (value === lastSent.current) return;
    const t = setTimeout(() => {
      lastSent.current = value;
      onSearch(value);
    }, 250);
    return () => clearTimeout(t);
  }, [value, onSearch]);

  // "/" focuses search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function signOut() {
    try {
      await api.post('/api/auth/logout');
    } catch {
      toast.error('Couldn’t sign out. Try again.');
      return;
    }
    qc.setQueryData(meKey, { user: null });
    navigate('/login', { replace: true });
    // drop everything else cached for this user
    qc.removeQueries({ predicate: (query) => query.queryKey[0] !== meKey[0] && query.queryKey[0] !== 'auth-config' });
  }

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 sm:gap-4 sm:px-4">
      <IconButton aria-label="Open navigation" className="lg:hidden" onClick={onOpenDrawer}>
        <MenuIcon />
      </IconButton>
      <Link to="/" className="flex shrink-0 items-center rounded-[var(--radius-sm)] lg:w-[216px] lg:pl-1" aria-label="Inkwell home">
        <Logo size={26} showText={false} className="sm:hidden" />
        <Logo size={26} className="max-sm:hidden" />
      </Link>

      <form
        role="search"
        className="min-w-0 flex-1 lg:max-w-[640px]"
        onSubmit={(e) => {
          e.preventDefault();
          lastSent.current = value;
          onSearch(value);
        }}
      >
        <Input
          ref={inputRef}
          type="search"
          aria-label="Search documents"
          placeholder="Search documents"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setValue('');
              lastSent.current = '';
              onSearch('');
              e.currentTarget.blur();
            }
          }}
          leading={<Search />}
          trailing={
            value ? (
              <IconButton
                size="xs"
                aria-label="Clear search"
                onClick={() => {
                  setValue('');
                  lastSent.current = '';
                  onSearch('');
                  inputRef.current?.focus();
                }}
              >
                <X />
              </IconButton>
            ) : (
              <Kbd className="mr-1 max-sm:hidden">/</Kbd>
            )
          }
          className="[&_input]:h-10 [&_input]:rounded-[10px] [&_input]:border-transparent [&_input]:bg-[var(--surface-2)] [&_input]:shadow-none [&_input]:[&::-webkit-search-cancel-button]:hidden [&_input:hover]:border-[var(--border)] [&_input:focus]:bg-[var(--surface)]"
        />
      </form>

      <div className="ml-auto flex shrink-0 items-center gap-1">
        <ThemeToggle className="max-sm:hidden" />
        <NotificationsBell />
        <Menu
          align="end"
          className="min-w-[240px]"
          trigger={
            <button type="button" aria-label={`Account: ${user.name}`} className="ml-1 rounded-full">
              <Avatar name={user.name} src={user.avatarUrl} color={user.color} size={32} />
            </button>
          }
        >
          <div className="flex items-center gap-3 px-2 py-2">
            <Avatar name={user.name} src={user.avatarUrl} color={user.color} size={36} />
            <div className="min-w-0">
              <div className="truncate text-[13.5px] font-medium">{user.name}</div>
              <div className="truncate text-[12px] text-[var(--muted)]">{user.email}</div>
            </div>
          </div>
          <div className="flex items-center justify-between px-2 pb-2 pt-1 sm:hidden">
            <span className="text-[12.5px] text-[var(--muted)]">Theme</span>
            <ThemeToggle variant="segmented" />
          </div>
          <MenuSeparator />
          {user.isAdmin && (
            <MenuItem icon={<ShieldCheck />} onSelect={() => navigate('/admin')}>
              Admin console
            </MenuItem>
          )}
          <MenuItem icon={<LogOut />} onSelect={signOut}>
            Sign out
          </MenuItem>
        </Menu>
      </div>
    </header>
  );
}
