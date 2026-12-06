/**
 * Renders version snapshots (and diffs from ./versionDiff) to HTML through the
 * shared schema — never from server HTML. Adds, for the preview only:
 *   - `diffIns` / `diffDel` marks → <ins|del class="ink-diff-…">
 *   - a `diff` attribute on every node type → `data-diff="ins|del|mod"`, set by
 *     wrapping each node's serializer, so it works for nodes whose renderHTML
 *     ignores HTMLAttributes (file attachments, math, page breaks…).
 */
import { Extension, Mark, getSchema, type JSONContent } from '@tiptap/core';
import { DOMSerializer, Node as PMNode, type DOMOutputSpec, type Schema } from '@tiptap/pm/model';
import { getSchemaExtensions } from '@inkwell/schema';

const DiffIns = Mark.create({ name: 'diffIns', excludes: '', renderHTML: () => ['ins', { class: 'ink-diff-ins' }, 0] });
const DiffDel = Mark.create({ name: 'diffDel', excludes: '', renderHTML: () => ['del', { class: 'ink-diff-del' }, 0] });

let cached: { schema: Schema; serializer: DOMSerializer } | null = null;

function setup() {
  if (cached) return cached;
  const base = getSchemaExtensions();
  const types = Object.keys(getSchema(base).nodes).filter((n) => n !== 'text' && n !== 'doc');
  const DiffAttr = Extension.create({
    name: 'diffAttr',
    addGlobalAttributes: () => [{ types, attributes: { diff: { default: null, rendered: false } } }],
  });
  const schema = getSchema([...base, DiffIns, DiffDel, DiffAttr]);
  const plain = DOMSerializer.fromSchema(schema);
  const nodes = Object.fromEntries(
    Object.entries(plain.nodes).map(([name, toDOM]) => [
      name,
      (node: PMNode) => (node.attrs.diff ? tagSpec(toDOM(node), node.attrs.diff as string) : toDOM(node)),
    ]),
  );
  cached = { schema, serializer: new DOMSerializer(nodes, plain.marks) };
  return cached;
}

/** Adds data-diff to a node's outermost element, whatever form its DOM spec takes. */
function tagSpec(spec: DOMOutputSpec, kind: string): DOMOutputSpec {
  if (Array.isArray(spec)) {
    const [tag, second, ...rest] = spec as unknown[];
    const hasAttrs = second != null && typeof second === 'object' && !Array.isArray(second) && !('nodeType' in second);
    return (hasAttrs ? [tag, { ...second, 'data-diff': kind }, ...rest] : [tag, { 'data-diff': kind }, ...spec.slice(1)]) as unknown as DOMOutputSpec;
  }
  const el = typeof spec === 'object' && 'dom' in spec ? spec.dom : spec;
  if (el instanceof Element) el.setAttribute('data-diff', kind);
  return spec;
}

export const isTextblock = (type: string) => !!setup().schema.nodes[type]?.isTextblock;

export function renderVersion(json: JSONContent): { html: string } | { error: string } {
  try {
    const { schema, serializer } = setup();
    const host = document.createElement('div');
    host.appendChild(serializer.serializeFragment(PMNode.fromJSON(schema, json).content, { document }));
    return { html: host.innerHTML };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Unknown error' };
  }
}
