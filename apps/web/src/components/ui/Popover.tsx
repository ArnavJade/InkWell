import * as P from '@radix-ui/react-popover';
import type { ReactElement, ReactNode } from 'react';
import { cn } from './cn';

export interface PopoverProps {
  trigger: ReactElement;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  className?: string;
  /** Pass false to keep focus on the trigger (e.g. for comboboxes). */
  autoFocus?: boolean;
  modal?: boolean;
}

export function Popover({
  trigger,
  children,
  open,
  onOpenChange,
  side = 'bottom',
  align = 'center',
  sideOffset = 6,
  className,
  autoFocus = true,
  modal,
}: PopoverProps) {
  return (
    <P.Root open={open} onOpenChange={onOpenChange} modal={modal}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={8}
          onOpenAutoFocus={autoFocus ? undefined : (e) => e.preventDefault()}
          className={cn(
            'iw-pop z-[85] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--text)] shadow-[var(--shadow-lg)] focus:outline-none',
            className,
          )}
        >
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

export const PopoverClose = P.Close;
export const PopoverAnchor = P.Anchor;
export const PopoverPrimitive = P;
