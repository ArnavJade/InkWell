import { useEffect, useId, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { AdminSettings, ShareRole } from '@inkwell/shared';
import { Button, Input, Skeleton, toast } from '@/components/ui';
import { useAdminSettings, useSaveSettings } from './api';
import { GB, PanelHeader, errorMessage, selectClass } from './ui';

const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function Row({ title, description, children, htmlFor }: { title: string; description: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-3 border-b border-[var(--border)] py-5 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-8">
      <div className="min-w-0 sm:max-w-md">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="text-sm font-medium text-[var(--text)]">
            {title}
          </label>
        ) : (
          <div className="text-sm font-medium text-[var(--text)]">{title}</div>
        )}
        <p className="mt-1 text-[13px] leading-relaxed text-[var(--muted)]">{description}</p>
      </div>
      <div className="shrink-0 sm:w-80">{children}</div>
    </div>
  );
}

function Switch({ id, checked, onChange, label }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] ${
        checked ? 'bg-[var(--accent)]' : 'bg-[var(--surface-3)]'
      }`}
    >
      <span className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
    </button>
  );
}

function DomainChips({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const id = useId();
  const [draft, setDraft] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const add = () => {
    const parts = draft
      .split(/[\s,;]+/)
      .map((d) => d.trim().toLowerCase().replace(/^@+/, '').replace(/^\.+/, ''))
      .filter(Boolean);
    if (!parts.length) return;
    const bad = parts.find((p) => !DOMAIN_RE.test(p));
    if (bad) {
      setErr(`"${bad}" is not a valid domain`);
      return;
    }
    onChange([...new Set([...value, ...parts])]);
    setDraft('');
    setErr(null);
  };
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label="Allowed domains" className="flex flex-wrap gap-1.5 empty:hidden">
        {value.map((d) => (
          <li key={d} className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] py-0.5 pl-2.5 pr-1 text-[12.5px] text-[var(--accent-soft-fg)]">
            {d}
            <button
              type="button"
              aria-label={`Remove ${d}`}
              onClick={() => onChange(value.filter((x) => x !== d))}
              className="grid size-5 place-items-center rounded-full hover:bg-black/10 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
            >
              <X className="size-3" />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Input
          id={id}
          aria-label="Add domain"
          aria-invalid={!!err || undefined}
          aria-describedby={err ? `${id}-err` : undefined}
          placeholder="example.com"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setErr(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add();
            } else if (e.key === 'Backspace' && !draft && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={() => draft.trim() && add()}
        />
        <Button onClick={add} disabled={!draft.trim()}>
          Add
        </Button>
      </div>
      {err ? (
        <p id={`${id}-err`} role="alert" className="text-[12.5px] text-[var(--danger-fg)]">
          {err}
        </p>
      ) : (
        <p className="text-[12.5px] text-[var(--muted)]">{value.length ? 'Subdomains are included.' : 'Any domain is allowed.'}</p>
      )}
    </div>
  );
}

export default function PolicyPanel() {
  const { data, isLoading, error, refetch } = useAdminSettings();
  const save = useSaveSettings();
  const [form, setForm] = useState<AdminSettings | null>(null);
  const [quotaGb, setQuotaGb] = useState('');
  const ids = { signup: useId(), links: useId(), role: useId(), quota: useId(), unlimited: useId() };

  useEffect(() => {
    if (data) {
      setForm(data);
      setQuotaGb(data.defaultQuotaBytes ? String(+(data.defaultQuotaBytes / GB).toFixed(2)) : '');
    }
  }, [data]);

  if (error)
    return (
      <section>
        <PanelHeader title="Sharing & policy" />
        <div role="alert" className="flex items-center gap-3 text-[13px] text-[var(--danger-fg)]">
          {errorMessage(error)}
          <Button size="sm" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      </section>
    );
  if (isLoading || !form)
    return (
      <section aria-busy>
        <PanelHeader title="Sharing & policy" />
        <Skeleton className="h-80 rounded-[var(--radius-lg)]" />
      </section>
    );

  const unlimited = form.defaultQuotaBytes === 0;
  const quotaNum = Number(quotaGb);
  const quotaInvalid = !unlimited && (!Number.isFinite(quotaNum) || quotaNum <= 0);
  const nextQuota = unlimited ? 0 : Math.round(quotaNum * GB);
  const dirty =
    !!data &&
    (form.signupAllowed !== data.signupAllowed ||
      form.linkSharingAllowed !== data.linkSharingAllowed ||
      form.maxLinkRole !== data.maxLinkRole ||
      form.allowedShareDomains.join() !== data.allowedShareDomains.join() ||
      (!quotaInvalid && nextQuota !== data.defaultQuotaBytes));

  const set = <K extends keyof AdminSettings>(k: K, v: AdminSettings[K]) => setForm({ ...form, [k]: v });

  return (
    <section>
      <PanelHeader title="Sharing & policy" description="Platform-wide rules. Changes apply immediately, including to open documents." />
      <form
        // Validation is done in JS (quotaInvalid) with an accessible message; native
        // constraint validation would silently block submit on e.g. step mismatches.
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (quotaInvalid) return;
          try {
            await save.mutateAsync({ ...form, defaultQuotaBytes: nextQuota });
            toast.success('Policy saved');
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
        className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-5 shadow-[var(--shadow-sm)]"
      >
        <Row title="Allow new sign-ups" description="When off, nobody can create a new account (email or Google). Existing users are unaffected." htmlFor={ids.signup}>
          <Switch id={ids.signup} label="Allow new sign-ups" checked={form.signupAllowed} onChange={(v) => set('signupAllowed', v)} />
        </Row>
        <Row
          title="Allow link sharing"
          description={'When off, every "Anyone with the link" setting stops working. Direct shares keep working.'}
          htmlFor={ids.links}
        >
          <Switch id={ids.links} label="Allow link sharing" checked={form.linkSharingAllowed} onChange={(v) => set('linkSharingAllowed', v)} />
        </Row>
        <Row title="Maximum link role" description="Links set to a higher role are capped to this role." htmlFor={ids.role}>
          <select
            id={ids.role}
            className={`${selectClass} w-full`}
            value={form.maxLinkRole}
            disabled={!form.linkSharingAllowed}
            onChange={(e) => set('maxLinkRole', e.target.value as ShareRole)}
          >
            <option value="viewer">Viewer</option>
            <option value="commenter">Commenter</option>
            <option value="editor">Editor</option>
          </select>
        </Row>
        <Row title="Allowed sharing domains" description="Restrict who documents can be shared with by email domain. Leave empty to allow any domain.">
          <DomainChips value={form.allowedShareDomains} onChange={(v) => set('allowedShareDomains', v)} />
        </Row>
        <Row title="Default storage quota" description="Applies to users without a custom quota." htmlFor={ids.quota}>
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Input
                id={ids.quota}
                type="number"
                min={0.01}
                step="any"
                inputMode="decimal"
                value={unlimited ? '' : quotaGb}
                disabled={unlimited}
                invalid={quotaInvalid}
                onChange={(e) => setQuotaGb(e.target.value)}
                aria-describedby={`${ids.quota}-unit`}
                className="w-32"
              />
              <span id={`${ids.quota}-unit`} className="text-[13px] text-[var(--muted)]">
                GB
              </span>
            </div>
            <label htmlFor={ids.unlimited} className="flex items-center gap-2 text-[13px]">
              <input
                id={ids.unlimited}
                type="checkbox"
                checked={unlimited}
                className="accent-[var(--accent)]"
                onChange={(e) => {
                  if (e.target.checked) set('defaultQuotaBytes', 0);
                  else {
                    if (!quotaGb) setQuotaGb('5');
                    set('defaultQuotaBytes', Math.round((Number(quotaGb) || 5) * GB));
                  }
                }}
              />
              Unlimited
            </label>
            {quotaInvalid && <p className="text-[12.5px] text-[var(--danger-fg)]">Enter a positive number of gigabytes.</p>}
          </div>
        </Row>
        <div className="flex justify-end gap-2 border-t border-[var(--border)] py-4">
          <Button
            disabled={!dirty || save.isPending}
            onClick={() => {
              if (!data) return;
              setForm(data);
              setQuotaGb(data.defaultQuotaBytes ? String(+(data.defaultQuotaBytes / GB).toFixed(2)) : '');
            }}
          >
            Discard
          </Button>
          <Button type="submit" variant="primary" disabled={!dirty || quotaInvalid} loading={save.isPending}>
            Save changes
          </Button>
        </div>
      </form>
    </section>
  );
}
