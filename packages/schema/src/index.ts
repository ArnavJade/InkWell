/**
 * The canonical document schema, shared by the web editor and the server
 * (HTML <-> ProseMirror <-> Yjs conversion for templates, import, export, AI).
 *
 * RULE: Every node/mark that can appear in a document MUST be declared here,
 * otherwise the server will silently drop it during import/export or
 * version restore. Client-only behaviour (NodeViews, input rules, plugins
 * that need the DOM) is added in apps/web by `.extend()`-ing these.
 */
import { Extension, Mark, Node, mergeAttributes, type AnyExtension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle, Color, FontFamily, FontSize, LineHeight, BackgroundColor } from '@tiptap/extension-text-style';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import Image from '@tiptap/extension-image';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import Youtube from '@tiptap/extension-youtube';
import { Details, DetailsSummary, DetailsContent } from '@tiptap/extension-details';

// ---------------------------------------------------------------- media nodes
const mediaAttrs = {
  src: { default: null as string | null },
  title: { default: null as string | null },
  width: { default: null as string | null, parseHTML: (el: HTMLElement) => el.getAttribute('width') || el.style.width || null },
  align: { default: 'center', parseHTML: (el: HTMLElement) => el.getAttribute('data-align') || 'center', renderHTML: (a: any) => ({ 'data-align': a.align }) },
  caption: { default: '', parseHTML: (el: HTMLElement) => el.getAttribute('data-caption') || '', renderHTML: (a: any) => (a.caption ? { 'data-caption': a.caption } : {}) },
};

/** Image with width / alignment / caption attributes (NodeView added on client). */
export const InkImage = Image.extend({
  addAttributes() {
    return { ...this.parent?.(), ...mediaAttrs, alt: { default: null } };
  },
}).configure({ inline: false, allowBase64: false });

export const Video = Node.create({
  name: 'video',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { ...mediaAttrs, poster: { default: null } };
  },
  parseHTML() {
    return [{ tag: 'video[src]' }, { tag: 'video', getAttrs: (el) => ({ src: (el as HTMLElement).querySelector('source')?.getAttribute('src') ?? null }) }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['video', mergeAttributes({ controls: 'true', preload: 'metadata' }, HTMLAttributes)];
  },
});

export const Audio = Node.create({
  name: 'audio',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: null }, title: { default: null }, caption: mediaAttrs.caption };
  },
  parseHTML() {
    return [{ tag: 'audio[src]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['audio', mergeAttributes({ controls: 'true', preload: 'metadata' }, HTMLAttributes)];
  },
});

/** Generic file attachment (PDFs etc.) rendered as a chip. */
export const FileAttachment = Node.create({
  name: 'fileAttachment',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: null }, name: { default: 'file' }, size: { default: 0 }, mime: { default: '' } };
  },
  parseHTML() {
    return [{ tag: 'a[data-type="file-attachment"]', getAttrs: (el) => ({
      src: (el as HTMLElement).getAttribute('href'),
      name: (el as HTMLElement).getAttribute('data-name') ?? (el as HTMLElement).textContent,
      size: Number((el as HTMLElement).getAttribute('data-size') ?? 0),
      mime: (el as HTMLElement).getAttribute('data-mime') ?? '',
    }) }];
  },
  renderHTML({ node }) {
    return ['a', { 'data-type': 'file-attachment', href: node.attrs.src, 'data-name': node.attrs.name, 'data-size': String(node.attrs.size), 'data-mime': node.attrs.mime, target: '_blank', rel: 'noopener' }, node.attrs.name];
  },
});

// ---------------------------------------------------------------- layout nodes
export const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  parseHTML() {
    return [{ tag: 'div[data-type="page-break"]' }, { tag: 'hr[data-type="page-break"]' }];
  },
  renderHTML() {
    return ['div', { 'data-type': 'page-break', class: 'page-break', style: 'page-break-after: always' }];
  },
});

/** Inline footnote reference; content stored in attribute for simplicity. */
export const Footnote = Node.create({
  name: 'footnote',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return { content: { default: '' }, id: { default: null } };
  },
  parseHTML() {
    return [{ tag: 'sup[data-type="footnote"]', getAttrs: (el) => ({ content: (el as HTMLElement).getAttribute('data-content') ?? '', id: (el as HTMLElement).getAttribute('data-id') }) }];
  },
  renderHTML({ node }) {
    return ['sup', { 'data-type': 'footnote', 'data-content': node.attrs.content, 'data-id': node.attrs.id, class: 'footnote-ref' }, '*'];
  },
});

/** Inline / block math stored as LaTeX; rendered with KaTeX by client NodeViews. */
export const InlineMath = Node.create({
  name: 'inlineMath',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return { latex: { default: '' } };
  },
  parseHTML() {
    return [{ tag: 'span[data-type="inline-math"]', getAttrs: (el) => ({ latex: (el as HTMLElement).getAttribute('data-latex') ?? '' }) }];
  },
  renderHTML({ node }) {
    return ['span', { 'data-type': 'inline-math', 'data-latex': node.attrs.latex }, node.attrs.latex];
  },
});
export const BlockMath = Node.create({
  name: 'blockMath',
  group: 'block',
  atom: true,
  addAttributes() {
    return { latex: { default: '' } };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="block-math"]', getAttrs: (el) => ({ latex: (el as HTMLElement).getAttribute('data-latex') ?? '' }) }];
  },
  renderHTML({ node }) {
    return ['div', { 'data-type': 'block-math', 'data-latex': node.attrs.latex }, node.attrs.latex];
  },
});

/**
 * @mention of a user. Attribute/HTML shape matches @tiptap/extension-mention
 * (`span[data-type="mention"][data-id][data-label]`), so the web client can
 * replace this entry by name with the interactive Mention extension.
 */
export const MentionNode = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return {
      id: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute('data-id'), renderHTML: (a: any) => (a.id ? { 'data-id': a.id } : {}) },
      label: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute('data-label'), renderHTML: (a: any) => (a.label ? { 'data-label': a.label } : {}) },
      mentionSuggestionChar: { default: '@', parseHTML: (el: HTMLElement) => el.getAttribute('data-mention-suggestion-char') ?? '@', renderHTML: (a: any) => ({ 'data-mention-suggestion-char': a.mentionSuggestionChar }) },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-type="mention"]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-type': 'mention', class: 'mention' }, HTMLAttributes), `@${node.attrs.label ?? node.attrs.id ?? ''}`];
  },
  renderText({ node }) {
    return `@${node.attrs.label ?? node.attrs.id ?? ''}`;
  },
});

// ---------------------------------------------------------------- collaboration marks
/** Comment anchor. `threadId` refers to comment_threads.id on the server. */
export const CommentMark = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',
  addAttributes() {
    return { threadId: { default: null }, resolved: { default: false } };
  },
  parseHTML() {
    return [{ tag: 'span[data-comment-id]', getAttrs: (el) => ({ threadId: (el as HTMLElement).getAttribute('data-comment-id'), resolved: (el as HTMLElement).getAttribute('data-resolved') === 'true' }) }];
  },
  renderHTML({ mark }) {
    return ['span', { 'data-comment-id': mark.attrs.threadId, 'data-resolved': String(!!mark.attrs.resolved), class: mark.attrs.resolved ? 'comment-anchor resolved' : 'comment-anchor' }, 0];
  },
});

const suggestionAttrs = {
  id: { default: null as string | null },
  authorId: { default: null as string | null },
  authorName: { default: null as string | null },
  color: { default: null as string | null },
  createdAt: { default: null as string | null },
  /** true when produced by the AI assistant */
  ai: { default: false },
};
/** Suggested insertion (track changes). */
export const SuggestionInsert = Mark.create({
  name: 'suggestionInsert',
  inclusive: false,
  excludes: 'suggestionDelete',
  addAttributes() {
    return suggestionAttrs;
  },
  parseHTML() {
    return [{ tag: 'ins[data-suggestion]', getAttrs: (el) => readSuggestionAttrs(el as HTMLElement) }];
  },
  renderHTML({ mark }) {
    return ['ins', suggestionDom(mark.attrs), 0];
  },
});
/** Suggested deletion (text stays visible, struck through, until accepted). */
export const SuggestionDelete = Mark.create({
  name: 'suggestionDelete',
  inclusive: false,
  excludes: 'suggestionInsert',
  addAttributes() {
    return suggestionAttrs;
  },
  parseHTML() {
    return [{ tag: 'del[data-suggestion]', getAttrs: (el) => readSuggestionAttrs(el as HTMLElement) }];
  },
  renderHTML({ mark }) {
    return ['del', suggestionDom(mark.attrs), 0];
  },
});
function readSuggestionAttrs(el: HTMLElement) {
  return {
    id: el.getAttribute('data-suggestion'),
    authorId: el.getAttribute('data-author-id'),
    authorName: el.getAttribute('data-author-name'),
    color: el.getAttribute('data-color'),
    createdAt: el.getAttribute('data-created-at'),
    ai: el.getAttribute('data-ai') === 'true',
  };
}
function suggestionDom(a: Record<string, any>) {
  return {
    'data-suggestion': a.id,
    'data-author-id': a.authorId,
    'data-author-name': a.authorName,
    'data-color': a.color,
    'data-created-at': a.createdAt,
    'data-ai': String(!!a.ai),
    class: a.ai ? 'suggestion ai' : 'suggestion',
    style: a.color ? `--suggestion-color:${a.color}` : undefined,
  };
}

/** Paragraph/heading indentation (Tab / Shift-Tab outside lists). */
export const Indent = Extension.create({
  name: 'indent',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (el) => Number(el.getAttribute('data-indent') ?? 0),
            renderHTML: (a) => (a.indent ? { 'data-indent': a.indent, style: `margin-left:${a.indent * 2}em` } : {}),
          },
        },
      },
    ];
  },
});

/**
 * Paragraph styles beyond Normal/Heading (Docs/Word "Title" and "Subtitle").
 * Not kept on split: Enter after a Title gives a Normal paragraph, like Docs.
 */
export type ParagraphStyleName = 'title' | 'subtitle';
const STYLE_CLASSES: Record<string, ParagraphStyleName> = {
  'ink-title': 'title', 'doc-title': 'title', Title: 'title',
  'ink-subtitle': 'subtitle', 'doc-subtitle': 'subtitle', Subtitle: 'subtitle',
};
export const ParagraphStyle = Extension.create({
  name: 'paragraphStyle',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph'],
        attributes: {
          styleName: {
            default: null as ParagraphStyleName | null,
            keepOnSplit: false,
            parseHTML: (el) => {
              const v = el.getAttribute('data-style');
              if (v === 'title' || v === 'subtitle') return v;
              for (const c of Array.from(el.classList)) if (STYLE_CLASSES[c]) return STYLE_CLASSES[c];
              return null;
            },
            renderHTML: (a) => (a.styleName === 'title' || a.styleName === 'subtitle' ? { 'data-style': a.styleName, class: `ink-${a.styleName}` } : {}),
          },
        },
      },
    ];
  },
});

/**
 * Table of contents block. Stores only options; the entries are derived from
 * the document's headings at render time (editor NodeView, exporters), so it
 * never goes stale and is collaboration-safe.
 */
export const TableOfContents = Node.create({
  name: 'tableOfContents',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      style: {
        default: 'links' as 'links' | 'plain',
        parseHTML: (el: HTMLElement) => (el.getAttribute('data-style') === 'plain' ? 'plain' : 'links'),
        renderHTML: (a: any) => ({ 'data-style': a.style === 'plain' ? 'plain' : 'links' }),
      },
      maxLevel: {
        default: 3,
        parseHTML: (el: HTMLElement) => Math.min(6, Math.max(1, Number(el.getAttribute('data-max-level')) || 3)),
        renderHTML: (a: any) => ({ 'data-max-level': String(a.maxLevel ?? 3) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'nav[data-type="table-of-contents"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['nav', mergeAttributes({ 'data-type': 'table-of-contents', class: 'toc' }, HTMLAttributes)];
  },
});

// ---------------------------------------------------------------- the list
export interface SchemaOptions {
  /** collaboration replaces the built-in history */
  collaboration?: boolean;
  /** omit StarterKit's codeBlock because the caller supplies a compatible one */
  lowlightCodeBlock?: boolean;
}

/**
 * Headless-safe extension list. The client appends Collaboration,
 * CollaborationCaret, Placeholder, CharacterCount, slash menu, etc., and may
 * replace entries by name (e.g. InkImage with a NodeView version).
 */
export function getSchemaExtensions(opts: SchemaOptions = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      undoRedo: opts.collaboration ? false : undefined,
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      // client replaces `codeBlock` with CodeBlockLowlight (same node name)
      codeBlock: opts.lowlightCodeBlock ? false : undefined,
    }),
    TextStyle,
    Color,
    BackgroundColor,
    FontFamily,
    FontSize,
    LineHeight,
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Subscript,
    Superscript,
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: true }),
    TableRow,
    TableHeader,
    TableCell,
    InkImage,
    Video,
    Audio,
    FileAttachment,
    Youtube.configure({ nocookie: true, width: 640, height: 360 }),
    Details,
    DetailsSummary,
    DetailsContent,
    PageBreak,
    Footnote,
    InlineMath,
    BlockMath,
    MentionNode,
    CommentMark,
    SuggestionInsert,
    SuggestionDelete,
    Indent,
    ParagraphStyle,
    TableOfContents,
  ];
}

export const SCHEMA_NODE_NAMES = ['video', 'audio', 'fileAttachment', 'pageBreak', 'footnote', 'inlineMath', 'blockMath', 'tableOfContents'] as const;
