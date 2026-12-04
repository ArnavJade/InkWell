/**
 * AiExtension: `editor.commands.openAi(prompt?)`, the Mod-J shortcut, and a
 * small plugin that tracks the range an AI request targets (highlighted with a
 * decoration while the preview is open, and mapped through local edits).
 */
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { useAiStore } from './store';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    ai: {
      /** Open the AI command palette (optionally prefilled with a prompt). */
      openAi: (prompt?: string) => ReturnType;
    };
  }
}

export interface AiRangeState {
  from: number;
  to: number;
  active: boolean;
}
type AiRangeMeta = { set: { from: number; to: number } } | { clear: true };

export const aiRangeKey = new PluginKey<AiRangeState>('inkwellAiRange');
const EMPTY: AiRangeState = { from: 0, to: 0, active: false };

export function getAiRange(state: EditorState): AiRangeState {
  return aiRangeKey.getState(state) ?? EMPTY;
}
export function setAiRange(editor: Editor, range: { from: number; to: number } | null) {
  if (editor.isDestroyed) return;
  const meta: AiRangeMeta = range ? { set: range } : { clear: true };
  editor.view.dispatch(editor.state.tr.setMeta(aiRangeKey, meta).setMeta('addToHistory', false));
}

export const AiExtension = Extension.create({
  name: 'inkwellAi',

  addCommands() {
    return {
      openAi:
        (prompt?: string) =>
        () => {
          useAiStore.getState().openPalette(prompt);
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      'Mod-j': () => this.editor.commands.openAi(),
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<AiRangeState>({
        key: aiRangeKey,
        state: {
          init: () => EMPTY,
          apply(tr, value) {
            const meta = tr.getMeta(aiRangeKey) as AiRangeMeta | undefined;
            if (meta && 'clear' in meta) return EMPTY;
            if (meta && 'set' in meta) return { from: meta.set.from, to: meta.set.to, active: true };
            if (!value.active || !tr.docChanged) return value;
            const from = tr.mapping.map(value.from, value.from === value.to ? 1 : 1);
            const to = Math.max(from, tr.mapping.map(value.to, -1));
            return { from, to, active: true };
          },
        },
        props: {
          decorations(state) {
            const r = aiRangeKey.getState(state);
            if (!r?.active) return null;
            const size = state.doc.content.size;
            const from = Math.min(r.from, size);
            const to = Math.min(r.to, size);
            if (from < to) {
              return DecorationSet.create(state.doc, [Decoration.inline(from, to, { class: 'ai-target', style: 'background: color-mix(in oklab, #7c3aed 16%, transparent); border-radius: 2px;' })]);
            }
            const marker = () => {
              const el = document.createElement('span');
              el.className = 'ai-insert-marker';
              el.setAttribute('aria-hidden', 'true');
              el.style.cssText = 'display:inline-block;width:2px;height:1.1em;vertical-align:text-bottom;background:#7c3aed;border-radius:1px;animation:pulse 1s ease-in-out infinite;';
              return el;
            };
            return DecorationSet.create(state.doc, [Decoration.widget(from, marker, { side: 1, key: 'ai-insert-marker' })]);
          },
        },
      }),
    ];
  },
});
