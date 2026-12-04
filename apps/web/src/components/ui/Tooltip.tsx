import * as T from '@radix-ui/react-tooltip';
import type { ReactElement, ReactNode } from 'react';
import { formatShortcut } from './Kbd';

/** Wrap the app once for shared delay handling. Tooltip also works without it (self-provides). */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <T.Provider delayDuration={600} skipDelayDuration={300}>
      {children}
    </T.Provider>
  );
}

export interface TooltipProps {
  content: ReactNode;
  children: ReactElement;
  shortcut?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  delay?: number;
}

export function Tooltip({ content, children, shortcut, side = 'bottom', align = 'center', delay }: TooltipProps) {
  if (content == null || content === false) return children;
  return (
    // A nested provider is harmless; it lets Tooltip work even if the app isn't wrapped.
    <T.Provider delayDuration={delay ?? 600} skipDelayDuration={300}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content
            side={side}
            align={align}
            sideOffset={6}
            collisionPadding={8}
            className="iw-pop z-[90] flex max-w-64 items-center gap-2 rounded-[var(--radius-sm)] bg-[var(--text)] px-2 py-1 text-xs font-medium text-[var(--surface)] shadow-[var(--shadow-md)]"
          >
            {content}
            {shortcut && <span className="opacity-60">{formatShortcut(shortcut)}</span>}
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}
