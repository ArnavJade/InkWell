/**
 * Media upload helper + inline upload placeholders.
 *
 * While a file uploads we show a widget decoration (object-URL preview and a
 * progress bar) at the drop/caret position. The decoration is mapped through
 * every transaction (including remote Yjs ones), so it stays in place. When
 * the upload resolves, the real node is inserted where the widget sits now;
 * object URLs never reach the shared document.
 */
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { MediaInfo } from '@inkwell/shared';
import { MAX_UPLOAD_BYTES } from '@inkwell/shared';
import { toast } from '@/components/ui/toast';

type Kind = MediaInfo['kind'];

interface PlaceholderSpec {
  id: string;
  kind: Kind;
  name: string;
  preview: string | null;
}

type Meta = { add: PlaceholderSpec & { pos: number } } | { remove: string };

export const uploadPluginKey = new PluginKey<DecorationSet>('inkUploadPlaceholders');

const widgets = new Map<string, HTMLElement>();

function buildWidget(spec: PlaceholderSpec): HTMLElement {
  const el = document.createElement('div');
  el.className = 'ink-upload';
  el.setAttribute('contenteditable', 'false');
  el.setAttribute('role', 'status');
  el.setAttribute('aria-label', `Uploading ${spec.name}`);
  if (spec.preview && spec.kind === 'image') {
    const img = document.createElement('img');
    img.src = spec.preview;
    img.alt = '';
    el.appendChild(img);
  } else if (spec.preview && spec.kind === 'video') {
    const v = document.createElement('video');
    v.src = spec.preview;
    v.muted = true;
    el.appendChild(v);
  } else {
    const n = document.createElement('div');
    n.className = 'ink-upload__name';
    n.textContent = spec.name;
    el.appendChild(n);
  }
  const bar = document.createElement('div');
  bar.className = 'ink-upload__bar';
  const fill = document.createElement('div');
  fill.className = 'ink-upload__fill';
  bar.appendChild(fill);
  const label = document.createElement('div');
  label.className = 'ink-upload__label';
  label.textContent = 'Uploading… 0%';
  el.append(bar, label);
  widgets.set(spec.id, el);
  return el;
}

function setProgress(id: string, pct: number) {
  const el = widgets.get(id);
  if (!el) return;
  const fill = el.querySelector<HTMLElement>('.ink-upload__fill');
  const label = el.querySelector<HTMLElement>('.ink-upload__label');
  if (fill) fill.style.transform = `scaleX(${pct / 100})`;
  if (label) label.textContent = pct >= 100 ? 'Processing…' : `Uploading… ${Math.round(pct)}%`;
}

export const UploadPlaceholders = Extension.create({
  name: 'uploadPlaceholders',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: uploadPluginKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            let next = set.map(tr.mapping, tr.doc);
            const meta = tr.getMeta(uploadPluginKey) as Meta | undefined;
            if (meta && 'add' in meta) {
              const { pos, ...spec } = meta.add;
              const deco = Decoration.widget(Math.min(pos, tr.doc.content.size), () => widgets.get(spec.id) ?? buildWidget(spec), {
                id: spec.id,
                side: -1,
                key: `upload-${spec.id}`,
              });
              next = next.add(tr.doc, [deco]);
            } else if (meta && 'remove' in meta) {
              next = next.remove(next.find(undefined, undefined, (s) => s.id === meta.remove));
            }
            return next;
          },
        },
        props: {
          decorations(state) {
            return uploadPluginKey.getState(state);
          },
        },
      }),
    ];
  },
});

function findPlaceholderPos(editor: Editor, id: string): number | null {
  const set = uploadPluginKey.getState(editor.state);
  const found = set?.find(undefined, undefined, (s) => s.id === id);
  return found && found.length ? found[0]!.from : null;
}

/** POST /api/media?docId= with XHR so we get upload progress. */
export function uploadMedia(docId: string, file: File, onProgress?: (pct: number) => void): Promise<MediaInfo> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/media?docId=${encodeURIComponent(docId)}`);
    xhr.withCredentials = true;
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.((e.loaded / e.total) * 100);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        // lets the storage meter / page (storage/useStorage.ts) refresh usage
        window.dispatchEvent(new Event('inkwell:storage-changed'));
        resolve(xhr.response as MediaInfo);
      } else {
        const body = xhr.response as { error?: string } | null;
        reject(new Error(body?.error ?? (xhr.status === 413 ? 'File is too large' : `Upload failed (${xhr.status})`)));
      }
    };
    xhr.onerror = () => reject(new Error('Network error while uploading'));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

export function kindOf(file: File): Kind {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  return 'file';
}

export const ACCEPT_ALL = 'image/*,video/*,audio/*,application/pdf';

function nodeFor(info: MediaInfo, file: File) {
  switch (info.kind) {
    case 'image':
      return { type: 'image', attrs: { src: info.url, alt: file.name.replace(/\.[a-z0-9]+$/i, ''), align: 'center' } };
    case 'video':
      return { type: 'video', attrs: { src: info.url, align: 'center' } };
    case 'audio':
      return { type: 'audio', attrs: { src: info.url, title: info.name } };
    default:
      return { type: 'fileAttachment', attrs: { src: info.url, name: info.name, size: info.size, mime: info.mime } };
  }
}

let seq = 0;

/** Upload files and insert them at `pos` (defaults to the selection). */
export async function uploadAndInsert(editor: Editor, docId: string, files: File[], pos?: number) {
  for (const file of files) {
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error(`${file.name} is larger than ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB`);
      continue;
    }
    const kind = kindOf(file);
    if (kind === 'file' && file.type !== 'application/pdf') {
      toast.error(`${file.name}: unsupported file type`);
      continue;
    }
    const id = `up${Date.now().toString(36)}${++seq}`;
    const preview = kind === 'image' || kind === 'video' ? URL.createObjectURL(file) : null;
    const at = pos ?? editor.state.selection.from;
    editor.view.dispatch(editor.state.tr.setMeta(uploadPluginKey, { add: { id, kind, name: file.name, preview, pos: at } } satisfies Meta));
    try {
      const info = await uploadMedia(docId, file, (p) => setProgress(id, p));
      if (editor.isDestroyed) return;
      const where = findPlaceholderPos(editor, id) ?? editor.state.selection.from;
      editor.view.dispatch(editor.state.tr.setMeta(uploadPluginKey, { remove: id } satisfies Meta));
      editor.chain().insertContentAt(where, nodeFor(info, file)).run();
    } catch (err) {
      if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(uploadPluginKey, { remove: id } satisfies Meta));
      toast.error(`Couldn't upload ${file.name}: ${(err as Error).message}`);
    } finally {
      widgets.delete(id);
      if (preview) setTimeout(() => URL.revokeObjectURL(preview), 2000);
    }
  }
}

/** Open a native file picker. */
export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}

/** Upload a single file and resolve to its URL (used by "Replace image"). */
export async function uploadForUrl(docId: string, file: File): Promise<string | null> {
  try {
    const info = await uploadMedia(docId, file);
    return info.url;
  } catch (err) {
    toast.error(`Couldn't upload ${file.name}: ${(err as Error).message}`);
    return null;
  }
}

export function formatBytes(n: number) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
