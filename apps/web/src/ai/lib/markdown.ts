/**
 * Markdown → sanitized HTML for AI output. `marked` and `dompurify` are
 * loaded lazily so they stay out of the main editor chunk.
 */
export interface MarkdownLib {
  /** Block-level HTML (paragraphs, lists, headings…). */
  toHtml(md: string): string;
  /** Inline HTML when the markdown is a single paragraph, else null. */
  toInlineHtml(md: string): string | null;
}

let loading: Promise<MarkdownLib> | null = null;
let loaded: MarkdownLib | null = null;

/** Synchronous access once loaded (for render paths). */
export const getMarkdownSync = () => loaded;

export function loadMarkdown(): Promise<MarkdownLib> {
  if (!loading) {
    loading = Promise.all([import('marked'), import('dompurify')]).then(([{ Marked }, { default: DOMPurify }]) => {
      const marked = new Marked({ gfm: true, breaks: true, async: false });
      const sanitize = (html: string) =>
        DOMPurify.sanitize(html, {
          // no img/media: a remote URL in model output could leak document text (prompt-injection exfiltration)
          FORBID_TAGS: ['style', 'script', 'iframe', 'form', 'input', 'textarea', 'select', 'button', 'object', 'embed', 'img', 'video', 'audio', 'source', 'picture', 'svg', 'math'],
          FORBID_ATTR: ['style'],
          ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:|\/|#)/i,
        });
      const lib: MarkdownLib = {
        toHtml: (md) => sanitize(normalizeTaskLists(marked.parse(stripFence(md)) as string)),
        toInlineHtml: (md) => {
          const tokens = marked.lexer(stripFence(md)).filter((t) => t.type !== 'space');
          if (tokens.length !== 1 || tokens[0]!.type !== 'paragraph') return null;
          return sanitize(marked.parseInline(stripFence(md).trim()) as string);
        },
      };
      loaded = lib;
      return lib;
    });
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}

/** Models sometimes wrap the whole answer in ```markdown fences; unwrap them. */
export function stripFence(md: string): string {
  const m = md.trim().match(/^```(?:markdown|md|text)?\n([\s\S]*?)\n?```$/i);
  return m ? m[1]! : md;
}

/** marked's `<li><input type=checkbox>` → Tiptap TaskList markup. */
function normalizeTaskLists(html: string): string {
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
