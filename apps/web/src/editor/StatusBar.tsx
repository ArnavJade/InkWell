import { memo } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { Minus, Plus } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { useEditorUi, useEffectiveZoom } from './store';

const ZOOM_STEPS = [0.5, 0.75, 0.9, 1, 1.25, 1.5, 2];

/** Bottom status bar: word/character count (when enabled), page estimate and zoom. */
export const StatusBar = memo(function StatusBar({ editor, pageless }: { editor: Editor; pageless: boolean }) {
  const showWordCount = useEditorUi((s) => s.showWordCount);
  const zoom = useEditorUi((s) => s.zoom);
  const shown = useEffectiveZoom();
  const fitted = shown < zoom - 0.001;
  const setZoom = useEditorUi((s) => s.setZoom);
  const pageCount = useEditorUi((s) => s.pageCount);
  const counts = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!showWordCount || e.isDestroyed) return null;
      const cc = (e.storage as unknown as Record<string, unknown>).characterCount as { words: (o?: { node?: unknown }) => number; characters: (o?: { node?: unknown }) => number } | undefined;
      const { from, to, empty } = e.state.selection;
      const selWords = !empty && cc ? cc.words({ node: e.state.doc.cut(from, to) }) : null;
      return { words: cc?.words() ?? 0, chars: cc?.characters() ?? 0, selWords };
    },
  });

  const step = (dir: 1 | -1) => {
    const idx = ZOOM_STEPS.findIndex((z) => z >= zoom - 0.001);
    const cur = idx === -1 ? ZOOM_STEPS.length - 1 : idx;
    const next = ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, cur + dir))]!;
    setZoom(next);
  };

  return (
    <footer className="ink-status no-print" aria-label="Status bar">
      {counts && (
        <button type="button" className="ink-status__item" onClick={() => useEditorUi.getState().openDialog('wordCount')} title="Open word count">
          {counts.selWords != null ? `${counts.selWords.toLocaleString()} of ` : ''}
          {counts.words.toLocaleString()} {counts.words === 1 ? 'word' : 'words'} · {counts.chars.toLocaleString()} characters
        </button>
      )}
      {!pageless && (
        <span className="ink-status__item" aria-label={`About ${pageCount} pages`}>
          {pageCount} {pageCount === 1 ? 'page' : 'pages'}
        </span>
      )}
      <span className="flex-1" />
      <div className="flex items-center gap-0.5" role="group" aria-label="Zoom">
        <IconButton size="xs" aria-label="Zoom out" tooltip tooltipSide="top" disabled={zoom <= 0.5} onClick={() => step(-1)}>
          <Minus />
        </IconButton>
        <button type="button" className="ink-status__zoom" onClick={() => setZoom(1)} title={fitted ? `Fitted to window (zoom set to ${Math.round(zoom * 100)}%)` : 'Reset zoom to 100%'} aria-label={`Zoom ${Math.round(shown * 100)}%${fitted ? ', fitted to window' : ''}, reset to 100%`}>
          {Math.round(shown * 100)}%
        </button>
        <IconButton size="xs" aria-label="Zoom in" tooltip tooltipSide="top" disabled={zoom >= 2} onClick={() => step(1)}>
          <Plus />
        </IconButton>
      </div>
    </footer>
  );
});
