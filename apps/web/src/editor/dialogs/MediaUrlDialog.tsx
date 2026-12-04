import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Button, Dialog, TextField } from '@/components/ui';

export type MediaUrlKind = 'imageUrl' | 'videoUrl' | 'audioUrl' | 'youtube';

const COPY: Record<MediaUrlKind, { title: string; label: string; placeholder: string; hint: string }> = {
  imageUrl: { title: 'Insert image by URL', label: 'Image URL', placeholder: 'https://example.com/picture.png', hint: 'The image must be publicly accessible.' },
  videoUrl: { title: 'Insert video by URL', label: 'Video URL', placeholder: 'https://example.com/clip.mp4', hint: 'A direct link to an MP4, WebM or Ogg file.' },
  audioUrl: { title: 'Insert audio by URL', label: 'Audio URL', placeholder: 'https://example.com/track.mp3', hint: 'A direct link to an MP3, WAV, Ogg or M4A file.' },
  youtube: { title: 'Embed YouTube video', label: 'YouTube link', placeholder: 'https://www.youtube.com/watch?v=…', hint: 'Paste a youtube.com or youtu.be link.' },
};

export function httpUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch {
    return null;
  }
}

export function isYoutubeUrl(raw: string): boolean {
  const u = httpUrl(raw);
  if (!u) return false;
  const host = new URL(u).hostname.replace(/^www\.|^m\./, '');
  return host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com' || host === 'music.youtube.com';
}

export function MediaUrlDialog({ editor, kind, onClose }: { editor: Editor; kind: MediaUrlKind | null; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [alt, setAlt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const open = kind !== null;
  const copy = COPY[kind ?? 'imageUrl'];

  useEffect(() => {
    if (open) {
      setUrl('');
      setAlt('');
      setError(null);
    }
  }, [open, kind]);

  const insert = () => {
    const href = httpUrl(url);
    if (!href) {
      setError('Enter a valid http(s) URL.');
      return;
    }
    const chain = editor.chain().focus();
    switch (kind) {
      case 'imageUrl':
        chain.insertContent({ type: 'image', attrs: { src: href, alt: alt.trim() || null, align: 'center' } }).run();
        break;
      case 'videoUrl':
        chain.insertContent({ type: 'video', attrs: { src: href, align: 'center' } }).run();
        break;
      case 'audioUrl':
        chain.insertContent({ type: 'audio', attrs: { src: href, title: decodeURIComponent(href.split('/').pop()?.split('?')[0] ?? '') || null } }).run();
        break;
      case 'youtube':
        if (!isYoutubeUrl(href) || !chain.setYoutubeVideo({ src: href }).run()) {
          setError('That doesn’t look like a YouTube video link.');
          return;
        }
        break;
      default:
        return;
    }
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={copy.title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={insert} disabled={!url.trim()}>
            Insert
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3 pb-1"
        onSubmit={(e) => {
          e.preventDefault();
          insert();
        }}
      >
        <TextField
          label={copy.label}
          value={url}
          autoFocus
          inputMode="url"
          placeholder={copy.placeholder}
          hint={copy.hint}
          error={error}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
          }}
        />
        {kind === 'imageUrl' && (
          <TextField label="Alt text (optional)" value={alt} onChange={(e) => setAlt(e.target.value)} placeholder="Describe the image for screen readers" />
        )}
        {kind === 'imageUrl' && httpUrl(url) && (
          <div className="grid max-h-48 place-items-center overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-2)] p-2">
            <img src={httpUrl(url)!} alt="Preview" className="max-h-44 max-w-full object-contain" referrerPolicy="no-referrer" />
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
