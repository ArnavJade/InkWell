/**
 * Server-side conversions between HTML, ProseMirror JSON and Yjs documents,
 * using the shared @inkwell/schema so the server understands every node.
 */
import * as Y from 'yjs';
import { getSchema } from '@tiptap/core';
import { generateHTML, generateJSON } from '@tiptap/html';
import { prosemirrorJSONToYDoc, prosemirrorJSONToYXmlFragment, yDocToProsemirrorJSON } from '@tiptap/y-tiptap';
import { getSchemaExtensions } from '@inkwell/schema';
import { YDOC_FIELD } from '@inkwell/shared';

export const extensions = getSchemaExtensions({ collaboration: true });
export const schema = getSchema(extensions);

export type PMJson = { type: 'doc'; content?: any[] };

export function htmlToJSON(html: string): PMJson {
  return generateJSON(html || '<p></p>', extensions) as PMJson;
}
export function jsonToHTML(json: PMJson): string {
  return generateHTML(json as any, extensions);
}

/** Create a full Yjs update from HTML (templates, imports). */
export function htmlToYUpdate(html: string): Uint8Array {
  const ydoc = prosemirrorJSONToYDoc(schema, htmlToJSON(html), YDOC_FIELD);
  return Y.encodeStateAsUpdate(ydoc);
}

export function ydocFromState(state: Uint8Array | null | undefined): Y.Doc {
  const d = new Y.Doc();
  if (state && state.length) Y.applyUpdate(d, state);
  return d;
}

export function ydocToJSON(doc: Y.Doc): PMJson {
  return yDocToProsemirrorJSON(doc, YDOC_FIELD) as PMJson;
}
export function stateToJSON(state: Uint8Array | null | undefined): PMJson {
  return ydocToJSON(ydocFromState(state));
}
export function stateToHTML(state: Uint8Array | null | undefined): string {
  return jsonToHTML(stateToJSON(state));
}

/** Plain text of a PM JSON tree (blocks separated by newlines). */
export function jsonToText(node: any): string {
  if (!node) return '';
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const inner = (node.content ?? []).map(jsonToText).join(node.type === 'doc' || isContainer(node.type) ? '\n' : '');
  return inner;
}
const isContainer = (t: string) =>
  ['bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'blockquote', 'table', 'tableRow', 'tableCell', 'tableHeader', 'details', 'detailsContent'].includes(t);

export function textPreview(doc: Y.Doc, max = 280): string {
  return jsonToText(ydocToJSON(doc)).replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * Replace the document content in-place (as a normal CRDT edit) — used by
 * version restore so collaborators receive it as an update and nothing is lost
 * from history.
 */
export function replaceContent(doc: Y.Doc, json: PMJson, origin: unknown = 'server') {
  const frag = doc.getXmlFragment(YDOC_FIELD);
  doc.transact(() => {
    frag.delete(0, frag.length);
    prosemirrorJSONToYXmlFragment(schema, json, frag);
  }, origin);
}
