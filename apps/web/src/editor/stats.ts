/** Text statistics shared by the status bar and the word-count dialog. */
import type { Node as PMNode } from '@tiptap/pm/model';

export interface TextStats {
  words: number;
  characters: number;
  charactersNoSpaces: number;
}

const WORD_RE = /[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu;

export function countText(text: string): TextStats {
  const words = text.match(WORD_RE)?.length ?? 0;
  const characters = [...text.replace(/\n/g, '')].length;
  const charactersNoSpaces = [...text.replace(/\s/g, '')].length;
  return { words, characters, charactersNoSpaces };
}

/** Plain text of a range; block boundaries become newlines, mentions count as their label, other atoms are ignored. */
export function textOf(doc: PMNode, from = 0, to = doc.content.size): string {
  return doc.textBetween(from, to, '\n', (node) => {
    if (node.type.name === 'mention') return `@${(node.attrs.label as string | null) ?? ''}`;
    if (node.type.name === 'hardBreak') return '\n';
    return node.isInline ? '' : '\n';
  });
}

/** ~500 words per page in a standard single-spaced page; at least one page. */
export const WORDS_PER_PAGE = 500;
export function estimatePages(words: number): number {
  return Math.max(1, Math.ceil(words / WORDS_PER_PAGE));
}
