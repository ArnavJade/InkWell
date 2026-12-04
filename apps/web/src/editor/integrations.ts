/**
 * Editor ↔ collab glue that EditorPage uses.
 *
 * The `pick`-based component adapters (CommentsPanel, PresenceAvatars, AI
 * components, …) that used to live here were removed once every module
 * exported its real, typed component; import those from `@/collab` and
 * `@/ai` directly. The open-comment count is `useCommentCount` from
 * `@/collab` (re-exported here for existing call sites).
 */
import type { Editor } from '@tiptap/react';

export { useCommentCount } from '@/collab';

/**
 * Suggesting mode on/off. Prefers a typed `setSuggestionMode` command when one
 * is registered; otherwise sends the plugin meta understood by the
 * SuggestionMode plugin (collab/suggestionMode.ts).
 */
export function applySuggestionMode(editor: Editor, on: boolean) {
  if (editor.isDestroyed) return;
  const cmds = editor.commands as unknown as { setSuggestionMode?: (v: boolean) => boolean };
  if (typeof cmds.setSuggestionMode === 'function') {
    cmds.setSuggestionMode(on);
    return;
  }
  editor.view.dispatch(editor.state.tr.setMeta('setSuggestionMode', on).setMeta('addToHistory', false));
}