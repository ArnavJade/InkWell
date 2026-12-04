/**
 * Real-time collaboration UI (Yjs + Hocuspocus).
 */
export type { CollabSession, CollabStatus, PresenceUser } from './useCollab';
export {
  useCollab,
  collabUrl,
  presenceFromStates,
  useMetaValue,
} from './useCollab';
export { SuggestionMode, isSuggestionModeOn, listSuggestions, suggestionModeKey, acceptSuggestion, rejectSuggestion, acceptAllSuggestions, rejectAllSuggestions } from './suggestionMode';
export { CommentFocus, commentFocusKey, type CommentFocusState, getCommentFocus, findCommentRanges } from './commentFocus';
export { useCommentCount, commentsKey } from './useCommentCount';
// The side panels (CommentsPanel, SuggestionsPanel, VersionHistoryPanel) are
// deliberately NOT re-exported: EditorPage lazy-loads them from their own
// files, and a static re-export here would pull them into the editor chunk.
export { PresenceAvatars } from './PresenceAvatars';
export type { CommentThread, CommentMsg } from '@inkwell/shared';
