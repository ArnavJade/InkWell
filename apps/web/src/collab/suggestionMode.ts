/**
 * Suggestion mode (track changes).
 *
 * While enabled, typed insertions are wrapped in a `suggestionInsert` mark.
 * Accept/reject commands turn those marks into real edits (or remove them).
 * Remote transactions (Yjs sync / AI) never create suggestions, so each user's
 * suggestions stay local until merged by the CRDT.
 *
 * Note: deletions are plain deletions in this iteration. Tracked deletions
 * (suggestionDelete) can be added on top of the same mark machinery later.
 */
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { type Mark as PMMark, type Node as PMNode } from '@tiptap/pm/model';

export interface SuggestionModeOptions {
  user: { id: string; name: string; color: string };
  enabled?: boolean;
}

export const suggestionModeKey = new PluginKey<{ enabled: boolean }>('suggestionMode');

export const SuggestionMode = Extension.create<SuggestionModeOptions>({
  name: 'suggestionMode',

  addOptions() {
    return { user: { id: '', name: '', color: '#7c3aed' }, enabled: false };
  },

  addProseMirrorPlugins() {
    const { user } = this.options;
    return [
      new Plugin({
        key: suggestionModeKey,
        state: {
          init: () => ({ enabled: !!this.options.enabled }),
          apply(tr, value) {
            const meta = tr.getMeta('setSuggestionMode') as boolean | undefined;
            if (meta !== undefined) value.enabled = meta;
            return value;
          },
        },
        props: {
          handleTextInput(view, from, to, text) {
            const value = suggestionModeKey.getState(view.state);
            if (!value?.enabled || !text) return false;
            const insType = view.state.schema.marks.suggestionInsert;
            if (!insType) return false;
            const attrs = {
              id: `sug-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              authorId: user.id,
              authorName: user.name,
              color: user.color,
              ai: false,
              createdAt: new Date().toISOString(),
            };
            const tr = view.state.tr;
            tr.addMark(from, to, insType.create(attrs));
            tr.setMeta('suggestionInserted', attrs.id);
            view.dispatch(tr.scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});

/** Read whether suggestion mode is on. */
export function isSuggestionModeOn(editor: Editor): boolean {
  return Boolean(suggestionModeKey.getState(editor.state)?.enabled);
}

/** Switch suggestion mode on or off. */
export function setSuggestionMode(editor: Editor, enabled: boolean) {
  const tr = editor.state.tr.setMeta('setSuggestionMode', enabled);
  editor.view.dispatch(tr);
}

/** All suggestion marks currently in the document. */
export function listSuggestions(editor: Editor): { id: string; type: 'insert' | 'delete'; from: number; to: number }[] {
  const out: { id: string; type: 'insert' | 'delete'; from: number; to: number }[] = [];
  const insType = editor.schema.marks.suggestionInsert;
  const delType = editor.schema.marks.suggestionDelete;
  editor.state.doc.descendants((node: PMNode, pos: number) => {
    node.marks.forEach((mark: PMMark) => {
      const id = (mark.attrs as { id?: string })?.id;
      if (!id) return;
      if (insType && mark.type === insType) out.push({ id, type: 'insert', from: pos, to: pos + node.nodeSize });
      else if (delType && mark.type === delType) out.push({ id, type: 'delete', from: pos, to: pos + node.nodeSize });
    });
  });
  return out;
}

/** Collect (pos, size) ranges of nodes carrying a given mark id + type. */
function markRanges(doc: PMNode, type: import('@tiptap/pm/model').MarkType | undefined, id: string): { pos: number; size: number }[] {
  const out: { pos: number; size: number }[] = [];
  if (!type) return out;
  doc.descendants((node: PMNode, pos: number) => {
    node.marks.forEach((mark: PMMark) => {
      if (mark.type === type && (mark.attrs as { id?: string })?.id === id) out.push({ pos, size: node.nodeSize });
    });
  });
  return out;
}

/** Accept one inserted suggestion (remove the mark, keep the text). */
export function acceptSuggestion(editor: Editor, id: string): boolean {
  const type = editor.schema.marks.suggestionInsert;
  const delType = editor.schema.marks.suggestionDelete;
  if (!type || !delType) return false;
  const tr = editor.state.tr;
  let changed = false;
  for (const { pos, size } of markRanges(tr.doc, type, id)) { tr.removeMark(pos, pos + size, type); changed = true; }
  for (const { pos, size } of markRanges(tr.doc, delType, id)) { tr.delete(pos, pos + size); changed = true; }
  if (changed) editor.view.dispatch(tr.setMeta('suggestionAccepted', id));
  return changed;
}

/** Reject one inserted suggestion (remove the inserted text). */
export function rejectSuggestion(editor: Editor, id: string): boolean {
  const type = editor.schema.marks.suggestionInsert;
  const delType = editor.schema.marks.suggestionDelete;
  if (!type || !delType) return false;
  const tr = editor.state.tr;
  let changed = false;
  for (const { pos, size } of markRanges(tr.doc, type, id)) { tr.delete(pos, pos + size); changed = true; }
  for (const { pos, size } of markRanges(tr.doc, delType, id)) { tr.removeMark(pos, pos + size, delType); changed = true; }
  if (changed) editor.view.dispatch(tr.setMeta('suggestionRejected', id));
  return changed;
}

/** Accept all suggestions. */
export function acceptAllSuggestions(editor: Editor): boolean {
  const type = editor.schema.marks.suggestionInsert;
  const delType = editor.schema.marks.suggestionDelete;
  if (!type || !delType) return false;
  const tr = editor.state.tr;
  const removals: { pos: number; size: number }[] = [];
  const unmarks: { pos: number; size: number }[] = [];
  tr.doc.descendants((node, pos) => {
    node.marks.forEach((mark) => {
      if (mark.type === type) unmarks.push({ pos, size: node.nodeSize });
      else if (mark.type === delType) removals.push({ pos, size: node.nodeSize });
    });
  });
  for (const { pos, size } of removals.sort((a, b) => b.pos - a.pos)) tr.delete(pos, pos + size);
  for (const { pos, size } of unmarks.sort((a, b) => b.pos - a.pos)) tr.removeMark(pos, pos + size, type);
  editor.view.dispatch(tr.setMeta('suggestionsAcceptedAll', true));
  return true;
}

/** Reject all suggestions. */
export function rejectAllSuggestions(editor: Editor): boolean {
  const type = editor.schema.marks.suggestionInsert;
  const delType = editor.schema.marks.suggestionDelete;
  if (!type || !delType) return false;
  const tr = editor.state.tr;
  const removals: { pos: number; size: number }[] = [];
  const unmarks: { pos: number; size: number }[] = [];
  tr.doc.descendants((node, pos) => {
    node.marks.forEach((mark) => {
      if (mark.type === type) removals.push({ pos, size: node.nodeSize });
      else if (mark.type === delType) unmarks.push({ pos, size: node.nodeSize });
    });
  });
  for (const { pos, size } of removals.sort((a, b) => b.pos - a.pos)) tr.delete(pos, pos + size);
  for (const { pos, size } of unmarks.sort((a, b) => b.pos - a.pos)) tr.removeMark(pos, pos + size, delType);
  editor.view.dispatch(tr.setMeta('suggestionsRejectedAll', true));
  return true;
}
