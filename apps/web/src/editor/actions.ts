/**
 * Editor actions shared by the menu bar, toolbar, slash menu and shortcuts.
 */
import type { Editor } from '@tiptap/core';
import { Extension } from '@tiptap/core';
import { ACCEPT_ALL, pickFiles, uploadAndInsert } from './media';
import { editorUi } from './store';
import { toast } from '@/components/ui/toast';

/** Per-editor context (doc id) available to extensions & actions. */
export const InkContext = Extension.create<{ docId: string }, { docId: string }>({
  name: 'inkContext',
  addOptions: () => ({ docId: '' }),
  addStorage() {
    return { docId: this.options.docId };
  },
});

declare module '@tiptap/core' {
  interface Storage {
    inkContext: { docId: string };
  }
}

export const docIdOf = (editor: Editor) => editor.storage.inkContext?.docId ?? '';

export async function insertMediaFromPicker(editor: Editor, accept: string = ACCEPT_ALL) {
  const files = await pickFiles(accept);
  if (files.length) await uploadAndInsert(editor, docIdOf(editor), files);
}

export function insertTable(editor: Editor, rows = 3, cols = 3) {
  editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run();
}

export function insertEquation(editor: Editor, block: boolean) {
  editor
    .chain()
    .focus()
    .insertContent({ type: block ? 'blockMath' : 'inlineMath', attrs: { latex: '' } })
    .run();
}

export function insertFootnote(editor: Editor) {
  const id = Math.random().toString(36).slice(2, 10);
  editor.chain().focus().insertContent({ type: 'footnote', attrs: { id, content: '' } }).run();
}

export function insertPageBreak(editor: Editor) {
  editor.chain().focus().insertContent([{ type: 'pageBreak' }, { type: 'paragraph' }]).run();
}

/** Table of contents block; entries are derived live from the headings (see TocView). */
export function insertTableOfContents(editor: Editor, style: 'links' | 'plain' = 'links') {
  editor.chain().focus().insertContent([{ type: 'tableOfContents', attrs: { style, maxLevel: 3 } }, { type: 'paragraph' }]).run();
}

export function insertDate(editor: Editor) {
  const s = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  editor.chain().focus().insertContent(s).run();
}

export function insertDetails(editor: Editor) {
  if (!editor.chain().focus().setDetails().run()) {
    editor
      .chain()
      .focus()
      .insertContent({
        type: 'details',
        content: [
          { type: 'detailsSummary', content: [{ type: 'text', text: 'Summary' }] },
          { type: 'detailsContent', content: [{ type: 'paragraph' }] },
        ],
      })
      .run();
  }
}

export function insertCallout(editor: Editor) {
  editor.chain().focus().toggleBlockquote().run();
}

export function setLink(editor: Editor) {
  editorUi().openDialog('link');
  void editor;
}

/**
 * Paragraph style values used by the style dropdown.
 *
 * "Title" / "Subtitle" are paragraphs with the schema's `styleName` attribute
 * (exported as Word's Title/Subtitle styles, `.doc-title` in PDF/EPUB/HTML).
 */
export type BlockStyle = 'title' | 'subtitle' | 'paragraph' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
export function applyBlockStyle(editor: Editor, s: BlockStyle) {
  const c = editor.chain().focus();
  if (s === 'paragraph' || s === 'title' || s === 'subtitle') c.setParagraph().updateAttributes('paragraph', { styleName: s === 'paragraph' ? null : s }).run();
  else c.setHeading({ level: Number(s.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6 }).run();
}

export function currentBlockStyle(editor: Editor): BlockStyle {
  for (let l = 1; l <= 6; l++) if (editor.isActive('heading', { level: l })) return `h${l}` as BlockStyle;
  const style = editor.getAttributes('paragraph').styleName;
  return style === 'title' || style === 'subtitle' ? style : 'paragraph';
}

/** Indent: list sink/lift inside lists, otherwise the `indent` attribute. */
export function indent(editor: Editor, dir: 1 | -1) {
  if (editor.isActive('listItem')) {
    return dir > 0 ? editor.chain().focus().sinkListItem('listItem').run() : editor.chain().focus().liftListItem('listItem').run();
  }
  if (editor.isActive('taskItem')) {
    return dir > 0 ? editor.chain().focus().sinkListItem('taskItem').run() : editor.chain().focus().liftListItem('taskItem').run();
  }
  const { state } = editor;
  const tr = state.tr;
  let changed = false;
  state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos) => {
    if (node.type.name === 'paragraph' || node.type.name === 'heading') {
      const cur = Number(node.attrs.indent ?? 0);
      const next = Math.max(0, Math.min(8, cur + dir));
      if (next !== cur) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
        changed = true;
      }
      return false;
    }
    return true;
  });
  if (changed) editor.view.dispatch(tr);
  return changed;
}

export const FONT_FAMILIES = [
  { label: 'Inter', value: 'Inter, ui-sans-serif, system-ui, sans-serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { label: 'Garamond', value: 'Garamond, "EB Garamond", serif' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Trebuchet MS', value: '"Trebuchet MS", sans-serif' },
  { label: 'Courier New', value: '"Courier New", Courier, monospace' },
  { label: 'Comic Sans MS', value: '"Comic Sans MS", "Comic Sans", cursive' },
] as const;

export const LINE_HEIGHTS = ['1', '1.15', '1.5', '2', '2.5'] as const;

export const DEFAULT_FONT_SIZE = 11;
export function changeFontSize(editor: Editor, size: number) {
  const s = Math.max(6, Math.min(96, Math.round(size)));
  editor.chain().focus().setFontSize(`${s}pt`).run();
}
export function parseFontSize(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const m = /^([\d.]+)(pt|px)?$/.exec(v.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === 'px' ? Math.round(n * 0.75) : n;
}

export const RESTRICTED_MESSAGE = 'The owner has disabled downloading, printing and copying for viewers and commenters.';

/** Browser print (page CSS in editor.css). Blocked when downloads are restricted for this user. */
export function printDocument() {
  if (editorUi().restricted) {
    toast.info(RESTRICTED_MESSAGE);
    return;
  }
  window.print();
}
