import { useState } from 'react';
import { cn } from './cn';

// Mirrors CURSOR_COLORS/colorForId in @inkwell/shared; duplicated so this tiny
// component doesn't pull zod (via the shared barrel) into every chunk.
const COLORS = [
  '#e11d48', '#db2777', '#c026d3', '#9333ea', '#7c3aed', '#4f46e5', '#2563eb', '#0284c7',
  '#0891b2', '#0d9488', '#059669', '#16a34a', '#65a30d', '#ca8a04', '#d97706', '#ea580c',
];
function colorForId(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return COLORS[Math.abs(h) % COLORS.length]!;
}

/** WCAG relative luminance of a `#rgb`/`#rrggbb`/`rgb()` colour; null if unparseable (e.g. a CSS var). */
function luminance(color: string): number | null {
  let rgb: number[] | null = null;
  const c = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((x) => x + x).join('') : hex[1]!;
    rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  } else {
    const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c);
    if (m) rgb = [m[1], m[2], m[3]].map(Number);
  }
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const DARK_INK = '#0b0c0f';
/**
 * Initials colour for a given avatar background: whichever of white / near-black
 * has the higher contrast ratio (the palette is mid-tone, so one always clears 4.5:1).
 */
export function avatarTextColor(bg: string): string {
  const L = luminance(bg);
  if (L == null) return '#fff';
  const dark = luminance(DARK_INK)!;
  const onWhite = 1.05 / (L + 0.05);
  const onDark = (L + 0.05) / (dark + 0.05);
  return onWhite >= onDark ? '#fff' : DARK_INK;
}

export interface AvatarProps {
  name: string;
  src?: string | null;
  /** Ring/background colour. Defaults to a stable colour derived from `name`. */
  color?: string;
  size?: number;
  className?: string;
  /** Draw a coloured ring (presence). */
  ring?: boolean;
  title?: string;
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return (first + last).toUpperCase();
}

export function Avatar({ name, src, color, size = 28, className, ring, title }: AvatarProps) {
  const [broken, setBroken] = useState(false);
  const c = color ?? colorForId(name || '?');
  const showImg = !!src && !broken;
  return (
    <span
      title={title ?? name}
      className={cn(
        'relative inline-grid shrink-0 select-none place-items-center overflow-hidden rounded-full font-semibold',
        className,
      )}
      style={{
        color: avatarTextColor(c),
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.4)),
        background: showImg ? 'var(--surface-2)' : c,
        boxShadow: ring ? `0 0 0 2px var(--surface), 0 0 0 3.5px ${c}` : undefined,
      }}
    >
      {showImg ? (
        <img
          src={src!}
          alt=""
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={() => setBroken(true)}
        />
      ) : (
        <span aria-hidden>{initials(name)}</span>
      )}
      <span className="sr-only">{name}</span>
    </span>
  );
}

export interface AvatarStackProps {
  users: Array<{ id?: string; name: string; avatarUrl?: string | null; color?: string }>;
  max?: number;
  size?: number;
  className?: string;
  ring?: boolean;
  onUserClick?: (index: number) => void;
}

export function AvatarStack({ users, max = 4, size = 28, className, ring, onUserClick }: AvatarStackProps) {
  const shown = users.slice(0, max);
  const rest = users.length - shown.length;
  return (
    <div className={cn('flex items-center', className)} role="group" aria-label={`${users.length} people`}>
      {shown.map((u, i) => {
        const av = (
          <Avatar
            name={u.name}
            src={u.avatarUrl}
            color={u.color}
            size={size}
            ring={ring}
            className={ring ? '' : 'shadow-[0_0_0_2px_var(--surface)]'}
          />
        );
        return (
          <span key={u.id ?? i} className={i > 0 ? '-ml-1.5' : ''} style={{ zIndex: shown.length - i }}>
            {onUserClick ? (
              <button type="button" className="rounded-full" onClick={() => onUserClick(i)} aria-label={u.name}>
                {av}
              </button>
            ) : (
              av
            )}
          </span>
        );
      })}
      {rest > 0 && (
        <span
          className="-ml-1.5 grid place-items-center rounded-full bg-[var(--surface-3)] font-medium text-[var(--text-2)] shadow-[0_0_0_2px_var(--surface)]"
          style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }}
          title={users.slice(max).map((u) => u.name).join(', ')}
        >
          +{rest}
        </span>
      )}
    </div>
  );
}
