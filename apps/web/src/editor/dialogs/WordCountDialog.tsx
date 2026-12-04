import { useMemo } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { Button, Dialog } from '@/components/ui';
import { useEditorUi } from '../store';
import { countText, estimatePages, textOf } from '../stats';

export function WordCountDialog({ editor, open, onClose }: { editor: Editor; open: boolean; onClose: () => void }) {
  // Only subscribe while open so typing doesn't re-render a hidden dialog.
  const snap = useEditorState({
    editor,
    selector: ({ editor: e }) => (open && !e.isDestroyed ? { doc: e.state.doc, from: e.state.selection.from, to: e.state.selection.to } : null),
    equalityFn: (a, b) => a === b || (!!a && !!b && a.doc === b.doc && a.from === b.from && a.to === b.to),
  });
  const pageCount = useEditorUi((s) => s.pageCount);
  const showWordCount = useEditorUi((s) => s.showWordCount);
  const setShowWordCount = useEditorUi((s) => s.setShowWordCount);

  const rows = useMemo(() => {
    if (!snap) return null;
    const all = countText(textOf(snap.doc));
    const sel = snap.from !== snap.to ? countText(textOf(snap.doc, snap.from, snap.to)) : null;
    return { all, sel };
  }, [snap]);

  const fmt = (n: number) => n.toLocaleString();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Word count"
      size="sm"
      footer={
        <Button variant="primary" onClick={onClose}>
          OK
        </Button>
      }
    >
      {rows && (
        <div className="flex flex-col gap-3 pb-1">
          <table className="w-full text-[13px]">
            <caption className="sr-only">Document statistics</caption>
            <thead>
              <tr className="text-left text-[12px] text-[var(--muted)]">
                <th scope="col" className="pb-1.5 font-medium" />
                {rows.sel && (
                  <th scope="col" className="pb-1.5 text-right font-medium">
                    Selection
                  </th>
                )}
                <th scope="col" className="pb-1.5 text-right font-medium">
                  Document
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {(
                [
                  ['Pages', null, Math.max(pageCount, estimatePages(rows.all.words))],
                  ['Words', rows.sel?.words, rows.all.words],
                  ['Characters', rows.sel?.characters, rows.all.characters],
                  ['Characters excluding spaces', rows.sel?.charactersNoSpaces, rows.all.charactersNoSpaces],
                ] as const
              ).map(([label, sel, all]) => (
                <tr key={label} className="border-t border-[var(--border)]">
                  <th scope="row" className="py-1.5 text-left font-normal text-[var(--text-2)]">
                    {label}
                  </th>
                  {rows.sel && <td className="py-1.5 text-right">{sel == null ? '—' : fmt(sel)}</td>}
                  <td className="py-1.5 text-right font-medium">{fmt(all)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <label className="flex items-center gap-2 text-[13px] text-[var(--text-2)]">
            <input type="checkbox" checked={showWordCount} onChange={(e) => setShowWordCount(e.target.checked)} className="size-4 accent-[var(--accent)]" />
            Display word count while typing
          </label>
        </div>
      )}
    </Dialog>
  );
}
