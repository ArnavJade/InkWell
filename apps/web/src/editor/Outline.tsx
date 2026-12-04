import { memo, useMemo } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { ListTree, X } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { cn } from '@/components/ui/cn';
import { useEditorUi } from './store';

export interface OutlineItem {
  pos: number;
  level: number;
  text: string;
}

interface OutlineSnapshot {
  items: OutlineItem[];
  active: number;
}

function collect(editor: Editor): OutlineSnapshot {
  const items: OutlineItem[] = [];
  const sel = editor.state.selection.from;
  let active = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      const text = node.textContent.trim();
      if (text) {
        items.push({ pos, level: Number(node.attrs.level) || 1, text });
        if (pos <= sel) active = items.length - 1;
      }
      return false;
    }
    // headings only appear at block level; don't descend into inline content
    return node.isBlock && !node.isTextblock;
  });
  return { items, active };
}

const same = (a: OutlineSnapshot | null, b: OutlineSnapshot | null) => {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.active === b.active &&
    a.items.length === b.items.length &&
    a.items.every((x, i) => x.pos === b.items[i]!.pos && x.level === b.items[i]!.level && x.text === b.items[i]!.text)
  );
};

/** Left sidebar: document outline built from heading nodes. Click scrolls to the heading. */
export const Outline = memo(function Outline({ editor }: { editor: Editor }) {
  const open = useEditorUi((s) => s.outlineOpen);
  const setOpen = useEditorUi((s) => s.setOutlineOpen);
  const snap = useEditorState({
    editor,
    selector: ({ editor: e }) => (open && !e.isDestroyed ? collect(e) : { items: [], active: -1 }),
    equalityFn: same,
  });
  const minLevel = useMemo(() => Math.min(6, ...snap.items.map((i) => i.level)), [snap.items]);

  if (!open) return null;

  const go = (item: OutlineItem) => {
    const dom = editor.view.nodeDOM(item.pos);
    editor.chain().focus().setTextSelection(item.pos + 1).run();
    if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  return (
    <aside className="ink-outline no-print" aria-label="Document outline">
      <div className="ink-outline__head">
        <ListTree aria-hidden className="size-4 text-[var(--muted)]" />
        <h2>Outline</h2>
        <IconButton size="xs" aria-label="Close outline" tooltip onClick={() => setOpen(false)}>
          <X />
        </IconButton>
      </div>
      {snap.items.length === 0 ? (
        <p className="ink-outline__empty">Headings you add to the document will appear here.</p>
      ) : (
        <nav aria-label="Headings">
          <ul>
            {snap.items.map((item, i) => (
              <li key={`${item.pos}-${i}`}>
                <button
                  type="button"
                  onClick={() => go(item)}
                  aria-current={i === snap.active ? 'location' : undefined}
                  className={cn('ink-outline__item', i === snap.active && 'is-active')}
                  style={{ paddingLeft: 8 + (item.level - minLevel) * 12 }}
                  data-level={item.level}
                  title={item.text}
                >
                  {item.text}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </aside>
  );
});
