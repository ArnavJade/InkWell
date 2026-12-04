import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { Dialog, Input, Kbd } from '@/components/ui';
import { SHORTCUT_GROUPS } from '../extensions/shortcuts';

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return SHORTCUT_GROUPS;
    return SHORTCUT_GROUPS.map((g) => ({ ...g, items: g.items.filter(([label, keys]) => `${label} ${keys}`.toLowerCase().includes(needle)) })).filter((g) => g.items.length);
  }, [q]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && (onClose(), setQ(''))} title="Keyboard shortcuts" size="xl">
      <div className="pb-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} leading={<Search />} placeholder="Search shortcuts" aria-label="Search shortcuts" autoFocus />
        {groups.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-[var(--muted)]">No shortcuts match “{q}”.</p>
        ) : (
          <div className="mt-4 grid gap-x-8 gap-y-5 sm:grid-cols-2">
            {groups.map((g) => (
              <section key={g.title} aria-labelledby={`sc-${g.title}`}>
                <h3 id={`sc-${g.title}`} className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                  {g.title}
                </h3>
                <dl className="flex flex-col">
                  {g.items.map(([label, keys]) => (
                    <div key={label} className="flex items-center justify-between gap-4 border-b border-[var(--border)] py-1.5 last:border-0">
                      <dt className="text-[13px] text-[var(--text-2)]">{label}</dt>
                      <dd className="flex shrink-0 flex-wrap justify-end gap-1">
                        {keys.split(' / ').map((k) => (
                          <Kbd key={k}>{k}</Kbd>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
