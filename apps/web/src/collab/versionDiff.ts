/**
 * Git-diff-style comparison of two version snapshots (ProseMirror JSON).
 *
 * Versions are independent full Yjs states (GC on), so there is no edit history
 * to replay: we diff the two trees. The result is ONE merged document holding
 * both old and new content, annotated for rendering:
 *   - text: `diffIns` / `diffDel` marks (word level, like `git diff --word-diff`)
 *   - any other node (paragraph, image, video, math, table row…): `attrs.diff`
 *     = 'ins' | 'del' | 'mod' (mod = same content, attributes changed)
 *
 * Algorithm: Myers (jsdiff `diffArrays`) over sibling blocks keyed by their JSON,
 * after trimming the common prefix/suffix. Replaced blocks of the same type are
 * paired and recursed into: containers (lists, tables, quotes…) diff their
 * children, textblocks diff word tokens. Atoms (images, video, audio, files,
 * math, page breaks) are either equal or delete + insert, so both the old and
 * the new media stay visible. Edit distance is capped so a huge rewrite
 * degrades to whole-block delete + insert instead of freezing the tab.
 */
import { diffArrays } from 'diff';
import type { JSONContent } from '@tiptap/core';

export type DiffKind = 'ins' | 'del' | 'mod';
export interface DiffResult {
  doc: JSONContent;
  /** Words and non-text items (media, math…) added / removed. */
  added: number;
  removed: number;
}

const BLOCK_MAX_EDITS = 2000;
const TOKEN_MAX_EDITS = 400;
const TIMEOUT_MS = 1000;
/** Below this share of common words a replaced paragraph shows as delete + insert. */
const MIN_SIMILARITY = 0.3;
/** Marks that annotate rather than edit: adding/resolving a comment is not a change. */
const IGNORED_MARKS = new Set(['comment']);
const WORD = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;

interface Ctx {
  isTextblock: (type: string) => boolean;
  added: number;
  removed: number;
}

/** @param isTextblock schema lookup, e.g. `(t) => !!schema.nodes[t]?.isTextblock`. */
export function diffDocs(oldDoc: JSONContent, newDoc: JSONContent, isTextblock: (type: string) => boolean): DiffResult {
  const ctx: Ctx = { isTextblock, added: 0, removed: 0 };
  const content = diffBlocks(oldDoc.content ?? [], newDoc.content ?? [], ctx);
  return { doc: { ...newDoc, content }, added: ctx.added, removed: ctx.removed };
}

// ---------------------------------------------------------------- alignment

interface Sink<T> {
  same: (a: T, b: T) => void;
  del: (a: T[]) => void;
  ins: (b: T[]) => void;
  replace: (a: T[], b: T[]) => void;
}

/** Myers alignment of `a` → `b` by their keys, with prefix/suffix trimming and an edit cap. */
function align<T>(a: T[], b: T[], ak: string[], bk: string[], maxEditLength: number, out: Sink<T>) {
  let start = 0;
  while (start < a.length && start < b.length && ak[start] === bk[start]) out.same(a[start]!, b[start]!), start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && ak[endA - 1] === bk[endB - 1]) endA--, endB--;

  if (endA > start || endB > start) {
    const changes = diffArrays(ak.slice(start, endA), bk.slice(start, endB), { maxEditLength, timeout: TIMEOUT_MS });
    if (!changes) {
      // shortcut: past the edit cap the whole middle is one replace; a Web Worker diff could lift the cap.
      out.replace(a.slice(start, endA), b.slice(start, endB));
    } else {
      let i = start;
      let j = start;
      for (let c = 0; c < changes.length; c++) {
        const ch = changes[c]!;
        if (ch.removed) {
          const next = changes[c + 1];
          if (next?.added) {
            out.replace(a.slice(i, i + ch.count), b.slice(j, j + next.count));
            j += next.count;
            c++;
          } else out.del(a.slice(i, i + ch.count));
          i += ch.count;
        } else if (ch.added) {
          out.ins(b.slice(j, j + ch.count));
          j += ch.count;
        } else {
          for (let k = 0; k < ch.count; k++) out.same(a[i + k]!, b[j + k]!);
          i += ch.count;
          j += ch.count;
        }
      }
    }
  }
  for (let k = 0; endA + k < a.length; k++) out.same(a[endA + k]!, b[endB + k]!);
}

// ---------------------------------------------------------------- blocks

const blockKey = (n: JSONContent) => JSON.stringify(n);
const sameAttrs = (a: JSONContent, b: JSONContent) => JSON.stringify(a.attrs ?? {}) === JSON.stringify(b.attrs ?? {});
const withDiff = (n: JSONContent, kind: DiffKind): JSONContent => ({ ...n, attrs: { ...n.attrs, diff: kind } });

function diffBlocks(a: JSONContent[], b: JSONContent[], ctx: Ctx): JSONContent[] {
  const res: JSONContent[] = [];
  const del = (xs: JSONContent[]) => xs.forEach((x) => res.push(wholeBlock(x, 'del', ctx)));
  const ins = (xs: JSONContent[]) => xs.forEach((x) => res.push(wholeBlock(x, 'ins', ctx)));
  const type = (n: JSONContent) => n.type ?? '';
  align(a, b, a.map(blockKey), b.map(blockKey), BLOCK_MAX_EDITS, {
    same: (_, y) => res.push(y),
    del,
    ins,
    // A changed run: pair old/new blocks of the same type in order and diff inside them.
    replace: (ra, rb) =>
      align(ra, rb, ra.map(type), rb.map(type), BLOCK_MAX_EDITS, {
        same: (x, y) => res.push(...pairBlocks(x, y, ctx)),
        del,
        ins,
        replace: (xa, xb) => (del(xa), ins(xb)),
      }),
  });
  return res;
}

/** Two different blocks of the same type. */
function pairBlocks(x: JSONContent, y: JSONContent, ctx: Ctx): JSONContent[] {
  const t = y.type ?? '';
  let content: JSONContent[] | undefined;
  if (ctx.isTextblock(t)) {
    const inline = diffInline(x.content ?? [], y.content ?? []);
    if (!inline) return [wholeBlock(x, 'del', ctx), wholeBlock(y, 'ins', ctx)];
    ctx.added += inline.added;
    ctx.removed += inline.removed;
    content = inline.content;
  } else if (x.content || y.content) {
    content = diffBlocks(x.content ?? [], y.content ?? [], ctx);
  } else {
    // Atom (image, video, audio, file, math, page break…): changed means old one out, new one in.
    return [wholeBlock(x, 'del', ctx), wholeBlock(y, 'ins', ctx)];
  }
  const node: JSONContent = content.length ? { ...y, content } : { ...y };
  return [sameAttrs(x, y) ? node : withDiff(node, 'mod')];
}

/** Marks a whole subtree as inserted/deleted and counts what it holds. */
function wholeBlock(n: JSONContent, kind: 'ins' | 'del', ctx: Ctx): JSONContent {
  const count = countItems(n);
  if (kind === 'ins') ctx.added += count;
  else ctx.removed += count;
  return withDiff(n, kind);
}

function countItems(n: JSONContent): number {
  if (n.type === 'text') return n.text?.match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu)?.length ?? 0;
  if (!n.content) return n.type === 'hardBreak' ? 0 : 1;
  return n.content.reduce((s, c) => s + countItems(c), 0);
}

// ---------------------------------------------------------------- inline (word) diff

interface Token {
  key: string;
  node: JSONContent;
  word: boolean;
}

const markKey = (marks: JSONContent['marks']) => JSON.stringify((marks ?? []).filter((m) => !IGNORED_MARKS.has(m.type)));

function tokenize(content: JSONContent[]): Token[] {
  const out: Token[] = [];
  // Adjacent text nodes with equal marks are one run, however Yjs happened to split them.
  for (const c of coalesce(content)) {
    if (c.type === 'text') {
      const mk = markKey(c.marks);
      for (const tok of c.text?.match(WORD) ?? []) out.push({ key: `${tok}\u0000${mk}`, node: { ...c, text: tok }, word: !/^\s/.test(tok) });
    } else {
      const { marks, ...rest } = c;
      out.push({ key: JSON.stringify(rest) + markKey(marks), node: c, word: c.type !== 'hardBreak' });
    }
  }
  return out;
}

function annotate(t: Token, kind: 'ins' | 'del'): JSONContent {
  if (t.node.type === 'text') return { ...t.node, marks: [...(t.node.marks ?? []), { type: kind === 'ins' ? 'diffIns' : 'diffDel' }] };
  return withDiff(t.node, kind);
}

/** Word diff of two inline runs; null when they share too little to be worth interleaving. */
function diffInline(a: JSONContent[], b: JSONContent[]): { content: JSONContent[]; added: number; removed: number } | null {
  const ta = tokenize(a);
  const tb = tokenize(b);
  const res: JSONContent[] = [];
  let common = 0;
  let added = 0;
  let removed = 0;
  const del = (xs: Token[]) => xs.forEach((t) => (res.push(annotate(t, 'del')), t.word && removed++));
  const ins = (xs: Token[]) => xs.forEach((t) => (res.push(annotate(t, 'ins')), t.word && added++));
  align(ta, tb, ta.map((t) => t.key), tb.map((t) => t.key), TOKEN_MAX_EDITS, {
    same: (_, y) => (res.push(y.node), y.word && common++),
    del,
    ins,
    replace: (xa, xb) => (del(xa), ins(xb)),
  });
  const wa = ta.filter((t) => t.word).length;
  const wb = tb.filter((t) => t.word).length;
  if (wa && wb && common / Math.max(wa, wb) < MIN_SIMILARITY) return null;
  return { content: coalesce(res), added, removed };
}

/** Joins neighbouring text nodes with identical marks so the output stays small. */
function coalesce(nodes: JSONContent[]): JSONContent[] {
  const out: JSONContent[] = [];
  for (const n of nodes) {
    const last = out[out.length - 1];
    if (n.type === 'text' && last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(n.marks ?? [])) {
      out[out.length - 1] = { ...last, text: last.text! + n.text! };
    } else out.push(n);
  }
  return out;
}
