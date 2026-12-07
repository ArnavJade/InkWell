import { describe, expect, it } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { deriveTitle } from './autoTitle';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*', attrs: { styleName: { default: null } } },
    bulletList: { group: 'block', content: 'paragraph+' },
    image: { group: 'block', atom: true },
    hardBreak: { group: 'inline', inline: true },
    text: { group: 'inline' },
  },
});
const p = (text: string, styleName: string | null = null) => schema.node('paragraph', { styleName }, text ? schema.text(text) : []);
const doc = (...blocks: ReturnType<typeof p>[]) => schema.node('doc', null, blocks);

describe('deriveTitle', () => {
  it('uses the first non-empty line', () => {
    expect(deriveTitle(doc(p(''), schema.node('image'), p('  Meeting   notes '), p('Agenda')))).toBe('Meeting notes');
  });
  it('prefers a Title-styled block near the top', () => {
    expect(deriveTitle(doc(p('Draft — do not share'), p('Q3 Plan', 'title')))).toBe('Q3 Plan');
  });
  it('takes the first line of a list or a paragraph with a line break', () => {
    expect(deriveTitle(doc(schema.node('bulletList', null, [p('Milk'), p('Eggs')])))).toBe('Milk');
    const broken = schema.node('paragraph', null, [schema.text('Line one'), schema.node('hardBreak'), schema.text('Line two')]);
    expect(deriveTitle(doc(broken))).toBe('Line one');
  });
  it('is empty for a blank doc and clips long lines', () => {
    expect(deriveTitle(doc(p('')))).toBe('');
    expect(deriveTitle(doc(p('x'.repeat(300))))).toHaveLength(100);
  });
});
