import { cn } from './cn';

/** Inkwell mark: a squared nib-in-well glyph. Uses currentColor + accent. */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden className={cn('shrink-0', className)}>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--accent)" />
      {/* the well */}
      <path d="M9 18.5c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2V22a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3v-3.5Z" fill="var(--accent-fg)" opacity="0.92" />
      {/* the nib */}
      <path d="M16 5.5 19.4 12 16 15.6 12.6 12 16 5.5Z" fill="var(--accent-fg)" />
      <circle cx="16" cy="11.4" r="1" fill="var(--accent)" />
    </svg>
  );
}

/** Wordmark "Inkwell" with mark. */
export function Logo({ size = 24, className, showText = true }: { size?: number; className?: string; showText?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-[var(--text)]', className)}>
      <LogoMark size={size} />
      {showText && (
        <span
          className="font-serif font-semibold leading-none tracking-[-0.02em]"
          style={{ fontSize: Math.round(size * 0.8) }}
        >
          Inkwell
        </span>
      )}
      {!showText && <span className="sr-only">Inkwell</span>}
    </span>
  );
}
