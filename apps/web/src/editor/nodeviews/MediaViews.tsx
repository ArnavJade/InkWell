import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { useEffect, useState } from 'react';
import { Download, FileText, Music } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { formatBytes } from '../media';
import { CaptionField } from './ImageView';

function useCaption(caption: string | undefined, update: (a: Record<string, unknown>) => void) {
  const [draft, setDraft] = useState(caption ?? '');
  useEffect(() => setDraft(caption ?? ''), [caption]);
  return {
    value: draft,
    onChange: setDraft,
    onCommit: () => {
      if ((caption ?? '') !== draft) update({ caption: draft });
    },
    onRevert: () => setDraft(caption ?? ''),
  };
}

export function VideoView({ node, updateAttributes, selected, editor }: ReactNodeViewProps) {
  const { src, width, poster, caption } = node.attrs as { src: string | null; width: string | null; poster: string | null; caption: string };
  const align = (node.attrs.align as string) || 'center';
  const cap = useCaption(caption, updateAttributes);
  return (
    <NodeViewWrapper as="figure" className={cn('ink-media ink-video', selected && 'is-selected')} data-align={align}>
      <div className="ink-media__frame" style={{ width: align === 'full' ? '100%' : width || undefined }} data-drag-handle>
        {src ? (
          <video src={src} poster={poster ?? undefined} controls preload="metadata" playsInline />
        ) : (
          <div className="ink-media__broken">No video source</div>
        )}
      </div>
      <CaptionField editable={editor.isEditable} selected={selected} {...cap} />
    </NodeViewWrapper>
  );
}

export function AudioView({ node, updateAttributes, selected, editor }: ReactNodeViewProps) {
  const { src, title, caption } = node.attrs as { src: string | null; title: string | null; caption: string };
  const cap = useCaption(caption, updateAttributes);
  return (
    <NodeViewWrapper as="figure" className={cn('ink-media ink-audio', selected && 'is-selected')} data-align="center">
      <div className="ink-audio__card" data-drag-handle>
        <span className="ink-audio__icon" aria-hidden>
          <Music />
        </span>
        <div className="ink-audio__body">
          {title && <div className="ink-audio__title">{title}</div>}
          {src ? <audio src={src} controls preload="metadata" /> : <span className="ink-media__broken">No audio source</span>}
        </div>
      </div>
      <CaptionField editable={editor.isEditable} selected={selected} {...cap} />
    </NodeViewWrapper>
  );
}

export function FileView({ node, selected }: ReactNodeViewProps) {
  const { src, name, size, mime } = node.attrs as { src: string | null; name: string; size: number; mime: string };
  const ext = (name.split('.').pop() ?? '').toUpperCase().slice(0, 4) || (mime === 'application/pdf' ? 'PDF' : 'FILE');
  return (
    <NodeViewWrapper className={cn('ink-file', selected && 'is-selected')} data-drag-handle>
      <a href={src ?? undefined} target="_blank" rel="noopener" className="ink-file__chip" draggable={false}>
        <span className="ink-file__icon" aria-hidden>
          <FileText />
          <span>{ext}</span>
        </span>
        <span className="ink-file__meta">
          <span className="ink-file__name">{name}</span>
          <span className="ink-file__size">{[formatBytes(size), mime === 'application/pdf' ? 'PDF document' : mime].filter(Boolean).join(' · ')}</span>
        </span>
        <Download className="ink-file__dl" aria-label="Open file" />
      </a>
    </NodeViewWrapper>
  );
}

export function PageBreakView({ selected }: ReactNodeViewProps) {
  return (
    <NodeViewWrapper className={cn('ink-page-break', selected && 'is-selected')} data-type="page-break" contentEditable={false}>
      <span className="ink-page-break__label">Page break</span>
    </NodeViewWrapper>
  );
}
