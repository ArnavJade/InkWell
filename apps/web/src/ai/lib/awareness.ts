/**
 * Presence: while AI is streaming, set awareness `user.aiWriting = true` so
 * collaborators can show an "AI is writing" indicator.
 *
 * The awareness instance is resolved in this order:
 *   1. the one registered via `registerAiAwareness()` (AiInlinePreview's
 *      optional `awareness` prop calls this — pass `session.provider.awareness`)
 *   2. the CollaborationCaret extension's `provider.awareness`
 *      (`editor.extensionManager.extensions` → name 'collaborationCaret').
 */
import type { Editor } from '@tiptap/core';
import type { AwarenessLike } from '../store';

let registered: AwarenessLike | null = null;
export function registerAiAwareness(a: AwarenessLike | null | undefined) {
  registered = a ?? null;
}

function isAwareness(a: unknown): a is AwarenessLike {
  return !!a && typeof (a as AwarenessLike).setLocalStateField === 'function' && typeof (a as AwarenessLike).getLocalState === 'function';
}

export function findAwareness(editor: Editor | null): AwarenessLike | null {
  if (registered) return registered;
  if (!editor) return null;
  const ext = editor.extensionManager.extensions.find((e) => e.name === 'collaborationCaret');
  const provider = (ext?.options as { provider?: { awareness?: unknown } } | undefined)?.provider;
  return isAwareness(provider?.awareness) ? provider.awareness : null;
}

export function setAiWriting(editor: Editor | null, writing: boolean) {
  const aw = findAwareness(editor);
  if (!aw) return;
  try {
    const user = (aw.getLocalState()?.user ?? {}) as Record<string, unknown>;
    if (!!user.aiWriting === writing) return;
    aw.setLocalStateField('user', { ...user, aiWriting: writing });
  } catch {
    /* provider destroyed */
  }
}
