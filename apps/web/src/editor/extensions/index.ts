import type { AnyExtension } from '@tiptap/core';
import type { ComponentType } from 'react';
import { ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Typography from '@tiptap/extension-typography';
import FileHandler from '@tiptap/extension-file-handler';
import { Placeholder, CharacterCount, Focus } from '@tiptap/extensions';
import type * as Y from 'yjs';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import { getSchemaExtensions, InkImage, Video, Audio, FileAttachment, PageBreak, Footnote, InlineMath, BlockMath, TableOfContents } from '@inkwell/schema';
import type { User } from '@inkwell/shared';
import { SuggestionMode, CommentFocus } from '@/collab';
import { AiExtension } from '@/ai';
import { ImageView } from '../nodeviews/ImageView';
import { AudioView, FileView, PageBreakView, VideoView } from '../nodeviews/MediaViews';
import { BlockMathView, InlineMathView } from '../nodeviews/MathViews';
import { FootnoteView } from '../nodeviews/FootnoteView';
import { TocView } from '../nodeviews/TocView';
import { UploadPlaceholders, uploadAndInsert } from '../media';
import { InkContext } from '../actions';
import { FindReplace } from './findReplace';
import { SlashCommand } from './slashCommand';
import { InkMention } from './mention';
import { InkShortcuts } from './shortcuts';
import { DocSizeLimit } from './docSizeLimit';

type Lowlight = ReturnType<typeof import('lowlight').createLowlight>;

export interface BuildOptions {
  docId: string;
  ydoc: Y.Doc;
  provider: HocuspocusProvider;
  user: User;
  lowlight: Lowlight;
}

const nv = (ext: AnyExtension, view: ComponentType<ReactNodeViewProps>) =>
  ext.extend({
    addNodeView() {
      return ReactNodeViewRenderer(view);
    },
  }) as AnyExtension;

/** NodeView-enhanced replacements for schema nodes (same names / attrs). */
function clientOverrides(o: BuildOptions): Record<string, AnyExtension> {
  return {
    image: nv(InkImage, ImageView),
    video: nv(Video, VideoView),
    audio: nv(Audio, AudioView),
    fileAttachment: nv(FileAttachment, FileView),
    pageBreak: nv(PageBreak, PageBreakView),
    footnote: nv(Footnote, FootnoteView),
    inlineMath: nv(InlineMath, InlineMathView),
    blockMath: nv(BlockMath, BlockMathView),
    tableOfContents: nv(TableOfContents, TocView),
    mention: InkMention,
    // The schema keeps the default codeBlock out when lowlightCodeBlock=true.
    codeBlock: CodeBlockLowlight.configure({ lowlight: o.lowlight, defaultLanguage: null, enableTabIndentation: true, tabSize: 2 }),
  };
}

export function buildExtensions(o: BuildOptions): AnyExtension[] {
  const overrides = clientOverrides(o);
  const schema = getSchemaExtensions({ collaboration: true, lowlightCodeBlock: true }).map((ext) => overrides[ext.name] ?? ext);
  const present = new Set(schema.map((e) => e.name));
  for (const [name, ext] of Object.entries(overrides)) if (!present.has(name)) schema.push(ext);

  const awarenessUser = { id: o.user.id, name: o.user.name, color: o.user.color, avatarUrl: o.user.avatarUrl };

  return [
    ...schema,
    InkContext.configure({ docId: o.docId }),
    Collaboration.configure({ document: o.ydoc, field: 'default' }),
    CollaborationCaret.configure({ provider: o.provider, user: awarenessUser }),
    Placeholder.configure({
      includeChildren: false,
      showOnlyCurrent: true,
      placeholder: ({ editor, node }) => {
        if (node.type.name === 'heading') return `Heading ${node.attrs.level as number}`;
        if (node.type.name === 'detailsSummary') return 'Summary';
        if (editor.isEmpty) return 'Start writing, or type “/” for blocks and “@” to mention someone';
        return node.type.name === 'paragraph' ? 'Type “/” for commands' : '';
      },
    }),
    CharacterCount,
    DocSizeLimit,
    Typography,
    Focus.configure({ className: 'has-focus', mode: 'shallowest' }),
    FileHandler.configure({
      onPaste: (editor, files, html) => {
        // When HTML accompanies the files (copy from a web page), let ProseMirror handle the HTML.
        if (html) return;
        void uploadAndInsert(editor, o.docId, files);
      },
      onDrop: (editor, files, pos) => void uploadAndInsert(editor, o.docId, files, pos),
    }),
    UploadPlaceholders,
    FindReplace,
    SlashCommand,
    InkShortcuts,
    SuggestionMode.configure({ user: { id: o.user.id, name: o.user.name, color: o.user.color } }),
    CommentFocus,
    AiExtension,
  ];
}

