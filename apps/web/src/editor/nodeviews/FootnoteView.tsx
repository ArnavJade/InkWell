import { NodeViewWrapper, useEditorState, type ReactNodeViewProps, type Editor } from '@tiptap/react';
import { useEffect, useRef, useState } from 'react';
import { PopoverPrimitive as P } from '@/components/ui';
import { cn } from '@/components/ui/cn';

/** Footnote reference. Numbering is a CSS counter (document order); content is edited in a popover. */
export function FootnoteView({ node, updateAttributes, editor, selected, deleteNode }: ReactNodeViewProps) {
  const content = (node.attrs.content as string) ?? '';
  const id = (node.attrs.id as string | null) ?? undefined;
  const editable = editor.isEditable;
  const [open, setOpen] = useState(() => editable && !content);
  const [draft, setDraft] = useState(content);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setDraft(content), [content]);
  useEffect(() => {
    if (open) requestAnimationFrame(() => ref.current?.focus());
  }, [open]);

  const commit = () => {
    setOpen(false);
    if (!draft.trim() && !content) {
      deleteNode();
      return;
    }
    if (draft !== content) updateAttributes({ content: draft });
  };

  return (
    <NodeViewWrapper as="sup" className={cn('footnote-ref', selected && 'is-selected')} data-type="footnote" id={id ? `fnref-${id}` : undefined}>
      <P.Root
        open={open}
        onOpenChange={(o) => {
          if (!o) commit();
          else setOpen(true);
        }}
      >
        <P.Trigger asChild>
          <button type="button" className="footnote-ref__btn" aria-label={`Footnote: ${content || 'empty'}`} title={content} />
        </P.Trigger>
        <P.Portal>
          <P.Content
            side="bottom"
            align="start"
            sideOffset={6}
            collisionPadding={8}
            onOpenAutoFocus={(e) => e.preventDefault()}
            className="iw-pop z-[85] w-72 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--text)] shadow-[var(--shadow-lg)]"
          >
            <div className="mb-1.5 text-xs font-medium text-[var(--muted)]">Footnote</div>
            {editable ? (
              <textarea
                ref={ref}
                rows={3}
                value={draft}
                placeholder="Footnote text"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    commit();
                    editor.commands.focus();
                  } else if (e.key === 'Escape') {
                    setDraft(content);
                    setOpen(false);
                  }
                }}
                className="w-full resize-y rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-2 text-[13px] focus:border-[var(--ring)] focus:outline-none"
              />
            ) : (
              <p className="whitespace-pre-wrap text-[13px]">{content || 'Empty footnote'}</p>
            )}
          </P.Content>
        </P.Portal>
      </P.Root>
    </NodeViewWrapper>
  );
}

interface FootnoteItem {
  pos: number;
  id: string | null;
  content: string;
}

function collectFootnotes(editor: Editor): FootnoteItem[] {
  const out: FootnoteItem[] = [];
  editor.state.doc.descendants((n, pos) => {
    if (n.type.name === 'footnote') out.push({ pos, id: n.attrs.id as string | null, content: (n.attrs.content as string) ?? '' });
    return true;
  });
  return out;
}

/** "Footnotes" list rendered under the document body. */
export function FootnotesSection({ editor }: { editor: Editor }) {
  const items = useEditorState({
    editor,
    selector: ({ editor: e }) => (e.isDestroyed ? [] : collectFootnotes(e)),
  });
  if (!items.length) return null;
  return (
    <section className="ink-footnotes" aria-label="Footnotes">
      <ol>
        {items.map((f, i) => (
          <li key={`${f.id ?? 'fn'}-${i}`}>
            <button
              type="button"
              className="ink-footnotes__num"
              aria-label={`Go to footnote ${i + 1} reference`}
              onClick={() => {
                editor.chain().focus().setNodeSelection(f.pos).scrollIntoView().run();
              }}
            >
              {i + 1}.
            </button>
            <span>{f.content || <em className="text-[var(--faint)]">Empty footnote</em>}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
