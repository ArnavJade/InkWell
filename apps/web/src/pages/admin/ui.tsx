/** Small building blocks shared by the admin panels. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Dialog, EmptyState, IconButton, Skeleton, cn } from '@/components/ui';
import { ApiError } from '@/lib/api';

// ---------------------------------------------------------------- formatting

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
export function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  let v = n;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${UNITS[i]}`;
}

export const GB = 1024 ** 3;

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const dateTimeFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const fmtDate = (iso: string | null | undefined) => (iso ? dateFmt.format(new Date(iso)) : '—');
export const fmtDateTime = (iso: string | null | undefined) => (iso ? dateTimeFmt.format(new Date(iso)) : '—');

export const errorMessage = (e: unknown) =>
  e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Something went wrong';

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ---------------------------------------------------------------- layout

export function PanelHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-[-0.015em] text-[var(--text)]">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-[var(--muted)]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Toolbar({ children }: { children: ReactNode }) {
  return <div className="mb-3 flex flex-wrap items-center gap-2">{children}</div>;
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'accent' | 'danger' | 'success'; children: ReactNode }) {
  const tones = {
    neutral: 'bg-[var(--surface-3)] text-[var(--text-2)]',
    accent: 'bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]',
    danger: 'bg-[var(--danger-soft)] text-[var(--danger-fg)]',
    success: 'bg-[var(--surface-3)] text-[var(--success)]',
  } as const;
  return (
    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] font-medium leading-4', tones[tone])}>{children}</span>
  );
}

// ---------------------------------------------------------------- tables

export interface Column {
  key: string;
  label: ReactNode;
  /** visually hidden header (e.g. actions column) */
  srOnly?: boolean;
  className?: string;
  align?: 'left' | 'right';
}

/**
 * Accessible data table: real <table> with caption, scoped column headers,
 * aria-busy while refetching, and loading / empty / error states.
 */
export function DataTable({
  caption,
  columns,
  loading,
  fetching,
  error,
  onRetry,
  empty,
  children,
}: {
  caption: string;
  columns: Column[];
  loading: boolean;
  fetching?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: ReactNode;
  /** rows (<tr>) */
  children: ReactNode;
}) {
  const hasRows = Array.isArray(children) ? children.length > 0 : !!children;
  return (
    <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-sm)]">
      <div className="iw-scroll overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13px]" aria-busy={loading || fetching || undefined}>
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-[var(--surface-2)] text-[12px] font-medium text-[var(--muted)]">
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn('whitespace-nowrap border-b border-[var(--border)] px-3 py-2 font-medium', c.align === 'right' && 'text-right', c.className)}
                >
                  {c.srOnly ? <span className="sr-only">{c.label}</span> : c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={cn('transition-opacity', fetching && !loading && 'opacity-60')}>
            {loading
              ? Array.from({ length: 5 }, (_, i) => (
                  <tr key={i}>
                    {columns.map((c) => (
                      <td key={c.key} className="border-b border-[var(--border)] px-3 py-3">
                        <Skeleton className="h-3.5 w-full max-w-40 rounded" />
                      </td>
                    ))}
                  </tr>
                ))
              : error
                ? null
                : children}
          </tbody>
        </table>
      </div>
      {!loading && error != null && (
        <div role="alert" className="flex flex-col items-center gap-3 px-4 py-10 text-center text-[13px] text-[var(--danger-fg)]">
          <span className="flex items-center gap-2">
            <AlertTriangle className="size-4" /> {errorMessage(error)}
          </span>
          {onRetry && (
            <Button size="sm" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      )}
      {!loading && error == null && !hasRows && <div className="px-4">{empty ?? <EmptyState compact title="Nothing here" />}</div>}
    </div>
  );
}

export const tdClass = 'border-b border-[var(--border)] px-3 py-2.5 align-middle text-[var(--text)]';

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  label,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
  label: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav aria-label={`${label} pagination`} className="mt-3 flex items-center justify-between gap-3 text-[12.5px] text-[var(--muted)]">
      <span aria-live="polite">
        {total === 0 ? 'No results' : `${from}–${to} of ${total}`}
      </span>
      <div className="flex items-center gap-1">
        <IconButton aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft />
        </IconButton>
        <span className="px-1 tabular-nums">
          Page {Math.min(page, pages)} of {pages}
        </span>
        <IconButton aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight />
        </IconButton>
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------- confirm dialog

export interface ConfirmState {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  run: () => Promise<unknown>;
  /** Row key whose actions button gets focus back when the dialog closes. */
  returnFocusTo?: string;
}

/**
 * Dialogs opened from a row's actions menu have no trigger of their own (the
 * menu item that opened them is gone), so Radix would drop focus on <body>.
 * Return it to the row's actions button (tagged `data-row-actions={key}`) or,
 * when the row disappeared (e.g. a deleted user), to the admin main region.
 */
export function returnFocusToRow(key: string | undefined) {
  return (e: Event) => {
    e.preventDefault();
    const el =
      (key ? document.querySelector<HTMLElement>(`[data-row-actions="${CSS.escape(key)}"]`) : null) ??
      document.getElementById('admin-main');
    el?.focus();
  };
}

/** Controlled confirmation dialog; `state` null = closed. */
export function ConfirmDialog({ state, onClose }: { state: ConfirmState | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // `state` is already null when Radix asks where focus should go.
  const lastKey = useRef<string | undefined>(undefined);
  if (state) lastKey.current = state.returnFocusTo;
  useEffect(() => {
    if (state) setErr(null);
  }, [state]);
  return (
    <Dialog
      open={!!state}
      onCloseAutoFocus={(e) => returnFocusToRow(lastKey.current)(e)}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={state?.title ?? ''}
      description={state?.description}
      size="sm"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={state?.danger ? 'danger' : 'primary'}
            loading={busy}
            onClick={async () => {
              if (!state) return;
              setBusy(true);
              setErr(null);
              try {
                await state.run();
                onClose();
              } catch (e) {
                setErr(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {state?.confirmLabel}
          </Button>
        </>
      }
    >
      {err && (
        <p role="alert" className="text-[13px] text-[var(--danger-fg)]">
          {err}
        </p>
      )}
    </Dialog>
  );
}

/** Native select styled like the kit's inputs (used inside forms/filters). */
export const selectClass =
  'h-9 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-2.5 text-sm text-[var(--text)] shadow-[var(--shadow-sm)] ' +
  'hover:border-[var(--border-strong)] focus:border-[var(--ring)] focus:outline-none focus:ring-3 focus:ring-[var(--ring)]/20';
