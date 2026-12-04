import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { useEffect, useRef, useState } from 'react';
import { PopoverPrimitive as P } from '@/components/ui';
import { cn } from '@/components/ui/cn';

type Katex = typeof import('katex').default;
let katexPromise: Promise<Katex> | null = null;
/** Lazy-load KaTeX + its stylesheet (separate chunk). */
export function loadKatex(): Promise<Katex> {
  katexPromise ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => m.default);
  return katexPromise;
}

function useKatexHtml(latex: string, displayMode: boolean) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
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
          setHtml(k.renderToString(latex, { displayMode, throwOnError: true, output: 'htmlAndMathml' }));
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
  }, [latex, displayMode]);
  return { html, error };
}

function MathPreview({ latex, display }: { latex: string; display: boolean }) {
  const { html, error } = useKatexHtml(latex, display);
  if (!latex.trim()) return <span className="ink-math__empty">{display ? 'Empty equation' : 'ƒ'}</span>;
  if (error) return <span className="ink-math__error" title={error}>{latex}</span>;
  if (!html) return <span className="ink-math__loading">{latex}</span>;
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

function MathEditor({
  latex,
  display,
  onSave,
  onCancel,
}: {
  latex: string;
  display: boolean;
  onSave: (v: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(latex);
  const ref = useRef<HTMLTextAreaElement>(null);
  const { error } = useKatexHtml(draft, display);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <div className="flex w-80 flex-col gap-2">
      <label className="text-xs font-medium text-[var(--muted)]" htmlFor="ink-latex">
        LaTeX {display ? '(block)' : '(inline)'}
      </label>
      <textarea
        id="ink-latex"
        ref={ref}
        value={draft}
        rows={display ? 4 : 2}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !display)) {
            e.preventDefault();
            onSave(draft);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        className="w-full resize-y rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-2 font-mono text-[13px] focus:border-[var(--ring)] focus:outline-none"
        placeholder={display ? '\\int_0^1 x^2\\,dx' : 'e^{i\\pi}+1=0'}
      />
      <div className="min-h-8 overflow-x-auto rounded-[var(--radius-sm)] bg-[var(--surface-2)] px-2 py-1.5 text-center">
        {error ? <span className="text-xs text-[var(--danger-fg)]">{error}</span> : <MathPreview latex={draft} display={display} />}
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-[var(--faint)]">{display ? 'Ctrl+Enter to save' : 'Enter to save'} · Esc to cancel</span>
        <div className="flex gap-1.5">
          <button type="button" onClick={onCancel} className="h-7 rounded-[var(--radius-sm)] px-2.5 text-xs text-[var(--text-2)] hover:bg-[var(--surface-hover)]">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(draft)}
            className="h-7 rounded-[var(--radius-sm)] bg-[var(--accent)] px-2.5 text-xs font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function MathView({ node, updateAttributes, selected, editor, deleteNode, display }: ReactNodeViewProps & { display: boolean }) {
  const latex = (node.attrs.latex as string) ?? '';
  const editable = editor.isEditable;
  // Freshly inserted empty equations open straight into edit mode.
  const [open, setOpen] = useState(() => editable && !latex);
  const save = (v: string) => {
    setOpen(false);
    if (!v.trim()) {
      deleteNode();
      return;
    }
    if (v !== latex) updateAttributes({ latex: v });
    editor.commands.focus();
  };
  return (
    <NodeViewWrapper
      as={display ? 'div' : 'span'}
      className={cn(display ? 'ink-math ink-math--block' : 'ink-math ink-math--inline', selected && 'is-selected')}
      data-type={display ? 'block-math' : 'inline-math'}
    >
      <P.Root open={open && editable} onOpenChange={(o) => editable && setOpen(o)}>
        <P.Trigger asChild>
          <span
            role={editable ? 'button' : undefined}
            tabIndex={-1}
            aria-label={editable ? `Equation ${latex}. Click to edit` : `Equation ${latex}`}
            className="ink-math__render"
          >
            <MathPreview latex={latex} display={display} />
          </span>
        </P.Trigger>
        <P.Portal>
          <P.Content
            side="bottom"
            align="start"
            sideOffset={6}
            collisionPadding={8}
            className="iw-pop z-[85] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--text)] shadow-[var(--shadow-lg)]"
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            <MathEditor
              latex={latex}
              display={display}
              onSave={save}
              onCancel={() => {
                setOpen(false);
                if (!latex) deleteNode();
                editor.commands.focus();
              }}
            />
          </P.Content>
        </P.Portal>
      </P.Root>
    </NodeViewWrapper>
  );
}

export const InlineMathView = (p: ReactNodeViewProps) => <MathView {...p} display={false} />;
export const BlockMathView = (p: ReactNodeViewProps) => <MathView {...p} display />;
