import * as S from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from './cn';
import { menuContent, menuItem } from './menuStyles';

export interface SelectOption<V extends string = string> {
  value: V;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface SelectProps<V extends string = string> {
  value: V;
  onValueChange: (v: V) => void;
  options: ReadonlyArray<SelectOption<V>>;
  placeholder?: string;
  'aria-label'?: string;
  size?: 'sm' | 'md';
  variant?: 'secondary' | 'ghost';
  className?: string;
  disabled?: boolean;
  /** Text before the value inside the trigger, e.g. "Sort:" */
  prefix?: ReactNode;
  align?: 'start' | 'center' | 'end';
}

export function Select<V extends string = string>({
  value,
  onValueChange,
  options,
  placeholder,
  size = 'md',
  variant = 'secondary',
  className,
  disabled,
  prefix,
  align = 'start',
  ...rest
}: SelectProps<V>) {
  return (
    <S.Root value={value} onValueChange={(v) => onValueChange(v as V)} disabled={disabled}>
      <S.Trigger
        aria-label={rest['aria-label']}
        className={cn(
          'inline-flex min-w-0 items-center gap-1.5 rounded-[var(--radius-md)] text-left text-[var(--text)] transition-colors',
          'focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:opacity-50 data-[placeholder]:text-[var(--faint)]',
          size === 'sm' ? 'h-8 px-2.5 text-[13px]' : 'h-9 px-3 text-sm',
          variant === 'secondary'
            ? 'border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-sm)] hover:border-[var(--border-strong)]'
            : 'text-[var(--text-2)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] data-[state=open]:bg-[var(--surface-hover)]',
          className,
        )}
      >
        {prefix && <span className="text-[var(--muted)]">{prefix}</span>}
        <span className="min-w-0 flex-1 truncate">
          <S.Value placeholder={placeholder} />
        </span>
        <S.Icon>
          <ChevronDown className="size-3.5 text-[var(--muted)]" />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content position="popper" sideOffset={6} align={align} collisionPadding={8} className={cn(menuContent, 'min-w-[var(--radix-select-trigger-width)]')}>
          <S.Viewport>
            {options.map((o) => (
              <S.Item key={o.value} value={o.value} disabled={o.disabled} className={cn(menuItem, 'pr-8')}>
                {o.icon}
                <S.ItemText>{o.label}</S.ItemText>
                <S.ItemIndicator className="absolute right-2 flex">
                  <Check className="!text-[var(--accent)]" />
                </S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
