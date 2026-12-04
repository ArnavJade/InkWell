import * as C from '@radix-ui/react-context-menu';
import { ChevronRight } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { cn } from './cn';
import { formatShortcut } from './Kbd';
import { menuContent, menuItem, menuItemDanger, menuLabel, menuSeparator } from './menuStyles';

export interface ContextMenuProps {
  /** The element that receives right-clicks (rendered asChild). */
  children: ReactElement;
  /** Menu content: ContextMenuItem / ContextMenuSeparator / ContextMenuSub. */
  content: ReactNode;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
}

export function ContextMenu({ children, content, onOpenChange, disabled }: ContextMenuProps) {
  return (
    <C.Root onOpenChange={onOpenChange} modal={false}>
      <C.Trigger asChild disabled={disabled}>
        {children}
      </C.Trigger>
      <C.Portal>
        <C.Content collisionPadding={8} loop className={menuContent}>
          {content}
        </C.Content>
      </C.Portal>
    </C.Root>
  );
}

export interface ContextMenuItemProps {
  children: ReactNode;
  icon?: ReactNode;
  shortcut?: string;
  onSelect?: (e: Event) => void;
  disabled?: boolean;
  danger?: boolean;
}

export function ContextMenuItem({ children, icon, shortcut, onSelect, disabled, danger }: ContextMenuItemProps) {
  return (
    <C.Item disabled={disabled} onSelect={onSelect} className={cn(menuItem, danger && menuItemDanger)}>
      {icon ?? <span className="w-4" aria-hidden />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && <span className="ml-4 text-[11.5px] text-[var(--faint)]">{formatShortcut(shortcut)}</span>}
    </C.Item>
  );
}

export function ContextMenuSeparator() {
  return <C.Separator className={menuSeparator} />;
}

export function ContextMenuLabel({ children }: { children: ReactNode }) {
  return <C.Label className={menuLabel}>{children}</C.Label>;
}

export function ContextMenuSub({ label, icon, children }: { label: ReactNode; icon?: ReactNode; children: ReactNode }) {
  return (
    <C.Sub>
      <C.SubTrigger className={menuItem}>
        {icon ?? <span className="w-4" aria-hidden />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronRight className="ml-2 !size-3.5" />
      </C.SubTrigger>
      <C.Portal>
        <C.SubContent sideOffset={4} collisionPadding={8} className={menuContent}>
          {children}
        </C.SubContent>
      </C.Portal>
    </C.Sub>
  );
}

export const ContextMenuPrimitive = C;
