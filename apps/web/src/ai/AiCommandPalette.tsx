import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { X, Sparkles, Loader2, ArrowRight, Wand2, FileText, Languages, Zap, Palette, CornerDownLeft } from 'lucide-react';
import { AI_TONES } from '@inkwell/shared';
import { cn } from '@/components/ui/cn';
import { runAi, AI_COLOR, type RunAiOptions } from './controller';
import { useAiStore } from './store';
import {
  AI_LANGUAGES,
  CONTINUE_WRITING,
  MAX_PROMPT,
  REWRITE_ACTIONS,
  SUMMARIZE_DOCUMENT,
  SUMMARIZE_SELECTION,
  customOption,
  toneOption,
  translateOption,
} from './actions';

interface Item {
  key: string;
  label: string;
  icon: typeof Wand2;
  run: () => void;
}

/**
 * Ask-AI palette. Opened by Mod+J (AiExtension → store.openPalette) or the
 * bubble's "Custom prompt…"; the open state lives only in the store. The input
 * is an ARIA combobox: typing filters actions, and Enter on free text runs it
 * as a custom instruction. "Translate…" switches the list to languages.
 */
export function AiCommandPalette({ editor, docId }: { editor: Editor; docId: string }) {
  const open = useAiStore((s) => s.paletteOpen);
  const initial = useAiStore((s) => s.palettePrompt);
  const busy = useAiStore((s) => s.session?.status === 'streaming');
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'actions' | 'translate'>('actions');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const close = (refocus = true) => {
    useAiStore.getState().closePalette();
    if (refocus && !editor.isDestroyed) editor.commands.focus();
  };

  useEffect(() => {
    if (!open) return;
    setQuery(initial);
    setMode('actions');
    setActive(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open, initial]);

  const items = useMemo<Item[]>(() => {
    if (!open) return [];
    const go = (o: RunAiOptions) => () => {
      close(false);
      runAi(editor, docId, o);
    };
    const q = query.trim().toLowerCase();
    if (mode === 'translate') {
      const langs = AI_LANGUAGES.filter((l) => l.toLowerCase().includes(q));
      const typed = query.trim().slice(0, 40);
      const list: Item[] = langs.map((l) => ({ key: l, label: l, icon: Languages, run: go(translateOption(l)) }));
      if (typed && !langs.some((l) => l.toLowerCase() === typed.toLowerCase()))
        list.push({ key: 'typed', label: `Translate to “${typed}”`, icon: Languages, run: go(translateOption(typed)) });
      return list;
    }
    const { selection } = editor.state;
    // rewrite actions also work on the current block when nothing is selected (see controller)
    const hasTarget = !selection.empty || !!selection.$from.parent.textContent.trim();
    const all: Item[] = [
      ...(hasTarget ? REWRITE_ACTIONS.map((a) => ({ key: a.action, label: a.label, icon: Wand2, run: go(a) })) : []),
      ...(hasTarget ? AI_TONES.map((t) => { const o = toneOption(t); return { key: `tone-${t}`, label: o.label, icon: Palette, run: go(o) }; }) : []),
      ...(hasTarget ? [{ key: 'translate', label: 'Translate…', icon: Languages, run: () => { setMode('translate'); setQuery(''); setActive(0); } }] : []),
      { key: 'continue', label: CONTINUE_WRITING.label, icon: ArrowRight, run: go(CONTINUE_WRITING) },
      selection.empty
        ? { key: 'summarize-doc', label: SUMMARIZE_DOCUMENT.label, icon: FileText, run: go(SUMMARIZE_DOCUMENT) }
        : { key: 'summarize', label: SUMMARIZE_SELECTION.label, icon: FileText, run: go(SUMMARIZE_SELECTION) },
    ];
    const filtered = q ? all.filter((i) => i.label.toLowerCase().includes(q)) : all;
    if (query.trim()) filtered.push({ key: 'custom', label: `Ask AI: “${query.trim().slice(0, 60)}”`, icon: Zap, run: go(customOption(query.trim().slice(0, MAX_PROMPT))) });
    return filtered;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, mode, editor, docId]);

  useEffect(() => {
    if (active >= items.length) setActive(Math.max(0, items.length - 1));
  }, [items.length, active]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (mode === 'translate') { setMode('actions'); setQuery(''); } else close();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!busy) items[active]?.run();
    } else if (e.key === 'Tab') {
      e.preventDefault(); // focus stays in the dialog: the input is its only tab stop
    }
  };

  const optionId = (i: number) => `${listId}-o${i}`;

  return (
    <div className="ink-ai-palette-overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="ink-ai-palette" role="dialog" aria-modal="true" aria-label="Ask AI">
        <header className="ink-ai-palette__header">
          <div className="ink-ai-palette__title">
            <Sparkles className="size-4" style={{ color: AI_COLOR }} aria-hidden />
            <span>{mode === 'translate' ? 'Translate to…' : 'Ask AI'}</span>
            {busy && <Loader2 className="size-4 animate-spin" aria-label="AI is writing" />}
          </div>
          <button type="button" tabIndex={-1} className="ink-ai-palette__close" aria-label="Close" onClick={() => close()}>
            <X className="size-4" />
          </button>
        </header>

        <div className="ink-ai-palette__search">
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={items[active] ? optionId(active) : undefined}
            aria-label={mode === 'translate' ? 'Language' : 'Ask AI to write, edit or summarize'}
            value={query}
            maxLength={MAX_PROMPT}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={onKeyDown}
            placeholder={mode === 'translate' ? 'Type a language…' : 'Choose an action or type an instruction…'}
            className="ink-ai-palette__input"
          />
          <kbd className="ink-ai-palette__hint">Esc to close</kbd>
        </div>

        <div className="ink-ai-palette__actions" role="listbox" id={listId} aria-label="AI actions">
          {items.length === 0 ? (
            <div className="ink-ai-palette__empty">No matching actions.</div>
          ) : (
            items.map((item, i) => (
              <div
                key={item.key}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                aria-disabled={busy || undefined}
                className={cn('ink-ai-palette__action', i === active && 'is-selected')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => !busy && item.run()}
                onMouseEnter={() => setActive(i)}
              >
                <item.icon className="ink-ai-palette__action-icon" aria-hidden />
                <span className="ink-ai-palette__action-label">{item.label}</span>
                {i === active && <CornerDownLeft className="size-3.5 opacity-60" aria-hidden />}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
