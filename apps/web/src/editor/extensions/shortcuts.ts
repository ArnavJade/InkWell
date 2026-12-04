import { Extension } from '@tiptap/core';
import { editorUi } from '../store';
import { indent, insertFootnote, insertPageBreak, printDocument } from '../actions';
import { toast } from '@/components/ui/toast';

/** Google-Docs-style shortcuts that aren't provided by the node/mark extensions. */
export const InkShortcuts = Extension.create({
  name: 'inkShortcuts',
  addKeyboardShortcuts() {
    return {
      'Mod-f': () => {
        editorUi().openFind(false);
        return true;
      },
      'Mod-h': () => {
        editorUi().openFind(true);
        return true;
      },
      'Mod-/': () => {
        editorUi().openDialog('shortcuts');
        return true;
      },
      'Mod-k': () => {
        editorUi().openDialog('link');
        return true;
      },
      'Mod-Alt-m': () => {
        editorUi().setComposerOpen(true);
        return true;
      },
      'Mod-Enter': () => {
        insertPageBreak(this.editor);
        return true;
      },
      'Mod-Alt-f': () => {
        insertFootnote(this.editor);
        return true;
      },
      'Mod-Alt-0': () => this.editor.chain().focus().setParagraph().run(),
      'Mod-Alt-1': () => this.editor.chain().focus().setHeading({ level: 1 }).run(),
      'Mod-Alt-2': () => this.editor.chain().focus().setHeading({ level: 2 }).run(),
      'Mod-Alt-3': () => this.editor.chain().focus().setHeading({ level: 3 }).run(),
      'Mod-Alt-4': () => this.editor.chain().focus().setHeading({ level: 4 }).run(),
      'Mod-Alt-5': () => this.editor.chain().focus().setHeading({ level: 5 }).run(),
      'Mod-Alt-6': () => this.editor.chain().focus().setHeading({ level: 6 }).run(),
      'Mod-Shift-7': () => this.editor.chain().focus().toggleOrderedList().run(),
      'Mod-Shift-8': () => this.editor.chain().focus().toggleBulletList().run(),
      'Mod-Shift-9': () => this.editor.chain().focus().toggleTaskList().run(),
      'Mod-\\': () => this.editor.chain().focus().unsetAllMarks().run(),
      'Mod-]': () => indent(this.editor, 1),
      'Mod-[': () => indent(this.editor, -1),
      Tab: () => {
        // Lists and tables handle Tab themselves (higher priority); code blocks keep Tab.
        if (this.editor.isActive('codeBlock') || this.editor.isActive('table')) return false;
        return indent(this.editor, 1);
      },
      'Shift-Tab': () => {
        if (this.editor.isActive('codeBlock') || this.editor.isActive('table')) return false;
        return indent(this.editor, -1);
      },
      'Mod-p': () => {
        printDocument();
        return true;
      },
      'Mod-s': () => {
        toast.info('All changes are saved automatically');
        return true;
      },
    };
  },
});

export interface ShortcutGroup {
  title: string;
  items: Array<[label: string, keys: string]>;
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Common',
    items: [
      ['Undo', 'Mod+Z'],
      ['Redo', 'Mod+Shift+Z'],
      ['Find', 'Mod+F'],
      ['Find and replace', 'Mod+H'],
      ['Insert link', 'Mod+K'],
      ['Insert comment', 'Mod+Alt+M'],
      ['Ask AI', 'Mod+J'],
      ['Print', 'Mod+P'],
      ['Save (automatic)', 'Mod+S'],
      ['Keyboard shortcuts', 'Mod+/'],
    ],
  },
  {
    title: 'Text formatting',
    items: [
      ['Bold', 'Mod+B'],
      ['Italic', 'Mod+I'],
      ['Underline', 'Mod+U'],
      ['Strikethrough', 'Mod+Shift+S'],
      ['Inline code', 'Mod+E'],
      ['Highlight', 'Mod+Shift+H'],
      ['Superscript', 'Mod+.'],
      ['Subscript', 'Mod+,'],
      ['Clear formatting', 'Mod+\\'],
    ],
  },
  {
    title: 'Paragraph',
    items: [
      ['Normal text', 'Mod+Alt+0'],
      ['Heading 1–6', 'Mod+Alt+1…6'],
      ['Numbered list', 'Mod+Shift+7'],
      ['Bulleted list', 'Mod+Shift+8'],
      ['Checklist', 'Mod+Shift+9'],
      ['Align left / center / right / justify', 'Mod+Shift+L / E / R / J'],
      ['Indent / outdent', 'Tab / Shift+Tab'],
      ['Code block', 'Mod+Alt+C'],
      ['Blockquote', 'Mod+Shift+B'],
    ],
  },
  {
    title: 'Insert',
    items: [
      ['Slash commands', '/'],
      ['Mention a person', '@'],
      ['Page break', 'Mod+Enter'],
      ['Footnote', 'Mod+Alt+F'],
      ['Horizontal line', '---'],
    ],
  },
];
