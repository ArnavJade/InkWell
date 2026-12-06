/**
 * Document size cap (MAX_DOC_CHARS, ~1,600 pages). Local edits that would grow a
 * document past it are refused; deleting always works, and remote (Yjs) changes
 * are never filtered, or collaborators would diverge. Bigger existing documents
 * stay readable and exportable.
 *
 * `doc.content.size` is O(1) and counts characters plus ~2 per block: close
 * enough for a cap, unlike CharacterCount's `limit`, which re-reads the whole
 * text on every keystroke.
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { MAX_DOC_CHARS } from '@inkwell/shared';
import { toast } from '@/components/ui/toast';

const WARN_AT = 0.9;
const fmt = (n: number) => n.toLocaleString();

/** Pure rule (exported for tests): may a local change from `before` to `after` content size go through? */
export function allowSize(before: number, after: number, max = MAX_DOC_CHARS): boolean {
  return after <= max || after <= before;
}

export const DocSizeLimit = Extension.create({
  name: 'inkDocSizeLimit',
  addProseMirrorPlugins() {
    let warned = false;
    let lastBlockToast = 0;
    return [
      new Plugin({
        key: new PluginKey('inkDocSizeLimit'),
        filterTransaction: (tr, state) => {
          if (!tr.docChanged || tr.getMeta(ySyncPluginKey) !== undefined) return true;
          const before = state.doc.content.size;
          const after = tr.doc.content.size;
          if (allowSize(before, after)) {
            if (!warned && after > MAX_DOC_CHARS * WARN_AT && after > before) {
              warned = true;
              toast.info(`This document is close to the size limit (about ${fmt(MAX_DOC_CHARS)} characters).`);
            }
            return true;
          }
          if (Date.now() - lastBlockToast > 5_000) {
            lastBlockToast = Date.now();
            toast.error(`This document has reached the size limit (about ${fmt(MAX_DOC_CHARS)} characters). Delete some content or start a new document.`);
          }
          return false;
        },
      }),
    ];
  },
});
