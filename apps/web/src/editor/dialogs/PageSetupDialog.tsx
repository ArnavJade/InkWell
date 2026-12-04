import { useEffect, useId, useState } from 'react';
import type * as Y from 'yjs';
import type { PageSetup } from '@inkwell/shared';
import { DEFAULT_PAGE_SETUP } from '@inkwell/shared';
import { Button, Dialog, Input, Select } from '@/components/ui';
import { cn } from '@/components/ui/cn';
import { normalizePageSetup } from '../pageSetup';

type MarginKey = keyof PageSetup['margins'];
const MARGINS: Array<[MarginKey, string]> = [
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['left', 'Left'],
  ['right', 'Right'],
];

function Field({ label, children, id }: { label: string; children: React.ReactNode; id?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[12.5px] font-medium text-[var(--text-2)]">
        {label}
      </label>
      {children}
    </div>
  );
}

function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <label className={cn('flex items-center gap-2 text-[13px] text-[var(--text-2)]', disabled && 'opacity-50')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-[var(--accent)]" />
      {children}
    </label>
  );
}

/** File → Page setup. Writes `meta.pageSetup` (synced live to every collaborator and used by PDF/DOCX export). */
export function PageSetupDialog({ meta, open, onClose, canEdit }: { meta: Y.Map<unknown>; open: boolean; onClose: () => void; canEdit: boolean }) {
  const [ps, setPs] = useState<PageSetup>(() => normalizePageSetup(meta.get('pageSetup')));
  const [marginText, setMarginText] = useState<Record<MarginKey, string>>({ top: '1', bottom: '1', left: '1', right: '1' });
  const ids = useId();

  useEffect(() => {
    if (!open) return;
    const cur = normalizePageSetup(meta.get('pageSetup'));
    setPs(cur);
    setMarginText({ top: String(cur.margins.top), bottom: String(cur.margins.bottom), left: String(cur.margins.left), right: String(cur.margins.right) });
  }, [open, meta]);

  const marginErr = (k: MarginKey) => {
    const n = Number(marginText[k]);
    return marginText[k].trim() === '' || !Number.isFinite(n) || n < 0 || n > 3;
  };
  const invalid = MARGINS.some(([k]) => marginErr(k));

  const save = () => {
    if (!canEdit || invalid) return;
    const next: PageSetup = {
      ...ps,
      margins: { top: Number(marginText.top), bottom: Number(marginText.bottom), left: Number(marginText.left), right: Number(marginText.right) },
      header: ps.header?.slice(0, 300) ?? '',
      footer: ps.footer?.slice(0, 300) ?? '',
    };
    meta.set('pageSetup', next);
    onClose();
  };

  const reset = () => {
    const d = normalizePageSetup(DEFAULT_PAGE_SETUP);
    setPs(d);
    setMarginText({ top: '1', bottom: '1', left: '1', right: '1' });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Page setup"
      description={canEdit ? 'Applies to everyone viewing this document, and to PDF, DOCX and print output.' : 'Only editors can change page setup.'}
      size="lg"
      footer={
        <>
          <Button variant="ghost" className="mr-auto" onClick={reset} disabled={!canEdit}>
            Reset to defaults
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save} disabled={!canEdit || invalid}>
            OK
          </Button>
        </>
      }
    >
      <fieldset disabled={!canEdit} className="flex flex-col gap-4 pb-1">
        <div role="radiogroup" aria-label="Layout" className="grid grid-cols-2 gap-2">
          {[
            [false, 'Pages', 'Fixed page size with margins, headers and footers'],
            [true, 'Pageless', 'One continuous page that fills the window'],
          ].map(([v, title, desc]) => (
            <button
              key={String(title)}
              type="button"
              role="radio"
              aria-checked={ps.pageless === v}
              onClick={() => setPs({ ...ps, pageless: v as boolean })}
              className={cn(
                'rounded-[var(--radius-md)] border p-3 text-left',
                ps.pageless === v ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border)] hover:bg-[var(--surface-hover)]',
              )}
            >
              <div className="text-[13px] font-medium">{title as string}</div>
              <div className="text-[12px] text-[var(--muted)]">{desc as string}</div>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Paper size">
            <Select
              aria-label="Paper size"
              value={ps.size}
              onValueChange={(size) => setPs({ ...ps, size })}
              options={[
                { value: 'letter', label: 'Letter (8.5" × 11")' },
                { value: 'a4', label: 'A4 (8.27" × 11.69")' },
              ]}
            />
          </Field>
          <Field label="Orientation">
            <Select
              aria-label="Orientation"
              value={ps.orientation ?? 'portrait'}
              onValueChange={(orientation) => setPs({ ...ps, orientation })}
              options={[
                { value: 'portrait', label: 'Portrait' },
                { value: 'landscape', label: 'Landscape' },
              ]}
            />
          </Field>
        </div>

        <div>
          <div className="mb-1 text-[12.5px] font-medium text-[var(--text-2)]">Margins (inches)</div>
          <div className="grid grid-cols-4 gap-2">
            {MARGINS.map(([k, label]) => (
              <Field key={k} label={label} id={`${ids}-${k}`}>
                <Input
                  id={`${ids}-${k}`}
                  inputMode="decimal"
                  value={marginText[k]}
                  invalid={marginErr(k)}
                  onChange={(e) => setMarginText({ ...marginText, [k]: e.target.value.replace(/[^\d.]/g, '').slice(0, 4) })}
                />
              </Field>
            ))}
          </div>
          {invalid && <p className="mt-1 text-[12px] text-[var(--danger-fg)]">Margins must be between 0 and 3 inches.</p>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Header" id={`${ids}-h`}>
            <Input id={`${ids}-h`} value={ps.header ?? ''} maxLength={300} placeholder="e.g. {title}" onChange={(e) => setPs({ ...ps, header: e.target.value })} />
          </Field>
          <Field label="Footer" id={`${ids}-f`}>
            <Input id={`${ids}-f`} value={ps.footer ?? ''} maxLength={300} placeholder="e.g. Page {page} of {pages}" onChange={(e) => setPs({ ...ps, footer: e.target.value })} />
          </Field>
        </div>
        <p className="-mt-2 text-[12px] text-[var(--muted)]">
          Tokens: <code>{'{page}'}</code> <code>{'{pages}'}</code> <code>{'{title}'}</code> <code>{'{date}'}</code>
        </p>
        <div className="flex flex-col gap-2">
          <Check checked={!!ps.pageNumbers} onChange={(pageNumbers) => setPs({ ...ps, pageNumbers })}>
            Show page numbers (bottom centre, when the footer is empty)
          </Check>
          <Check checked={!!ps.differentFirstPage} onChange={(differentFirstPage) => setPs({ ...ps, differentFirstPage })}>
            Different first page (no header or footer on page 1)
          </Check>
        </div>
      </fieldset>
    </Dialog>
  );
}
