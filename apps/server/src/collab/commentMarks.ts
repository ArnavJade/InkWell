/**
 * Server-side manipulation of `comment` marks directly on the Y.XmlFragment.
 *
 * y-prosemirror (y-tiptap) stores a mark as a Y.XmlText formatting attribute:
 *   key   = mark name, or `${name}--${hashOfJSON(mark.toJSON())}` for marks that
 *           may overlap themselves (CommentMark has `excludes: ''`, so it does)
 *   value = mark.attrs
 * (see y-tiptap src/lib/utils/conversion/marksToAttributes.ts / yattr2markname.ts)
 */
import * as Y from 'yjs';
import * as sha256 from 'lib0/hash/sha256';
import * as buf from 'lib0/buffer';
import { YDOC_FIELD } from '@inkwell/shared';
import { schema } from '../lib/ydoc.ts';

const COMMENT = 'comment';

/** Same algorithm as y-tiptap's hashOfJSON. */
export function hashOfJSON(json: unknown): string {
  const digest = sha256.digest(buf.encodeAny(json));
  const n = 6;
  for (let i = n; i < digest.length; i++) digest[i % n] = digest[i % n]! ^ digest[i]!;
  return buf.toBase64(digest.slice(0, n));
}

export function commentAttrKey(threadId: string, resolved = false): { key: string; value: Record<string, unknown> } {
  const markType = schema.marks[COMMENT];
  if (!markType) throw new Error('comment mark missing from schema');
  const mark = markType.create({ threadId, resolved });
  const overlapping = !markType.excludes(markType);
  return { key: overlapping ? `${COMMENT}--${hashOfJSON(mark.toJSON())}` : COMMENT, value: mark.attrs };
}

const isCommentKey = (k: string) => k === COMMENT || /^comment--[a-zA-Z0-9+/=]{8}$/.test(k);

/** All Y.XmlText nodes under `root` in document order. */
function textNodes(root: Y.XmlFragment | Y.XmlElement, out: Y.XmlText[] = []): Y.XmlText[] {
  for (const child of root.toArray()) {
    if (child instanceof Y.XmlText) out.push(child);
    else if (child instanceof Y.XmlElement) textNodes(child, out);
  }
  return out;
}

export interface AnchorJSON {
  from: unknown;
  to: unknown;
}

/**
 * Apply a comment mark between two relative positions (JSON from
 * Y.relativePositionToJSON). Returns false when the anchor cannot be resolved
 * to a non-empty text range (e.g. content was deleted or positions point at
 * non-text nodes).
 */
export function applyCommentAnchor(doc: Y.Doc, threadId: string, anchor: AnchorJSON): boolean {
  let fromAbs: Y.AbsolutePosition | null = null;
  let toAbs: Y.AbsolutePosition | null = null;
  try {
    fromAbs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(anchor.from), doc);
    toAbs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(anchor.to), doc);
  } catch {
    return false;
  }
  if (!fromAbs || !toAbs) return false;
  if (!(fromAbs.type instanceof Y.XmlText) || !(toAbs.type instanceof Y.XmlText)) return false;
  const texts = textNodes(doc.getXmlFragment(YDOC_FIELD));
  const a = texts.indexOf(fromAbs.type);
  const b = texts.indexOf(toAbs.type);
  if (a < 0 || b < 0 || a > b || (a === b && fromAbs.index >= toAbs.index)) return false;
  const { key, value } = commentAttrKey(threadId);
  doc.transact(() => {
    for (let i = a; i <= b; i++) {
      const t = texts[i]!;
      const start = i === a ? fromAbs!.index : 0;
      const end = i === b ? toAbs!.index : t.length;
      if (end > start) t.format(start, end - start, { [key]: value });
    }
  });
  return true;
}

type Delta = { insert?: unknown; attributes?: Record<string, unknown> };

/** Visit every comment-mark run for `threadId`. */
function forEachThreadRun(doc: Y.Doc, threadId: string, fn: (t: Y.XmlText, index: number, length: number, key: string, attrs: Record<string, unknown>) => void) {
  for (const t of textNodes(doc.getXmlFragment(YDOC_FIELD))) {
    let index = 0;
    const runs: [number, number, string, Record<string, unknown>][] = [];
    for (const d of t.toDelta() as Delta[]) {
      const len = typeof d.insert === 'string' ? d.insert.length : 1;
      for (const [k, v] of Object.entries(d.attributes ?? {})) {
        if (isCommentKey(k) && v && typeof v === 'object' && (v as { threadId?: unknown }).threadId === threadId) {
          runs.push([index, len, k, v as Record<string, unknown>]);
        }
      }
      index += len;
    }
    for (const [i, l, k, v] of runs) fn(t, i, l, k, v);
  }
}

/** Remove every comment mark of a thread. Returns the number of runs touched. */
export function removeCommentMarks(doc: Y.Doc, threadId: string): number {
  let n = 0;
  doc.transact(() => {
    forEachThreadRun(doc, threadId, (t, i, l, k) => {
      t.format(i, l, { [k]: null });
      n++;
    });
  });
  return n;
}

/** Flip the `resolved` attribute of a thread's marks (re-keyed, since the key hashes the attrs). */
export function setCommentMarksResolved(doc: Y.Doc, threadId: string, resolved: boolean): number {
  const { key, value } = commentAttrKey(threadId, resolved);
  let n = 0;
  doc.transact(() => {
    forEachThreadRun(doc, threadId, (t, i, l, k) => {
      if (k === key) return;
      t.format(i, l, { [k]: null, [key]: value });
      n++;
    });
  });
  return n;
}

/** Plain text currently covered by a thread's marks. */
export function commentAnchorText(doc: Y.Doc, threadId: string): string {
  let s = '';
  forEachThreadRun(doc, threadId, (t, i, l) => {
    s += t.toString().length ? deltaText(t).slice(i, i + l) : '';
  });
  return s;
}
function deltaText(t: Y.XmlText): string {
  return (t.toDelta() as Delta[]).map((d) => (typeof d.insert === 'string' ? d.insert : ' ')).join('');
}
