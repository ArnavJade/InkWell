import { forwardRef, memo, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { DropdownMenuPrimitive as M, Tooltip } from '@/components/ui';
import { formatShortcut } from '@/components/ui/Kbd';
import { menuContent, menuItem, menuLabel, menuSeparator } from '@/components/ui/menuStyles';
import { cn } from '@/components/ui/cn';

export interface TbButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  label: string;
  shortcut?: string;
  active?: boolean;
  children: ReactNode;
}

/** Toolbar icon button: tooltip with shortcut, aria-pressed, roving-tabindex item. */
export const TbButton = memo(
  forwardRef<HTMLButtonElement, TbButtonProps>(function TbButton({ label, shortcut, active, className, children, ...rest }, ref) {
    return (
      <Tooltip content={label} shortcut={shortcut}>
        <button
          ref={ref}
          type="button"
          aria-label={label}
          aria-pressed={active}
          data-tb-item
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          className={cn('ink-tb-btn', active && 'is-active', className)}
          {...rest}
        >
          {children}
        </button>
      </Tooltip>
    );
  }),
);

export function TbSep() {
  return <span className="ink-tb-sep" role="separator" aria-orientation="vertical" />;
}

/**
 * Dropdown for editor chrome. Unlike the generic Menu it does not return focus
 * to the trigger on close, so the editor keeps focus after a command.
 */
export function EdMenu({
  trigger,
  children,
  align = 'start',
  side = 'bottom',
  className,
  open,
  onOpenChange,
}: {
  trigger: ReactElement;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
}) {
  return (
    <M.Root modal={false} open={open} onOpenChange={onOpenChange}>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          loop
          className={cn(menuContent, 'max-h-[min(70vh,560px)] overflow-y-auto', className)}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

export function EdItem({
  children,
  icon,
  shortcut,
  onSelect,
  disabled,
  danger,
  checked,
  className,
}: {
  children: ReactNode;
  icon?: ReactNode;
  shortcut?: string;
  onSelect?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** render a check column (radio-like) */
  checked?: boolean;
  className?: string;
}) {
  return (
    <M.Item
      disabled={disabled}
      onSelect={() => onSelect?.()}
      className={cn(menuItem, danger && 'text-[var(--danger-fg)] data-[highlighted]:bg-[var(--danger-soft)]', className)}
    >
      {checked !== undefined ? (
        <span className="flex w-4 justify-center">{checked && <Check className="!text-[var(--accent)]" />}</span>
      ) : (
        icon ?? <span className="w-4" aria-hidden />
      )}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && <span className="ml-6 text-[11.5px] tracking-wide text-[var(--faint)]">{formatShortcut(shortcut)}</span>}
    </M.Item>
  );
}

export function EdCheck({
  checked,
  onChange,
  children,
  shortcut,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
  shortcut?: string;
  disabled?: boolean;
}) {
  return (
    <M.CheckboxItem checked={checked} disabled={disabled} onCheckedChange={onChange} className={menuItem}>
      <span className="flex w-4 justify-center">{checked && <Check className="!text-[var(--accent)]" />}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && <span className="ml-6 text-[11.5px] text-[var(--faint)]">{formatShortcut(shortcut)}</span>}
    </M.CheckboxItem>
  );
}

export function EdSub({ label, icon, children, disabled }: { label: ReactNode; icon?: ReactNode; children: ReactNode; disabled?: boolean }) {
  return (
    <M.Sub>
      <M.SubTrigger disabled={disabled} className={menuItem}>
        {icon ?? <span className="w-4" aria-hidden />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronRight className="ml-4 !size-3.5" />
      </M.SubTrigger>
      <M.Portal>
        <M.SubContent sideOffset={4} alignOffset={-5} collisionPadding={8} className={cn(menuContent, 'max-h-[70vh] overflow-y-auto')}>
          {children}
        </M.SubContent>
      </M.Portal>
    </M.Sub>
  );
}

export function EdSep() {
  return <M.Separator className={menuSeparator} />;
}
export function EdLabel({ children }: { children: ReactNode }) {
  return <M.Label className={menuLabel}>{children}</M.Label>;
}
