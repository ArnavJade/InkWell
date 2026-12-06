/**
 * /storage — per-user storage management (Google Drive "Storage" style):
 * usage bar with a breakdown (documents, version history, media kinds), the
 * largest documents, files sorted by size, preview, download and delete (only
 * for files no document uses any more).
 */
import './storage.css';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, Eye, ExternalLink, File as FileIcon, FileText, Film, HardDrive, Image as ImageIcon, Music, RefreshCw, Trash2 } from 'lucide-react';
import { Button, Dialog, DialogClose, EmptyState, IconButton, Logo, Skeleton, ThemeToggle, Tooltip, buttonClasses, cn } from '@/components/ui';
import { toast } from '@/components/ui/toast';
import { ApiError, api } from '@/lib/api';
import type { StorageUsage } from '@inkwell/shared';
import { KINDS, formatBytes, invalidateStorage, kindOfMime, useStorageUsage, type StorageFile, type StorageKind } from './useStorage';

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : dateFmt.format(d);
};

const KIND_ICON: Record<StorageKind, typeof FileIcon> = { image: ImageIcon, video: Film, audio: Music, file: FileText };
const KIND_LABEL: Record<StorageKind, string> = { image: 'Image', video: 'Video', audio: 'Audio', file: 'File' };

const mediaUrl = (id: string) => `/api/media/${encodeURIComponent(id)}`;
const typeLabel = (f: StorageFile) =>
  f.mime === 'application/pdf' ? 'PDF' : (f.mime.split('/')[1] ?? f.mime).replace(/^x-/, '').toUpperCase();

export default function StoragePage() {
  const { data, isLoading, isError, error, refetch, isFetching } = useStorageUsage();
  const [preview, setPreview] = useState<StorageFile | null>(null);
  const [toDelete, setToDelete] = useState<StorageFile | null>(null);

  let body: ReactNode;
  if (isLoading) body = <LoadingState />;
  else if (isError || !data)
    body = (
      <EmptyState
        icon={<HardDrive />}
        title="Couldn’t load storage"
        description={error instanceof Error ? error.message : 'Something went wrong.'}
        action={
          <Button icon={<RefreshCw />} loading={isFetching} onClick={() => void refetch()}>
            Try again
          </Button>
        }
      />
    );
  else
    body = (
      <>
        <UsageCard data={data} />
        <DocumentsSection docs={data.largestDocs} total={data.documentCount} />
        <FilesSection files={data.largest} total={data.fileCount} onPreview={setPreview} onDelete={setToDelete} />
      </>
    );

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--app-bg)] text-[var(--text)]">
      <a
        href="#storage-main"
        className="sr-only z-50 rounded bg-[var(--surface)] px-3 py-2 focus:not-sr-only focus:fixed focus:left-2 focus:top-2"
      >
        Skip to content
      </a>
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4">
        <Link to="/" aria-label="Inkwell home" className="flex items-center rounded-[var(--radius-sm)]">
          <Logo />
        </Link>
        <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[12px] font-medium text-[var(--accent-soft-fg)]">Storage</span>
        <div className="flex-1" />
        <ThemeToggle />
        <Link to="/" className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:underline">
          <ArrowLeft className="size-3.5" aria-hidden />
          Back to documents
        </Link>
      </header>
      <main id="storage-main" tabIndex={-1} className="min-w-0 flex-1 p-4 focus:outline-none md:p-8">
        <div className="mx-auto flex max-w-5xl flex-col gap-6">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.015em]">Storage</h1>
            <p className="mt-1 text-[13.5px] text-[var(--muted)]">
              Documents you own (with their version history and comments, including documents in the trash) and files you upload count towards your storage.
            </p>
          </div>
          {body}
        </div>
      </main>

      <PreviewDialog file={preview} onClose={() => setPreview(null)} />
      <DeleteDialog file={toDelete} onClose={() => setToDelete(null)} />
    </div>
  );
}

// ---------------------------------------------------------------- usage

type Segment = { key: string; label: string; bytes: number };

function UsageCard({ data }: { data: StorageUsage }) {
  const { usedBytes, quotaBytes, fileCount, documentCount } = data;
  const segments: Segment[] = [
    { key: 'documents', label: 'Documents', bytes: data.documentBytes + data.commentBytes },
    { key: 'versions', label: 'Version history', bytes: data.versionBytes },
    ...KINDS.map(({ kind, label }) => ({ key: kind, label, bytes: data.byKind[kind] })),
  ];
  const hasQuota = quotaBytes > 0;
  // Segments are relative to the quota; without a quota they split the used total.
  const scale = hasQuota ? Math.max(quotaBytes, usedBytes) : usedBytes;
  const percent = hasQuota ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0;
  const level = percent > 95 ? 'danger' : percent > 80 ? 'warning' : null;

  return (
    <section aria-labelledby="storage-usage-heading" className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]">
      <h2 id="storage-usage-heading" className="sr-only">
        Usage
      </h2>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-[26px] font-semibold tabular-nums tracking-[-0.02em]">{formatBytes(usedBytes)}</span>
        <span className="text-[14px] text-[var(--muted)]">{hasQuota ? `of ${formatBytes(quotaBytes)} used` : 'used · no storage limit'}</span>
        <span className="flex-1" />
        <span className="text-[13px] tabular-nums text-[var(--muted)]">
          {documentCount} {documentCount === 1 ? 'document' : 'documents'} · {fileCount} {fileCount === 1 ? 'file' : 'files'}
        </span>
      </div>

      <div
        className="ink-storage-usage-bar mt-4"
        role="meter"
        aria-label="Storage used"
        aria-valuemin={0}
        aria-valuemax={hasQuota ? quotaBytes : Math.max(usedBytes, 1)}
        aria-valuenow={usedBytes}
        aria-valuetext={hasQuota ? `${formatBytes(usedBytes)} of ${formatBytes(quotaBytes)} (${Math.round(percent)}%)` : `${formatBytes(usedBytes)} used`}
      >
        {scale > 0 &&
          segments.map(({ key, label, bytes }) =>
            bytes > 0 ? (
              <div
                key={key}
                className={`ink-storage-usage-bar__seg ink-kind--${key}`}
                style={{ width: `${Math.max((bytes / scale) * 100, 0.75)}%` }}
                title={`${label}: ${formatBytes(bytes)}`}
              />
            ) : null,
          )}
      </div>
      {level && (
        <p className={cn('mt-2 text-[12.5px] font-medium', level === 'danger' ? 'text-[var(--danger-fg)]' : 'text-[var(--storage-warning-fg)]')} role="status">
          {level === 'danger'
            ? 'Your storage is almost full. Once it’s full you can’t create, copy or import documents, upload files or save named versions. Free up space by deleting documents (and emptying the trash), old named versions or unused files.'
            : `You’ve used ${Math.round(percent)}% of your storage.`}
        </p>
      )}

      <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2" aria-label="Storage by type">
        {segments.map(({ key, label, bytes }) => (
          <li key={key} className="flex items-center gap-2 text-[13px]">
            <span className={`ink-storage-dot ink-kind--${key}`} aria-hidden />
            <span className="text-[var(--text-2)]">{label}</span>
            <span className="tabular-nums text-[var(--muted)]">{formatBytes(bytes)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- documents

function DocumentsSection({ docs, total }: { docs: StorageUsage['largestDocs']; total: number }) {
  if (!docs.length) return null;
  return (
    <section aria-labelledby="storage-docs-heading">
      <div className="mb-3 flex items-baseline gap-2">
        <h2 id="storage-docs-heading" className="text-[15px] font-semibold">
          Largest documents
        </h2>
        {total > docs.length && (
          <span className="text-[12.5px] text-[var(--muted)]">
            Showing the {docs.length} largest of {total}
          </span>
        )}
      </div>
      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-sm)]">
        <table className="ink-storage-table w-full text-[13px]">
          <thead>
            <tr>
              <th scope="col">Document</th>
              <th scope="col" className="text-right">
                Content
              </th>
              <th scope="col" className="text-right">
                Version history
              </th>
              <th scope="col" className="text-right">
                Total <span className="sr-only">(sorted, largest first)</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id} data-testid="storage-doc-row">
                <td>
                  <span className="flex max-w-[26rem] items-center gap-2.5">
                    <span className="ink-storage-kind-icon ink-kind--documents" aria-hidden>
                      <FileText className="size-4" />
                    </span>
                    <Link to={`/d/${d.id}`} className="min-w-0 truncate font-medium text-[var(--text)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]" title={d.title}>
                      {d.title || 'Untitled document'}
                    </Link>
                    {d.trashed && <span className="shrink-0 rounded-full bg-[var(--surface-2)] px-1.5 py-px text-[11px] text-[var(--muted)]">In trash</span>}
                  </span>
                </td>
                <td className="whitespace-nowrap text-right tabular-nums text-[var(--text-2)]">{formatBytes(d.bytes)}</td>
                <td className="whitespace-nowrap text-right tabular-nums text-[var(--text-2)]">{formatBytes(d.versionBytes)}</td>
                <td className="whitespace-nowrap text-right tabular-nums text-[var(--text)]">{formatBytes(d.bytes + d.versionBytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- files

function FilesSection({
  files,
  total,
  onPreview,
  onDelete,
}: {
  files: StorageFile[];
  total: number;
  onPreview: (f: StorageFile) => void;
  onDelete: (f: StorageFile) => void;
}) {
  const sorted = useMemo(() => [...files].sort((a, b) => b.size - a.size || b.createdAt.localeCompare(a.createdAt)), [files]);

  return (
    <section aria-labelledby="storage-files-heading">
      <div className="mb-3 flex items-baseline gap-2">
        <h2 id="storage-files-heading" className="text-[15px] font-semibold">
          Files using storage
        </h2>
        {total > files.length && (
          <span className="text-[12.5px] text-[var(--muted)]">
            Showing the {files.length} largest of {total}
          </span>
        )}
      </div>
      {sorted.length === 0 ? (
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)]">
          <EmptyState
            compact
            icon={<HardDrive />}
            title="No files yet"
            description="Images, videos, audio and PDFs you add to documents will show up here."
          />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-sm)]">
          <table className="ink-storage-table w-full text-[13px]">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Kind</th>
                <th scope="col" className="text-right">
                  Size <span className="sr-only">(sorted, largest first)</span>
                </th>
                <th scope="col" className="max-md:hidden">
                  Used in
                </th>
                <th scope="col" className="max-sm:hidden">
                  Uploaded
                </th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((f) => (
                <FileRow key={f.id} file={f} onPreview={onPreview} onDelete={onDelete} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function FileRow({ file, onPreview, onDelete }: { file: StorageFile; onPreview: (f: StorageFile) => void; onDelete: (f: StorageFile) => void }) {
  const kind = kindOfMime(file.mime);
  const Icon = KIND_ICON[kind];
  const linked = file.docs.length > 0;
  const deleteHint = linked
    ? `Used in ${file.docs.length} ${file.docs.length === 1 ? 'document' : 'documents'}. Remove it from ${file.docs.length === 1 ? 'that document' : 'those documents'} to delete it.`
    : null;

  return (
    <tr data-testid="storage-row">
      <td>
        <button
          type="button"
          onClick={() => onPreview(file)}
          className="group flex max-w-[22rem] items-center gap-2.5 rounded-[var(--radius-sm)] text-left focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        >
          <span className={`ink-storage-kind-icon ink-kind--${kind}`} aria-hidden>
            <Icon className="size-4" />
          </span>
          <span className="min-w-0 truncate font-medium text-[var(--text)] group-hover:underline" title={file.name}>
            {file.name}
          </span>
        </button>
      </td>
      <td className="whitespace-nowrap text-[var(--text-2)]">
        {KIND_LABEL[kind]} <span className="text-[11.5px] text-[var(--muted)]">· {typeLabel(file)}</span>
      </td>
      <td className="whitespace-nowrap text-right tabular-nums text-[var(--text)]">{formatBytes(file.size)}</td>
      <td className="max-md:hidden">
        {linked ? (
          <ul className="flex flex-col gap-0.5">
            {file.docs.slice(0, 3).map((d) => (
              <li key={d.id} className="max-w-[14rem] truncate">
                <Link to={`/d/${d.id}`} className="text-[var(--accent)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]" title={d.title}>
                  {d.title || 'Untitled document'}
                </Link>
              </li>
            ))}
            {file.docs.length > 3 && <li className="text-[12px] text-[var(--muted)]">+{file.docs.length - 3} more</li>}
          </ul>
        ) : (
          <span className="text-[12.5px] text-[var(--muted)]">Not used in any document</span>
        )}
      </td>
      <td className="whitespace-nowrap text-[var(--text-2)] max-sm:hidden">{fmtDate(file.createdAt)}</td>
      <td>
        <div className="flex items-center justify-end gap-0.5">
          <IconButton aria-label={`Preview ${file.name}`} tooltip="Preview" onClick={() => onPreview(file)}>
            <Eye />
          </IconButton>
          <Tooltip content="Download">
            <a
              href={mediaUrl(file.id)}
              download={file.name}
              aria-label={`Download ${file.name}`}
              className={buttonClasses('ghost', 'sm', 'size-8 px-0')}
            >
              <Download />
            </a>
          </Tooltip>
          {deleteHint ? (
            // aria-disabled (not `disabled`) keeps it focusable/hoverable so the reason is reachable
            <IconButton
              aria-label={`Delete ${file.name}`}
              aria-disabled
              aria-description={deleteHint}
              tooltip={deleteHint}
              onClick={(e) => e.preventDefault()}
              className="cursor-not-allowed opacity-45 hover:bg-transparent"
            >
              <Trash2 />
            </IconButton>
          ) : (
            <IconButton aria-label={`Delete ${file.name}`} tooltip="Delete" onClick={() => onDelete(file)} className="hover:text-[var(--danger-fg)]">
              <Trash2 />
            </IconButton>
          )}
        </div>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------- dialogs

function PreviewDialog({ file, onClose }: { file: StorageFile | null; onClose: () => void }) {
  // keep the last file while the close animation runs
  const [last, setLast] = useState<StorageFile | null>(file);
  if (file && file !== last) setLast(file);
  const f = file ?? last;
  const kind = f ? kindOfMime(f.mime) : 'file';
  const isPdf = f?.mime === 'application/pdf';
  const url = f ? mediaUrl(f.id) : '';

  return (
    <Dialog
      open={!!file}
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      className="ink-storage-preview max-w-[min(1000px,calc(100vw-2rem))]"
      title={<span className="block truncate pr-2">{f?.name ?? 'Preview'}</span>}
      description={f ? `${KIND_LABEL[kind]} · ${typeLabel(f)} · ${formatBytes(f.size)} · uploaded ${fmtDate(f.createdAt)}` : undefined}
      footer={
        f && (
          <>
            <a href={url} target="_blank" rel="noopener" className={buttonClasses('ghost', 'md')}>
              <ExternalLink /> Open in new tab
            </a>
            <a href={url} download={f.name} className={buttonClasses('primary', 'md')}>
              <Download /> Download
            </a>
          </>
        )
      }
    >
      {f && (
        <div className="grid place-items-center rounded-[var(--radius-md)] bg-[var(--surface-2)] p-2">
          {kind === 'image' && <img src={url} alt={f.name} className="max-h-[56vh] max-w-full rounded-[var(--radius-sm)] object-contain" />}
          {kind === 'video' && (
            <video src={url} controls preload="metadata" className="max-h-[56vh] max-w-full rounded-[var(--radius-sm)] bg-black">
              <track kind="captions" />
            </video>
          )}
          {kind === 'audio' && <audio src={url} controls preload="metadata" className="my-8 w-full max-w-md" />}
          {isPdf && <iframe src={url} title={`PDF preview: ${f.name}`} className="h-[56vh] w-full rounded-[var(--radius-sm)] border-0 bg-white" />}
          {kind === 'file' && !isPdf && (
            <EmptyState compact icon={<FileIcon />} title="No preview available" description="Download the file to open it." />
          )}
        </div>
      )}
    </Dialog>
  );
}

function DeleteDialog({ file, onClose }: { file: StorageFile | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [last, setLast] = useState<StorageFile | null>(file);
  if (file && file !== last) setLast(file);
  const f = file ?? last;

  const del = useMutation({
    mutationFn: (id: string) => api.del(`/api/media/${encodeURIComponent(id)}`),
    onSuccess: () => {
      toast.success(`Deleted ${f?.name ?? 'file'}`);
      onClose();
    },
    onError: (e) => {
      toast.error(e instanceof ApiError ? e.message : 'Couldn’t delete the file. Try again.');
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) onClose();
    },
    onSettled: () => void invalidateStorage(qc),
  });

  return (
    <Dialog
      open={!!file}
      onOpenChange={(o) => !o && !del.isPending && onClose()}
      size="sm"
      title="Delete file?"
      description={
        f ? (
          <>
            <strong className="font-medium text-[var(--text)]">{f.name}</strong> ({formatBytes(f.size)}) will be permanently deleted and free up space. This can’t be
            undone.
          </>
        ) : undefined
      }
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={del.isPending}>Cancel</Button>
          </DialogClose>
          <Button variant="danger" icon={<Trash2 />} loading={del.isPending} onClick={() => f && del.mutate(f.id)}>
            Delete
          </Button>
        </>
      }
    />
  );
}

function LoadingState() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label="Loading storage">
      <Skeleton className="h-[148px] rounded-[var(--radius-lg)]" />
      <div className="flex flex-col gap-2">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-11 rounded-[var(--radius-md)]" />
        ))}
      </div>
    </div>
  );
}
