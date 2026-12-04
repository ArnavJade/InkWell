import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Button, Dialog, TextField } from '@/components/ui';

/** Accepts http(s) and mailto URLs; bare domains / emails are normalised. Returns null when invalid. */
export function normalizeLinkUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  let candidate = v;
  if (/^[^\s@/:]+@[^\s@/]+\.[^\s@/]+$/.test(v)) candidate = `mailto:${v}`;
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) candidate = `https://${v.replace(/^\/\//, '')}`;
  try {
    const u = new URL(candidate);
    if (u.protocol === 'mailto:') return u.pathname.includes('@') ? candidate : null;
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname || !/[.]|^localhost$/.test(u.hostname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

export function LinkDialog({ editor, open, onClose }: { editor: Editor; open: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [hadLink, setHadLink] = useState(false);

  useEffect(() => {
    if (!open) return;
    const active = editor.isActive('link');
    if (active) editor.chain().extendMarkRange('link').run();
    const { from, to, empty } = editor.state.selection;
    setText(empty ? '' : editor.state.doc.textBetween(from, to, ' ', ' '));
    setUrl(active ? ((editor.getAttributes('link').href as string | undefined) ?? '') : '');
    setHadLink(active);
    setError(null);
  }, [open, editor]);

  const apply = () => {
    const href = normalizeLinkUrl(url);
    if (!href) {
      setError('Enter a valid web address (http, https) or email (mailto).');
      return;
    }
    const { from, to, empty } = editor.state.selection;
    const original = empty ? '' : editor.state.doc.textBetween(from, to, ' ', ' ');
    const label = text.trim() || original || url.trim();
    const chain = editor.chain().focus();
    if (empty || label !== original) {
      chain
        .insertContentAt({ from, to }, { type: 'text', text: label, marks: [{ type: 'link', attrs: { href } }] })
        .setTextSelection(from + label.length);
    } else {
      chain.extendMarkRange('link').setLink({ href });
    }
    chain.run();
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={hadLink ? 'Edit link' : 'Insert link'}
      size="sm"
      footer={
        <>
          {hadLink && (
            <Button
              variant="ghost"
              className="mr-auto"
              onClick={() => {
                editor.chain().focus().extendMarkRange('link').unsetLink().run();
                onClose();
              }}
            >
              Remove link
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={apply} disabled={!url.trim()}>
            Apply
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3 pb-1"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <TextField label="Text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Text to display" />
        <TextField
          label="Link"
          value={url}
          autoFocus
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
          placeholder="https://example.com or name@example.com"
          error={error}
          inputMode="url"
        />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
