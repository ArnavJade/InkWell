import { lazy, Suspense } from 'react';
import type { Editor } from '@tiptap/react';
import type * as Y from 'yjs';
import { ShareDialog } from '@/sharing';
import { useEditorUi } from '../store';
import { LinkDialog } from './LinkDialog';
import { MediaUrlDialog, type MediaUrlKind } from './MediaUrlDialog';
import { WordCountDialog } from './WordCountDialog';
import { ShortcutsDialog } from './ShortcutsDialog';
import { PageSetupDialog } from './PageSetupDialog';

// Rarely used and/or heavy (KaTeX preview): split out.
const ImportDialog = lazy(() => import('./ImportDialog').then((m) => ({ default: m.ImportDialog })));
const SpecialCharsDialog = lazy(() => import('./SpecialCharsDialog').then((m) => ({ default: m.SpecialCharsDialog })));
const EquationDialog = lazy(() => import('./EquationDialog').then((m) => ({ default: m.EquationDialog })));

const MEDIA: ReadonlySet<string> = new Set(['imageUrl', 'videoUrl', 'audioUrl', 'youtube']);

/** Every editor dialog, driven by `useEditorUi().dialog`. */
export function EditorDialogs({
  editor,
  docId,
  docTitle,
  meta,
  canEdit,
}: {
  editor: Editor;
  docId: string;
  docTitle: string;
  meta: Y.Map<unknown>;
  canEdit: boolean;
}) {
  const dialog = useEditorUi((s) => s.dialog);
  const arg = useEditorUi((s) => s.dialogArg);
  const close = useEditorUi((s) => s.closeDialog);
  const editable = canEdit && editor.isEditable;

  return (
    <>
      <ShareDialog docId={docId} docTitle={docTitle} open={dialog === 'share'} onOpenChange={(o) => !o && close()} />
      <PageSetupDialog meta={meta} open={dialog === 'pageSetup'} onClose={close} canEdit={canEdit} />
      <WordCountDialog editor={editor} open={dialog === 'wordCount'} onClose={close} />
      <ShortcutsDialog open={dialog === 'shortcuts'} onClose={close} />
      {editable && <LinkDialog editor={editor} open={dialog === 'link'} onClose={close} />}
      {editable && <MediaUrlDialog editor={editor} kind={dialog && MEDIA.has(dialog) ? (dialog as MediaUrlKind) : null} onClose={close} />}
      <Suspense fallback={null}>
        {dialog === 'import' && <ImportDialog open onClose={close} />}
        {dialog === 'specialChars' && editable && <SpecialCharsDialog editor={editor} open onClose={close} />}
        {dialog === 'equation' && editable && <EquationDialog editor={editor} open inline={arg === 'inline'} onClose={close} />}
      </Suspense>
    </>
  );
}
