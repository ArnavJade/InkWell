import * as T from '@radix-ui/react-tabs';
import type { ReactNode } from 'react';
import { cn } from './cn';

export interface TabsProps<V extends string = string> {
  value: V;
  onValueChange: (v: V) => void;
  tabs: ReadonlyArray<{ value: V; label: ReactNode; content?: ReactNode; disabled?: boolean }>;
  className?: string;
  listClassName?: string;
  'aria-label'?: string;
}

/** Underline-style tabs. Tabs without `content` act as a pure tab list (e.g. filter bar). */
export function Tabs<V extends string = string>({ value, onValueChange, tabs, className, listClassName, ...rest }: TabsProps<V>) {
  return (
    <T.Root value={value} onValueChange={(v) => onValueChange(v as V)} className={className}>
      <T.List aria-label={rest['aria-label']} className={cn('flex gap-4 border-b border-[var(--border)]', listClassName)}>
        {tabs.map((t) => (
          <T.Trigger
            key={t.value}
            value={t.value}
            disabled={t.disabled}
            className={cn(
              'relative -mb-px h-9 whitespace-nowrap border-b-2 border-transparent text-[13px] font-medium text-[var(--muted)] transition-colors',
              'hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:opacity-50',
              'data-[state=active]:border-[var(--accent)] data-[state=active]:text-[var(--text)]',
            )}
          >
            {t.label}
          </T.Trigger>
        ))}
      </T.List>
      {tabs.map((t) =>
        t.content != null ? (
          <T.Content key={t.value} value={t.value} className="pt-3 focus-visible:outline-none">
            {t.content}
          </T.Content>
        ) : null,
      )}
    </T.Root>
  );
}

export const TabsPrimitive = T;
