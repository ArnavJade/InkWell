import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { useEffect, useState } from 'react';
import { cn } from '@/components/ui/cn';

interface Entry {
  level: number;
  text: string;
  pos: number;
}

/** Headings in document order (same walk as the exporters' h-1, h-2… numbering). */
export function tocEntries(doc: PMNode, maxLevel: number): Entry[] {
  const out: Entry[] = [];
  doc.descendants((n, pos) => {
    if (n.type.name === 'heading') {
      const level = Number(n.attrs.level ?? 1);
      const text = n.textContent.trim();
      if (level <= maxLevel && text) out.push({ level, text, pos });
      return false;
    }
    return n.type.name !== 'tableOfContents';
  });
  return out;
}

/**
 * Live table of contents. Only the options are stored in the document; the
 * entries are recomputed from the headings on every change, so the TOC never
 * goes stale and concurrent edits can't conflict on it.
 */
export function TocView({ editor, node, updateAttributes, selected }: ReactNodeViewProps) {
  const style: 'links' | 'plain' = node.attrs.style === 'plain' ? 'plain' : 'links';
  const maxLevel = Math.min(6, Math.max(1, Number(node.attrs.maxLevel) || 3));
  const [entries, setEntries] = useState(() => tocEntries(editor.state.doc, maxLevel));

  useEffect(() => {
    const refresh = () => setEntries(tocEntries(editor.state.doc, maxLevel));
    refresh();
    editor.on('update', refresh);
    return () => void editor.off('update', refresh);
  }, [editor, maxLevel]);

  const go = (pos: number) => {
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'start', behavior: 'smooth' });
    editor.chain().setTextSelection(pos + 1).focus(undefined, { scrollIntoView: false }).run();
  };
  const min = entries.length ? Math.min(...entries.map((e) => e.level)) : 1;

  return (
    <NodeViewWrapper as="nav" className={cn('ink-toc', selected && 'is-selected')} data-type="table-of-contents" aria-label="Table of contents" contentEditable={false}>
      <div className="ink-toc__head">
        <span className="ink-toc__title">Table of contents</span>
        {editor.isEditable && (
          <span className="ink-toc__controls">
            <button type="button" className="ink-toc__btn" aria-pressed={style === 'links'} onClick={() => updateAttributes({ style: style === 'links' ? 'plain' : 'links' })}>
              {style === 'links' ? 'Links' : 'Plain'}
            </button>
            <label className="ink-toc__btn">
              <span className="sr-only">Heading levels</span>
              <select value={maxLevel} onChange={(e) => updateAttributes({ maxLevel: Number(e.target.value) })} aria-label="Heading levels">
                {[1, 2, 3, 4, 5, 6].map((l) => (
                  <option key={l} value={l}>
                    Levels 1–{l}
                  </option>
                ))}
              </select>
            </label>
          </span>
        )}
      </div>
      {entries.length === 0 ? (
        <p className="ink-toc__empty">Add headings (Format › Paragraph styles) and they will appear here.</p>
      ) : (
        <ul className="ink-toc__list">
          {entries.map((e, i) => (
            <li key={`${e.pos}-${i}`} style={{ paddingLeft: `${(e.level - min) * 1.25}em` }}>
              {style === 'links' ? (
                <a
                  href={`#h-${i + 1}`}
                  onClick={(ev) => {
                    ev.preventDefault();
                    go(e.pos);
                  }}
                >
                  {e.text}
                </a>
              ) : (
                <span>{e.text}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </NodeViewWrapper>
  );
}
