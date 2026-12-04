import { ChevronDown, Plus } from 'lucide-react';
import type { TemplateId } from '@inkwell/shared';
import { Spinner, cn } from '@/components/ui';
import { TEMPLATE_IDS, TEMPLATE_LABELS } from './constants';

/** Shared bar for mini-page "text lines". */
function L({ w, strong, className }: { w: string; strong?: boolean; className?: string }) {
  return (
    <div
      className={cn('h-[3px] rounded-full', strong ? 'bg-[var(--text-2)] opacity-70' : 'bg-[var(--paper-line)]', className)}
      style={{ width: w }}
    />
  );
}

export function TemplatePreview({ id }: { id: TemplateId }) {
  switch (id) {
    case 'blank':
      return (
        <div className="grid h-full place-items-center">
          <Plus className="size-8 text-[var(--accent)]" strokeWidth={1.5} />
        </div>
      );
    case 'resume':
      return (
        <div className="flex h-full flex-col gap-[5px] p-3">
          <div className="h-[6px] w-[55%] rounded-full bg-[var(--text)] opacity-80" />
          <L w="70%" />
          <div className="mt-1.5 h-px bg-[var(--paper-line)]" />
          <div className="mt-1 h-[3px] w-[30%] rounded-full bg-[var(--accent)]" />
          <L w="90%" /> <L w="84%" /> <L w="60%" />
          <div className="mt-1 h-[3px] w-[26%] rounded-full bg-[var(--accent)]" />
          <L w="88%" /> <L w="72%" />
          <div className="mt-1 h-[3px] w-[22%] rounded-full bg-[var(--accent)]" />
          <L w="80%" />
        </div>
      );
    case 'letter':
      return (
        <div className="flex h-full flex-col gap-[5px] p-3">
          <div className="flex justify-end">
            <div className="flex w-[40%] flex-col items-end gap-[4px]">
              <L w="100%" /> <L w="75%" />
            </div>
          </div>
          <L w="35%" className="mt-2" />
          <L w="22%" strong className="mt-2" />
          <L w="94%" /> <L w="90%" /> <L w="96%" /> <L w="58%" />
          <L w="92%" className="mt-1.5" /> <L w="70%" />
          <L w="24%" className="mt-2" />
          <div className="mt-0.5 font-serif text-[9px] italic leading-none text-[var(--text-2)] opacity-70">J. Rivera</div>
        </div>
      );
    case 'meeting-notes':
      return (
        <div className="flex h-full flex-col gap-[5px] p-3">
          <div className="h-[5px] w-[60%] rounded-full bg-[var(--text)] opacity-80" />
          <L w="40%" />
          {[78, 64, 70].map((w, i) => (
            <div key={i} className="mt-1 flex items-center gap-1.5">
              <span className={cn('size-[6px] rounded-[1.5px] border border-[var(--border-strong)]', i === 0 && 'border-[var(--accent)] bg-[var(--accent)]')} />
              <L w={`${w}%`} />
            </div>
          ))}
          <div className="mt-1.5 h-[3px] w-[28%] rounded-full bg-[var(--text-2)] opacity-60" />
          {[86, 74, 52].map((w, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <span className="size-[3px] rounded-full bg-[var(--muted)]" />
              <L w={`${w}%`} />
            </div>
          ))}
        </div>
      );
    case 'project-proposal':
      return (
        <div className="flex h-full flex-col">
          <div className="flex h-[38%] flex-col justify-end gap-[4px] bg-[var(--accent)] p-3">
            <div className="h-[5px] w-[70%] rounded-full bg-[var(--accent-fg)] opacity-90" />
            <div className="h-[3px] w-[45%] rounded-full bg-[var(--accent-fg)] opacity-60" />
          </div>
          <div className="flex flex-col gap-[5px] p-3">
            <L w="30%" strong /> <L w="92%" /> <L w="86%" /> <L w="64%" />
            <L w="26%" strong className="mt-1" /> <L w="90%" />
          </div>
        </div>
      );
  }
}

export function TemplateGallery({
  open,
  onToggle,
  onCreate,
  pending,
}: {
  open: boolean;
  onToggle: () => void;
  onCreate: (t: TemplateId) => void;
  pending: TemplateId | null;
}) {
  return (
    <section aria-labelledby="tpl-heading" className="border-b border-[var(--border)] bg-[var(--surface-2)]/60">
      <div className="mx-auto max-w-[1120px] px-4 py-4 sm:px-8">
        <div className="flex items-center justify-between">
          <h2 id="tpl-heading" className="text-[13px] font-medium text-[var(--text-2)]">
            Start a new document
          </h2>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-controls="tpl-strip"
            className="flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12.5px] text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            {open ? 'Hide templates' : 'Show templates'}
            <ChevronDown className={cn('size-3.5 transition-transform duration-150', open && 'rotate-180')} />
          </button>
        </div>
        {open && (
          <ul id="tpl-strip" className="iw-scroll -mx-1 mt-3 flex gap-4 overflow-x-auto px-1 pb-1">
            {TEMPLATE_IDS.map((id) => (
              <li key={id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => onCreate(id)}
                  disabled={pending !== null}
                  className="group flex w-[118px] flex-col gap-2 rounded-[var(--radius-md)] text-left disabled:cursor-progress"
                  aria-label={`Create ${TEMPLATE_LABELS[id]}`}
                >
                  <span
                    className={cn(
                      'iw-mini-page relative block aspect-[8.5/11] w-full overflow-hidden rounded-[4px] transition-[box-shadow,transform] duration-150',
                      'group-hover:shadow-[0_0_0_1.5px_var(--accent),var(--shadow-md)] group-focus-visible:shadow-[0_0_0_2px_var(--ring)]',
                    )}
                  >
                    <TemplatePreview id={id} />
                    {pending === id && (
                      <span className="absolute inset-0 grid place-items-center bg-[var(--surface)]/70 text-[var(--accent)]">
                        <Spinner size={20} label="Creating" />
                      </span>
                    )}
                  </span>
                  <span className="truncate text-[12.5px] font-medium text-[var(--text)]">{TEMPLATE_LABELS[id]}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
