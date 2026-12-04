/**
 * AI editing UI and commands.
 */
export { AiExtension } from './AiExtension';
export { runAi, acceptAi, insertBelowAi, suggestAi, discardAi, stopAi, retryAi, AI_COLOR } from './controller';
export { useAiStore, useAiStore as useAiStoreRaw } from './store';
export type { AiSession, AiSessionStatus, ChatMessage } from './store';
export { streamAi, AiStreamError, SseEventParser } from './lib/stream';
export type { AiRequestInput } from './lib/stream';
export {
  textBetween,
  selectionText,
  surroundingContext,
  documentText,
  CONTEXT_CHARS,
  DOC_CHARS,
  SELECTION_CHARS,
} from './lib/context';
export { registerAiAwareness, findAwareness, setAiWriting } from './lib/awareness';
export { loadMarkdown, getMarkdownSync, stripFence } from './lib/markdown';
export { AiBubbleItems } from './AiBubbleItems';
export { AiInlinePreview } from './AiInlinePreview';
export { AiCommandPalette } from './AiCommandPalette';
// AiChatPanel is lazy-loaded from './AiChatPanel' by EditorPage; don't re-export
// it here or it lands in the eager editor chunk.
