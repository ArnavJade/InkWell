import { Extension, type Editor, type Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import {
  AudioLines,
  Code,
  FileUp,
  Film,
  Heading1,
  Heading2,
  Heading3,
  Image as ImageIcon,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Sigma,
  Sparkles,
  Split,
  Table,
  FileVideoCamera,
  Pilcrow,
  ChevronRight,
  Superscript,
  Calendar,
  Heading,
  ListTree,
  Omega,
  type LucideIcon,
} from 'lucide-react';
import {
  insertDate,
  insertDetails,
  insertEquation,
  insertFootnote,
  insertMediaFromPicker,
  insertPageBreak,
  insertTable,
  insertTableOfContents,
  applyBlockStyle,
} from '../actions';
import { editorUi } from '../store';
import { makeSuggestionList } from './SuggestionList';
import { createSuggestionRenderer } from './suggestionRenderer';

export interface SlashItem {
  id: string;
  title: string;
  description: string;
  group: string;
  keywords: string;
  icon: LucideIcon;
  run: (editor: Editor) => void;
}

const hasOpenAi = (e: Editor) => typeof (e.commands as unknown as { openAi?: () => boolean }).openAi === 'function';

export const SLASH_ITEMS: SlashItem[] = [
  { id: 'ai', group: 'AI', title: 'Ask AI…', description: 'Write, edit or brainstorm with AI', keywords: 'ai assistant gpt write generate', icon: Sparkles, run: (e) => (hasOpenAi(e) ? (e.commands as unknown as { openAi: () => boolean }).openAi() : undefined) },
  { id: 'p', group: 'Basic', title: 'Text', description: 'Plain paragraph', keywords: 'paragraph normal body', icon: Pilcrow, run: (e) => e.chain().focus().setParagraph().run() },
  { id: 'title', group: 'Basic', title: 'Title', description: 'Document title style', keywords: 'title name heading big', icon: Heading, run: (e) => applyBlockStyle(e, 'title') },
  { id: 'subtitle', group: 'Basic', title: 'Subtitle', description: 'Document subtitle style', keywords: 'subtitle subheading tagline', icon: Heading, run: (e) => applyBlockStyle(e, 'subtitle') },
  { id: 'h1', group: 'Basic', title: 'Heading 1', description: 'Large section heading', keywords: 'h1 title big', icon: Heading1, run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { id: 'h2', group: 'Basic', title: 'Heading 2', description: 'Medium section heading', keywords: 'h2 subtitle', icon: Heading2, run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { id: 'h3', group: 'Basic', title: 'Heading 3', description: 'Small section heading', keywords: 'h3', icon: Heading3, run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { id: 'ul', group: 'Basic', title: 'Bulleted list', description: 'Simple bullet list', keywords: 'unordered bullet ul', icon: List, run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: 'ol', group: 'Basic', title: 'Numbered list', description: 'List with numbering', keywords: 'ordered number ol', icon: ListOrdered, run: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: 'todo', group: 'Basic', title: 'Checklist', description: 'Track tasks with checkboxes', keywords: 'todo task check', icon: ListChecks, run: (e) => e.chain().focus().toggleTaskList().run() },
  { id: 'quote', group: 'Basic', title: 'Quote', description: 'Capture a quotation', keywords: 'blockquote citation callout', icon: Quote, run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: 'code', group: 'Basic', title: 'Code block', description: 'Syntax-highlighted code', keywords: 'pre snippet program', icon: Code, run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { id: 'details', group: 'Basic', title: 'Collapsible section', description: 'Toggle to show or hide content', keywords: 'details toggle accordion collapse', icon: ChevronRight, run: insertDetails },
  { id: 'table', group: 'Insert', title: 'Table', description: '3 × 3 table with header row', keywords: 'grid rows columns', icon: Table, run: (e) => insertTable(e) },
  { id: 'image', group: 'Media', title: 'Image', description: 'Upload an image', keywords: 'picture photo png jpg', icon: ImageIcon, run: (e) => void insertMediaFromPicker(e, 'image/*') },
  { id: 'video', group: 'Media', title: 'Video', description: 'Upload a video file', keywords: 'movie mp4 clip', icon: Film, run: (e) => void insertMediaFromPicker(e, 'video/*') },
  { id: 'audio', group: 'Media', title: 'Audio', description: 'Upload an audio file', keywords: 'sound music mp3 podcast', icon: AudioLines, run: (e) => void insertMediaFromPicker(e, 'audio/*') },
  { id: 'file', group: 'Media', title: 'File', description: 'Attach a PDF', keywords: 'pdf attachment document', icon: FileUp, run: (e) => void insertMediaFromPicker(e, 'application/pdf') },
  { id: 'youtube', group: 'Media', title: 'YouTube', description: 'Embed a YouTube video', keywords: 'embed video youtube', icon: FileVideoCamera, run: () => editorUi().openDialog('youtube') },
  { id: 'math', group: 'Insert', title: 'Equation', description: 'Block LaTeX equation', keywords: 'math latex formula katex', icon: Sigma, run: (e) => insertEquation(e, true) },
  { id: 'imath', group: 'Insert', title: 'Inline equation', description: 'LaTeX inside the line', keywords: 'math latex inline formula', icon: Sigma, run: (e) => insertEquation(e, false) },
  { id: 'hr', group: 'Insert', title: 'Divider', description: 'Horizontal line', keywords: 'hr horizontal rule line separator', icon: Minus, run: (e) => e.chain().focus().setHorizontalRule().run() },
  { id: 'pb', group: 'Insert', title: 'Page break', description: 'Start a new page', keywords: 'page break new page', icon: Split, run: insertPageBreak },
  { id: 'fn', group: 'Insert', title: 'Footnote', description: 'Numbered note at the bottom', keywords: 'footnote reference note', icon: Superscript, run: insertFootnote },
  { id: 'toc', group: 'Insert', title: 'Table of contents', description: 'Linked list of headings', keywords: 'toc contents outline index headings', icon: ListTree, run: (e) => insertTableOfContents(e) },
  { id: 'chars', group: 'Insert', title: 'Special characters', description: 'Symbols, arrows, math, accents', keywords: 'symbol character unicode omega arrow emoji', icon: Omega, run: () => editorUi().openDialog('specialChars') },
  { id: 'date', group: 'Insert', title: 'Date', description: "Insert today's date", keywords: 'today time date', icon: Calendar, run: insertDate },
];

function filterItems(query: string, editor: Editor): SlashItem[] {
  const q = query.toLowerCase().trim();
  const base = SLASH_ITEMS.filter((i) => i.id !== 'ai' || hasOpenAi(editor));
  if (!q) return base;
  const scored = base
    .map((i) => {
      const t = i.title.toLowerCase();
      const score = t.startsWith(q) ? 0 : t.includes(q) ? 1 : i.keywords.includes(q) ? 2 : -1;
      return { i, score };
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => a.score - b.score);
  return scored.map((x) => x.i);
}

const SlashList = makeSuggestionList<SlashItem>({
  label: 'Insert block',
  getKey: (i) => i.id,
  getGroup: (i) => i.group,
  empty: () => 'No matching blocks',
  renderItem: (i) => {
    const Icon = i.icon;
    return (
      <>
        <span className="ink-suggest__icon" aria-hidden>
          <Icon />
        </span>
        <span className="ink-suggest__text">
          <span className="ink-suggest__title">{i.title}</span>
          <span className="ink-suggest__desc">{i.description}</span>
        </span>
      </>
    );
  },
});

export const slashPluginKey = new PluginKey('inkSlash');

export const SlashCommand = Extension.create({
  name: 'slashCommand',
  addProseMirrorPlugins() {
    return [
      Suggestion<SlashItem, SlashItem>({
        editor: this.editor,
        pluginKey: slashPluginKey,
        char: '/',
        startOfLine: true,
        allowSpaces: false,
        decorationClass: 'slash-query',
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          // only in an otherwise-empty top-level-ish paragraph, not inside code
          return $from.parent.type.name === 'paragraph' && $from.parent.textContent.startsWith('/') && !this.editor.isActive('codeBlock');
        },
        items: ({ query, editor }) => filterItems(query, editor),
        command: ({ editor, range, props }: { editor: Editor; range: Range; props: SlashItem }) => {
          editor.chain().focus().deleteRange(range).run();
          props.run(editor);
        },
        render: createSuggestionRenderer(SlashList, 'ink-suggest-host'),
      }),
    ];
  },
});
