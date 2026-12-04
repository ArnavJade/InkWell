/**
 * EPUB 3 export (jszip).
 *
 * Package layout:
 *   mimetype                 first entry, STORED (OCF requirement)
 *   META-INF/container.xml
 *   OEBPS/content.opf        metadata, manifest, spine
 *   OEBPS/nav.xhtml          EPUB navigation document (from rendered headings)
 *   OEBPS/chapter.xhtml      the document (render.ts, MathML math)
 *   OEBPS/styles.css
 *   OEBPS/images/<id>.<ext>  images the exporting user may read
 *
 * Only images are packaged; video/audio/attachments become cards linking back
 * to the web app (absolute URLs), which reading systems treat as remote links.
 */
import JSZip from 'jszip';
import type { DB } from '../db/index.ts';
import type { PMJson } from '../lib/ydoc.ts';
import { DOC_CSS, esc, renderDocument } from './render.ts';
import { MediaFiles, extForMime } from './mediaFiles.ts';

export interface EpubExportOptions {
  title: string;
  db: DB;
  uploadsDir: string;
  webOrigin: string;
  /** exporting user: media they cannot read is not packaged */
  userId: string | null;
  /** BCP 47 language tag; defaults to 'en' */
  lang?: string;
  /** stable identifier (e.g. the document id) */
  identifier?: string;
  /** override the clock for dcterms:modified (tests) */
  now?: Date;
}

/** Image types EPUB 3 reading systems must support (core media types). */
const CORE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml']);

/** `CCYY-MM-DDThh:mm:ssZ` (EPUB 3 dcterms:modified; no fractional seconds). */
export const epubModified = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

const xmlDecl = '<?xml version="1.0" encoding="UTF-8"?>\n';

function containerXml(): string {
  return `${xmlDecl}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
}

type Heading = { level: number; text: string; id: string };

/** Nested <ol> TOC from a flat heading list (levels may skip). */
export function navList(headings: Heading[], href: string): string {
  if (!headings.length) return `<ol><li><a href="${href}">Start</a></li></ol>`;
  let out = '';
  const stack: number[] = [];
  for (const h of headings) {
    if (!stack.length) {
      out += '<ol>';
      stack.push(h.level);
    } else if (h.level > stack[stack.length - 1]!) {
      out += '<ol>'; // nest inside the still-open <li>
      stack.push(h.level);
    } else {
      out += '</li>';
      while (stack.length > 1 && h.level < stack[stack.length - 1]!) {
        out += '</ol></li>';
        stack.pop();
      }
    }
    out += `<li><a href="${href}#${esc(h.id)}">${esc(h.text.trim() || 'Untitled section')}</a>`;
  }
  out += '</li>';
  while (stack.length > 1) {
    out += '</ol></li>';
    stack.pop();
  }
  return out + '</ol>';
}

function navXhtml(title: string, lang: string, headings: Heading[]): string {
  return `${xmlDecl}<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${esc(lang)}" lang="${esc(lang)}">
<head><meta charset="UTF-8"/><title>${esc(title)}</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>Contents</h1>
${navList(headings, 'chapter.xhtml')}
</nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden"><ol><li><a epub:type="bodymatter" href="chapter.xhtml">${esc(title)}</a></li></ol></nav>
</body>
</html>`;
}

function chapterXhtml(title: string, lang: string, body: string): string {
  return `${xmlDecl}<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${esc(lang)}" lang="${esc(lang)}">
<head><meta charset="UTF-8"/><title>${esc(title)}</title><link rel="stylesheet" type="text/css" href="styles.css"/></head>
<body>
<section epub:type="bodymatter chapter">
${body}
</section>
</body>
</html>`;
}

function contentOpf(o: { title: string; lang: string; identifier: string; modified: string; hasMath: boolean; images: { id: string; href: string; mime: string }[] }): string {
  const items = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    `<item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"${o.hasMath ? ' properties="mathml"' : ''}/>`,
    '<item id="css" href="styles.css" media-type="text/css"/>',
    ...o.images.map((i) => `<item id="${esc(i.id)}" href="${esc(i.href)}" media-type="${esc(i.mime)}"/>`),
  ];
  return `${xmlDecl}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${esc(o.lang)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${esc(o.identifier)}</dc:identifier>
    <dc:title>${esc(o.title)}</dc:title>
    <dc:language>${esc(o.lang)}</dc:language>
    <dc:creator>Inkwell</dc:creator>
    <meta property="dcterms:modified">${o.modified}</meta>
  </metadata>
  <manifest>
    ${items.join('\n    ')}
  </manifest>
  <spine>
    <itemref idref="chapter"/>
  </spine>
</package>`;
}

const EPUB_CSS = `${DOC_CSS}
  body { margin: 0; padding: 0 .5em; }
  math[display="block"] { display: block; margin: 1em auto; }
  .katex-mathml math { font-size: 1.05em; }
`;

export async function jsonToEpub(json: PMJson, opts: EpubExportOptions): Promise<Buffer> {
  const title = opts.title.trim() || 'Untitled document';
  const lang = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(opts.lang ?? '') ? opts.lang! : 'en';
  const media = new MediaFiles(opts.db, opts.uploadsDir, opts.userId);
  const origin = opts.webOrigin.replace(/\/+$/, '');

  const images = new Map<string, { id: string; href: string; mime: string; data: Buffer }>();
  const resolveImage = (src: string): string | null => {
    const f = media.file(src);
    if (!f || !CORE_IMAGE_TYPES.has(f.mime)) return null; // EMF/TIFF/AVIF … are not EPUB core media
    let img = images.get(f.id);
    if (!img) {
      img = { id: `img-${images.size + 1}`, href: `images/${f.id}.${extForMime(f.mime, f.name)}`, mime: f.mime, data: f.data };
      images.set(f.id, img);
    }
    return img.href;
  };

  const { body, hasMath, headings } = renderDocument(json, {
    math: 'mathml',
    resolveImage,
    absoluteUrl: (src) => (src.startsWith('/') && !src.startsWith('//') ? origin + src : src),
    mediaName: (src) => media.row(src)?.name ?? null,
  });

  const zip = new JSZip();
  // OCF: the mimetype entry must be first and uncompressed
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', containerXml());
  zip.file('OEBPS/content.opf', contentOpf({
    title,
    lang,
    identifier: opts.identifier ? `urn:inkwell:${opts.identifier}` : `urn:uuid:${crypto.randomUUID()}`,
    modified: epubModified(opts.now),
    hasMath,
    images: [...images.values()],
  }));
  zip.file('OEBPS/nav.xhtml', navXhtml(title, lang, headings));
  zip.file('OEBPS/chapter.xhtml', chapterXhtml(title, lang, body));
  zip.file('OEBPS/styles.css', EPUB_CSS);
  for (const img of images.values()) zip.file(`OEBPS/${img.href}`, img.data);

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 }, mimeType: 'application/epub+zip' });
}
