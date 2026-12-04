import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { FileUp } from 'lucide-react';
import { IMPORT_EXTENSIONS, type DocMeta } from '@inkwell/shared';
import { Button, Dialog } from '@/components/ui';
import { cn } from '@/components/ui/cn';
import { toast } from '@/components/ui/toast';

const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

function importFile(file: File, onProgress: (f: number) => void, signal: AbortSignal): Promise<DocMeta> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/import');
    xhr.withCredentials = true;
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response as DocMeta);
      else reject(new Error((xhr.response as { error?: string } | null)?.error ?? `Import failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

export function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      setFile(null);
      setProgress(null);
      setError(null);
    }
  }, [open]);

  const choose = (f: File | undefined) => {
    if (!f) return;
    const ext = `.${f.name.split('.').pop()?.toLowerCase() ?? ''}`;
    if (!(IMPORT_EXTENSIONS as readonly string[]).includes(ext)) {
      setError(`Unsupported file type. Use ${IMPORT_EXTENSIONS.join(', ')}.`);
      return;
    }
    if (f.size > MAX_IMPORT_BYTES) {
      setError('That file is larger than 50 MB.');
      return;
    }
    setError(null);
    setFile(f);
  };

  const run = async () => {
    if (!file) return;
    const ac = new AbortController();
    abortRef.current = ac;
    setProgress(0);
    setError(null);
    try {
      const doc = await importFile(file, setProgress, ac.signal);
      void qc.invalidateQueries({ queryKey: ['docs'] });
      toast.success(`Imported “${doc.title}”`);
      onClose();
      navigate(`/d/${doc.id}`);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setError((e as Error).message);
      setProgress(null);
    }
  };

  const busy = progress !== null;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Import a file"
      description="Creates a new document from a Word, Markdown, HTML or text file. Images and media in .docx files are kept."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void run()} disabled={!file} loading={busy}>
            Import
          </Button>
        </>
      }
    >
      <div className="pb-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            choose(e.dataTransfer.files[0]);
          }}
          className={cn(
            'flex w-full flex-col items-center gap-2 rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--border-strong)] px-4 py-8 text-center transition-colors',
            'hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]',
            drag && 'border-[var(--accent)] bg-[var(--accent-soft)]',
          )}
        >
          <FileUp className="size-6 text-[var(--muted)]" aria-hidden />
          <span className="text-[13.5px] font-medium">{file ? file.name : 'Choose a file or drop it here'}</span>
          <span className="text-[12px] text-[var(--muted)]">{IMPORT_EXTENSIONS.join('  ')} · up to 50 MB</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          hidden
          accept={IMPORT_EXTENSIONS.join(',')}
          onChange={(e) => {
            choose(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        {busy && (
          <div className="mt-3" role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-3)]">
              <div className="h-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <p className="mt-1 text-[12px] text-[var(--muted)]">{progress >= 1 ? 'Converting…' : `Uploading… ${Math.round(progress * 100)}%`}</p>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-3 text-[12.5px] text-[var(--danger-fg)]">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
