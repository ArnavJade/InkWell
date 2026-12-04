import { useEditorState, type Editor } from '@tiptap/react';
import { currentBlockStyle, parseFontSize, type BlockStyle } from './actions';

export interface ToolbarState {
  canUndo: boolean;
  canRedo: boolean;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  superscript: boolean;
  subscript: boolean;
  link: boolean;
  block: BlockStyle;
  align: 'left' | 'center' | 'right' | 'justify';
  bulletList: boolean;
  orderedList: boolean;
  taskList: boolean;
  blockquote: boolean;
  codeBlock: boolean;
  fontFamily: string | null;
  fontSize: number | null;
  color: string | null;
  highlight: string | null;
  lineHeight: string | null;
  inTable: boolean;
  empty: boolean;
}

const alignOf = (e: Editor): ToolbarState['align'] => {
  for (const a of ['center', 'right', 'justify'] as const) if (e.isActive({ textAlign: a })) return a;
  return 'left';
};

/** One selector for the whole toolbar; equality is deep (fast-equals) so we re-render only on change. */
export function useToolbarState(editor: Editor): ToolbarState {
  return useEditorState({
    editor,
    selector: ({ editor: e }): ToolbarState => {
      const ts = e.getAttributes('textStyle');
      const hl = e.getAttributes('highlight');
      const para = e.isActive('heading') ? e.getAttributes('heading') : e.getAttributes('paragraph');
      return {
        canUndo: e.can().undo?.() ?? false,
        canRedo: e.can().redo?.() ?? false,
        bold: e.isActive('bold'),
        italic: e.isActive('italic'),
        underline: e.isActive('underline'),
        strike: e.isActive('strike'),
        code: e.isActive('code'),
        superscript: e.isActive('superscript'),
        subscript: e.isActive('subscript'),
        link: e.isActive('link'),
        block: currentBlockStyle(e),
        align: alignOf(e),
        bulletList: e.isActive('bulletList'),
        orderedList: e.isActive('orderedList'),
        taskList: e.isActive('taskList'),
        blockquote: e.isActive('blockquote'),
        codeBlock: e.isActive('codeBlock'),
        fontFamily: (ts.fontFamily as string | undefined) ?? null,
        fontSize: parseFontSize(ts.fontSize),
        color: (ts.color as string | undefined) ?? null,
        highlight: (hl.color as string | undefined) ?? (ts.backgroundColor as string | undefined) ?? null,
        lineHeight: (ts.lineHeight as string | undefined) ?? (para.lineHeight as string | undefined) ?? null,
        inTable: e.isActive('table'),
        empty: e.state.selection.empty,
      };
    },
  });
}
