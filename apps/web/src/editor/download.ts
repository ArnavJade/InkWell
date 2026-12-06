/**
 * File → Download. Every format is fetched (so errors can be shown as toasts
 * instead of navigating to a JSON error page) and saved as a blob.
 *
 * PDF is rendered server-side by headless Chromium. When Chromium is not
 * available the server answers 501 `{ fallback: 'print' }` and we fall back to
 * the browser's print dialog (the print stylesheet lays out the page).
 */
import type { ExportFormat } from '@inkwell/shared';
import { toast } from '@/components/ui/toast';
import { printDocument, RESTRICTED_MESSAGE } from './actions';
import { editorUi } from './store';

export const EXPORT_OPTIONS: ReadonlyArray<{ format: ExportFormat; label: string }> = [
  { format: 'pdf', label: 'PDF document (.pdf)' },
  { format: 'docx', label: 'Microsoft Word (.docx)' },
  { format: 'epub', label: 'EPUB publication (.epub)' },
  { format: 'md', label: 'Markdown (.md)' },
  { format: 'html', label: 'Web page (.html)' },
  { format: 'txt', label: 'Plain text (.txt)' },
];

/** Parse `filename*=UTF-8''…` or `filename="…"` from a Content-Disposition header. */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(header);
  return plain?.[1]?.trim() || fallback;
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking before the browser has read the blob leaves a 0-byte file (seen with a 30 MB PDF
  // while the tab was busy): keep it alive well past the download start.
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

const inFlight = new Set<string>();

export async function exportDocument(docId: string, format: ExportFormat, title: string): Promise<void> {
  if (editorUi().restricted) {
    toast.info(RESTRICTED_MESSAGE);
    return;
  }
  const key = `${docId}:${format}`;
  if (inFlight.has(key)) return;
  inFlight.add(key);
  const slow = format === 'pdf' || format === 'docx' || format === 'epub';
  if (slow) toast.info(`Preparing ${format.toUpperCase()}…`);
  try {
    const res = await fetch(`/api/docs/${encodeURIComponent(docId)}/export?format=${format}`, { credentials: 'same-origin' });
    if (format === 'pdf' && res.status === 501) {
      let fallback: unknown = null;
      try {
        fallback = ((await res.json()) as { fallback?: unknown }).fallback;
      } catch {
        /* not JSON */
      }
      if (fallback === 'print') {
        toast.info('PDF rendering is unavailable on this server. Choose “Save as PDF” in the print dialog.');
        printDocument();
        return;
      }
    }
    if (!res.ok) {
      let msg = res.statusText || `Export failed (${res.status})`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) msg = body.error;
      } catch {
        /* ignore */
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    if (blob.size === 0) throw new Error('The server sent an empty file');
    const safeTitle = (title || 'Untitled document').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'document';
    saveBlob(blob, filenameFromDisposition(res.headers.get('content-disposition'), `${safeTitle}.${format}`));
  } catch (e) {
    toast.error(`Couldn't download ${format.toUpperCase()}: ${(e as Error).message}`);
  } finally {
    inFlight.delete(key);
  }
}
