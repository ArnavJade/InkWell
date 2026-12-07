import type { Node as PMNode } from '@tiptap/pm/model';

export const DEFAULT_TITLE = 'Untitled document';
/** Only the top of the document names it; also keeps the per-keystroke scan cheap on huge docs. */
const SCAN_BLOCKS = 20;
const MAX_LEN = 100;

/**
 * Word-style automatic name for a document the user hasn't named: a Title-styled block near the top
 * wins (Word's Title property), else the first non-empty line. '' when the top has no text.
 */
export function deriveTitle(doc: PMNode): string {
  let first = '';
  for (let i = 0; i < Math.min(doc.childCount, SCAN_BLOCKS); i++) {
    const block = doc.child(i);
    const line = firstLine(block);
    if (line && block.attrs.styleName === 'title') return line;
    first ||= line;
  }
  return first;
}

function firstLine(block: PMNode): string {
  const text = block.textBetween(0, block.content.size, '\n', '\n');
  const line = text.split('\n').map((s) => s.replace(/\s+/g, ' ').trim()).find(Boolean) ?? '';
  return line.length > MAX_LEN ? line.slice(0, MAX_LEN).trimEnd() : line;
}
