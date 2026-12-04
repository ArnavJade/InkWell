import type { ReactNode } from 'react';
import { cn } from './cn';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Replace "Mod" with ⌘ / Ctrl for the current platform. */
export function formatShortcut(s: string) {
  return isMac
    ? s.replace(/Mod\+?/g, '⌘').replace(/Shift\+?/g, '⇧').replace(/Alt\+?/g, '⌥').replace(/Ctrl\+?/g, '⌃')
    : s.replace(/Mod/g, 'Ctrl');
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  const content = typeof children === 'string' ? formatShortcut(children) : children;
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface-2)] px-1',
        'font-sans text-[11px] font-medium leading-none text-[var(--muted)] shadow-[inset_0_-1px_0_var(--border)]',
        className,
      )}
    >
      {content}
    </kbd>
  );
}
