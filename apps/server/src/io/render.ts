/**
 * ProseMirror JSON → standalone HTML/XHTML for PDF (headless Chromium) and EPUB.
 *
 * Unlike the plain `exportHtml` (which goes through the Tiptap schema renderer),
 * this renderer has full control over every node so it can:
 *  - render math server-side with KaTeX (HTML for print, MathML for EPUB)
 *  - resolve `/api/media/<id>` images to data URIs / package paths
 *  - turn video / YouTube / audio / attachments into cards with links
 *  - render footnotes as endnotes, task lists as checkbox glyphs
 * Output is always well-formed XML (void elements self-closed, everything
 * escaped), so the same string is valid XHTML for EPUB.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { PMJson } from '../lib/ydoc.ts';
import { isSafeUrl } from './convert.ts';

export type PMNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

export interface RenderOptions {
  /** 'html' renders KaTeX HTML (needs katex CSS); 'mathml' renders MathML only (EPUB). */
  math: 'html' | 'mathml';
  /** Map an image src to a URL usable by the target (data URI, package path) or null to drop. */
  resolveImage: (src: string) => string | null;
  /** Absolute URL for a media/link target (cards link here). */
  absoluteUrl: (src: string) => string;
  /** Optional media name lookup for cards. */
  mediaName?: (src: string) => string | null;
}

export interface RenderResult {
  body: string;
  hasMath: boolean;
  headings: { level: number; text: string; id: string }[];
}

export const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    // characters that are illegal in XML 1.0
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');

/** Allow only harmless CSS values (no url(), expressions, or declaration breaks). */
function cssValue(v: unknown): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  if (!s || s.length > 100) return null;
  if (!/^[#\w\s.,%()'"+-]+$/.test(s) || /url\s*\(|expression|javascript|[;{}<>\\]/i.test(s)) return null;
  return s;
}

const require = createRequire(import.meta.url);
type Katex = typeof import('katex').default;
let katexMod: Katex | null = null;
function katex(): Katex {
  if (!katexMod) {
    const m = require('katex') as Katex | { default: Katex };
    katexMod = 'renderToString' in m ? m : m.default;
  }
  return katexMod;
}

let katexCss: string | null = null;
/** KaTeX stylesheet with every woff2 font inlined as a data URI (Chromium has no file access). */
export function katexInlineCss(): string {
  if (katexCss !== null) return katexCss;
  const dir = path.dirname(require.resolve('katex/package.json'));
  const css = fs.readFileSync(path.join(dir, 'dist', 'katex.min.css'), 'utf8');
  const fontsDir = path.join(dir, 'dist', 'fonts');
  katexCss = css
    // keep only the woff2 source of each @font-face
    .replace(/,\s*url\(fonts\/[^)]+\.(?:woff|ttf)\)\s*format\("(?:woff|truetype)"\)/g, '')
    .replace(/url\(fonts\/([^)]+\.woff2)\)/g, (_m, file: string) => {
      try {
        return `url(data:font/woff2;base64,${fs.readFileSync(path.join(fontsDir, path.basename(file))).toString('base64')})`;
      } catch {
        return 'url()';
      }
    });
  return katexCss;
}

function renderMath(latex: string, display: boolean, mode: RenderOptions['math']): string {
  try {
    const out = katex().renderToString(latex, { displayMode: display, throwOnError: false, output: mode === 'mathml' ? 'mathml' : 'html', strict: 'ignore', trust: false });
    return out;
  } catch {
    return `<code>${esc(latex)}</code>`;
  }
}

const mediaIdOf = (src: unknown) => (typeof src === 'string' ? /\/api\/media\/([A-Za-z0-9_-]+)/.exec(src)?.[1] ?? null : null);
export { mediaIdOf };

function textOf(n: PMNode): string {
  if (n.type === 'text') return n.text ?? '';
  return (n.content ?? []).map(textOf).join('');
}

/** Every heading in document (render) order with the id renderDocument assigns to it. */
export function collectHeadings(json: PMJson): RenderResult['headings'] {
  const out: RenderResult['headings'] = [];
  const walk = (nodes: PMNode[] | undefined) => {
    for (const n of nodes ?? []) {
      if (n.type === 'heading') out.push({ level: Math.min(6, Math.max(1, Number(n.attrs?.level ?? 1))), text: textOf(n), id: `h-${out.length + 1}` });
      else if (n.content && n.type !== 'tableOfContents') walk(n.content);
    }
  };
  walk(json.content as PMNode[] | undefined);
  return out;
}

/** Normalised tableOfContents attrs. */
export function tocOptions(attrs: Record<string, unknown> | undefined): { style: 'links' | 'plain'; maxLevel: number } {
  const lvl = Math.round(Number(attrs?.maxLevel ?? 3));
  return { style: attrs?.style === 'plain' ? 'plain' : 'links', maxLevel: Number.isFinite(lvl) ? Math.min(6, Math.max(1, lvl)) : 3 };
}

/** Paragraph style ('title' | 'subtitle') or null. */
export const paragraphStyleName = (attrs: Record<string, unknown> | undefined): 'title' | 'subtitle' | null =>
  attrs?.styleName === 'title' || attrs?.styleName === 'subtitle' ? attrs.styleName : null;

export function renderDocument(json: PMJson, opts: RenderOptions): RenderResult {
  const footnotes: string[] = [];
  // pre-pass: a table of contents may precede the headings it lists
  const allHeadings = collectHeadings(json);
  const headings: RenderResult['headings'] = [];
  let hasMath = false;

  const blockStyle = (a: Record<string, unknown> | undefined): string => {
    const parts: string[] = [];
    const align = a?.textAlign;
    if (align === 'center' || align === 'right' || align === 'justify') parts.push(`text-align:${align}`);
    const indent = Number(a?.indent ?? 0);
    if (indent > 0 && indent < 20) parts.push(`margin-left:${indent * 2}em`);
    return parts.length ? ` style="${parts.join(';')}"` : '';
  };

  const link = (href: string, inner: string) => (isSafeUrl(href) ? `<a href="${esc(opts.absoluteUrl(href))}">${inner}</a>` : inner);

  const markWrap = (html: string, marks: PMNode['marks']): string => {
    let out = html;
    for (const m of marks ?? []) {
      const a = m.attrs ?? {};
      switch (m.type) {
        case 'bold': out = `<strong>${out}</strong>`; break;
        case 'italic': out = `<em>${out}</em>`; break;
        case 'underline': out = `<u>${out}</u>`; break;
        case 'strike': out = `<s>${out}</s>`; break;
        case 'code': out = `<code>${out}</code>`; break;
        case 'subscript': out = `<sub>${out}</sub>`; break;
        case 'superscript': out = `<sup>${out}</sup>`; break;
        case 'suggestionInsert': out = `<ins class="suggestion">${out}</ins>`; break;
        case 'suggestionDelete': out = `<del class="suggestion">${out}</del>`; break;
        case 'highlight': {
          const c = cssValue(a.color);
          out = `<mark${c ? ` style="background-color:${c}"` : ''}>${out}</mark>`;
          break;
        }
        case 'textStyle': {
          const st: string[] = [];
          const map: [string, string][] = [['color', 'color'], ['backgroundColor', 'background-color'], ['fontFamily', 'font-family'], ['fontSize', 'font-size'], ['lineHeight', 'line-height']];
          for (const [k, prop] of map) {
            const v = cssValue(a[k]);
            if (v) st.push(`${prop}:${v}`);
          }
          if (st.length) out = `<span style="${esc(st.join(';'))}">${out}</span>`;
          break;
        }
        case 'link':
          if (typeof a.href === 'string') out = link(a.href, out);
          break;
        default:
          break; // comment anchors etc. render as plain text
      }
    }
    return out;
  };

  const card = (icon: string, label: string, sub: string, href: string | null, poster?: string | null) => {
    const inner = `${poster ? `<img class="poster" src="${esc(poster)}" alt="${esc(label)}"/>` : ''}<span class="card-icon">${icon}</span><span class="card-body"><span class="card-title">${esc(label)}</span><span class="card-sub">${esc(sub)}</span></span>`;
    return href ? `<div class="media-card"><a href="${esc(href)}">${inner}</a></div>` : `<div class="media-card">${inner}</div>`;
  };

  const nameFor = (src: string, fallback: string) => opts.mediaName?.(src) ?? (src.split('/').pop() || fallback);

  const inline = (nodes: PMNode[] | undefined): string =>
    (nodes ?? [])
      .map((n) => {
        switch (n.type) {
          case 'text':
            return markWrap(esc(n.text ?? ''), n.marks);
          case 'hardBreak':
            return '<br/>';
          case 'inlineMath':
            hasMath = true;
            return renderMath(String(n.attrs?.latex ?? ''), false, opts.math);
          case 'footnote': {
            footnotes.push(String(n.attrs?.content ?? ''));
            const k = footnotes.length;
            return `<sup class="fnref"><a id="fnref-${k}" href="#fn-${k}">${k}</a></sup>`;
          }
          case 'mention':
            return `<span class="mention">@${esc(n.attrs?.label ?? n.attrs?.id ?? '')}</span>`;
          case 'image':
            return image(n, true);
          default:
            return inline(n.content);
        }
      })
      .join('');

  const image = (n: PMNode, isInline = false): string => {
    const src = typeof n.attrs?.src === 'string' ? n.attrs.src : '';
    const url = src ? opts.resolveImage(src) : null;
    const alt = String(n.attrs?.alt ?? n.attrs?.title ?? '');
    if (!url) return src && isSafeUrl(src) ? `<p class="missing-image">${link(src, `[image${alt ? `: ${esc(alt)}` : ''}]`)}</p>` : '';
    const w = cssValue(n.attrs?.width);
    const style = w ? ` style="width:${/^\d+(\.\d+)?$/.test(w) ? `${w}px` : w}"` : '';
    const img = `<img src="${esc(url)}" alt="${esc(alt)}"${style}/>`;
    if (isInline) return img;
    const align = n.attrs?.align === 'left' || n.attrs?.align === 'right' ? n.attrs.align : 'center';
    const cap = n.attrs?.caption ? `<figcaption>${esc(n.attrs.caption)}</figcaption>` : '';
    return `<figure class="align-${align}">${img}${cap}</figure>`;
  };

  const listItems = (items: PMNode[] | undefined) => (items ?? []).map((li) => `<li>${blocks(li.content)}</li>`).join('');

  const blocks = (nodes: PMNode[] | undefined): string =>
    (nodes ?? [])
      .map((n) => {
        const a = n.attrs ?? {};
        switch (n.type) {
          case 'paragraph': {
            const style = paragraphStyleName(a);
            const cls = style ? ` class="doc-${style}"` : '';
            return `<p${cls}${blockStyle(a)}>${inline(n.content) || '<br/>'}</p>`;
          }
          case 'heading': {
            const lvl = Math.min(6, Math.max(1, Number(a.level ?? 1)));
            const id = `h-${headings.length + 1}`; // same numbering as collectHeadings
            headings.push({ level: lvl, text: textOf(n), id });
            return `<h${lvl} id="${id}"${blockStyle(a)}>${inline(n.content)}</h${lvl}>`;
          }
          case 'tableOfContents': {
            const { style, maxLevel } = tocOptions(a);
            const items = allHeadings.filter((h) => h.level <= maxLevel && h.text.trim());
            const minLevel = Math.min(...items.map((h) => h.level), maxLevel);
            const lis = items
              .map((h) => {
                const label = esc(h.text.trim());
                return `<li class="toc-l${h.level - minLevel + 1}">${style === 'links' ? `<a href="#${h.id}">${label}</a>` : label}</li>`;
              })
              .join('');
            return `<nav class="doc-toc" role="doc-toc" aria-label="Table of contents"><p class="doc-toc-title">Contents</p>${
              lis ? `<ul>${lis}</ul>` : '<p class="doc-toc-empty">Add headings to build the table of contents.</p>'
            }</nav>`;
          }
          case 'blockquote':
            return `<blockquote>${blocks(n.content)}</blockquote>`;
          case 'bulletList':
            return `<ul>${listItems(n.content)}</ul>`;
          case 'orderedList': {
            const start = Number(a.start ?? 1);
            return `<ol${start !== 1 && Number.isFinite(start) ? ` start="${start}"` : ''}>${listItems(n.content)}</ol>`;
          }
          case 'taskList':
            return `<ul class="task-list">${(n.content ?? [])
              .map((li) => `<li class="${li.attrs?.checked ? 'checked' : ''}"><span class="cb">${li.attrs?.checked ? '☑' : '☐'}</span><div>${blocks(li.content)}</div></li>`)
              .join('')}</ul>`;
          case 'codeBlock':
            return `<pre><code>${esc((n.content ?? []).map((c) => c.text ?? '').join(''))}</code></pre>`;
          case 'horizontalRule':
            return '<hr/>';
          case 'pageBreak':
            return '<div class="page-break"></div>';
          case 'image':
            return image(n);
          case 'blockMath':
            hasMath = true;
            return `<div class="block-math">${renderMath(String(a.latex ?? ''), true, opts.math)}</div>`;
          case 'video': {
            const src = String(a.src ?? '');
            const poster = typeof a.poster === 'string' && a.poster ? opts.resolveImage(a.poster) : null;
            const name = String(a.title ?? '') || nameFor(src, 'video');
            return card('▶', `Video: ${name}`, a.caption ? String(a.caption) : 'Open the document to play this video', src ? opts.absoluteUrl(src) : null, poster);
          }
          case 'youtube': {
            const src = String(a.src ?? '');
            return card('▶', 'YouTube video', src, src && isSafeUrl(src) ? src : null);
          }
          case 'audio': {
            const src = String(a.src ?? '');
            const name = String(a.title ?? '') || nameFor(src, 'audio');
            return card('♪', `Audio: ${name}`, a.caption ? String(a.caption) : 'Open the document to listen', src ? opts.absoluteUrl(src) : null);
          }
          case 'fileAttachment': {
            const src = String(a.src ?? '');
            const size = Number(a.size ?? 0);
            const sub = [String(a.mime ?? ''), size ? `${Math.max(1, Math.round(size / 1024))} KB` : ''].filter(Boolean).join(' · ') || 'Attachment';
            return card('📎', String(a.name ?? 'file'), sub, src ? opts.absoluteUrl(src) : null);
          }
          case 'table': {
            const rows = (n.content ?? [])
              .map(
                (r) =>
                  `<tr>${(r.content ?? [])
                    .map((c) => {
                      const tag = c.type === 'tableHeader' ? 'th' : 'td';
                      const cs = Number(c.attrs?.colspan ?? 1);
                      const rs = Number(c.attrs?.rowspan ?? 1);
                      return `<${tag}${cs > 1 ? ` colspan="${cs}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''}>${blocks(c.content)}</${tag}>`;
                    })
                    .join('')}</tr>`,
              )
              .join('');
            return `<table><tbody>${rows}</tbody></table>`;
          }
          case 'details':
            return `<div class="details">${blocks(n.content)}</div>`;
          case 'detailsSummary':
            return `<p class="summary"><strong>${inline(n.content)}</strong></p>`;
          case 'detailsContent':
            return `<div class="details-content">${blocks(n.content)}</div>`;
          default: {
            if (!n.content) return '';
            const isInline = n.content.every((c) => c.type === 'text' || !c.content);
            return isInline ? `<p>${inline(n.content)}</p>` : blocks(n.content);
          }
        }
      })
      .join('\n');

  let body = blocks((json.content ?? []) as PMNode[]);
  if (footnotes.length) {
    body += `\n<section class="endnotes"><hr/><h2 class="endnotes-title">Notes</h2><ol>${footnotes
      .map((t, i) => `<li id="fn-${i + 1}">${esc(t)} <a href="#fnref-${i + 1}" class="backref">↩</a></li>`)
      .join('')}</ol></section>`;
  }
  return { body, hasMath, headings };
}

/** Shared document CSS for print/EPUB output. */
export const DOC_CSS = `
  body { font-family: Georgia, 'Times New Roman', serif; line-height: 1.55; color: #111; font-size: 11pt; }
  h1, h2, h3, h4, h5, h6 { font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.25; margin: 1.2em 0 .5em; break-after: avoid; page-break-after: avoid; }
  p { margin: 0 0 .7em; orphans: 2; widows: 2; }
  img { max-width: 100%; height: auto; }
  figure { margin: 1em 0; break-inside: avoid; page-break-inside: avoid; }
  figure.align-center { text-align: center; }
  figure.align-right { text-align: right; }
  figcaption { font-size: .85em; color: #555; font-style: italic; margin-top: .3em; }
  pre { background: #f5f5f5; padding: .7em .9em; border-radius: 4px; white-space: pre-wrap; word-wrap: break-word; break-inside: avoid; }
  code { font-family: Consolas, 'Courier New', monospace; font-size: .9em; }
  blockquote { border-left: 3px solid #ccc; margin: 1em 0; padding-left: 1em; color: #444; }
  table { border-collapse: collapse; width: 100%; margin: 1em 0; }
  th, td { border: 1px solid #999; padding: .35em .55em; vertical-align: top; text-align: left; }
  th { background: #f0f0f0; }
  td > p:last-child, th > p:last-child { margin-bottom: 0; }
  ul.task-list { list-style: none; padding-left: .3em; }
  ul.task-list li { display: flex; gap: .45em; }
  ul.task-list li.checked > div { color: #666; text-decoration: line-through; }
  hr { border: 0; border-top: 1px solid #bbb; margin: 1.5em 0; }
  .page-break { break-after: page; page-break-after: always; height: 0; }
  .block-math { text-align: center; margin: 1em 0; }
  .media-card { border: 1px solid #ccc; border-radius: 6px; padding: .6em .8em; margin: 1em 0; break-inside: avoid; page-break-inside: avoid; }
  .media-card a { color: inherit; text-decoration: none; display: block; }
  .media-card .poster { display: block; max-height: 3in; margin: 0 auto .5em; }
  .card-icon { font-size: 1.3em; margin-right: .5em; color: #1155cc; }
  .card-title { font-weight: bold; color: #1155cc; }
  .card-sub { display: block; font-size: .85em; color: #666; margin-left: 2em; }
  .mention { color: #1155cc; }
  ins.suggestion { color: #15803d; }
  del.suggestion { color: #b91c1c; }
  .fnref a { text-decoration: none; }
  .endnotes { font-size: .9em; margin-top: 2em; }
  .endnotes-title { font-size: 1.1em; }
  .backref { text-decoration: none; }
  a { color: #1155cc; }
  p.doc-title { font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 26pt; line-height: 1.15; margin: 0 0 .25em; break-after: avoid; page-break-after: avoid; }
  p.doc-subtitle { font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 15pt; color: #666; margin: 0 0 1em; break-after: avoid; page-break-after: avoid; }
  .doc-toc { margin: 1em 0 1.5em; break-inside: avoid; page-break-inside: avoid; }
  .doc-toc-title { font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-weight: bold; font-size: 1.15em; margin-bottom: .4em; }
  .doc-toc ul { list-style: none; padding: 0; margin: 0; }
  .doc-toc li { margin: .15em 0; }
  .doc-toc li.toc-l2 { margin-left: 1.5em; }
  .doc-toc li.toc-l3 { margin-left: 3em; }
  .doc-toc li.toc-l4 { margin-left: 4.5em; }
  .doc-toc li.toc-l5 { margin-left: 6em; }
  .doc-toc li.toc-l6 { margin-left: 7.5em; }
  .doc-toc a { text-decoration: none; }
  .doc-toc-empty { color: #666; font-style: italic; }
`;
