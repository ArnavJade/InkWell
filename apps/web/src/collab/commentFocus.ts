/**
 * Comment focus: tracks which comment thread is "active" (clicked in the
 * panel or containing the caret), highlights its anchor in the editor with a
 * `comment-focus` inline decoration, and exposes commands to set/clear it.
 *
 * The highlighted ranges come from the thread's `comment` marks (the
 * authoritative anchor, which follows remote edits). When the marks are not
 * in the document yet (e.g. a commenter's new thread before the server's mark
 * arrives) the explicitly focused `from`/`to` range is used instead, mapped
 * through every transaction.
 *
 * Note: the mark's own `<span class="comment-anchor">` is not given an
 * `is-active` class from here (ProseMirror treats direct DOM class changes as
 * foreign mutations and re-renders), so the decoration span is the single
 * source of the active styling. Inline decorations wrap text inside the mark
 * span; editor.css styles `.comment-focus` / `[data-comment-focused]`.
 */
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';

export interface CommentFocusState {
  threadId: string | null;
  from: number;
  to: number;
}

interface PluginState extends CommentFocusState {
  decorations: DecorationSet;
}

const EMPTY: CommentFocusState = { threadId: null, from: 0, to: 0 };
const EMPTY_PLUGIN: PluginState = { ...EMPTY, decorations: DecorationSet.empty };

export const commentFocusKey = new PluginKey<PluginState>('commentFocus');

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    commentFocus: {
      /** Mark a thread as focused and scroll to its range. */
      focusComment: (threadId: string, from: number, to: number) => ReturnType;
      /** Focus a thread by id, locating its anchor from the `comment` marks. Returns false if it has no anchor. */
      focusCommentThread: (threadId: string) => ReturnType;
      clearCommentFocus: () => ReturnType;
    };
  }
}

const FOCUS_CLASS = 'comment-focus';

/** Text ranges carrying a `comment` mark for `threadId`, merged when adjacent. */
export function findCommentRanges(doc: PMNode, threadId: string): { from: number; to: number }[] {
  const type = doc.type.schema.marks.comment;
  const out: { from: number; to: number }[] = [];
  if (!type) return out;
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    if (node.marks.some((m) => m.type === type && (m.attrs as { threadId?: unknown }).threadId === threadId)) {
      const from = pos;
      const to = pos + node.nodeSize;
      const last = out[out.length - 1];
      if (last && last.to === from) last.to = to;
      else out.push({ from, to });
    }
    return false;
  });
  return out;
}

/** Unresolved comment thread under the caret, if any. */
function threadAtSelection(state: EditorState): string | null {
  const type = state.schema.marks.comment;
  if (!type) return null;
  const { $from, empty } = state.selection;
  const marks = empty ? [...$from.marks(), ...($from.nodeAfter?.marks ?? [])] : ($from.nodeAfter?.marks ?? []);
  const m = marks.find((x) => x.type === type && !(x.attrs as { resolved?: boolean }).resolved && x.attrs.threadId);
  return m ? String(m.attrs.threadId) : null;
}

function build(doc: PMNode, focus: CommentFocusState): PluginState {
  if (!focus.threadId) return EMPTY_PLUGIN;
  let ranges = findCommentRanges(doc, focus.threadId);
  if (!ranges.length) {
    const max = doc.content.size;
    const from = Math.max(0, Math.min(focus.from, max));
    const to = Math.max(0, Math.min(focus.to, max));
    if (from >= to) return EMPTY_PLUGIN;
    ranges = [{ from, to }];
  }
  const decorations = DecorationSet.create(
    doc,
    ranges.map((r) => Decoration.inline(r.from, r.to, { class: FOCUS_CLASS, 'data-comment-focused': 'true' })),
  );
  return { threadId: focus.threadId, from: ranges[0]!.from, to: ranges[ranges.length - 1]!.to, decorations };
}

function apply(tr: Transaction, value: PluginState, newState: EditorState): PluginState {
  const meta = tr.getMeta(commentFocusKey) as CommentFocusState | undefined;
  if (meta !== undefined) return build(tr.doc, meta ?? EMPTY);

  if (tr.selectionSet) {
    // Like Docs: putting the caret inside commented text activates that thread.
    const atCaret = threadAtSelection(newState);
    if (atCaret && atCaret !== value.threadId) return build(tr.doc, { threadId: atCaret, from: 0, to: 0 });
    if (!atCaret && value.threadId) {
      const from = tr.mapping.map(value.from, 1);
      const to = tr.mapping.map(value.to, -1);
      const { from: sf, to: st } = tr.selection;
      // The selection left the focused range: clear.
      if (sf < from || st > to) return EMPTY_PLUGIN;
    }
  }

  if (!value.threadId || !tr.docChanged) return value;
  return build(tr.doc, { threadId: value.threadId, from: tr.mapping.map(value.from, 1), to: tr.mapping.map(value.to, -1) });
}

export const CommentFocus = Extension.create({
  name: 'commentFocus',

  addCommands() {
    return {
      focusComment:
        (threadId: string, from: number, to: number) =>
        ({ tr, dispatch, view }) => {
          if (dispatch) {
            tr.setMeta(commentFocusKey, { threadId, from, to } satisfies CommentFocusState);
            tr.scrollIntoView();
          }
          view?.focus();
          return true;
        },
      focusCommentThread:
        (threadId: string) =>
        ({ tr, dispatch, view }) => {
          const ranges = findCommentRanges(tr.doc, threadId);
          if (!ranges.length) return false;
          if (dispatch) {
            const from = ranges[0]!.from;
            const to = ranges[ranges.length - 1]!.to;
            tr.setMeta(commentFocusKey, { threadId, from, to } satisfies CommentFocusState);
            // Scroll the anchor into view without moving the caret (keeps panel focus).
            try {
              const at = view.domAtPos(from + 1);
              const el = at.node.nodeType === 1 ? (at.node as HTMLElement) : at.node.parentElement;
              el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
            } catch {
              /* view not mounted */
            }
          }
          return true;
        },
      clearCommentFocus:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(commentFocusKey, EMPTY);
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<PluginState>({
        key: commentFocusKey,
        state: {
          init: () => EMPTY_PLUGIN,
          apply: (tr, value, _old, newState) => apply(tr, value, newState),
        },
        props: {
          decorations(state) {
            return commentFocusKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});

export function getCommentFocus(editor: Editor): CommentFocusState {
  const s = commentFocusKey.getState(editor.state);
  return s ? { threadId: s.threadId, from: s.from, to: s.to } : EMPTY;
}
