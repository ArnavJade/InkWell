import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { ImageOff } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { effectiveZoom } from '../store';

type Align = 'left' | 'center' | 'right' | 'full';

/** Image NodeView: drag-resize handles, alignment, editable caption. Alt text is edited from the image bubble menu. */
export function ImageView({ node, updateAttributes, selected, editor }: ReactNodeViewProps) {
  const { src, alt, title, width, caption } = node.attrs as {
    src: string | null;
    alt: string | null;
    title: string | null;
    width: string | null;
    caption: string;
  };
  const align = ((node.attrs.align as string) || 'center') as Align;
  const editable = editor.isEditable;
  const imgRef = useRef<HTMLImageElement>(null);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [broken, setBroken] = useState(false);
  const [captionDraft, setCaptionDraft] = useState(caption ?? '');
  const drag = useRef<{ startX: number; startW: number; maxW: number; dir: 1 | -1; factor: number } | null>(null);

  useEffect(() => setCaptionDraft(caption ?? ''), [caption]);
  useEffect(() => setBroken(false), [src]);

  const onPointerDown = useCallback(
    (dir: 1 | -1) => (e: RPointerEvent<HTMLSpanElement>) => {
      const img = imgRef.current;
      if (!img) return;
      e.preventDefault();
      e.stopPropagation();
      const container = img.closest('.ProseMirror') as HTMLElement | null;
      const maxW = container?.clientWidth ?? 800;
      drag.current = {
        startX: e.clientX,
        startW: img.offsetWidth,
        maxW,
        dir,
        factor: align === 'center' ? 2 : 1,
      };
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    },
    [align],
  );
  const onPointerMove = useCallback((e: RPointerEvent<HTMLSpanElement>) => {
    const d = drag.current;
    if (!d) return;
    const delta = ((e.clientX - d.startX) / effectiveZoom()) * d.dir * d.factor;
    setDragWidth(Math.round(Math.max(48, Math.min(d.maxW, d.startW + delta))));
  }, []);
  const onPointerUp = useCallback(
    (e: RPointerEvent<HTMLSpanElement>) => {
      if (!drag.current) return;
      drag.current = null;
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      setDragWidth((w) => {
        if (w != null) queueMicrotask(() => updateAttributes({ width: `${w}px`, align: align === 'full' ? 'center' : align }));
        return null;
      });
    },
    [align, updateAttributes],
  );

  const styleWidth = dragWidth != null ? `${dragWidth}px` : align === 'full' ? '100%' : width || undefined;
  const commitCaption = () => {
    if ((caption ?? '') !== captionDraft) updateAttributes({ caption: captionDraft });
  };

  return (
    <NodeViewWrapper as="figure" className={cn('ink-media ink-image', selected && 'is-selected')} data-align={align}>
      <div className="ink-media__frame" style={{ width: styleWidth }} data-drag-handle>
        {src && !broken ? (
          <img
            ref={imgRef}
            src={src}
            alt={alt ?? ''}
            title={title ?? undefined}
            draggable={false}
            loading="lazy"
            decoding="async"
            onError={() => setBroken(true)}
          />
        ) : (
          <div className="ink-media__broken" role="img" aria-label={alt || 'Image unavailable'}>
            <ImageOff aria-hidden />
            <span>{src ? 'Image could not be loaded' : 'No image source'}</span>
          </div>
        )}
        {editable && selected && align !== 'full' && (
          <>
            <span
              className="ink-resize ink-resize--w"
              role="separator"
              aria-label="Resize image"
              onPointerDown={onPointerDown(-1)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            />
            <span
              className="ink-resize ink-resize--e"
              role="separator"
              aria-label="Resize image"
              onPointerDown={onPointerDown(1)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            />
            {dragWidth != null && <span className="ink-resize__badge">{dragWidth}px</span>}
          </>
        )}
      </div>
      <CaptionField
        editable={editable}
        selected={selected}
        value={captionDraft}
        onChange={setCaptionDraft}
        onCommit={commitCaption}
        onRevert={() => setCaptionDraft(caption ?? '')}
      />
    </NodeViewWrapper>
  );
}

export function CaptionField({
  editable,
  selected,
  value,
  onChange,
  onCommit,
  onRevert,
}: {
  editable: boolean;
  selected: boolean;
  value: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  onRevert: () => void;
}) {
  if (!editable) return value ? <figcaption className="ink-media__caption">{value}</figcaption> : null;
  if (!value && !selected) return null;
  return (
    <figcaption className="ink-media__caption">
      <input
        value={value}
        placeholder="Add a caption"
        aria-label="Caption"
        onChange={(e) => onChange(e.target.value)}
        onBlur={onCommit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onCommit();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            onRevert();
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
    </figcaption>
  );
}
