/** Read and normalise the document's PageSetup from the Y meta map. */
import * as Y from 'yjs';
import { DEFAULT_PAGE_SETUP, PAGE_SIZES_IN, YMETA_MAP, type PageSetup } from '@inkwell/shared';

const clampMargin = (v: unknown, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 4 ? n : d;
};

export function normalizePageSetup(raw: unknown): PageSetup {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<PageSetup> & Record<string, unknown>;
  const m = (r.margins && typeof r.margins === 'object' ? r.margins : {}) as Partial<PageSetup['margins']>;
  const d = DEFAULT_PAGE_SETUP;
  const out: PageSetup = {
    pageless: !!r.pageless,
    size: r.size === 'a4' || r.size === 'letter' ? r.size : d.size,
    margins: {
      top: clampMargin(m.top, d.margins.top),
      right: clampMargin(m.right, d.margins.right),
      bottom: clampMargin(m.bottom, d.margins.bottom),
      left: clampMargin(m.left, d.margins.left),
    },
  };
  if (r.orientation === 'landscape' || r.orientation === 'portrait') out.orientation = r.orientation;
  if (typeof r.header === 'string' && r.header.trim()) out.header = r.header.slice(0, 500);
  if (typeof r.footer === 'string' && r.footer.trim()) out.footer = r.footer.slice(0, 500);
  if (r.pageNumbers) out.pageNumbers = true;
  if (r.differentFirstPage) out.differentFirstPage = true;
  return out;
}

export function pageSetupFromDoc(doc: Y.Doc): PageSetup {
  const v = doc.getMap(YMETA_MAP).get('pageSetup');
  return normalizePageSetup(v instanceof Y.Map ? v.toJSON() : v);
}

/** Physical page size in inches, orientation applied. */
export function pageSizeIn(ps: PageSetup): { w: number; h: number } {
  const s = PAGE_SIZES_IN[ps.size];
  return ps.orientation === 'landscape' ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
}

/** Footer text to show: explicit footer, else "{page} / {pages}" when pageNumbers is on. */
export function effectiveFooter(ps: PageSetup): string | undefined {
  return ps.footer ?? (ps.pageNumbers ? '{page} / {pages}' : undefined);
}

/** Split header/footer text into literal and token segments. */
export type Segment = { kind: 'text'; text: string } | { kind: 'page' } | { kind: 'pages' };
export function tokenize(text: string, title: string, date: string): Segment[] {
  const out: Segment[] = [];
  const re = /\{(page|pages|title|date)\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const push = (t: string) => {
    if (!t) return;
    const prev = out[out.length - 1];
    if (prev?.kind === 'text') prev.text += t;
    else out.push({ kind: 'text', text: t });
  };
  while ((m = re.exec(text))) {
    push(text.slice(last, m.index));
    if (m[1] === 'page') out.push({ kind: 'page' });
    else if (m[1] === 'pages') out.push({ kind: 'pages' });
    else push(m[1] === 'title' ? title : date);
    last = m.index + m[0].length;
  }
  push(text.slice(last));
  return out;
}

export const formatDate = (d = new Date()) => d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
