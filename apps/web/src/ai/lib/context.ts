/**
 * Extract text for AI requests from the editor.
 */
import type { Editor } from '@tiptap/core';

export const CONTEXT_CHARS = 4000;
export const DOC_CHARS = 50_000;
export const SELECTION_CHARS = 38_000;

export function textBetween(editor: Editor, from: number, to: number): string {
  const size = editor.state.doc.content.size;
  const a = Math.max(0, Math.min(from, size));
  const b = Math.max(a, Math.min(to, size));
  return editor.state.doc.textBetween(a, b, '\n\n', ' ');
}

export function selectionText(editor: Editor, from: number, to: number): string {
  return textBetween(editor, from, to).slice(0, SELECTION_CHARS);
}

/** Text before and after the range (about `chars` each side), with the selection in between. */
export function surroundingContext(editor: Editor, from: number, to: number, chars = CONTEXT_CHARS): string {
  const size = editor.state.doc.content.size;
  // positions ≈ characters (+ node boundaries), so over-fetch a little then trim
  const before = textBetween(editor, Math.max(0, from - chars * 1.5), from).slice(-chars);
  const sel = textBetween(editor, from, to);
  const after = textBetween(editor, to, Math.min(size, to + chars * 1.5)).slice(0, chars);
  return `${before}${sel}${after}`;
}

export function documentText(editor: Editor, max = DOC_CHARS): string {
  const t = textBetween(editor, 0, editor.state.doc.content.size);
  return t.length > max ? `${t.slice(0, max)}\n…(truncated)` : t;
}
