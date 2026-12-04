/**
 * Import/export conversions that don't need the DB: sanitising PM JSON,
 * markdown/text → HTML, HTML/MD/TXT export.
 */
import { jsonToHTML, jsonToText, type PMJson } from '../lib/ydoc.ts';

// ---------------------------------------------------------------- sanitising
const SAFE_URL = /^(https?:|mailto:|tel:|\/(?!\/)|#|\.{0,2}\/)/i;
/** True for URLs we keep in documents (http(s), mailto, tel, relative). */
export function isSafeUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  // strip control chars/whitespace browsers ignore inside schemes ("java\tscript:")
  const u = url.replace(/[\u0000-\u0020\u007f-\u009f]/g, '');
  if (!u) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return SAFE_URL.test(u);
  return true; // relative
}

const URL_ATTRS = ['src', 'href', 'poster'];

/** Remove dangerous URLs from nodes/marks (javascript:, data:, vbscript: …). */
export function sanitizeJSON<T>(node: T): T {
  const walk = (n: any): any => {
    if (!n || typeof n !== 'object') return n;
    const out: any = { ...n };
    if (out.attrs) {
      out.attrs = { ...out.attrs };
      for (const k of URL_ATTRS) if (k in out.attrs && out.attrs[k] != null && !isSafeUrl(out.attrs[k])) out.attrs[k] = null;
    }
    if (Array.isArray(out.marks)) {
      out.marks = out.marks.filter((m: any) => !(m.type === 'link' && !isSafeUrl(m.attrs?.href)));
      if (!out.marks.length) delete out.marks;
    }
    if (Array.isArray(out.content)) {
      out.content = out.content
        .map(walk)
        // media nodes without a usable source are useless
        .filter((c: any) => !(['image', 'video', 'audio'].includes(c?.type) && !c.attrs?.src));
    }
    return out;
  };
  return walk(node);
}

/** Pre-clean raw HTML before schema parsing (defence in depth). */
export function preSanitizeHtml(html: string): string {
  return html
    .replace(/<(script|style|iframe|object|embed|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|style|iframe|object|embed|link|meta|base)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|poster|xlink:href|action|formaction)\s*=\s*("|')\s*(javascript|vbscript|data):[^"']*\2/gi, '$1=$2#$2');
}

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function textToHtml(text: string): string {
  const paras = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  return paras
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

export async function markdownToHtml(md: string): Promise<string> {
  const { marked } = await import('marked');
  return marked.parse(md, { async: false, gfm: true, breaks: false }) as string;
}

/**
 * Tiptap's TaskList parses `ul[data-type=taskList] > li[data-type=taskItem][data-checked]`;
 * marked emits `<li><input type=checkbox checked> text</li>`. Convert those.
 */
export function normalizeMarkedTaskLists(html: string): string {
  // tight (`<li><input> x`) and loose (`<li><p><input> x</p>`) task items
  const item = String.raw`<li>\s*(?:<p>\s*)?<input[^>]*type="checkbox"[^>]*>[\s\S]*?<\/li>\s*`;
  return html.replace(new RegExp(String.raw`<ul>\s*((?:${item})+)<\/ul>`, 'g'), (_m, items: string) => {
    const lis = items.replace(/<li>\s*(<p>\s*)?<input([^>]*)>\s*([\s\S]*?)<\/li>/g, (_x, p: string | undefined, attrs: string, body: string) => {
      const checked = /\bchecked\b/.test(attrs);
      const inner = p ? `<p>${body}` : /^\s*<p>/.test(body) ? body : `<p>${body.trim()}</p>`;
      return `<li data-type="taskItem" data-checked="${checked}">${inner}</li>`;
    });
    return `<ul data-type="taskList">${lis}</ul>`;
  });
}

// ---------------------------------------------------------------- export
export function sanitizeFilename(title: string): string {
  const base = title
    .replace(/[\u0000-\u001f\u007f"*/:<>?\\|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/^\.+/, '');
  return base || 'Untitled document';
}

export function contentDisposition(title: string, ext: string): string {
  const name = `${sanitizeFilename(title)}.${ext}`;
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

const PRINT_CSS = `
  :root { color-scheme: light; }
  body { font-family: Georgia, 'Times New Roman', serif; line-height: 1.6; color: #111; max-width: 48rem; margin: 2.5rem auto; padding: 0 1.5rem; }
  h1, h2, h3, h4, h5, h6 { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; line-height: 1.25; margin: 1.6em 0 .6em; }
  img, video { max-width: 100%; height: auto; }
  img[data-align="center"], video[data-align="center"] { display: block; margin: 1em auto; }
  pre { background: #f5f5f5; padding: .8em 1em; border-radius: 6px; overflow-x: auto; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .9em; }
  blockquote { border-left: 3px solid #ccc; margin: 1em 0; padding-left: 1em; color: #444; }
  table { border-collapse: collapse; width: 100%; margin: 1em 0; }
  th, td { border: 1px solid #bbb; padding: .4em .6em; vertical-align: top; text-align: left; }
  th { background: #f0f0f0; }
  ul[data-type="taskList"] { list-style: none; padding-left: .5em; }
  ul[data-type="taskList"] li { display: flex; gap: .5em; }
  ul[data-type="taskList"] li > label { flex: none; }
  hr { border: 0; border-top: 1px solid #ccc; margin: 2em 0; }
  .page-break { page-break-after: always; break-after: page; height: 0; }
  ins.suggestion { color: #15803d; text-decoration: underline; }
  del.suggestion { color: #b91c1c; }
  .footnote-ref::after { content: attr(data-content); display: none; }
  @media print { body { margin: 0; max-width: none; } a { color: inherit; } }
`;

export function exportHtml(json: PMJson, title: string): string {
  const body = jsonToHTML(json).replace(/<sup data-type="footnote" data-content="([^"]*)"[^>]*>\*<\/sup>/g, (_m, c: string) => `<sup class="footnote-ref" title="${c}">[${c ? '*' : ''}]</sup>`);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${PRINT_CSS}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

const nodeText = (n: any): string => (n?.type === 'text' ? (n.text ?? '') : (n?.content ?? []).map(nodeText).join(''));

/** GitHub-style heading anchor (what most Markdown renderers generate). */
const mdSlug = (s: string) => s.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-');

/**
 * Rewrite nodes that have no Markdown / plain-text form into ones that do:
 *  - paragraph styleName 'title' → H1 (md) ; 'subtitle' → italic paragraph (md)
 *  - tableOfContents → a bullet list of the headings (up to maxLevel), linked in md
 * Runs before schema HTML generation, so it also works for nodes the schema doesn't know.
 */
export function expandForTextExport(json: PMJson, mode: 'md' | 'txt'): PMJson {
  const headings: { level: number; text: string }[] = [];
  const collect = (nodes: any[] | undefined) => {
    for (const n of nodes ?? []) {
      if (n?.type === 'heading') headings.push({ level: Math.min(6, Math.max(1, Number(n.attrs?.level ?? 1))), text: nodeText(n).trim() });
      else if (n?.type !== 'tableOfContents') collect(n?.content);
    }
  };
  collect(json.content);
  const slugCount = new Map<string, number>();
  const anchors = headings.map((h) => {
    const base = mdSlug(h.text);
    const k = slugCount.get(base) ?? 0;
    slugCount.set(base, k + 1);
    return k ? `${base}-${k}` : base;
  });
  const walk = (n: any): any => {
    if (!n || typeof n !== 'object') return n;
    if (n.type === 'tableOfContents') {
      const lvl = Math.round(Number(n.attrs?.maxLevel ?? 3));
      const max = Number.isFinite(lvl) ? Math.min(6, Math.max(1, lvl)) : 3;
      const links = n.attrs?.style !== 'plain' && mode === 'md';
      const items = headings.map((h, i) => ({ ...h, anchor: anchors[i]! })).filter((h) => h.level <= max && h.text);
      if (!items.length) return null;
      const min = Math.min(...items.map((h) => h.level));
      return {
        type: 'bulletList',
        content: items.map((h) => {
          const indent = '\u00a0\u00a0'.repeat(h.level - min);
          const text = { type: 'text', text: h.text, ...(links ? { marks: [{ type: 'link', attrs: { href: `#${h.anchor}` } }] } : {}) };
          return {
            type: 'listItem',
            content: [{ type: 'paragraph', content: mode === 'txt' ? [{ type: 'text', text: `${indent}• ${h.text}` }] : [text] }],
          };
        }),
      };
    }
    const out = { ...n };
    if (n.type === 'paragraph' && (n.attrs?.styleName === 'title' || n.attrs?.styleName === 'subtitle')) {
      const { styleName, ...rest } = n.attrs;
      if (mode === 'md' && styleName === 'title') return { type: 'heading', attrs: { level: 1 }, content: n.content };
      out.attrs = rest;
      if (mode === 'md') out.content = (n.content ?? []).map((c: any) => (c.type === 'text' ? { ...c, marks: [...(c.marks ?? []), { type: 'italic' }] } : c));
    }
    if (Array.isArray(out.content)) out.content = out.content.map(walk).filter(Boolean);
    return out;
  };
  return walk(json) as PMJson;
}

export function exportText(json: PMJson): string {
  return jsonToText(expandForTextExport(json, 'txt')).replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export async function exportMarkdown(json: PMJson): Promise<string> {
  const { default: TurndownService } = await import('turndown');
  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*', hr: '---' });

  td.addRule('strikethrough', {
    filter: (node) => node.nodeName === 'S' || node.nodeName === 'DEL' || node.nodeName === 'STRIKE',
    replacement: (content) => `~~${content}~~`,
  });
  td.addRule('taskItem', {
    filter: (node) => node.nodeName === 'LI' && (node as HTMLElement).getAttribute('data-type') === 'taskItem',
    replacement: (content, node) => {
      const checked = (node as HTMLElement).getAttribute('data-checked') === 'true';
      const text = content.replace(/^\n+/, '').replace(/\n+$/, '').replace(/\n/gm, '\n    ');
      return `- [${checked ? 'x' : ' '}] ${text}\n`;
    },
  });
  // CommonMark-style "- item" / "1. item" (turndown's default pads markers with 3 spaces)
  td.addRule('listItem', {
    filter: (node) => node.nodeName === 'LI' && (node as HTMLElement).getAttribute('data-type') !== 'taskItem',
    replacement: (content, node) => {
      const parent = node.parentNode as HTMLElement;
      let prefix = '- ';
      if (parent?.nodeName === 'OL') {
        const start = Number(parent.getAttribute('start') ?? 1);
        prefix = `${start + Array.prototype.indexOf.call(parent.children, node)}. `;
      }
      const text = content.replace(/^\n+/, '').replace(/\n+$/, '\n').replace(/\n/gm, '\n' + ' '.repeat(prefix.length));
      return prefix + text + (node.nextSibling && !/\n$/.test(text) ? '\n' : '');
    },
  });
  td.addRule('taskCheckboxLabel', {
    filter: (node) => node.nodeName === 'LABEL' && !!(node as HTMLElement).querySelector?.('input[type="checkbox"]'),
    replacement: () => '',
  });
  // GFM tables
  td.addRule('tableCell', {
    filter: ['th', 'td'],
    replacement: (content) => ` ${content.replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim()} |`,
  });
  td.addRule('tableRow', {
    filter: 'tr',
    replacement: (content, node) => {
      const tr = node as HTMLTableRowElement;
      let out = `|${content}\n`;
      const parent = tr.parentNode as HTMLElement | null;
      const isFirst = parent && Array.from(parent.childNodes).filter((n) => n.nodeName === 'TR')[0] === tr;
      const isFirstSection = parent && (parent.nodeName === 'THEAD' || !parent.previousElementSibling || parent.previousElementSibling.nodeName === 'COLGROUP');
      if (isFirst && isFirstSection) {
        const cells = Array.from(tr.childNodes).filter((n) => n.nodeName === 'TH' || n.nodeName === 'TD').length;
        out += `|${' --- |'.repeat(Math.max(1, cells))}\n`;
      }
      return out;
    },
  });
  td.addRule('tableSection', { filter: ['thead', 'tbody', 'tfoot'], replacement: (content) => content });
  td.addRule('colgroup', { filter: (node) => node.nodeName === 'COLGROUP' || node.nodeName === 'COL', replacement: () => '' });
  td.addRule('table', { filter: 'table', replacement: (content) => `\n\n${content.trim()}\n\n` });
  td.addRule('pageBreak', {
    filter: (node) => (node as HTMLElement).getAttribute?.('data-type') === 'page-break',
    replacement: () => '\n\n---\n\n',
  });
  td.addRule('footnote', {
    filter: (node) => (node as HTMLElement).getAttribute?.('data-type') === 'footnote',
    replacement: (_c, node) => `^[${(node as HTMLElement).getAttribute('data-content') ?? ''}]`,
  });
  td.addRule('inlineMath', {
    filter: (node) => (node as HTMLElement).getAttribute?.('data-type') === 'inline-math',
    replacement: (_c, node) => `$${(node as HTMLElement).getAttribute('data-latex') ?? ''}$`,
  });
  td.addRule('blockMath', {
    filter: (node) => (node as HTMLElement).getAttribute?.('data-type') === 'block-math',
    replacement: (_c, node) => `\n\n$$\n${(node as HTMLElement).getAttribute('data-latex') ?? ''}\n$$\n\n`,
  });
  td.addRule('media', {
    filter: ['video', 'audio'],
    replacement: (_c, node) => {
      const src = (node as HTMLElement).getAttribute('src') ?? '';
      return src ? `\n\n[${node.nodeName.toLowerCase()}](${src})\n\n` : '';
    },
  });
  td.addRule('highlight', { filter: 'mark', replacement: (c) => `==${c}==` });
  td.addRule('underline', { filter: 'u', replacement: (c) => c });
  td.keep(['sub', 'sup']);

  return td.turndown(jsonToHTML(expandForTextExport(json, 'md'))).trim() + '\n';
}
