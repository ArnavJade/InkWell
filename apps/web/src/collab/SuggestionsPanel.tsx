import { useMemo } from 'react';
import { useEditor, type Editor } from '@tiptap/react';
import { X, Check, X as XIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import { listSuggestions, acceptSuggestion, rejectSuggestion, acceptAllSuggestions, rejectAllSuggestions, isSuggestionModeOn } from './suggestionMode';
import { cn } from '@/components/ui/cn';

interface SuggestionsPanelProps {
  editor: Editor;
  onClose: () => void;
}

interface SuggestionItem {
  id: string;
  type: 'insert' | 'delete';
  from: number;
  to: number;
  authorId?: string;
  authorName?: string;
  color?: string;
  ai?: boolean;
  createdAt?: string;
}

function getSuggestionDetails(editor: Editor, item: SuggestionItem) {
  const markType = item.type === 'insert' ? editor.schema.marks.suggestionInsert : editor.schema.marks.suggestionDelete;
  if (!markType) return null;
  let authorName = item.authorName;
  let color = item.color;
  let ai = item.ai;
  let createdAt = item.createdAt;
  editor.state.doc.descendants((node, pos) => {
    if (pos > item.to) return false;
    if (pos + node.nodeSize < item.from) return true;
    node.marks.forEach(mark => {
      if (mark.type === markType && (mark.attrs as any).id === item.id) {
        authorName = (mark.attrs as any).authorName ?? authorName;
        color = (mark.attrs as any).color ?? color;
        ai = (mark.attrs as any).ai ?? ai;
        createdAt = (mark.attrs as any).createdAt ?? createdAt;
      }
    });
    return true;
  });
  return { authorName, color, ai, createdAt };
}

export function SuggestionsPanel({ editor, onClose }: SuggestionsPanelProps) {
  const suggestions = useMemo(() => {
    if (!editor) return [];
    return listSuggestions(editor).map(item => {
      const details = getSuggestionDetails(editor, item);
      return { ...item, ...details };
    });
  }, [editor]);

  const accept = (id: string) => {
    acceptSuggestion(editor, id);
  };

  const reject = (id: string) => {
    rejectSuggestion(editor, id);
  };

  const acceptAll = () => {
    if (confirm('Accept all suggestions?')) acceptAllSuggestions(editor);
  };

  const rejectAll = () => {
    if (confirm('Reject all suggestions?')) rejectAllSuggestions(editor);
  };

  const goto = (from: number) => {
    editor.commands.setTextSelection(from);
    editor.commands.focus();
  };

  return (
    <div className="ink-suggestions-panel">
      <header className="ink-suggestions-panel__header">
        <h2>Suggested edits</h2>
        <div className="flex items-center gap-2">
          {suggestions.length > 0 && (
            <>
              <button type="button" className="ink-btn ink-btn--ghost ink-btn--sm" onClick={acceptAll} title="Accept all">
                <Check className="size-3.5" /> Accept all
              </button>
              <button type="button" className="ink-btn ink-btn--ghost ink-btn--sm ink-btn--danger" onClick={rejectAll} title="Reject all">
                <XIcon className="size-3.5" /> Reject all
              </button>
            </>
          )}
          <button type="button" className="ink-btn ink-btn--ghost ink-btn--xs" onClick={onClose}>
            <X className="size-3.5" />
          </button>
        </div>
      </header>

      {suggestions.length === 0 ? (
        <div className="ink-suggestions-panel__empty">
          <p>No suggested edits.</p>
          {isSuggestionModeOn(editor) && <p className="ink-suggestions-panel__hint">Start typing to create suggestions.</p>}
        </div>
      ) : (
        <ul className="ink-suggestions-panel__list" role="list">
          {suggestions.map((item, idx) => (
            <li key={item.id} className={cn('ink-suggestion', `ink-suggestion--${item.type}`)}>
              <div className="ink-suggestion__header">
                <div className="ink-suggestion__meta">
                  <span className="ink-suggestion__type" style={{ borderColor: item.color }}>
                    {item.type === 'insert' ? 'Inserted' : 'Deleted'}
                  </span>
                  {item.authorName && (
                    <span className="ink-suggestion__author" style={{ color: item.color }}>
                      {item.authorName}
                    </span>
                  )}
                  {item.ai && <span className="ink-suggestion__ai-badge">AI</span>}
                  {item.createdAt && (
                    <time className="ink-suggestion__time" dateTime={item.createdAt}>
                      {new Date(item.createdAt).toLocaleString()}
                    </time>
                  )}
                </div>
                <button type="button" className="ink-btn ink-btn--ghost ink-btn--xs" onClick={() => goto(item.from)}>
                  <ChevronLeft className="size-3.5" /> Go to
                </button>
              </div>
              <div className="ink-suggestion__actions">
                <button type="button" className="ink-btn ink-btn--primary ink-btn--sm" onClick={() => accept(item.id)}>
                  <Check className="size-3.5" /> Accept
                </button>
                <button type="button" className="ink-btn ink-btn--ghost ink-btn--sm ink-btn--danger" onClick={() => reject(item.id)}>
                  <XIcon className="size-3.5" /> Reject
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}