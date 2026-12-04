import * as M from '@radix-ui/react-dropdown-menu';
import { Check, ChevronRight } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { cn } from './cn';
import { formatShortcut } from './Kbd';
import { menuContent, menuItem, menuItemDanger, menuLabel, menuSeparator } from './menuStyles';

export interface MenuProps {
  /** The trigger element (rendered asChild). */
  trigger: ReactElement;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  sideOffset?: number;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  className?: string;
}

export function Menu({ trigger, children, align = 'start', side = 'bottom', sideOffset = 6, open, onOpenChange, modal, className }: MenuProps) {
  return (
    <M.Root open={open} onOpenChange={onOpenChange} modal={modal}>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content align={align} side={side} sideOffset={sideOffset} collisionPadding={8} loop className={cn(menuContent, className)}>
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

export interface MenuItemProps {
  children: ReactNode;
  icon?: ReactNode;
  shortcut?: string;
  onSelect?: (e: Event) => void;
  disabled?: boolean;
  danger?: boolean;
  className?: string;
  /** Render as link. */
  href?: string;
  target?: string;
}

function ItemInner({ icon, children, shortcut }: Pick<MenuItemProps, 'icon' | 'children' | 'shortcut'>) {
  return (
    <>
      {icon ?? <span className="w-4" aria-hidden />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && <span className="ml-4 text-[11.5px] tracking-wide text-[var(--faint)]">{formatShortcut(shortcut)}</span>}
    </>
  );
}

export function MenuItem({ children, icon, shortcut, onSelect, disabled, danger, className, href, target }: MenuItemProps) {
  const cls = cn(menuItem, danger && menuItemDanger, className);
  if (href) {
    return (
      <M.Item asChild disabled={disabled} onSelect={onSelect} className={cls}>
        <a href={href} target={target} rel={target === '_blank' ? 'noopener' : undefined}>
          <ItemInner icon={icon} shortcut={shortcut}>{children}</ItemInner>
        </a>
      </M.Item>
    );
  }
  return (
    <M.Item disabled={disabled} onSelect={onSelect} className={cls}>
      <ItemInner icon={icon} shortcut={shortcut}>{children}</ItemInner>
    </M.Item>
  );
}

export function MenuCheckboxItem({
  checked,
  onCheckedChange,
  children,
  shortcut,
  disabled,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  children: ReactNode;
  shortcut?: string;
  disabled?: boolean;
}) {
  return (
    <M.CheckboxItem
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      onSelect={(e) => e.preventDefault()}
      className={menuItem}
    >
      <span className="flex w-4 justify-center">{checked && <Check />}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && <span className="ml-4 text-[11.5px] text-[var(--faint)]">{formatShortcut(shortcut)}</span>}
    </M.CheckboxItem>
  );
}

export function MenuRadioGroup<V extends string>({
  value,
  onValueChange,
  children,
}: {
  value: V;
  onValueChange: (v: V) => void;
  children: ReactNode;
}) {
  return (
    <M.RadioGroup value={value} onValueChange={(v) => onValueChange(v as V)}>
      {children}
    </M.RadioGroup>
  );
}

export function MenuRadioItem({ value, children, disabled }: { value: string; children: ReactNode; disabled?: boolean }) {
  return (
    <M.RadioItem value={value} disabled={disabled} className={menuItem}>
      <span className="flex w-4 justify-center">
        <M.ItemIndicator>
          <Check />
        </M.ItemIndicator>
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </M.RadioItem>
  );
}

export function MenuSeparator() {
  return <M.Separator className={menuSeparator} />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <M.Label className={menuLabel}>{children}</M.Label>;
}

export function MenuSub({ label, icon, children, disabled }: { label: ReactNode; icon?: ReactNode; children: ReactNode; disabled?: boolean }) {
  return (
    <M.Sub>
      <M.SubTrigger disabled={disabled} className={menuItem}>
        {icon ?? <span className="w-4" aria-hidden />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronRight className="ml-2 !size-3.5" />
      </M.SubTrigger>
      <M.Portal>
        <M.SubContent sideOffset={4} alignOffset={-5} collisionPadding={8} className={menuContent}>
          {children}
        </M.SubContent>
      </M.Portal>
    </M.Sub>
  );
}

/** Re-export the raw primitives for advanced use. */
export const DropdownMenuPrimitive = M;
