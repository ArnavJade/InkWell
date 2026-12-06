/**
 * Server-side PDF export: ProseMirror JSON → print XHTML (render.ts) → headless
 * Chromium (playwright-core) → PDF.
 *
 * - Media is inlined as data URIs through `MediaFiles`, which enforces the
 *   media read rule for the exporting user (no inlining of foreign media).
 * - The page is rendered with JavaScript disabled and every network request
 *   aborted (no SSRF from the server, no scripts from document content).
 * - Header/footer: CSS `@page` margin boxes (Chromium ≥ 131: real counters,
 *   `@page :first` for "different first page"); older Chromium builds fall
 *   back to `headerTemplate`/`footerTemplate` (no first-page distinction).
 * - If Chromium cannot be launched for any reason the caller gets
 *   `{ fallback: true }` and the route answers 501 `{ fallback: 'print' }`.
 */
import fs from 'node:fs';
import type { Browser, LaunchOptions } from 'playwright-core';
import type { PageSetup } from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import type { PMJson } from '../lib/ydoc.ts';
import { DOC_CSS, esc, katexInlineCss, renderDocument } from './render.ts';
import { MediaFiles } from './mediaFiles.ts';
import { effectiveFooter, formatDate, pageSizeIn, tokenize, type Segment } from './pageSetup.ts';

export interface PdfExportOptions {
  title: string;
  db: DB;
  uploadsDir: string;
  webOrigin: string;
  /** normalized page setup (see pageSetupFromDoc) */
  pageSetup: PageSetup;
  /** exporting user: media they cannot read is never inlined */
  userId: string | null;
  /** optional logger (Fastify's req.log) */
  log?: { warn: (obj: unknown, msg?: string) => void };
  /** override the clock for {date} (tests) */
  now?: Date;
}

/** Thrown when Chromium is unavailable; mapped to a 501 print fallback. */
export class ChromiumUnavailableError extends Error {
  constructor(cause: unknown) {
    super(`Chromium unavailable: ${(cause as Error)?.message ?? String(cause)}`);
    this.name = 'ChromiumUnavailableError';
  }
}

// ---------------------------------------------------------------- browser pool

const MAX_CONCURRENT = 2;
const IDLE_CLOSE_MS = 60_000;
/** After a failed launch, don't retry for this long (each attempt can take seconds). */
const LAUNCH_RETRY_MS = 30_000;
/** A 7,700-page text doc takes ~2 min to lay out and print on a fast machine. */
const RENDER_TIMEOUT_MS = 10 * 60_000;

let browserPromise: Promise<Browser> | null = null;
let lastLaunchFailure: { at: number; error: unknown } | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let active = 0;
const waiters: Array<() => void> = [];

function acquire(): Promise<void> {
  if (active < MAX_CONCURRENT) {
    active++;
    return Promise.resolve();
  }
  return new Promise((resolve) => waiters.push(resolve));
}

function release() {
  const next = waiters.shift();
  if (next) next(); // hand the slot over
  else active--;
}

async function getBrowser(): Promise<Browser> {
  if (browserPromise) return browserPromise;
  if (lastLaunchFailure && Date.now() - lastLaunchFailure.at < LAUNCH_RETRY_MS) throw new ChromiumUnavailableError(lastLaunchFailure.error);
  const launch = async () => {
    const { chromium } = await import('playwright-core');
    const opts: LaunchOptions = { headless: true, args: ['--disable-dev-shm-usage', '--disable-gpu'] };
    const exe = process.env.PDF_CHROMIUM_PATH;
    if (exe) {
      if (!fs.existsSync(exe)) throw new Error(`PDF_CHROMIUM_PATH does not exist: ${exe}`);
      opts.executablePath = exe;
    }
    const b = await chromium.launch(opts);
    b.on('disconnected', () => {
      // a crashed / closed browser is relaunched on the next export
      if (currentBrowser === b) {
        currentBrowser = null;
        browserPromise = null;
      }
    });
    currentBrowser = b;
    return b;
  };
  browserPromise = launch().catch((err) => {
    browserPromise = null;
    lastLaunchFailure = { at: Date.now(), error: err };
    throw new ChromiumUnavailableError(err);
  });
  const b = await browserPromise;
  lastLaunchFailure = null;
  return b;
}

let currentBrowser: Browser | null = null;

function scheduleIdleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (active === 0) void closePdfBrowser();
  }, IDLE_CLOSE_MS);
  idleTimer.unref?.();
}

/** Close the shared browser (server shutdown, tests). */
export async function closePdfBrowser(): Promise<void> {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const p = browserPromise;
  browserPromise = null;
  currentBrowser = null;
  const b = p ? await p.catch(() => null) : null;
  await b?.close().catch(() => undefined);
}

// ---------------------------------------------------------------- header / footer

const IN = (n: number) => `${Math.round(n * 1000) / 1000}in`;
const HF_FONT = `'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;

/** A CSS string literal that is safe inside <style> (no quote / newline / tag breakout). */
function cssString(s: string): string {
  return `"${s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n|\r/g, ' ')
    .replace(/</g, '\\3C ')
    .replace(/>/g, '\\3E ')}"`;
}

/** `content:` value for a CSS margin box. */
export function marginBoxContent(segs: Segment[]): string {
  return segs.map((s) => (s.kind === 'text' ? cssString(s.text) : s.kind === 'page' ? 'counter(page)' : 'counter(pages)')).join(' ') || '""';
}

/** Chromium header/footer template (separate document: page CSS does not apply; default font-size is ~0). */
export function templateHtml(segs: Segment[], ps: PageSetup): string {
  const inner = segs
    .map((s) => (s.kind === 'text' ? esc(s.text) : s.kind === 'page' ? '<span class="pageNumber"></span>' : '<span class="totalPages"></span>'))
    .join('');
  return `<div style="font-size:9pt;font-family:${esc(HF_FONT)};color:#666;-webkit-print-color-adjust:exact;width:100%;box-sizing:border-box;padding:0 ${IN(ps.margins.right)} 0 ${IN(ps.margins.left)};text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${inner}</div>`;
}

interface HeaderFooter {
  header?: Segment[];
  footer?: Segment[];
}

function headerFooter(ps: PageSetup, title: string, date: string): HeaderFooter {
  if (ps.pageless) return {};
  const footer = effectiveFooter(ps);
  return {
    header: ps.header ? tokenize(ps.header, title, date) : undefined,
    footer: footer ? tokenize(footer, title, date) : undefined,
  };
}

/** Chromium 131 shipped CSS @page margin boxes (with counter(pages)). */
function supportsMarginBoxes(version: string): boolean {
  return Number(/^(\d+)/.exec(version)?.[1] ?? 0) >= 131;
}

// ---------------------------------------------------------------- html

export function buildPrintHtml(json: PMJson, opts: PdfExportOptions, mode: 'margin-boxes' | 'templates'): string {
  const ps = opts.pageSetup;
  const media = new MediaFiles(opts.db, opts.uploadsDir, opts.userId);
  const origin = opts.webOrigin.replace(/\/+$/, '');
  const { body, hasMath } = renderDocument(json, {
    math: 'html',
    resolveImage: (src) => media.dataUri(src),
    absoluteUrl: (src) => (src.startsWith('/') && !src.startsWith('//') ? origin + src : src),
    mediaName: (src) => media.row(src)?.name ?? null,
  });
  const { w, h } = pageSizeIn(ps);
  const m = ps.margins;
  const hf = headerFooter(ps, opts.title, formatDate(opts.now));
  let pageCss = `@page { size: ${IN(w)} ${IN(h)}; margin: ${IN(m.top)} ${IN(m.right)} ${IN(m.bottom)} ${IN(m.left)};`;
  if (mode === 'margin-boxes') {
    const box = `font-family: ${HF_FONT}; font-size: 9pt; color: #666;`;
    if (hf.header) pageCss += ` @top-center { content: ${marginBoxContent(hf.header)}; ${box} vertical-align: middle; }`;
    if (hf.footer) pageCss += ` @bottom-center { content: ${marginBoxContent(hf.footer)}; ${box} vertical-align: middle; }`;
  }
  pageCss += ' }';
  if (mode === 'margin-boxes' && ps.differentFirstPage && (hf.header || hf.footer)) {
    pageCss += ' @page :first { @top-center { content: none; } @bottom-center { content: none; } }';
  }
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/><title>${esc(opts.title)}</title>
<style>
${hasMath ? katexInlineCss() : ''}
${DOC_CSS}
${pageCss}
html, body { margin: 0; padding: 0; background: #fff; }
a { word-break: break-word; }
.katex-display { overflow: hidden; }
</style></head>
<body>
<main>
${body}
</main>
</body></html>`;
}

// ---------------------------------------------------------------- export

export async function jsonToPdf(json: PMJson, opts: PdfExportOptions): Promise<Buffer> {
  await acquire();
  try {
    const browser = await getBrowser();
    const mode = supportsMarginBoxes(browser.version()) ? 'margin-boxes' : 'templates';
    const html = buildPrintHtml(json, opts, mode);
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    try {
      // documents may reference arbitrary URLs: the server must not fetch them
      await context.route('**/*', (route) => route.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(RENDER_TIMEOUT_MS);
      await page.setContent(html, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS });
      const ps = opts.pageSetup;
      const { w, h } = pageSizeIn(ps);
      const base = { width: IN(w), height: IN(h), printBackground: true, preferCSSPageSize: true, tagged: true, outline: true };
      let pdf: Buffer;
      if (mode === 'margin-boxes') {
        pdf = await page.pdf(base);
      } else {
        const hf = headerFooter(ps, opts.title, formatDate(opts.now));
        if (ps.differentFirstPage && (hf.header || hf.footer)) opts.log?.warn({ version: browser.version() }, 'pdf: Chromium < 131, "different first page" not supported');
        const m = ps.margins;
        pdf = await page.pdf({
          ...base,
          margin: { top: IN(m.top), right: IN(m.right), bottom: IN(m.bottom), left: IN(m.left) },
          displayHeaderFooter: !!(hf.header || hf.footer),
          headerTemplate: hf.header ? templateHtml(hf.header, ps) : '<span></span>',
          footerTemplate: hf.footer ? templateHtml(hf.footer, ps) : '<span></span>',
        });
      }
      return Buffer.from(pdf);
    } finally {
      await context.close().catch(() => undefined);
    }
  } finally {
    release();
    scheduleIdleClose();
  }
}

export async function exportPdfOrFallback(json: PMJson, opts: PdfExportOptions): Promise<{ buffer: Buffer; fallback?: false } | { fallback: true }> {
  try {
    return { buffer: await jsonToPdf(json, opts) };
  } catch (err) {
    if (err instanceof ChromiumUnavailableError) {
      opts.log?.warn({ err }, 'pdf export: Chromium unavailable, falling back to browser print');
      return { fallback: true };
    }
    throw err;
  }
}
