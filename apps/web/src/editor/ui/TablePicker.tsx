import { useState } from 'react';
import { cn } from '@/components/ui/cn';

/** Grid size picker (up to 10×8) — hover to size, click to insert. */
export function TablePicker({ onPick }: { onPick: (rows: number, cols: number) => void }) {
  const [hover, setHover] = useState<[number, number]>([0, 0]);
  const ROWS = 8;
  const COLS = 10;
  return (
    <div className="p-1.5" onMouseLeave={() => setHover([0, 0])}>
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${COLS}, 16px)` }} role="grid" aria-label="Table size">
        {Array.from({ length: ROWS * COLS }, (_, i) => {
          const r = Math.floor(i / COLS) + 1;
          const c = (i % COLS) + 1;
          const on = r <= hover[0] && c <= hover[1];
          return (
            <button
              key={i}
              type="button"
              aria-label={`${r} by ${c} table`}
              onMouseEnter={() => setHover([r, c])}
              onFocus={() => setHover([r, c])}
              onClick={() => onPick(r, c)}
              className={cn('ink-grid-cell', on && 'is-on')}
            />
          );
        })}
      </div>
      <div className="mt-1.5 text-center text-xs tabular-nums text-[var(--muted)]">
        {hover[0] ? `${hover[0]} × ${hover[1]}` : 'Insert table'}
      </div>
    </div>
  );
}
