import { forwardRef, memo, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/components/ui/cn';
import type { Editor } from '@tiptap/react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  AudioLines,
  Calendar,
  ChevronRight,
  ClipboardPaste,
  Code,
  Copy,
  Download,
  FileUp,
  Film,
  FolderOpen,
  Clock,
  Image as ImageIcon,
  Keyboard,
  Link,
  ListChecks,
  MessageSquarePlus,
  Minus,
  PencilLine,
  FilePlus,
  Printer,
  Redo2,
  Scissors,
  Search,
  Settings2,
  Sigma,
  Sparkles,
  Split,
  Superscript,
  ListTree,
  Omega,
  Table,
  TextCursorInput,
  Trash,
  Undo2,
  Upload,
  FileVideoCamera,
  Type,
  Pilcrow,
  AlignStartHorizontal,
  ArrowDownUp,
  List,
  RemoveFormatting,
  Grid3x3,
  Globe,
  FileText,
  Hash,
} from 'lucide-react';
import type { DocMeta } from '@inkwell/shared';
import { api } from '@/lib/api';
import { toast } from '@/components/ui/toast';
import {
  applyBlockStyle,
  insertDate,
  insertDetails,
  insertEquation,
  insertFootnote,
  insertTableOfContents,
  insertMediaFromPicker,
  insertPageBreak,
  insertTable,
  LINE_HEIGHTS,
  printDocument,
} from './actions';
import { editorUi, useEditorUi } from './store';
import { EXPORT_OPTIONS, exportDocument } from './download';
import { setLineHeight } from './Toolbar';
import { EdCheck, EdItem, EdMenu, EdSep, EdSub } from './ui/primitives';
import { TablePicker } from './ui/TablePicker';
import { DropdownMenuPrimitive as M } from '@/components/ui';

export interface MenuBarProps {
  editor: Editor;
  doc: DocMeta;
  canEdit: boolean;
  canComment: boolean;
  isOwner: boolean;
  pageless: boolean;
  onTogglePageless: () => void;
  onRename: () => void;
  onTrash: () => void;
  aiEnabled: boolean;
  /** M2: caller may change sharing (doc.canShare). Falls back to isOwner when omitted. */
  canShare?: boolean;
}

/** Radix `asChild` trigger: must forward the ref and spread injected props/handlers. */
const MenuTrigger = forwardRef<HTMLButtonElement, { children: string } & ButtonHTMLAttributes<HTMLButtonElement>>(function MenuTrigger(
  { children, className, ...rest },
  ref,
) {
  return (
    <button ref={ref} type="button" className={cn('ink-menubar__trigger', className)} {...rest}>
      {children}
    </button>
  );
});

/** File → Download formats (PDF first, like Docs). */
const EXPORTS = EXPORT_OPTIONS;

async function clipboardAction(editor: Editor, kind: 'cut' | 'copy' | 'paste') {
  editor.commands.focus();
  if (kind === 'paste') {
    try {
      const text = await navigator.clipboard.readText();
      editor.chain().focus().insertContent(text).run();
    } catch {
      toast.info('Use Ctrl+V to paste — your browser blocks clipboard access from menus.');
    }
    return;
  }
  // execCommand still works for cut/copy within a user gesture.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  if (!document.execCommand(kind)) toast.info(`Use Ctrl+${kind === 'cut' ? 'X' : 'C'} to ${kind}.`);
}

export const MenuBar = memo(function MenuBar({
  editor,
  doc,
  canEdit,
  canComment,
  isOwner,
  pageless,
  onTogglePageless,
  onRename,
  onTrash,
  aiEnabled,
  canShare,
}: MenuBarProps) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const mode = useEditorUi((s) => s.mode);
  const setMode = useEditorUi((s) => s.setMode);
  const outlineOpen = useEditorUi((s) => s.outlineOpen);
  const showWordCount = useEditorUi((s) => s.showWordCount);
  const fullscreen = useEditorUi((s) => s.fullscreen);
  const zoom = useEditorUi((s) => s.zoom);
  const restricted = useEditorUi((s) => s.restricted);
  const editable = canEdit && mode !== 'viewing';
  const shareAllowed = canShare ?? isOwner;
  const ai = editor.commands as unknown as { openAi?: () => boolean };

  const newDoc = async () => {
    try {
      const d = await api.post<DocMeta>('/api/docs', {});
      void qc.invalidateQueries({ queryKey: ['docs'] });
      window.open(`/d/${d.id}`, '_blank', 'noopener');
    } catch (e) {
      toast.error(`Couldn't create document: ${(e as Error).message}`);
    }
  };
  const makeCopy = async () => {
    try {
      const d = await api.post<DocMeta>(`/api/docs/${doc.id}/duplicate`);
      void qc.invalidateQueries({ queryKey: ['docs'] });
      toast.success(`Created “${d.title}”`, { label: 'Open', onClick: () => navigate(`/d/${d.id}`) });
    } catch (e) {
      toast.error(`Couldn't copy: ${(e as Error).message}`);
    }
  };

  return (
    <nav className="ink-menubar no-print" aria-label="Document menu">
      {/* File */}
      <EdMenu trigger={<MenuTrigger>File</MenuTrigger>} className="min-w-[260px]">
        <EdItem icon={<FilePlus />} onSelect={newDoc}>
          New document
        </EdItem>
        <EdItem icon={<FolderOpen />} shortcut="Mod+O" onSelect={() => navigate('/')}>
          Open…
        </EdItem>
        <EdItem icon={<Copy />} disabled={restricted} onSelect={makeCopy}>
          Make a copy
        </EdItem>
        <EdItem icon={<Upload />} onSelect={() => editorUi().openDialog('import')}>
          Import file…
        </EdItem>
        <EdSep />
        <EdSub label="Download" icon={<Download />} disabled={restricted}>
          {EXPORTS.map(({ format, label }) => (
            <EdItem key={format} onSelect={() => void exportDocument(doc.id, format, doc.title)}>
              {label}
            </EdItem>
          ))}
        </EdSub>
        <EdItem icon={<Hash />} disabled={!shareAllowed} onSelect={() => editorUi().openDialog('share')}>
          Share…
        </EdItem>
        <EdSep />
        <EdItem icon={<TextCursorInput />} disabled={!canEdit} onSelect={onRename}>
          Rename
        </EdItem>
        <EdItem icon={<Clock />} shortcut="Mod+Alt+Shift+H" onSelect={() => editorUi().setHistoryOpen(true)}>
          Version history
        </EdItem>
        <EdItem icon={<Trash />} disabled={!isOwner} danger onSelect={onTrash}>
          Move to trash
        </EdItem>
        <EdSep />
        <EdItem icon={<Settings2 />} disabled={!canEdit} onSelect={() => editorUi().openDialog('pageSetup')}>
          Page setup…
        </EdItem>
        <EdItem icon={<Printer />} shortcut="Mod+P" disabled={restricted} onSelect={printDocument}>
          Print
        </EdItem>
      </EdMenu>

      {/* Edit */}
      <EdMenu trigger={<MenuTrigger>Edit</MenuTrigger>} className="min-w-[240px]">
        <EdItem icon={<Undo2 />} shortcut="Mod+Z" disabled={!editable} onSelect={() => editor.chain().focus().undo().run()}>
          Undo
        </EdItem>
        <EdItem icon={<Redo2 />} shortcut="Mod+Shift+Z" disabled={!editable} onSelect={() => editor.chain().focus().redo().run()}>
          Redo
        </EdItem>
        <EdSep />
        <EdItem icon={<Scissors />} shortcut="Mod+X" disabled={!editable} onSelect={() => void clipboardAction(editor, 'cut')}>
          Cut
        </EdItem>
        <EdItem icon={<Copy />} shortcut="Mod+C" disabled={restricted} onSelect={() => void clipboardAction(editor, 'copy')}>
          Copy
        </EdItem>
        <EdItem icon={<ClipboardPaste />} shortcut="Mod+V" disabled={!editable} onSelect={() => void clipboardAction(editor, 'paste')}>
          Paste
        </EdItem>
        <EdSep />
        <EdItem shortcut="Mod+A" onSelect={() => editor.chain().focus().selectAll().run()}>
          Select all
        </EdItem>
        <EdSep />
        <EdItem icon={<Search />} shortcut="Mod+F" onSelect={() => editorUi().openFind(false)}>
          Find
        </EdItem>
        <EdItem shortcut="Mod+H" disabled={!editable} onSelect={() => editorUi().openFind(true)}>
          Find and replace
        </EdItem>
      </EdMenu>

      {/* View */}
      <EdMenu trigger={<MenuTrigger>View</MenuTrigger>} className="min-w-[240px]">
        <EdSub label="Mode" icon={<PencilLine />}>
          <EdItem checked={mode === 'editing'} disabled={!canEdit} onSelect={() => setMode('editing')}>
            Editing
          </EdItem>
          <EdItem checked={mode === 'suggesting'} disabled={!canEdit} onSelect={() => setMode('suggesting')}>
            Suggesting
          </EdItem>
          <EdItem checked={mode === 'viewing'} onSelect={() => setMode('viewing')}>
            Viewing
          </EdItem>
        </EdSub>
        <EdSep />
        <EdCheck checked={outlineOpen} onChange={(v) => editorUi().setOutlineOpen(v)} shortcut="Mod+Alt+A">
          Show outline
        </EdCheck>
        <EdCheck checked={showWordCount} onChange={(v) => editorUi().setShowWordCount(v)}>
          Show word count
        </EdCheck>
        <EdCheck checked={!pageless} onChange={onTogglePageless} disabled={!canEdit}>
          Page layout (uncheck for pageless)
        </EdCheck>
        <EdSep />
        <EdSub label={`Zoom (${Math.round(zoom * 100)}%)`}>
          {[0.5, 0.75, 0.9, 1, 1.25, 1.5, 2].map((z) => (
            <EdItem key={z} checked={Math.abs(zoom - z) < 0.001} onSelect={() => editorUi().setZoom(z)}>
              {Math.round(z * 100)}%
            </EdItem>
          ))}
        </EdSub>
        <EdCheck checked={fullscreen} onChange={(v) => toggleFullscreen(v)}>
          Full screen
        </EdCheck>
      </EdMenu>

      {/* Insert */}
      {editable && (
        <EdMenu trigger={<MenuTrigger>Insert</MenuTrigger>} className="min-w-[240px]">
          <EdSub label="Image" icon={<ImageIcon />}>
            <EdItem icon={<Upload />} onSelect={() => void insertMediaFromPicker(editor, 'image/*')}>
              Upload from computer
            </EdItem>
            <EdItem icon={<Globe />} onSelect={() => editorUi().openDialog('imageUrl')}>
              By URL
            </EdItem>
          </EdSub>
          <EdSub label="Video" icon={<Film />}>
            <EdItem icon={<Upload />} onSelect={() => void insertMediaFromPicker(editor, 'video/*')}>
              Upload from computer
            </EdItem>
            <EdItem icon={<Globe />} onSelect={() => editorUi().openDialog('videoUrl')}>
              By URL
            </EdItem>
            <EdItem icon={<FileVideoCamera />} onSelect={() => editorUi().openDialog('youtube')}>
              YouTube
            </EdItem>
          </EdSub>
          <EdSub label="Audio" icon={<AudioLines />}>
            <EdItem icon={<Upload />} onSelect={() => void insertMediaFromPicker(editor, 'audio/*')}>
              Upload from computer
            </EdItem>
            <EdItem icon={<Globe />} onSelect={() => editorUi().openDialog('audioUrl')}>
              By URL
            </EdItem>
          </EdSub>
          <EdItem icon={<FileUp />} onSelect={() => void insertMediaFromPicker(editor, 'application/pdf')}>
            File (PDF)
          </EdItem>
          <EdSub label="Table" icon={<Table />}>
            <M.Item asChild onSelect={(e) => e.preventDefault()}>
              <div className="outline-none">
                <TablePicker
                  onPick={(r, c) => {
                    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
                    insertTable(editor, r, c);
                  }}
                />
              </div>
            </M.Item>
          </EdSub>
          <EdSep />
          <EdItem icon={<Link />} shortcut="Mod+K" onSelect={() => editorUi().openDialog('link')}>
            Link
          </EdItem>
          <EdItem icon={<Omega />} onSelect={() => editorUi().openDialog('specialChars')}>
            Special characters
          </EdItem>
          <EdSub label="Equation" icon={<Sigma />}>
            <EdItem onSelect={() => insertEquation(editor, true)}>Block equation</EdItem>
            <EdItem onSelect={() => insertEquation(editor, false)}>Inline equation</EdItem>
          </EdSub>
          <EdItem icon={<Minus />} onSelect={() => editor.chain().focus().setHorizontalRule().run()}>
            Horizontal line
          </EdItem>
          <EdItem icon={<Split />} shortcut="Mod+Enter" onSelect={() => insertPageBreak(editor)}>
            Page break
          </EdItem>
          <EdItem icon={<Superscript />} shortcut="Mod+Alt+F" onSelect={() => insertFootnote(editor)}>
            Footnote
          </EdItem>
          <EdSub label="Table of contents" icon={<ListTree />}>
            <EdItem onSelect={() => insertTableOfContents(editor, 'links')}>With blue links</EdItem>
            <EdItem onSelect={() => insertTableOfContents(editor, 'plain')}>Plain text</EdItem>
          </EdSub>
          <EdSep />
          <EdItem icon={<ListChecks />} shortcut="Mod+Shift+9" onSelect={() => editor.chain().focus().toggleTaskList().run()}>
            Checklist
          </EdItem>
          <EdItem icon={<Code />} shortcut="Mod+Alt+C" onSelect={() => editor.chain().focus().toggleCodeBlock().run()}>
            Code block
          </EdItem>
          <EdItem icon={<ChevronRight />} onSelect={() => insertDetails(editor)}>
            Collapsible section
          </EdItem>
          <EdItem icon={<Calendar />} onSelect={() => insertDate(editor)}>
            Date
          </EdItem>
          <EdSep />
          <EdItem icon={<MessageSquarePlus />} shortcut="Mod+Alt+M" disabled={!canComment} onSelect={() => editorUi().setComposerOpen(true)}>
            Comment
          </EdItem>
        </EdMenu>
      )}

      {/* Format */}
      {editable && (
        <EdMenu trigger={<MenuTrigger>Format</MenuTrigger>} className="min-w-[240px]">
          <EdSub label="Text" icon={<Type />}>
            <EdItem shortcut="Mod+B" onSelect={() => editor.chain().focus().toggleBold().run()}>
              Bold
            </EdItem>
            <EdItem shortcut="Mod+I" onSelect={() => editor.chain().focus().toggleItalic().run()}>
              Italic
            </EdItem>
            <EdItem shortcut="Mod+U" onSelect={() => editor.chain().focus().toggleUnderline().run()}>
              Underline
            </EdItem>
            <EdItem shortcut="Mod+Shift+S" onSelect={() => editor.chain().focus().toggleStrike().run()}>
              Strikethrough
            </EdItem>
            <EdItem shortcut="Mod+." onSelect={() => editor.chain().focus().toggleSuperscript().run()}>
              Superscript
            </EdItem>
            <EdItem shortcut="Mod+," onSelect={() => editor.chain().focus().toggleSubscript().run()}>
              Subscript
            </EdItem>
            <EdItem shortcut="Mod+E" onSelect={() => editor.chain().focus().toggleCode().run()}>
              Inline code
            </EdItem>
          </EdSub>
          <EdSub label="Paragraph styles" icon={<Pilcrow />}>
            <EdItem onSelect={() => applyBlockStyle(editor, 'paragraph')}>Normal text</EdItem>
            <EdItem onSelect={() => applyBlockStyle(editor, 'title')}>Title</EdItem>
            <EdItem onSelect={() => applyBlockStyle(editor, 'subtitle')}>Subtitle</EdItem>
            {(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const).map((h) => (
              <EdItem key={h} onSelect={() => applyBlockStyle(editor, h)}>
                Heading {h.slice(1)}
              </EdItem>
            ))}
            <EdSep />
            <EdItem onSelect={() => editor.chain().focus().toggleBlockquote().run()}>Quote</EdItem>
          </EdSub>
          <EdSub label="Align" icon={<AlignStartHorizontal />}>
            {(['left', 'center', 'right', 'justify'] as const).map((a) => (
              <EdItem key={a} onSelect={() => editor.chain().focus().setTextAlign(a).run()}>
                {a[0]!.toUpperCase() + a.slice(1)}
              </EdItem>
            ))}
          </EdSub>
          <EdSub label="Line spacing" icon={<ArrowDownUp />}>
            {LINE_HEIGHTS.map((lh) => (
              <EdItem key={lh} onSelect={() => setLineHeight(editor, lh)}>
                {lh === '1' ? 'Single' : lh === '2' ? 'Double' : lh}
              </EdItem>
            ))}
          </EdSub>
          <EdSub label="Bullets & numbering" icon={<List />}>
            <EdItem onSelect={() => editor.chain().focus().toggleBulletList().run()}>Bulleted list</EdItem>
            <EdItem onSelect={() => editor.chain().focus().toggleOrderedList().run()}>Numbered list</EdItem>
            <EdItem onSelect={() => editor.chain().focus().toggleTaskList().run()}>Checklist</EdItem>
          </EdSub>
          <EdSub label="Table" icon={<Grid3x3 />}>
            <TableMenuItems editor={editor} />
          </EdSub>
          <EdSep />
          <EdItem icon={<RemoveFormatting />} shortcut="Mod+\" onSelect={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}>
            Clear formatting
          </EdItem>
        </EdMenu>
      )}

      {/* Tools */}
      <EdMenu trigger={<MenuTrigger>Tools</MenuTrigger>} className="min-w-[240px]">
        <EdItem icon={<FileText />} shortcut="Mod+Shift+C" onSelect={() => editorUi().openDialog('wordCount')}>
          Word count
        </EdItem>
        <EdItem
          icon={<Sparkles />}
          shortcut="Mod+J"
          disabled={!aiEnabled || !editable || !ai.openAi}
          onSelect={() => ai.openAi?.()}
        >
          AI assistant
        </EdItem>
        <EdItem icon={<Sparkles />} disabled={!aiEnabled} onSelect={() => editorUi().toggleRightPanel('ai')}>
          Chat about this document
        </EdItem>
        <EdItem icon={<MessageSquarePlus />} onSelect={() => editorUi().toggleRightPanel('suggestions')}>
          Review suggested edits
        </EdItem>
        <EdSep />
        <EdItem icon={<Keyboard />} shortcut="Mod+/" onSelect={() => editorUi().openDialog('shortcuts')}>
          Keyboard shortcuts
        </EdItem>
      </EdMenu>

      {/* Help */}
      <EdMenu trigger={<MenuTrigger>Help</MenuTrigger>} className="min-w-[220px]">
        <EdItem icon={<Keyboard />} shortcut="Mod+/" onSelect={() => editorUi().openDialog('shortcuts')}>
          Keyboard shortcuts
        </EdItem>
        <EdItem icon={<Search />} onSelect={() => toast.info('Type “/” on an empty line to insert blocks; “@” to mention someone.')}>
          Editor tips
        </EdItem>
      </EdMenu>
    </nav>
  );
});

export function TableMenuItems({ editor }: { editor: Editor }) {
  const c = () => editor.chain().focus();
  const inTable = editor.isActive('table');
  return (
    <>
      <EdItem disabled={inTable} onSelect={() => insertTable(editor)}>
        Insert table
      </EdItem>
      <EdSep />
      <EdItem disabled={!inTable} onSelect={() => c().addRowBefore().run()}>
        Insert row above
      </EdItem>
      <EdItem disabled={!inTable} onSelect={() => c().addRowAfter().run()}>
        Insert row below
      </EdItem>
      <EdItem disabled={!inTable} onSelect={() => c().addColumnBefore().run()}>
        Insert column left
      </EdItem>
      <EdItem disabled={!inTable} onSelect={() => c().addColumnAfter().run()}>
        Insert column right
      </EdItem>
      <EdSep />
      <EdItem disabled={!inTable} onSelect={() => c().deleteRow().run()}>
        Delete row
      </EdItem>
      <EdItem disabled={!inTable} onSelect={() => c().deleteColumn().run()}>
        Delete column
      </EdItem>
      <EdSep />
      <EdItem disabled={!inTable} onSelect={() => c().mergeCells().run()}>
        Merge cells
      </EdItem>
      <EdItem disabled={!inTable} onSelect={() => c().splitCell().run()}>
        Unmerge cells
      </EdItem>
      <EdItem disabled={!inTable} onSelect={() => c().toggleHeaderRow().run()}>
        Toggle header row
      </EdItem>
      <EdItem disabled={!inTable} onSelect={() => c().toggleHeaderColumn().run()}>
        Toggle header column
      </EdItem>
      <EdSep />
      <EdItem disabled={!inTable} danger onSelect={() => c().deleteTable().run()}>
        Delete table
      </EdItem>
    </>
  );
}

export function toggleFullscreen(on: boolean) {
  if (on && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => undefined);
  else if (!on && document.fullscreenElement) void document.exitFullscreen?.();
  editorUi().setFullscreen(on);
}
