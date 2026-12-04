import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { Editor } from '@tiptap/react';
import { Check, X, RotateCcw, Minus, Plus, Loader2, Sparkles, Square, AlertCircle } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { getAiRange } from './AiExtension';
import { acceptAi, insertBelowAi, suggestAi, discardAi, stopAi, retryAi, markdownToPlain, AI_COLOR, type SuggestAuthor } from './controller';
import { useAiStore } from './store';

interface DiffLine {
  type: 'same' | 'add' | 'remove';
  text: string;
}

/** Line diff via LCS (inputs are small: one selection vs. its rewrite). */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split('\n');
  const b = newText.split('\n');
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ type: 'same', text: a[i]! }); i++; j++; }
    else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push({ type: 'remove', text: a[i++]! });
    else out.push({ type: 'add', text: b[j++]! });
  }
  while (i < n) out.push({ type: 'remove', text: a[i++]! });
  while (j < m) out.push({ type: 'add', text: b[j++]! });
  return out;
}

/**
 * Floating card showing the AI result next to its target: a diff for
 * rewrites, the generated text for insertions ("Continue writing"), streaming
 * and error states, and Accept / Insert below / Suggest / Retry / Discard.
 */
export function AiInlinePreview({ editor, user }: { editor: Editor; user: SuggestAuthor | null }) {
  const session = useAiStore((s) => s.session);
  const cardRef = useRef<HTMLDivElement>(null);

  const streaming = session?.status === 'streaming';
  const text = session?.text ?? '';
  const diff = useMemo(
    () => (session && session.mode === 'replace' && text ? diffLines(session.original, markdownToPlain(text)) : []),
    [session?.mode, session?.original, text],
  );

  // keep the card next to the target range (fixed positioning, viewport coords)
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!session || !card || editor.isDestroyed) return;
    const place = () => {
      const r = getAiRange(editor.state);
      const pos = Math.min(r.active ? r.to : editor.state.selection.to, editor.state.doc.content.size);
      let coords: { top: number; bottom: number; left: number };
      try { coords = editor.view.coordsAtPos(pos); } catch { return; }
      const h = card.offsetHeight;
      const below = window.innerHeight - coords.bottom > h + 16;
      card.style.top = `${Math.max(8, below ? coords.bottom + 8 : coords.top - h - 8)}px`;
      card.style.left = `${Math.max(12, Math.min(coords.left, window.innerWidth - card.offsetWidth - 12))}px`;
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [session, text, editor]);

  // Escape discards while the card is open
  useEffect(() => {
    if (!session) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useAiStore.getState().paletteOpen) {
        e.preventDefault();
        discardAi(editor);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [session, editor]);

  if (!session) return null;
  const hasOutput = !!text.trim();
  const done = hasOutput && !streaming;
  const failed = session.status === 'error';

  return (
    <div
      ref={cardRef}
      className={cn('ink-ai-inline-preview', streaming && 'ink-ai-inline-preview--streaming')}
      role="region"
      aria-label={`AI: ${session.label}`}
      style={{ borderColor: AI_COLOR }}
    >
      <div className="ink-ai-inline-preview__header">
        <div className="ink-ai-inline-preview__title">
          <Sparkles className="size-3.5" style={{ color: AI_COLOR }} aria-hidden />
          <span>{session.label}</span>
        </div>
        <button type="button" className="ink-ai-inline-preview__close" aria-label="Discard AI result" title="Discard (Esc)" onClick={() => discardAi(editor)}>
          <X className="size-3.5" />
        </button>
      </div>

      <div className="ink-ai-inline-preview__diff" aria-live="polite" aria-busy={streaming}>
        {failed && (
          <div className="ink-ai-inline-preview__streaming" role="alert">
            <AlertCircle className="size-4" style={{ color: 'var(--danger, #dc2626)' }} aria-hidden />
            <span>{session.error ?? 'AI request failed'}</span>
          </div>
        )}
        {!hasOutput && streaming && (
          <div className="ink-ai-inline-preview__streaming">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            <span>Writing…</span>
          </div>
        )}
        {hasOutput && session.mode === 'replace'
          ? diff.map((line, i) => (
              <div key={i} className={cn('ink-ai-inline-preview__line', `ink-ai-inline-preview__line--${line.type}`)}>
                <span className="ink-ai-inline-preview__line-marker" aria-label={line.type === 'add' ? 'added' : line.type === 'remove' ? 'removed' : undefined}>
                  {line.type === 'add' && <Plus className="size-3" />}
                  {line.type === 'remove' && <Minus className="size-3" />}
                </span>
                <span className="ink-ai-inline-preview__line-text">{line.text || ' '}</span>
              </div>
            ))
          : hasOutput && (
              <div className="ink-ai-inline-preview__original">
                {markdownToPlain(text).split('\n').map((line, i) => (
                  <div key={i} className="ink-ai-inline-preview__line ink-ai-inline-preview__line--add">
                    <span className="ink-ai-inline-preview__line-text">{line || ' '}</span>
                  </div>
                ))}
              </div>
            )}
      </div>

      <div className="ink-ai-inline-preview__actions">
        {streaming && (
          <button type="button" className="ink-btn ink-btn--ghost ink-btn--sm" onClick={stopAi}>
            <Square className="size-3.5" /> Stop
          </button>
        )}
        {done && (
          <>
            <button type="button" className="ink-btn ink-btn--primary ink-btn--sm ink-ai-inline-preview__accept" onClick={() => void acceptAi(editor)}>
              <Check className="size-3.5" /> {session.mode === 'replace' ? 'Replace' : 'Insert'}
            </button>
            {session.mode === 'replace' && (
              <button type="button" className="ink-btn ink-btn--ghost ink-btn--sm" onClick={() => void insertBelowAi(editor)}>
                <Plus className="size-3.5" /> Insert below
              </button>
            )}
            {user && (
              <button type="button" className="ink-btn ink-btn--ghost ink-btn--sm" title="Insert as a tracked suggestion" onClick={() => void suggestAi(editor, user)}>
                <Sparkles className="size-3.5" /> Suggest
              </button>
            )}
          </>
        )}
        {!streaming && (
          <button type="button" className="ink-btn ink-btn--ghost ink-btn--sm" onClick={() => retryAi(editor)}>
            <RotateCcw className="size-3.5" /> {failed ? 'Try again' : 'Retry'}
          </button>
        )}
        {!streaming && (
          <button type="button" className="ink-btn ink-btn--ghost ink-btn--sm ink-btn--danger" onClick={() => discardAi(editor)}>
            <X className="size-3.5" /> Discard
          </button>
        )}
      </div>
    </div>
  );
}
