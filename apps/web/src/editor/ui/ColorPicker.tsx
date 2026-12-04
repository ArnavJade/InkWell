import { memo, useState, type ReactNode } from 'react';
import { Ban } from 'lucide-react';
import { PopoverPrimitive as P, Tooltip } from '@/components/ui';
import { cn } from '@/components/ui/cn';

/** Docs-like palette: a grey ramp, then saturated, then two lighter tints. Document content colours, not UI tokens. */
const PALETTE: string[] = [
  '#000000', '#434343', '#666666', '#999999', '#b7b7b7', '#cccccc', '#d9d9d9', '#efefef', '#f3f3f3', '#ffffff',
  '#980000', '#ff0000', '#ff9900', '#ffff00', '#00ff00', '#00ffff', '#4a86e8', '#0000ff', '#9900ff', '#ff00ff',
  '#e6b8af', '#f4cccc', '#fce5cd', '#fff2cc', '#d9ead3', '#d0e0e3', '#c9daf8', '#cfe2f3', '#d9d2e9', '#ead1dc',
  '#cc4125', '#e06666', '#f6b26b', '#ffd966', '#93c47d', '#76a5af', '#6d9eeb', '#6fa8dc', '#8e7cc3', '#c27ba0',
  '#a61c00', '#cc0000', '#e69138', '#f1c232', '#6aa84f', '#45818e', '#3c78d8', '#3d85c6', '#674ea7', '#a64d79',
  '#5b0f00', '#660000', '#783f04', '#7f6000', '#274e13', '#0c343d', '#1c4587', '#073763', '#20124d', '#4c1130',
];

const RECENT_KEY = 'iw.editor.recentColors';
function readRecent(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}
function pushRecent(c: string) {
  const next = [c, ...readRecent().filter((x) => x !== c)].slice(0, 10);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

export interface ColorPickerProps {
  label: string;
  value: string | null;
  onChange: (color: string) => void;
  onClear: () => void;
  clearLabel: string;
  icon: ReactNode;
  shortcut?: string;
  tabIndex?: number;
}

export const ColorPicker = memo(function ColorPicker({ label, value, onChange, onClear, clearLabel, icon, tabIndex }: ColorPickerProps) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(value ?? '#1a73e8');
  const pick = (c: string) => {
    pushRecent(c);
    onChange(c);
    setOpen(false);
  };
  const recent = open ? readRecent() : [];
  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <Tooltip content={label}>
        <P.Trigger asChild>
          <button type="button" className="ink-tb-btn ink-tb-color" aria-label={label} tabIndex={tabIndex} data-tb-item>
            <span className="ink-tb-color__icon">{icon}</span>
            <span className="ink-tb-color__bar" style={{ background: value ?? 'currentColor', opacity: value ? 1 : 0.85 }} />
          </button>
        </P.Trigger>
      </Tooltip>
      <P.Portal>
        <P.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="iw-pop z-[85] w-[252px] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow-lg)]"
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <button
            type="button"
            onClick={() => {
              onClear();
              setOpen(false);
            }}
            className="mb-2 flex h-7 w-full items-center gap-2 rounded-[var(--radius-sm)] px-1.5 text-[13px] text-[var(--text-2)] hover:bg-[var(--surface-hover)]"
          >
            <Ban className="size-4 text-[var(--muted)]" /> {clearLabel}
          </button>
          <div className="grid grid-cols-10 gap-[3px]" role="listbox" aria-label={`${label} palette`}>
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                role="option"
                aria-selected={value?.toLowerCase() === c}
                aria-label={c}
                title={c}
                onClick={() => pick(c)}
                className={cn('ink-swatch', value?.toLowerCase() === c && 'is-active')}
                style={{ background: c }}
              />
            ))}
          </div>
          {recent.length > 0 && (
            <>
              <div className="mb-1 mt-2.5 text-[11.5px] font-medium text-[var(--muted)]">Recent</div>
              <div className="grid grid-cols-10 gap-[3px]">
                {recent.map((c) => (
                  <button key={c} type="button" aria-label={c} title={c} onClick={() => pick(c)} className="ink-swatch" style={{ background: c }} />
                ))}
              </div>
            </>
          )}
          <div className="mt-3 flex items-center gap-2 border-t border-[var(--border)] pt-3">
            <label className="flex items-center gap-2 text-[12.5px] text-[var(--text-2)]">
              <input type="color" value={custom} onChange={(e) => setCustom(e.target.value)} className="ink-color-input" aria-label="Custom colour" />
              Custom
            </label>
            <input
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && /^#[0-9a-f]{6}$/i.test(custom)) pick(custom);
              }}
              aria-label="Hex colour"
              spellCheck={false}
              className="h-7 w-20 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-1.5 font-mono text-xs focus:border-[var(--ring)] focus:outline-none"
            />
            <button
              type="button"
              disabled={!/^#[0-9a-f]{6}$/i.test(custom)}
              onClick={() => pick(custom)}
              className="ml-auto h-7 rounded-[var(--radius-sm)] bg-[var(--accent)] px-2.5 text-xs font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Apply
            </button>
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
});
