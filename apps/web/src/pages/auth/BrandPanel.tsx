import { Sparkles } from 'lucide-react';
import { Logo } from '@/components/ui';

/**
 * Left-hand brand composition for the auth screens: a document mid-edit with two
 * collaborators' carets, a comment in the margin and an AI suggestion chip.
 * Pure CSS/SVG, decorative (aria-hidden), hidden below `lg`.
 */
export function BrandPanel() {
  return (
    <aside className="relative hidden min-w-0 overflow-hidden border-r border-[var(--border)] bg-[var(--canvas)] lg:flex lg:flex-col">
      {/* faint ruled backdrop */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          backgroundImage: 'radial-gradient(circle at 1px 1px, var(--paper-line) 1px, transparent 0)',
          backgroundSize: '22px 22px',
          maskImage: 'linear-gradient(to bottom, black, transparent 85%)',
        }}
      />

      <div className="relative px-10 pt-8">
        <Logo size={26} />
      </div>

      <div className="relative flex flex-1 items-center justify-center px-10 py-8" aria-hidden>
        <div className="relative w-full max-w-[460px]">
          {/* the page */}
          <div className="iw-mini-page relative rounded-[4px] px-10 pb-12 pt-10">
            <div className="font-serif text-[22px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text)]">
              Field notes: spring launch
            </div>
            <div className="mt-1.5 text-[11px] text-[var(--faint)]">Edited just now · 3 people here</div>

            <div className="mt-6 space-y-[7px] font-serif text-[12.5px] leading-[1.65] text-[var(--text-2)]">
              <p>
                We ship the new onboarding on the <span className="rounded-[2px] bg-[oklch(88%_0.09_95/0.55)] px-0.5">fourteenth</span>
                , pending the final copy pass. Support needs the
                <Caret color="#0d9488" name="Maya" />
                macros a week ahead.
              </p>
              <p>
                <span className="bg-[var(--accent-soft)] text-[var(--text)]">
                  The pricing page still reads like a feature list rather than an answer to the question people ask.
                </span>
                <Caret color="var(--accent)" name="You" />
              </p>
              <p>
                Open questions: who owns the launch email, and do we need a second
                <Caret color="#db2777" name="Jon" />
                review?
              </p>
            </div>

            {/* faux remaining lines */}
            <div className="mt-5 space-y-2.5">
              <div className="h-[6px] w-[92%] rounded-full bg-[var(--surface-3)]" />
              <div className="h-[6px] w-[78%] rounded-full bg-[var(--surface-3)]" />
              <div className="h-[6px] w-[85%] rounded-full bg-[var(--surface-3)]" />
              <div className="h-[6px] w-[40%] rounded-full bg-[var(--surface-3)]" />
            </div>
          </div>

          {/* AI suggestion chip, anchored under the selected sentence */}
          <div className="absolute -right-6 top-[54%] w-[250px] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow-lg)]">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--accent-soft-fg)]">
              <Sparkles className="size-3.5" />
              Suggested rewrite
            </div>
            <p className="mt-1.5 font-serif text-[12px] leading-[1.55] text-[var(--text)]">
              The pricing page lists features; it should answer “which plan is right for me?”
            </p>
            <div className="mt-2.5 flex gap-1.5">
              <span className="rounded-[5px] bg-[var(--accent)] px-2 py-1 text-[10.5px] font-medium text-[var(--accent-fg)]">Replace</span>
              <span className="rounded-[5px] border border-[var(--border)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-2)]">Insert below</span>
              <span className="px-1.5 py-1 text-[10.5px] font-medium text-[var(--muted)]">Discard</span>
            </div>
          </div>

          {/* margin comment */}
          <div className="absolute -left-8 top-[17%] flex w-[170px] gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-2.5 shadow-[var(--shadow-md)]">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#0d9488] text-[9px] font-semibold text-white">M</span>
            <div className="min-w-0">
              <div className="text-[10.5px] font-semibold text-[var(--text)]">Maya</div>
              <div className="mt-0.5 text-[10.5px] leading-snug text-[var(--text-2)]">Is the 14th confirmed with legal?</div>
            </div>
          </div>
        </div>
      </div>

      <div className="relative max-w-[480px] px-10 pb-10">
        <p className="text-[20px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text)]">
          One page, everyone on it.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
          Live cursors, comments and suggestions sit in the document, next to the writing.
        </p>
      </div>
    </aside>
  );
}

function Caret({ color, name }: { color: string; name: string }) {
  return (
    <span className="relative mx-[1px] inline-block h-[1.15em] w-[2px] translate-y-[0.2em] rounded-full" style={{ background: color }}>
      <span
        className="absolute -top-[15px] left-0 whitespace-nowrap rounded-[3px] rounded-bl-none px-1 py-[1px] font-sans text-[9.5px] font-semibold leading-tight text-white"
        style={{ background: color }}
      >
        {name}
      </span>
    </span>
  );
}
