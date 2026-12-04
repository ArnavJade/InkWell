import { useEffect, useMemo, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Dialog, TextField, cn } from '@/components/ui';

/** "char name" pairs per category; names drive search (shortcut: curated subset, not full Unicode – add a category here when users ask). */
const RAW: Record<string, string> = {
  Punctuation:
    '— em dash|– en dash|… ellipsis|‘ left single quote|’ right single quote|“ left double quote|” right double quote|« left guillemet|» right guillemet|‹ single left angle quote|› single right angle quote|¡ inverted exclamation|¿ inverted question|§ section|¶ pilcrow paragraph|† dagger|‡ double dagger|• bullet|· middle dot|‰ per mille|′ prime minute|″ double prime second|‽ interrobang|⁂ asterism|※ reference mark',
  Symbols:
    '© copyright|® registered|™ trademark|℠ service mark|° degree|℃ celsius|℉ fahrenheit|№ numero number|℮ estimated|✓ check mark|✔ heavy check|✗ ballot x|✘ heavy ballot x|★ black star|☆ white star|♥ heart|♦ diamond|♣ club|♠ spade|☐ ballot box|☑ ballot box check|☒ ballot box x|☎ telephone|✉ envelope|✂ scissors|✎ pencil|☀ sun|☁ cloud|☂ umbrella|☺ smile|♪ music note|⚠ warning|⌘ command|⌥ option|⇧ shift|⏎ return|⌫ backspace',
  Arrows:
    '← left arrow|→ right arrow|↑ up arrow|↓ down arrow|↔ left right arrow|↕ up down arrow|⇐ left double arrow|⇒ right double arrow implies|⇑ up double arrow|⇓ down double arrow|⇔ left right double arrow iff|↖ north west arrow|↗ north east arrow|↘ south east arrow|↙ south west arrow|↩ return arrow|↪ hook arrow|➔ heavy right arrow|➜ heavy round arrow|⟵ long left arrow|⟶ long right arrow|↻ clockwise|↺ anticlockwise',
  Math:
    '± plus minus|∓ minus plus|× multiply times|÷ divide|− minus|= equals|≠ not equal|≈ approximately|≡ identical|≤ less or equal|≥ greater or equal|≪ much less|≫ much greater|∞ infinity|√ square root|∛ cube root|∑ sum sigma|∏ product|∫ integral|∬ double integral|∮ contour integral|∂ partial|∇ nabla|∆ increment delta|∈ element of|∉ not element|⊂ subset|⊃ superset|⊆ subset equal|⊇ superset equal|∪ union|∩ intersection|∅ empty set|∀ for all|∃ there exists|¬ not|∧ and|∨ or|⊕ xor circled plus|∴ therefore|∵ because|∝ proportional|∠ angle|⊥ perpendicular|∥ parallel|½ one half|⅓ one third|¼ one quarter|¾ three quarters|⅛ one eighth|¹ superscript one|² superscript two squared|³ superscript three cubed|ⁿ superscript n|₀ subscript zero|₁ subscript one|₂ subscript two',
  Currency:
    '$ dollar|¢ cent|€ euro|£ pound|¥ yen yuan|₹ rupee|₩ won|₽ ruble|₺ lira|₴ hryvnia|₦ naira|₱ peso|₫ dong|฿ baht|₪ shekel|₿ bitcoin|¤ currency',
  Greek:
    'α alpha|β beta|γ gamma|δ delta|ε epsilon|ζ zeta|η eta|θ theta|ι iota|κ kappa|λ lambda|μ mu micro|ν nu|ξ xi|π pi|ρ rho|σ sigma|τ tau|υ upsilon|φ phi|χ chi|ψ psi|ω omega|Γ capital gamma|Δ capital delta|Θ capital theta|Λ capital lambda|Ξ capital xi|Π capital pi|Σ capital sigma|Φ capital phi|Ψ capital psi|Ω capital omega ohm',
  Latin:
    'á a acute|à a grave|â a circumflex|ä a umlaut|ã a tilde|å a ring|æ ae|ç c cedilla|é e acute|è e grave|ê e circumflex|ë e umlaut|í i acute|ì i grave|î i circumflex|ï i umlaut|ñ n tilde|ó o acute|ò o grave|ô o circumflex|ö o umlaut|õ o tilde|ø o slash|œ oe|ú u acute|ù u grave|û u circumflex|ü u umlaut|ý y acute|ÿ y umlaut|ß sharp s eszett|ð eth|þ thorn|ł l stroke|š s caron|ž z caron|č c caron|ğ g breve|ı dotless i|Á A acute|É E acute|Ñ N tilde|Ö O umlaut|Ü U umlaut|Ç C cedilla',
};

interface Ch {
  c: string;
  name: string;
  cat: string;
}
const ALL: Ch[] = Object.entries(RAW).flatMap(([cat, s]) =>
  s.split('|').map((e) => {
    const i = e.indexOf(' ');
    return { c: e.slice(0, i), name: e.slice(i + 1), cat };
  }),
);
const CATS = ['All', ...Object.keys(RAW)];
const COLS = 10;
const hex = (c: string) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;

/** Insert → Special characters: searchable ARIA grid; arrows move, Enter/click inserts (dialog stays open, like Docs). */
export function SpecialCharsDialog({ editor, open, onClose }: { editor: Editor; open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('All');
  const [active, setActive] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) { setQ(''); setActive(0); }
  }, [open]);

  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return ALL.filter((x) => (cat === 'All' || x.cat === cat) && (!s || x.name.includes(s) || x.c === q.trim() || hex(x.c).toLowerCase().includes(s)));
  }, [q, cat]);
  const rows = useMemo(() => Array.from({ length: Math.ceil(items.length / COLS) }, (_, r) => items.slice(r * COLS, r * COLS + COLS)), [items]);
  const cur = items[Math.min(active, items.length - 1)];

  const insert = (c: string) => editor.chain().focus().insertContent(c).run();
  const move = (i: number) => {
    const n = Math.max(0, Math.min(items.length - 1, i));
    setActive(n);
    gridRef.current?.querySelector<HTMLElement>(`[data-i="${n}"]`)?.focus();
  };

  const onGridKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    const map: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS };
    if (k in map) { e.preventDefault(); move(active + map[k]!); }
    else if (k === 'Home') { e.preventDefault(); move(e.ctrlKey ? 0 : active - (active % COLS)); }
    else if (k === 'End') { e.preventDefault(); move(e.ctrlKey ? items.length - 1 : active - (active % COLS) + COLS - 1); }
    else if ((k === 'Enter' || k === ' ') && cur) { e.preventDefault(); insert(cur.c); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Special characters" size="lg">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[200px] flex-1">
          <TextField
            label="Search"
            value={q}
            placeholder="e.g. arrow, euro, alpha, U+2014"
            onChange={(e) => { setQ(e.target.value); setActive(0); }}
            onKeyDown={(e) => { if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); move(0); } else if (e.key === 'Enter' && cur) { e.preventDefault(); insert(cur.c); } }}
          />
        </div>
        <div role="radiogroup" aria-label="Category" className="flex flex-wrap gap-1">
          {CATS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={cat === c} onClick={() => { setCat(c); setActive(0); }}
              className={cn('rounded-full border px-2.5 py-0.5 text-[12px]', cat === c ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : 'border-[var(--border)] text-[var(--text-2)] hover:bg-[var(--surface-hover)]')}>
              {c}
            </button>
          ))}
        </div>
      </div>
      {items.length === 0 ? (
        <p className="mt-4 text-[13px] text-[var(--muted)]">No characters match “{q}”.</p>
      ) : (
        <div ref={gridRef} role="grid" aria-label="Characters" aria-rowcount={rows.length} onKeyDown={onGridKey} className="mt-3 max-h-[300px] overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border)] p-1">
          {rows.map((row, r) => (
            <div key={r} role="row" className="grid grid-cols-10 gap-0.5">
              {row.map((x, j) => {
                const i = r * COLS + j;
                return (
                  <button key={x.c + x.cat} type="button" role="gridcell" data-i={i} tabIndex={i === active ? 0 : -1} aria-label={x.name} aria-selected={i === active}
                    title={`${x.name} (${hex(x.c)})`} onClick={() => { setActive(i); insert(x.c); }} onFocus={() => setActive(i)}
                    className={cn('flex h-9 items-center justify-center rounded text-[18px] text-[var(--text)] hover:bg-[var(--surface-hover)]', i === active && 'ring-2 ring-[var(--accent)]')}>
                    {x.c}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
      <p className="mt-2 h-5 text-[12.5px] text-[var(--muted)]" aria-live="polite">
        {cur ? `${cur.c}  ${cur.name} · ${hex(cur.c)} — Enter to insert` : ''}
      </p>
    </Dialog>
  );
}
