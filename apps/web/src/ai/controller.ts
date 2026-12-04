/**
 * Runs AI requests against the editor and applies the results.
 * Lightweight on purpose (no marked/diff imports) so the bubble-menu entry
 * points don't pull heavy code into the editor chunk.
 */
import type { Editor } from '@tiptap/core';
import type { Fragment, Mark, MarkType, Node as PMNode } from '@tiptap/pm/model';
import { Fragment as PMFragment } from '@tiptap/pm/model';
import { createNodeFromContent } from '@tiptap/core';
import type { AiAction } from '@inkwell/shared';
import { useAiStore, type AiSession } from './store';
import { streamAi, type AiRequestInput } from './lib/stream';
import { documentText, selectionText, surroundingContext, textBetween } from './lib/context';
import { setAiWriting } from './lib/awareness';
import { getAiRange, setAiRange } from './AiExtension';
import { loadMarkdown, stripFence } from './lib/markdown';

export const AI_COLOR = '#7c3aed';

export interface RunAiOptions {
  action: AiAction;
  label: string;
  tone?: AiRequestInput['tone'];
  language?: string;
  prompt?: string;
}

/** Actions that rewrite the selection; with an empty selection they act on the current block. */
const NEEDS_SELECTION = new Set<AiAction>(['improve', 'fix-grammar', 'shorten', 'expand', 'tone', 'translate', 'simplify']);

let seq = 0;
let controller: AbortController | null = null;
let activeEditor: Editor | null = null;

/** Start an AI request for the current selection (or cursor) of `editor`. */
export function runAi(editor: Editor, docId: string, opts: RunAiOptions): void {
  const { state } = editor;
  let { from, to } = state.selection;
  let mode: AiSession['mode'] = from === to ? 'insert' : 'replace';

  // rewrite actions with no selection → use the current text block
  if (mode === 'insert' && NEEDS_SELECTION.has(opts.action)) {
    const $from = state.selection.$from;
    if ($from.parent.isTextblock && $from.parent.textContent.trim()) {
      from = $from.start();
      to = $from.end();
      mode = 'replace';
    }
  }

  const selection = mode === 'replace' ? selectionText(editor, from, to) : '';
  let context: string;
  if (opts.action === 'summarize' && !selection) context = documentText(editor);
  else if (opts.action === 'continue') context = textBetween(editor, Math.max(0, from - 12_000), from).slice(-8000);
  else context = surroundingContext(editor, from, to);

  const request: AiRequestInput = {
    docId,
    action: opts.action,
    selection,
    context,
    tone: opts.tone,
    language: opts.language,
    prompt: opts.prompt,
  };
  setAiRange(editor, { from, to });
  start(editor, {
    id: ++seq,
    docId,
    action: opts.action,
    label: opts.label,
    request,
    original: selection,
    mode,
    text: '',
    status: 'streaming',
  });
}

function start(editor: Editor, session: AiSession) {
  controller?.abort();
  const ctrl = new AbortController();
  controller = ctrl;
  activeEditor = editor;
  const store = useAiStore.getState();
  store.setSession(session);
  setAiWriting(editor, true);

  // batch store updates to one per animation frame
  let pending: string | null = null;
  let raf = 0;
  const flush = () => {
    raf = 0;
    if (pending !== null) useAiStore.getState().patchSession(session.id, { text: pending });
    pending = null;
  };

  streamAi(
    session.request,
    (_d, full) => {
      pending = full;
      if (!raf) raf = requestAnimationFrame(flush);
    },
    ctrl.signal,
  )
    .then((full) => {
      if (raf) cancelAnimationFrame(raf);
      useAiStore.getState().patchSession(session.id, { text: full, status: ctrl.signal.aborted ? 'stopped' : 'done' });
    })
    .catch((e: Error) => {
      if (raf) cancelAnimationFrame(raf);
      if (pending !== null) useAiStore.getState().patchSession(session.id, { text: pending });
      useAiStore.getState().patchSession(session.id, { status: 'error', error: e.message || 'AI request failed' });
    })
    .finally(() => {
      if (controller === ctrl) {
        controller = null;
        setAiWriting(editor, false);
      }
    });
}

/** Stop streaming but keep the partial result. */
export function stopAi() {
  controller?.abort();
}

/** Re-run the current session's request on the same target range. */
export function retryAi(editor: Editor) {
  const s = useAiStore.getState().session;
  if (!s) return;
  start(editor, { ...s, id: ++seq, text: '', status: 'streaming', error: undefined });
}

/** Abort and close the preview without touching the document. */
export function discardAi(editor: Editor | null) {
  controller?.abort();
  controller = null;
  const ed = editor ?? activeEditor;
  if (ed && !ed.isDestroyed) {
    setAiWriting(ed, false);
    setAiRange(ed, null);
  }
  useAiStore.getState().setSession(null);
}

// ---------------------------------------------------------------- applying results
function targetRange(editor: Editor): { from: number; to: number } {
  const r = getAiRange(editor.state);
  const size = editor.state.doc.content.size;
  const from = Math.max(0, Math.min(r.active ? r.from : editor.state.selection.from, size));
  const to = Math.max(from, Math.min(r.active ? r.to : editor.state.selection.to, size));
  return { from, to };
}

/** True when the range sits inside a single textblock (inline replacement is possible). */
function isInlineRange(editor: Editor, from: number, to: number) {
  const $from = editor.state.doc.resolve(from);
  const $to = editor.state.doc.resolve(to);
  return $from.parent.isTextblock && $from.sameParent($to);
}

async function toContent(markdown: string, preferInline: boolean): Promise<string> {
  const md = await loadMarkdown();
  if (preferInline) {
    const inline = md.toInlineHtml(markdown);
    if (inline !== null) return inline;
  }
  return md.toHtml(markdown);
}

/** Replace the target range with the result (single transaction → one undo step, synced to collaborators). */
export async function acceptAi(editor: Editor): Promise<boolean> {
  const s = useAiStore.getState().session;
  if (!s || !s.text.trim()) return false;
  const { from, to } = targetRange(editor);
  const inline = isInlineRange(editor, from, to) && (s.mode === 'replace' || !!editor.state.doc.resolve(from).parent.textContent);
  const html = await toContent(s.text, inline);
  const ok = editor
    .chain()
    .focus()
    .command(({ tr }) => {
      tr.setMeta('inkwell:ai', { action: s.action });
      return true;
    })
    .insertContentAt({ from, to }, html, { updateSelection: true })
    .run();
  if (ok) discardAi(editor);
  return ok;
}

/** Insert the result as new blocks after the block containing the target. */
export async function insertBelowAi(editor: Editor): Promise<boolean> {
  const s = useAiStore.getState().session;
  if (!s || !s.text.trim()) return false;
  const { to } = targetRange(editor);
  const $to = editor.state.doc.resolve(to);
  const pos = $to.depth >= 1 ? $to.after(1) : editor.state.doc.content.size;
  const html = await toContent(s.text, false);
  const ok = editor
    .chain()
    .focus()
    .command(({ tr }) => {
      tr.setMeta('inkwell:ai', { action: s.action });
      return true;
    })
    .insertContentAt(pos, html, { updateSelection: true })
    .run();
  if (ok) discardAi(editor);
  return ok;
}

export interface SuggestAuthor {
  id: string;
  name: string;
}

/**
 * Insert the result as a tracked change: the old text gets a `suggestionDelete`
 * mark and the new content a `suggestionInsert` mark (ai: true).
 */
export async function suggestAi(editor: Editor, author: SuggestAuthor): Promise<boolean> {
  const s = useAiStore.getState().session;
  if (!s || !s.text.trim()) return false;
  const insType = editor.schema.marks.suggestionInsert;
  const delType = editor.schema.marks.suggestionDelete;
  if (!insType || !delType) return false;

  const { from, to } = targetRange(editor);
  const inline = isInlineRange(editor, from, to);
  const html = await toContent(s.text, inline);
  const attrs = {
    id: `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    authorId: author.id,
    authorName: `AI · ${author.name}`,
    ai: true,
    color: AI_COLOR,
    createdAt: new Date().toISOString(),
  };
  const insMark = insType.create(attrs);
  const delMark = delType.create(attrs);

  let content: PMNode | Fragment;
  try {
    content = createNodeFromContent(html, editor.schema, { parseOptions: { preserveWhitespace: 'full' } });
  } catch {
    return false;
  }
  const nodes: PMNode[] = [];
  (content as Fragment).forEach ? (content as Fragment).forEach((n) => nodes.push(n)) : nodes.push(content as PMNode);
  const allInline = nodes.every((n) => n.isInline);

  const tr = editor.state.tr;
  if (from < to) tr.addMark(from, to, delMark);

  if (allInline && inline) {
    const marked = nodes.map((n) => (n.isText ? n.mark(insMark.addToSet(n.marks)) : n));
    tr.insert(to, PMFragment.from(marked));
  } else {
    // insert as blocks after the containing top-level block
    const $to = tr.doc.resolve(to);
    const pos = $to.depth >= 1 ? $to.after(1) : tr.doc.content.size;
    const blocks = allInline ? [editor.schema.nodes.paragraph!.create(null, nodes)] : nodes;
    tr.insert(pos, PMFragment.from(blocks.map((b) => markDeep(b, insType, insMark))));
  }
  tr.setMeta('aiSuggestion', true).setMeta('inkwell:ai', { action: s.action, suggest: true });
  editor.view.dispatch(tr);
  editor.commands.focus();
  discardAi(editor);
  return true;
}

function markDeep(node: PMNode, type: MarkType, mark: Mark): PMNode {
  if (node.isText) return node;
  const children: PMNode[] = [];
  node.forEach((child) => {
    if (child.isText) children.push(node.type.allowsMarkType(type) ? child.mark(mark.addToSet(child.marks)) : child);
    else children.push(markDeep(child, type, mark));
  });
  return node.copy(PMFragment.from(children));
}

/** Plain text approximation of markdown (for the diff view). */
export function markdownToPlain(md: string): string {
  return stripFence(md)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|[^\w*])\*(?!\s)([^*]+)\*/g, '$1$2')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
}
