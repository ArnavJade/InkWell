import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';
import { Spinner } from './Spinner';
import { Tooltip } from './Tooltip';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

const base =
  'relative inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] font-medium ' +
  'transition-[background-color,border-color,color,box-shadow,transform] duration-100 ease-[var(--ease-out)] ' +
  'active:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-busy:cursor-progress ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] [&_svg]:shrink-0';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-[var(--shadow-sm)] hover:bg-[var(--accent-hover)]',
  secondary:
    'border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-sm)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)]',
  ghost: 'text-[var(--text-2)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] data-[state=open]:bg-[var(--surface-hover)]',
  danger: 'bg-[var(--danger)] text-white shadow-[var(--shadow-sm)] hover:bg-[var(--danger-hover)]',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-2.5 text-[13px] [&_svg]:size-4',
  md: 'h-9 px-3.5 text-sm [&_svg]:size-4',
};

export function buttonClasses(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className?: string) {
  return cn(base, variants[variant], sizes[size], className);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Icon rendered before children (replaced by a spinner while loading). */
  icon?: ReactNode;
  iconRight?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading = false, icon, iconRight, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses(variant, size, className)}
      {...rest}
    >
      {loading ? <Spinner size={14} label="Working" /> : icon}
      {children}
      {iconRight}
    </button>
  );
});

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  'aria-label': string;
  /** Show a tooltip; `true` uses the aria-label as tooltip text. */
  tooltip?: ReactNode | true;
  shortcut?: string;
  size?: ButtonSize | 'xs';
  variant?: 'ghost' | 'secondary';
  active?: boolean;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
}

const iconSizes = { xs: 'size-6 [&_svg]:size-3.5', sm: 'size-8 [&_svg]:size-4', md: 'size-9 [&_svg]:size-[18px]' } as const;

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { tooltip, shortcut, size = 'sm', variant = 'ghost', active, className, type = 'button', tooltipSide, ...rest },
  ref,
) {
  const btn = (
    <button
      ref={ref}
      type={type}
      aria-pressed={active}
      className={cn(
        base,
        variants[variant],
        iconSizes[size],
        'px-0',
        active && 'bg-[var(--accent-soft)] text-[var(--accent-soft-fg)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-soft-fg)]',
        className,
      )}
      {...rest}
    />
  );
  if (!tooltip) return btn;
  return (
    <Tooltip content={tooltip === true ? rest['aria-label'] : tooltip} shortcut={shortcut} side={tooltipSide}>
      {btn}
    </Tooltip>
  );
});
