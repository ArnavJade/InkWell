import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Button, Dialog } from '@/components/ui';
import { cn } from '@/components/ui/cn';
import { loadKatex } from '../nodeviews/MathViews';

const SNIPPETS: Array<[label: string, tex: string]> = [
  ['Fraction', '\\frac{a}{b}'],
  ['Square root', '\\sqrt{x}'],
  ['Power', 'x^{2}'],
  ['Subscript', 'x_{i}'],
  ['Sum', '\\sum_{i=1}^{n} i'],
  ['Integral', '\\int_{0}^{1} f(x)\\,dx'],
  ['Limit', '\\lim_{x \\to \\infty}'],
  ['Matrix', '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}'],
  ['α β γ', '\\alpha \\beta \\gamma'],
  ['≤ ≥ ≠', '\\leq \\geq \\neq'],
];

/**
 * Insert-equation dialog (Insert → Equation…). `dialogArg` 'inline' inserts an
 * inline equation; anything else a block one. Existing equations are edited
 * in place through their NodeView popover (MathViews).
 */
export function EquationDialog({ editor, open, inline, onClose }: { editor: Editor; open: boolean; inline: boolean; onClose: () => void }) {
  const [latex, setLatex] = useState('');
  const [display, setDisplay] = useState(!inline);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setLatex('');
      setDisplay(!inline);
    }
  }, [open, inline]);

  useEffect(() => {
    let alive = true;
    if (!latex.trim()) {
      setHtml(null);
      setError(null);
      return;
    }
    loadKatex()
      .then((k) => {
        if (!alive) return;
        try {
          setHtml(k.renderToString(latex, { displayMode: display, throwOnError: true }));
          setError(null);
        } catch (e) {
          setHtml(null);
          setError((e as Error).message.replace(/^KaTeX parse error: /, ''));
        }
      })
      .catch(() => alive && setError('Math renderer failed to load'));
    return () => {
      alive = false;
    };
  }, [latex, display]);

  const insert = () => {
    if (!latex.trim() || error) return;
    editor
      .chain()
      .focus()
      .insertContent({ type: display ? 'blockMath' : 'inlineMath', attrs: { latex: latex.trim() } })
      .run();
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Insert equation"
      description="Write LaTeX. The preview updates as you type."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={insert} disabled={!latex.trim() || !!error}>
            Insert
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 pb-1">
        <div role="radiogroup" aria-label="Equation type" className="inline-flex w-fit rounded-[var(--radius-md)] bg-[var(--surface-2)] p-0.5">
          {[
            [true, 'Block'],
            [false, 'Inline'],
          ].map(([v, label]) => (
            <button
              key={String(label)}
              type="button"
              role="radio"
              aria-checked={display === v}
              onClick={() => setDisplay(v as boolean)}
              className={cn('h-7 rounded-[6px] px-3 text-[12.5px] text-[var(--muted)]', display === v && 'bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-sm)]')}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1" aria-label="Snippets">
          {SNIPPETS.map(([label, tex]) => (
            <button
              key={label}
              type="button"
              onClick={() => setLatex((l) => (l ? `${l} ${tex}` : tex))}
              className="h-7 rounded-[var(--radius-sm)] border border-[var(--border)] px-2 text-[12px] text-[var(--text-2)] hover:bg-[var(--surface-hover)]"
            >
              {label}
            </button>
          ))}
        </div>
        <label htmlFor="ink-eq-latex" className="sr-only">
          LaTeX
        </label>
        <textarea
          id="ink-eq-latex"
          autoFocus
          rows={4}
          spellCheck={false}
          value={latex}
          onChange={(e) => setLatex(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              insert();
            }
          }}
          placeholder="e^{i\pi} + 1 = 0"
          className="w-full resize-y rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-2 font-mono text-[13px] focus:border-[var(--ring)] focus:outline-none"
        />
        <div className="min-h-16 overflow-x-auto rounded-[var(--radius-md)] bg-[var(--surface-2)] px-3 py-3 text-center" aria-live="polite">
          {error ? (
            <span className="text-[12.5px] text-[var(--danger-fg)]">{error}</span>
          ) : html ? (
            <span dangerouslySetInnerHTML={{ __html: html }} />
          ) : (
            <span className="text-[12.5px] text-[var(--faint)]">Preview</span>
          )}
        </div>
        <p className="text-[11.5px] text-[var(--faint)]">Ctrl+Enter to insert</p>
      </div>
    </Dialog>
  );
}
