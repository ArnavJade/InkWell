/** Page setup helpers: normalisation of the Y meta value and page geometry. */
import { DEFAULT_PAGE_SETUP, PAGE_SIZES_IN, type PageSetup } from '@inkwell/shared';

export const CSS_PX_PER_IN = 96;

const clampMargin = (n: unknown, fallback: number) => {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  return Math.min(3, Math.max(0, Math.round(v * 100) / 100));
};

/** Accepts anything stored in meta.pageSetup (older docs may hold partial objects). */
export function normalizePageSetup(raw: unknown): PageSetup {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<PageSetup>;
  const m = (r.margins ?? {}) as Partial<PageSetup['margins']>;
  const d = DEFAULT_PAGE_SETUP.margins;
  return {
    pageless: typeof r.pageless === 'boolean' ? r.pageless : DEFAULT_PAGE_SETUP.pageless,
    size: r.size === 'a4' || r.size === 'letter' ? r.size : DEFAULT_PAGE_SETUP.size,
    margins: {
      top: clampMargin(m.top, d.top),
      right: clampMargin(m.right, d.right),
      bottom: clampMargin(m.bottom, d.bottom),
      left: clampMargin(m.left, d.left),
    },
    orientation: r.orientation === 'landscape' ? 'landscape' : 'portrait',
    header: typeof r.header === 'string' ? r.header : '',
    footer: typeof r.footer === 'string' ? r.footer : '',
    pageNumbers: !!r.pageNumbers,
    differentFirstPage: !!r.differentFirstPage,
  };
}

/** Page dimensions in inches, honouring orientation. */
export function pageInches(ps: PageSetup): { w: number; h: number } {
  const s = PAGE_SIZES_IN[ps.size];
  return ps.orientation === 'landscape' ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
}

/** Replace {page} {pages} {title} {date} tokens in header/footer text. */
export function renderTokens(text: string, v: { page: number | string; pages: number | string; title: string; date?: Date }): string {
  const date = (v.date ?? new Date()).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  return text
    .replace(/\{page\}/g, String(v.page))
    .replace(/\{pages\}/g, String(v.pages))
    .replace(/\{title\}/g, v.title)
    .replace(/\{date\}/g, date);
}
