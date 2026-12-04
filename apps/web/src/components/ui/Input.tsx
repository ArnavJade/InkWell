import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';

export const inputClasses =
  'h-9 w-full min-w-0 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 text-sm text-[var(--text)] ' +
  'placeholder:text-[var(--faint)] shadow-[var(--shadow-sm)] transition-[border-color,box-shadow] duration-100 ' +
  'hover:border-[var(--border-strong)] focus:border-[var(--ring)] focus:outline-none focus:ring-3 focus:ring-[var(--ring)]/20 ' +
  'disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-[var(--danger)] aria-invalid:focus:ring-[var(--danger)]/20';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Element rendered inside the field on the left (icon). */
  leading?: ReactNode;
  /** Element rendered inside the field on the right (button / kbd). */
  trailing?: ReactNode;
  invalid?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { leading, trailing, invalid, className, ...rest },
  ref,
) {
  const input = (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(inputClasses, !!leading && 'pl-9', !!trailing && 'pr-10', !leading && !trailing && className)}
      {...rest}
    />
  );
  if (!leading && !trailing) return input;
  return (
    <div className={cn('relative flex items-center', className)}>
      {leading && (
        <span className="pointer-events-none absolute left-3 flex text-[var(--faint)] [&_svg]:size-4">{leading}</span>
      )}
      {input}
      {trailing && <span className="absolute right-1.5 flex items-center">{trailing}</span>}
    </div>
  );
});

export interface TextFieldProps extends InputProps {
  label: ReactNode;
  error?: string | null;
  hint?: ReactNode;
  /** Right-aligned element on the label row (e.g. "Forgot password?"). */
  labelAside?: ReactNode;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, error, hint, labelAside, id, className, ...rest },
  ref,
) {
  const auto = useId();
  const fieldId = id ?? auto;
  const errId = `${fieldId}-err`;
  const hintId = `${fieldId}-hint`;
  const describedBy = [error ? errId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={fieldId} className="text-[13px] font-medium text-[var(--text-2)]">
          {label}
        </label>
        {labelAside}
      </div>
      <Input ref={ref} id={fieldId} invalid={!!error} aria-describedby={describedBy} {...rest} />
      {error ? (
        <p id={errId} className="text-[12.5px] text-[var(--danger-fg)]">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-[12.5px] text-[var(--muted)]">
          {hint}
        </p>
      ) : null}
    </div>
  );
});
