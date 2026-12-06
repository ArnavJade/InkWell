import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { diffDocs } from './versionDiff';

const TEXTBLOCKS = new Set(['paragraph', 'heading', 'codeBlock']);
const isTextblock = (t: string) => TEXTBLOCKS.has(t);
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
const t = (text: string, marks?: JSONContent['marks']): JSONContent => (marks ? { type: 'text', text, marks } : { type: 'text', text });
const img = (src: string): JSONContent => ({ type: 'image', attrs: { src, alt: null } });
const diff = (a: JSONContent, b: JSONContent) => diffDocs(a, b, isTextblock);

/** Compact view: text with [+ins+] / [-del-], blocks as type@diff. */
function show(n: JSONContent): string {
  if (n.type === 'text') {
    const m = n.marks?.map((x) => x.type) ?? [];
    return m.includes('diffIns') ? `[+${n.text}+]` : m.includes('diffDel') ? `[-${n.text}-]` : n.text!;
  }
  const inner = (n.content ?? []).map(show).join(n.type === 'doc' || !TEXTBLOCKS.has(n.type!) ? ' | ' : '');
  const tag = n.attrs?.diff ? `${n.type}@${n.attrs.diff}` : n.type;
  return n.content ? `${tag}(${inner})` : tag!;
}

describe('diffDocs', () => {
  it('leaves identical documents untouched', () => {
    const d = doc(p(t('Hello world')), img('/a.png'));
    const r = diff(d, d);
    expect(r).toMatchObject({ added: 0, removed: 0 });
    expect(r.doc).toEqual(d);
  });

  it('marks changed words inside a paragraph', () => {
    const r = diff(doc(p(t('The quick brown fox jumps'))), doc(p(t('The quick red fox jumps high'))));
    expect(show(r.doc)).toBe('doc(paragraph(The quick [-brown-][+red+] fox jumps[+ high+]))');
    expect(r).toMatchObject({ added: 2, removed: 1 });
  });

  it('shows inserted and deleted blocks, keeping unchanged ones', () => {
    const r = diff(doc(p(t('one')), p(t('two')), p(t('three'))), doc(p(t('one')), p(t('three')), p(t('four'))));
    expect(show(r.doc)).toBe('doc(paragraph(one) | paragraph@del(two) | paragraph(three) | paragraph@ins(four))');
  });

  it('keeps media visible: unchanged, replaced (old + new) and added', () => {
    const r = diff(doc(img('/a.png'), img('/b.png')), doc(img('/a.png'), img('/c.png'), { type: 'video', attrs: { src: '/v.mp4' } }));
    expect(show(r.doc)).toBe('doc(image | image@del | image@ins | video@ins)');
    expect(r.doc.content![1]!.attrs!.src).toBe('/b.png');
    expect(r.doc.content![2]!.attrs!.src).toBe('/c.png');
    expect(r).toMatchObject({ added: 2, removed: 1 });
  });

  it('treats inline atoms (math, mentions) as single tokens', () => {
    const math = (latex: string): JSONContent => ({ type: 'inlineMath', attrs: { latex } });
    const r = diff(doc(p(t('Area is '), math('x^2'), t(' here'))), doc(p(t('Area is '), math('\\pi r^2'), t(' here'))));
    const inline = r.doc.content![0]!.content!;
    expect(inline.map((n) => n.attrs?.diff ?? n.text)).toEqual(['Area is ', 'del', 'ins', ' here']);
  });

  it('recurses into lists and tables', () => {
    const li = (s: string): JSONContent => ({ type: 'listItem', content: [p(t(s))] });
    const r = diff(doc({ type: 'bulletList', content: [li('apples'), li('pears')] }), doc({ type: 'bulletList', content: [li('apples'), li('ripe pears'), li('plums')] }));
    expect(show(r.doc)).toBe('doc(bulletList(listItem(paragraph(apples)) | listItem(paragraph([+ripe +]pears)) | listItem@ins(paragraph(plums))))');
  });

  it('rewritten paragraphs become delete + insert instead of word soup', () => {
    const r = diff(doc(p(t('Completely different words'))), doc(p(t('Nothing in common at all'))));
    expect(show(r.doc)).toBe('doc(paragraph@del(Completely different words) | paragraph@ins(Nothing in common at all))');
  });

  it('flags attribute-only changes and ignores comment marks', () => {
    const h = (level: number): JSONContent => ({ type: 'heading', attrs: { level }, content: [t('Title')] });
    expect(show(diff(doc(h(1)), doc(h(2))).doc)).toBe('doc(heading@mod(Title))');
    const commented = doc(p(t('Hello ', []), t('world', [{ type: 'comment', attrs: { threadId: 'x' } }])));
    expect(diff(doc(p(t('Hello world'))), commented)).toMatchObject({ added: 0, removed: 0 });
  });

  it('shows formatting changes as replaced words', () => {
    const r = diff(doc(p(t('make it bold'))), doc(p(t('make it '), t('bold', [{ type: 'bold' }]))));
    expect(show(r.doc)).toBe('doc(paragraph(make it [-bold-][+bold+]))');
  });

  it('stays fast and bounded on a large document with scattered edits', () => {
    const N = 20_000;
    const a = doc(...Array.from({ length: N }, (_, i) => p(t(`Paragraph ${i} has some words in it.`))));
    const b = doc(...a.content!.map((n, i) => (i % 1000 === 0 ? p(t(`Paragraph ${i} has more words in it.`)) : n)));
    const start = performance.now();
    const r = diff(a, b);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(r).toMatchObject({ added: 20, removed: 20 });
    expect(r.doc.content).toHaveLength(N);
  });
});
