import { memo, useEffect, useRef, useState } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { CaseSensitive, ChevronDown, ChevronUp, Regex, Replace, X } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { cn } from '@/components/ui/cn';
import { findKey } from './extensions/findReplace';
import { useEditorUi } from './store';

/** Find & replace panel (Mod+F / Mod+H), floating at the top-right of the canvas. */
export const FindBar = memo(function FindBar({ editor, canEdit }: { editor: Editor; canEdit: boolean }) {
  const open = useEditorUi((s) => s.findOpen);
  const showReplace = useEditorUi((s) => s.findReplace);
  const focusTick = useEditorUi((s) => s.findFocusTick);
  const closeFind = useEditorUi((s) => s.closeFind);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [replaceOpen, setReplaceOpen] = useState(showReplace);
  const inputRef = useRef<HTMLInputElement>(null);

  const st = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const s = e.isDestroyed ? undefined : findKey.getState(e.state);
      return { count: s?.matches.length ?? 0, current: s?.current ?? -1, caseSensitive: !!s?.caseSensitive, regex: !!s?.regex, error: s?.error ?? null };
    },
  });

  useEffect(() => setReplaceOpen(showReplace && canEdit), [showReplace, canEdit]);

  // (Re)focus and seed with the selection whenever the panel is opened.
  useEffect(() => {
    if (!open) return;
    const { from, to, empty } = editor.state.selection;
    const sel = empty ? '' : editor.state.doc.textBetween(from, to, ' ');
    if (sel && sel.length < 200 && !sel.includes('\n')) {
      setQuery(sel);
      editor.commands.setFindQuery(sel);
    } else if (query) {
      editor.commands.setFindQuery(query);
    }
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, focusTick]);

  const close = () => {
    closeFind();
    editor.commands.clearFind();
    editor.commands.focus();
  };

  if (!open) return null;

  const label = query ? (st.error ? 'Invalid' : st.count ? `${st.current + 1} of ${st.count}${st.count > 5000 ? '+' : ''}` : 'No results') : '';

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  return (
    <div className="ink-find no-print" role="search" aria-label="Find and replace" onKeyDown={onKeyDown}>
      <div className="flex items-center gap-1">
        {canEdit && (
          <IconButton
            size="xs"
            aria-label={replaceOpen ? 'Hide replace' : 'Show replace'}
            aria-expanded={replaceOpen}
            onClick={() => setReplaceOpen((v) => !v)}
          >
            <Replace />
          </IconButton>
        )}
        <div className="ink-find__field">
          <input
            ref={inputRef}
            value={query}
            aria-label="Find in document"
            aria-invalid={!!st.error || undefined}
            placeholder="Find in document"
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              editor.commands.setFindQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (e.shiftKey) editor.commands.findPrev();
                else editor.commands.findNext();
              }
            }}
          />
          <span className={cn('ink-find__count', st.error && 'text-[var(--danger-fg)]')} aria-live="polite" title={st.error ?? undefined}>
            {label}
          </span>
        </div>
        <IconButton
          size="xs"
          aria-label="Match case"
          tooltip
          active={st.caseSensitive}
          onClick={() => editor.commands.setFindOptions({ caseSensitive: !st.caseSensitive })}
        >
          <CaseSensitive />
        </IconButton>
        <IconButton size="xs" aria-label="Use regular expression" tooltip active={st.regex} onClick={() => editor.commands.setFindOptions({ regex: !st.regex })}>
          <Regex />
        </IconButton>
        <IconButton size="xs" aria-label="Previous match" tooltip shortcut="Shift+Enter" disabled={!st.count} onClick={() => editor.commands.findPrev()}>
          <ChevronUp />
        </IconButton>
        <IconButton size="xs" aria-label="Next match" tooltip shortcut="Enter" disabled={!st.count} onClick={() => editor.commands.findNext()}>
          <ChevronDown />
        </IconButton>
        <IconButton size="xs" aria-label="Close find" tooltip shortcut="Esc" onClick={close}>
          <X />
        </IconButton>
      </div>
      {replaceOpen && canEdit && (
        <div className="mt-1.5 flex items-center gap-1 pl-7">
          <div className="ink-find__field">
            <input
              value={replacement}
              aria-label="Replace with"
              placeholder="Replace with"
              spellCheck={false}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (e.ctrlKey || e.metaKey) editor.commands.replaceAll(replacement);
                  else editor.commands.replaceCurrent(replacement);
                }
              }}
            />
          </div>
          <button type="button" className="ink-find__btn" disabled={!st.count} onClick={() => editor.commands.replaceCurrent(replacement)}>
            Replace
          </button>
          <button type="button" className="ink-find__btn" disabled={!st.count} onClick={() => editor.commands.replaceAll(replacement)}>
            All
          </button>
        </div>
      )}
    </div>
  );
});
