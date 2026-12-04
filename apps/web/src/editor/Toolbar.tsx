import { forwardRef, memo, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import {
  AlignCenterHorizontal,
  AlignHorizontalJustifyCenter,
  AlignEndHorizontal,
  AlignStartHorizontal,
  Baseline,
  Bold,
  ChevronDown,
  Eye,
  Highlighter,
  Image as ImageIcon,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  MessageSquarePlus,
  Minus,
  MoreVertical,
  PencilLine,
  Plus,
  Printer,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Underline,
  Undo2,
  Upload,
  Globe,
  ArrowDownUp,
  Check,
} from 'lucide-react';
import { Tooltip } from '@/components/ui';
import { cn } from '@/components/ui/cn';
import {
  applyBlockStyle,
  changeFontSize,
  DEFAULT_FONT_SIZE,
  FONT_FAMILIES,
  indent,
  insertMediaFromPicker,
  LINE_HEIGHTS,
  printDocument,
  type BlockStyle,
} from './actions';
import { useEditorUi, editorUi, type EditorMode } from './store';
import { useToolbarState } from './useToolbarState';
import { ColorPicker } from './ui/ColorPicker';
import { EdItem, EdLabel, EdMenu, EdSep, EdSub, TbButton, TbSep } from './ui/primitives';
import { useRovingToolbar } from './ui/roving';

const STYLE_LABELS: Record<BlockStyle, string> = {
  title: 'Title',
  subtitle: 'Subtitle',
  paragraph: 'Normal text',
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  h4: 'Heading 4',
  h5: 'Heading 5',
  h6: 'Heading 6',
};
const STYLE_ORDER: BlockStyle[] = ['paragraph', 'title', 'subtitle', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
const ZOOMS = [0.5, 0.75, 0.9, 1, 1.25, 1.5, 2];

export interface ToolbarProps {
  editor: Editor;
  canEdit: boolean;
  canComment: boolean;
}

/**
 * Overflow: groups have a priority; when the bar is narrower than their
 * combined width, the lowest-priority groups move into a "More" menu.
 */
const GROUP_WIDTHS = { history: 112, zoom: 76, style: 132, font: 124, size: 104, marks: 132, color: 76, insert: 112, align: 152, spacing: 40, lists: 116, indent: 112 } as const;
type Group = keyof typeof GROUP_WIDTHS;
const DROP_ORDER: Group[] = ['indent', 'spacing', 'font', 'zoom', 'lists', 'align', 'insert', 'size', 'color', 'style'];

function useHiddenGroups(ref: React.RefObject<HTMLDivElement | null>) {
  const [hidden, setHidden] = useState<Set<Group>>(new Set());
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const compute = () => {
      const available = el.clientWidth - 200; // mode switch + more button + padding
      let total = Object.values(GROUP_WIDTHS).reduce((a, b) => a + b, 0);
      const next = new Set<Group>();
      for (const g of DROP_ORDER) {
        if (total <= available) break;
        next.add(g);
        total -= GROUP_WIDTHS[g];
      }
      setHidden((prev) => (prev.size === next.size && [...prev].every((g) => next.has(g)) ? prev : next));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return hidden;
}

export const Toolbar = memo(function Toolbar({ editor, canEdit, canComment }: ToolbarProps) {
  const ref = useRef<HTMLDivElement>(null);
  useRovingToolbar(ref);
  const hidden = useHiddenGroups(ref);
  const mode = useEditorUi((s) => s.mode);
  const readOnly = mode === 'viewing' || !canEdit;
  const show = (g: Group) => !hidden.has(g);

  return (
    <div className="ink-toolbar-wrap no-print">
      <div ref={ref} role="toolbar" aria-label="Formatting" aria-orientation="horizontal" className="ink-toolbar">
        {readOnly ? (
          <ReadOnlyBar editor={editor} canComment={canComment} />
        ) : (
          <>
            {show('history') && <HistoryGroup editor={editor} />}
            {show('zoom') && (
              <>
                <ZoomSelect />
                <TbSep />
              </>
            )}
            {show('style') && <StyleGroup editor={editor} />}
            {show('font') && <FontFamilyGroup editor={editor} />}
            {show('size') && <FontSizeGroup editor={editor} />}
            {show('marks') && <MarksGroup editor={editor} />}
            {show('color') && <ColorGroup editor={editor} />}
            {show('insert') && <InsertGroup editor={editor} canComment={canComment} />}
            {show('align') && <AlignGroup editor={editor} />}
            {show('spacing') && <SpacingGroup editor={editor} />}
            {show('lists') && <ListsGroup editor={editor} />}
            {show('indent') && <IndentGroup editor={editor} />}
            {hidden.size > 0 && <OverflowMenu editor={editor} hidden={hidden} canComment={canComment} />}
          </>
        )}
        <span className="flex-1" />
        <ModeSelect canEdit={canEdit} canComment={canComment} />
      </div>
    </div>
  );
});

// ------------------------------------------------------------------ groups

const HistoryGroup = memo(function HistoryGroup({ editor }: { editor: Editor }) {
  const s = useToolbarState(editor);
  return (
    <>
      <TbButton label="Undo" shortcut="Mod+Z" disabled={!s.canUndo} onClick={() => editor.chain().focus().undo().run()}>
        <Undo2 />
      </TbButton>
      <TbButton label="Redo" shortcut="Mod+Shift+Z" disabled={!s.canRedo} onClick={() => editor.chain().focus().redo().run()}>
        <Redo2 />
      </TbButton>
      <TbButton label="Print" shortcut="Mod+P" onClick={printDocument}>
        <Printer />
      </TbButton>
      <TbSep />
    </>
  );
});

/** Radix `asChild` trigger: forwards the ref and the injected props/handlers. */
const DropTrigger = forwardRef<
  HTMLButtonElement,
  { label: string; children: ReactNode; width?: number; tooltip?: string } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>
>(function DropTrigger({ label, children, width, tooltip, className, style, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      data-tb-item
      tabIndex={-1}
      className={cn('ink-tb-drop', className)}
      style={width ? { ...style, width } : style}
      title={tooltip}
      {...rest}
    >
      <span className="truncate">{children}</span>
      <ChevronDown aria-hidden className="ink-tb-drop__chev" />
    </button>
  );
});

const ZoomSelect = memo(function ZoomSelect() {
  const zoom = useEditorUi((s) => s.zoom);
  const setZoom = useEditorUi((s) => s.setZoom);
  return (
    <EdMenu trigger={<DropTrigger label={`Zoom ${Math.round(zoom * 100)}%`} width={68}>{Math.round(zoom * 100)}%</DropTrigger>}>
      {ZOOMS.map((z) => (
        <EdItem key={z} checked={Math.abs(zoom - z) < 0.001} onSelect={() => setZoom(z)}>
          {Math.round(z * 100)}%
        </EdItem>
      ))}
    </EdMenu>
  );
});

const StyleGroup = memo(function StyleGroup({ editor }: { editor: Editor }) {
  const s = useToolbarState(editor);
  return (
    <>
      <EdMenu
        className="min-w-[220px]"
        trigger={
          <DropTrigger label={`Paragraph style: ${STYLE_LABELS[s.block]}`} width={118}>
            {STYLE_LABELS[s.block]}
          </DropTrigger>
        }
      >
        {STYLE_ORDER.map((st) => (
          <EdItem key={st} checked={s.block === st} onSelect={() => applyBlockStyle(editor, st)} shortcut={st === 'paragraph' ? 'Mod+Alt+0' : st.startsWith('h') ? `Mod+Alt+${st.slice(1)}` : undefined}>
            <span className={cn('ink-style-preview', `ink-style-preview--${st}`)}>{STYLE_LABELS[st]}</span>
          </EdItem>
        ))}
      </EdMenu>
      <TbSep />
    </>
  );
});

const FontFamilyGroup = memo(function FontFamilyGroup({ editor }: { editor: Editor }) {
  const s = useToolbarState(editor);
  const current = FONT_FAMILIES.find((f) => f.value === s.fontFamily)?.label ?? (s.fontFamily ? s.fontFamily.split(',')[0]!.replace(/"/g, '') : 'Inter');
  return (
    <>
      <EdMenu trigger={<DropTrigger label={`Font: ${current}`} width={110}>{current}</DropTrigger>}>
        {FONT_FAMILIES.map((f) => (
          <EdItem
            key={f.label}
            checked={current === f.label}
            onSelect={() => (f.label === 'Inter' ? editor.chain().focus().unsetFontFamily().run() : editor.chain().focus().setFontFamily(f.value).run())}
          >
            <span style={{ fontFamily: f.value }}>{f.label}</span>
          </EdItem>
        ))}
      </EdMenu>
      <TbSep />
    </>
  );
});

const FontSizeGroup = memo(function FontSizeGroup({ editor }: { editor: Editor }) {
  const s = useToolbarState(editor);
  const size = s.fontSize ?? headingDefaultSize(s.block);
  const [draft, setDraft] = useState(String(size));
  useEffect(() => setDraft(String(size)), [size]);
  const commit = () => {
    const n = Number(draft);
    if (Number.isFinite(n) && n > 0) changeFontSize(editor, n);
    else setDraft(String(size));
  };
  return (
    <>
      <TbButton label="Decrease font size" shortcut="Mod+Shift+," onClick={() => changeFontSize(editor, size - 1)}>
        <Minus />
      </TbButton>
      <Tooltip content="Font size">
        <input
          className="ink-tb-size"
          aria-label="Font size"
          inputMode="numeric"
          data-tb-item
          tabIndex={-1}
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/[^\d.]/g, '').slice(0, 4))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              changeFontSize(editor, size + 1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              changeFontSize(editor, size - 1);
            }
          }}
        />
      </Tooltip>
      <TbButton label="Increase font size" shortcut="Mod+Shift+." onClick={() => changeFontSize(editor, size + 1)}>
        <Plus />
      </TbButton>
      <TbSep />
    </>
  );
});

function headingDefaultSize(b: BlockStyle) {
  return ({ title: 26, subtitle: 15, paragraph: DEFAULT_FONT_SIZE, h1: 20, h2: 16, h3: 14, h4: 12, h5: 11, h6: 11 } as const)[b];
}

const MarksGroup = memo(function MarksGroup({ editor }: { editor: Editor }) {
  const s = useToolbarState(editor);
  return (
    <>
      <TbButton label="Bold" shortcut="Mod+B" active={s.bold} onClick={() => editor.chain().focus().toggleBold().run()}>
        <Bold />
      </TbButton>
      <TbButton label="Italic" shortcut="Mod+I" active={s.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic />
      </TbButton>
      <TbButton label="Underline" shortcut="Mod+U" active={s.underline} onClick={() => editor.chain().focus().toggleUnderline().run()}>
        <Underline />
      </TbButton>
      <TbButton label="Strikethrough" shortcut="Mod+Shift+S" active={s.strike} onClick={() => editor.chain().focus().toggleStrike().run()}>
        <Strikethrough />
      </TbButton>
    </>
  );
});

const ColorGroup = memo(function ColorGroup({ editor }: { editor: Editor }) {
  const s = useToolbarState(editor);
  return (
    <>
      <ColorPicker
        label="Text colour"
        value={s.color}
        icon={<Baseline />}
        clearLabel="Default colour"
        tabIndex={-1}
        onChange={(c) => editor.chain().focus().setColor(c).run()}
        onClear={() => editor.chain().focus().unsetColor().run()}
      />
      <ColorPicker
        label="Highlight colour"
        value={s.highlight}
        icon={<Highlighter />}
        clearLabel="None"
        tabIndex={-1}
        onChange={(c) => editor.chain().focus().setHighlight({ color: c }).run()}
        onClear={() => editor.chain().focus().unsetHighlight().unsetBackgroundColor().run()}
      />
      <TbSep />
    </>
  );
});

const InsertGroup = memo(function InsertGroup({ editor, canComment }: { editor: Editor; canComment: boolean }) {
  const s = useToolbarState(editor);
  return (
    <>
      <TbButton label="Insert link" shortcut="Mod+K" active={s.link} onClick={() => editorUi().openDialog('link')}>
        <Link />
      </TbButton>
      <TbButton label="Add comment" shortcut="Mod+Alt+M" disabled={!canComment || s.empty} onClick={() => editorUi().setComposerOpen(true)}>
        <MessageSquarePlus />
      </TbButton>
      <EdMenu
        trigger={
          <button type="button" className="ink-tb-btn ink-tb-btn--split" aria-label="Insert image" data-tb-item tabIndex={-1}>
            <ImageIcon />
            <ChevronDown className="ink-tb-drop__chev" aria-hidden />
          </button>
        }
      >
        <EdItem icon={<Upload />} onSelect={() => void insertMediaFromPicker(editor, 'image/*')}>
          Upload from computer
        </EdItem>
        <EdItem icon={<Globe />} onSelect={() => editorUi().openDialog('imageUrl')}>
          By URL
        </EdItem>
      </EdMenu>
      <TbSep />
    </>
  );
});

const ALIGNS = [
  { v: 'left', label: 'Left align', key: 'Mod+Shift+L', Icon: AlignStartHorizontal },
  { v: 'center', label: 'Center align', key: 'Mod+Shift+E', Icon: AlignCenterHorizontal },
  { v: 'right', label: 'Right align', key: 'Mod+Shift+R', Icon: AlignEndHorizontal },
  { v: 'justify', label: 'Justify', key: 'Mod+Shift+J', Icon: AlignHorizontalJustifyCenter },
] as const;

const AlignGroup = memo(function AlignGroup({ editor }: { editor: Editor }) {
  const s = useToolbarState(editor);
  return (
    <>
      {ALIGNS.map(({ v, label, key, Icon }) => (
        <TbButton key={v} label={label} shortcut={key} active={s.align === v} onClick={() => editor.chain().focus().setTextAlign(v).run()}>
          <Icon />
        </TbButton>
      ))}
      <TbSep />
    </>
  );
});

const SpacingGroup = memo(function SpacingGroup({ editor }: { editor: Editor }) {
  const s = useToolbarState(editor);
  return (
    <EdMenu
      trigger={
        <button type="button" className="ink-tb-btn" aria-label="Line & paragraph spacing" data-tb-item tabIndex={-1} title="Line spacing">
          <ArrowDownUp />
        </button>
      }
    >
      <EdLabel>Line spacing</EdLabel>
      {LINE_HEIGHTS.map((lh) => (
        <EdItem key={lh} checked={(s.lineHeight ?? '1.15') === lh} onSelect={() => setLineHeight(editor, lh)}>
          {lh === '1' ? 'Single' : lh === '2' ? 'Double' : lh}
        </EdItem>
      ))}
      <EdSep />
      <EdItem onSelect={() => editor.chain().focus().unsetLineHeight().run()}>Reset to default</EdItem>
    </EdMenu>
  );
});

export function setLineHeight(editor: Editor, lh: string) {
  // LineHeight lives on textStyle; select the whole block(s) so it applies paragraph-wide.
  const { state } = editor;
  const { from, to } = state.selection;
  const $from = state.doc.resolve(from);
  const $to = state.doc.resolve(to);
  editor
    .chain()
    .focus()
    .setTextSelection({ from: $from.start(), to: $to.end() })
    .setLineHeight(lh)
    .setTextSelection({ from, to })
    .run();
}

const ListsGroup = memo(function ListsGroup({ editor }: { editor: Editor }) {
  const s = useToolbarState(editor);
  return (
    <>
      <TbButton label="Checklist" shortcut="Mod+Shift+9" active={s.taskList} onClick={() => editor.chain().focus().toggleTaskList().run()}>
        <ListChecks />
      </TbButton>
      <TbButton label="Bulleted list" shortcut="Mod+Shift+8" active={s.bulletList} onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <List />
      </TbButton>
      <TbButton label="Numbered list" shortcut="Mod+Shift+7" active={s.orderedList} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered />
      </TbButton>
      <TbSep />
    </>
  );
});

const IndentGroup = memo(function IndentGroup({ editor }: { editor: Editor }) {
  return (
    <>
      <TbButton label="Decrease indent" shortcut="Mod+[" onClick={() => indent(editor, -1)}>
        <IndentDecrease />
      </TbButton>
      <TbButton label="Increase indent" shortcut="Mod+]" onClick={() => indent(editor, 1)}>
        <IndentIncrease />
      </TbButton>
      <TbButton label="Clear formatting" shortcut="Mod+\" onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}>
        <RemoveFormatting />
      </TbButton>
    </>
  );
});

function OverflowMenu({ editor, hidden, canComment }: { editor: Editor; hidden: Set<Group>; canComment: boolean }) {
  const zoom = useEditorUi((s) => s.zoom);
  return (
    <EdMenu
      align="end"
      trigger={
        <button type="button" className="ink-tb-btn" aria-label="More tools" data-tb-item tabIndex={-1} title="More">
          <MoreVertical />
        </button>
      }
    >
      {hidden.has('style') && (
        <EdSub label="Paragraph style">
          {STYLE_ORDER.map((st) => (
            <EdItem key={st} onSelect={() => applyBlockStyle(editor, st)}>
              {STYLE_LABELS[st]}
            </EdItem>
          ))}
        </EdSub>
      )}
      {hidden.has('font') && (
        <EdSub label="Font">
          {FONT_FAMILIES.map((f) => (
            <EdItem key={f.label} onSelect={() => editor.chain().focus().setFontFamily(f.value).run()}>
              <span style={{ fontFamily: f.value }}>{f.label}</span>
            </EdItem>
          ))}
        </EdSub>
      )}
      {hidden.has('size') && (
        <EdSub label="Font size">
          {[8, 9, 10, 11, 12, 14, 18, 24, 30, 36, 48, 60, 72].map((n) => (
            <EdItem key={n} onSelect={() => changeFontSize(editor, n)}>
              {n}
            </EdItem>
          ))}
        </EdSub>
      )}
      {hidden.has('zoom') && (
        <EdSub label={`Zoom (${Math.round(zoom * 100)}%)`}>
          {ZOOMS.map((z) => (
            <EdItem key={z} onSelect={() => editorUi().setZoom(z)}>
              {Math.round(z * 100)}%
            </EdItem>
          ))}
        </EdSub>
      )}
      {hidden.has('color') && (
        <EdSub label="Colour">
          <EdItem onSelect={() => editor.chain().focus().unsetColor().run()}>Default text colour</EdItem>
          <EdItem onSelect={() => editor.chain().focus().setHighlight({ color: '#fff2cc' }).run()}>Highlight yellow</EdItem>
          <EdItem onSelect={() => editor.chain().focus().unsetHighlight().run()}>Remove highlight</EdItem>
        </EdSub>
      )}
      {hidden.has('insert') && (
        <>
          <EdItem icon={<Link />} shortcut="Mod+K" onSelect={() => editorUi().openDialog('link')}>
            Link
          </EdItem>
          <EdItem icon={<MessageSquarePlus />} disabled={!canComment} onSelect={() => editorUi().setComposerOpen(true)}>
            Comment
          </EdItem>
          <EdItem icon={<ImageIcon />} onSelect={() => void insertMediaFromPicker(editor, 'image/*')}>
            Image
          </EdItem>
        </>
      )}
      {hidden.has('align') && (
        <EdSub label="Align">
          {ALIGNS.map(({ v, label, Icon }) => (
            <EdItem key={v} icon={<Icon />} onSelect={() => editor.chain().focus().setTextAlign(v).run()}>
              {label}
            </EdItem>
          ))}
        </EdSub>
      )}
      {hidden.has('spacing') && (
        <EdSub label="Line spacing">
          {LINE_HEIGHTS.map((lh) => (
            <EdItem key={lh} onSelect={() => setLineHeight(editor, lh)}>
              {lh}
            </EdItem>
          ))}
        </EdSub>
      )}
      {hidden.has('lists') && (
        <>
          <EdItem icon={<ListChecks />} onSelect={() => editor.chain().focus().toggleTaskList().run()}>
            Checklist
          </EdItem>
          <EdItem icon={<List />} onSelect={() => editor.chain().focus().toggleBulletList().run()}>
            Bulleted list
          </EdItem>
          <EdItem icon={<ListOrdered />} onSelect={() => editor.chain().focus().toggleOrderedList().run()}>
            Numbered list
          </EdItem>
        </>
      )}
      {hidden.has('indent') && (
        <>
          <EdItem icon={<IndentDecrease />} onSelect={() => indent(editor, -1)}>
            Decrease indent
          </EdItem>
          <EdItem icon={<IndentIncrease />} onSelect={() => indent(editor, 1)}>
            Increase indent
          </EdItem>
          <EdItem icon={<RemoveFormatting />} onSelect={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}>
            Clear formatting
          </EdItem>
        </>
      )}
    </EdMenu>
  );
}

function ReadOnlyBar({ editor, canComment }: { editor: Editor; canComment: boolean }) {
  const zoom = useEditorUi((s) => s.zoom);
  const s = useToolbarState(editor);
  return (
    <>
      <TbButton label="Print" shortcut="Mod+P" onClick={printDocument}>
        <Printer />
      </TbButton>
      <EdMenu trigger={<DropTrigger label={`Zoom ${Math.round(zoom * 100)}%`} width={68}>{Math.round(zoom * 100)}%</DropTrigger>}>
        {ZOOMS.map((z) => (
          <EdItem key={z} checked={Math.abs(zoom - z) < 0.001} onSelect={() => editorUi().setZoom(z)}>
            {Math.round(z * 100)}%
          </EdItem>
        ))}
      </EdMenu>
      {canComment && (
        <>
          <TbSep />
          <TbButton label="Add comment" shortcut="Mod+Alt+M" disabled={s.empty} onClick={() => editorUi().setComposerOpen(true)}>
            <MessageSquarePlus />
          </TbButton>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ mode select

const MODES: Array<{ v: EditorMode; label: string; desc: string; Icon: typeof Eye }> = [
  { v: 'editing', label: 'Editing', desc: 'Edit document directly', Icon: PencilLine },
  { v: 'suggesting', label: 'Suggesting', desc: 'Edits become suggestions', Icon: MessageSquarePlus },
  { v: 'viewing', label: 'Viewing', desc: 'Read or print final document', Icon: Eye },
];

export const ModeSelect = memo(function ModeSelect({ canEdit, canComment }: { canEdit: boolean; canComment: boolean }) {
  const mode = useEditorUi((s) => s.mode);
  const setMode = useEditorUi((s) => s.setMode);
  const cur = MODES.find((m) => m.v === mode)!;
  return (
    <EdMenu
      align="end"
      className="min-w-[260px]"
      trigger={
        <button
          type="button"
          className={cn('ink-mode', `ink-mode--${mode}`)}
          aria-label={`Mode: ${cur.label}`}
          data-tb-item
          tabIndex={-1}
        >
          <cur.Icon aria-hidden />
          <span className="ink-mode__label">{cur.label}</span>
          <ChevronDown aria-hidden className="ink-tb-drop__chev" />
        </button>
      }
    >
      {MODES.map((m) => {
        const disabled = m.v !== 'viewing' && !canEdit;
        return (
          <EdItem key={m.v} disabled={disabled} onSelect={() => setMode(m.v)} icon={<m.Icon />} className="h-auto py-1.5">
            <span className="flex flex-col">
              <span className="flex items-center gap-1.5">
                {m.label}
                {mode === m.v && <Check className="!size-3.5 !text-[var(--accent)]" />}
              </span>
              <span className="text-[11.5px] text-[var(--muted)]">
                {disabled ? (canComment ? 'You can comment, not edit' : 'View-only access') : m.desc}
              </span>
            </span>
          </EdItem>
        );
      })}
    </EdMenu>
  );
});
