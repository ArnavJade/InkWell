/**
 * ProseMirror JSON → .docx using the `docx` library (loaded lazily).
 *
 * M2 enhancements:
 * - Video, audio, youtube, fileAttachment as hyperlinked placeholders with poster/label
 * - inkwell/ part (document.json + media/*) for lossless round-trip
 * - Proper Content_Types.xml and package relationships
 */
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import type { DB } from '../db/index.ts';
import type { PMJson } from '../lib/ydoc.ts';
import { PAGE_SIZES_IN, type PageSetup } from '@inkwell/shared';
import { canReadMedia } from '../lib/mediaRefs.ts';
import { extForMime } from '../lib/mediaStore.ts';
import { effectiveFooter, formatDate, normalizePageSetup, tokenize } from './pageSetup.ts';
import { paragraphStyleName, tocOptions } from './render.ts';

type Docx = typeof import('docx');
type PMNode = { type: string; attrs?: Record<string, any>; content?: PMNode[]; text?: string; marks?: { type: string; attrs?: Record<string, any> }[] };
type Block = InstanceType<Docx['Paragraph']> | InstanceType<Docx['Table']> | InstanceType<Docx['TableOfContents']>;
type Inline = InstanceType<Docx['TextRun']> | InstanceType<Docx['ExternalHyperlink']> | InstanceType<Docx['ImageRun']> | InstanceType<Docx['FootnoteReferenceRun']>;

export interface DocxExportOptions {
  title: string;
  db: DB;
  uploadsDir: string;
  webOrigin: string;
  /** document page setup (Y meta 'pageSetup'); defaults to Letter portrait 1in */
  pageSetup?: PageSetup;
  /** exporting user: media they cannot read is left out (embedded and inkwell/media) */
  userId?: string | null;
}

const MAX_IMAGE_WIDTH_PX = 600;

const HIGHLIGHTS: [string, number, number, number][] = [
  ['yellow', 255, 255, 0], ['green', 0, 255, 0], ['cyan', 0, 255, 255], ['magenta', 255, 0, 255],
  ['blue', 0, 0, 255], ['red', 255, 0, 0], ['lightGray', 192, 192, 192], ['darkYellow', 128, 128, 0],
];

function parseColor(c: unknown): string | undefined {
  if (typeof c !== 'string') return undefined;
  const s = c.trim();
  let m = s.match(/^#([0-9a-f]{3})$/i);
  if (m) return m[1]!.split('').map((x) => x + x).join('').toUpperCase();
  m = s.match(/^#([0-9a-f]{6})/i);
  if (m) return m[1]!.toUpperCase();
  m = s.match(/^rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)/i);
  if (m) return [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('').toUpperCase();
  const named: Record<string, string> = { red: 'FF0000', blue: '0000FF', green: '008000', yellow: 'FFFF00', black: '000000', white: 'FFFFFF', orange: 'FFA500', purple: '800080', gray: '808080', grey: '808080' };
  return named[s.toLowerCase()];
}

function imageType(buf: Buffer): 'png' | 'jpg' | 'gif' | 'bmp' | null {
  if (buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'gif';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';
  return null;
}

function imageSize(buf: Buffer, type: string): { w: number; h: number } | null {
  try {
    if (type === 'png') return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (type === 'gif') return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (type === 'bmp') return { w: buf.readInt32LE(18), h: Math.abs(buf.readInt32LE(22)) };
    if (type === 'jpg') {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) return null;
        const marker = buf[i + 1]!;
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch {
    /* fall through */
  }
  return null;
}

function inchesToTwips(inches: number): number {
  return Math.round(inches * 1440);
}

function collectMediaIds(json: PMJson): string[] {
  const ids = new Set<string>();
  const walk = (node: PMNode) => {
    if (node.attrs?.src) {
      const m = String(node.attrs.src).match(/\/api\/media\/([\w-]+)/);
      if (m) ids.add(m[1]!);
    }
    if (node.attrs?.poster) {
      const m = String(node.attrs.poster).match(/\/api\/media\/([\w-]+)/);
      if (m) ids.add(m[1]!);
    }
    if (node.content) node.content.forEach(walk);
    if (node.marks) node.marks.forEach(m => { if (m.attrs?.href) { const mm = String(m.attrs.href).match(/\/api\/media\/([\w-]+)/); if (mm) ids.add(mm[1]!); } });
  };
  (json.content ?? []).forEach(walk);
  return [...ids];
}



export async function jsonToDocx(json: PMJson, opts: DocxExportOptions): Promise<Buffer> {
  const d: Docx = await import('docx');
  const {
    Document, Packer, Paragraph, TextRun, ExternalHyperlink, ImageRun, Table, TableRow, TableCell, WidthType,
    AlignmentType, HeadingLevel, LevelFormat, BorderStyle, ShadingType, FootnoteReferenceRun, PageBreak,
    Header, Footer, PageNumber, TableOfContents,
  } = d;

  let listInstance = 0;
  let hasToc = false;
  const headingLevels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
  const alignment = (a: unknown) =>
    a === 'center' ? AlignmentType.CENTER : a === 'right' ? AlignmentType.RIGHT : a === 'justify' ? AlignmentType.JUSTIFIED : undefined;

  const pageSetup: PageSetup = normalizePageSetup(opts.pageSetup);

  const mediaIds = collectMediaIds(json);
  // `type` is set only for raster formats the docx library can embed; every
  // loaded file (incl. webp/avif/video/audio/pdf) still goes to inkwell/media.
  const mediaCache = new Map<string, { data: Buffer; type: 'png' | 'jpg' | 'gif' | 'bmp' | null; mime: string; name: string }>();

  async function loadMedia(id: string) {
    if (mediaCache.has(id)) return mediaCache.get(id)!;
    const row = opts.db.prepare('SELECT id, owner_id, doc_id, path, mime, name FROM media WHERE id = ?').get(id) as
      | { id: string; owner_id: string; doc_id: string | null; path: string; mime: string; name: string }
      | undefined;
    if (!row) return null;
    if (opts.userId && !canReadMedia(opts.db, row, opts.userId)) return null;
    const file = path.resolve(opts.uploadsDir, row.path);
    if (!file.startsWith(path.resolve(opts.uploadsDir) + path.sep)) return null;
    try {
      const data = fs.readFileSync(file);
      mediaCache.set(id, { data, type: imageType(data), mime: row.mime, name: row.name });
      return mediaCache.get(id)!;
    } catch {
      /* ignore */
    }
    return null;
  }

  // Pre-load all referenced media
  for (const id of mediaIds) await loadMedia(id);

  interface RunStyle { bold?: boolean; italics?: boolean; underline?: object; strike?: boolean; font?: string; color?: string; highlight?: string; shading?: { type: any; fill: string; color: string }; superScript?: boolean; subScript?: boolean; size?: number; style?: string }

  const runStyle = (marks: PMNode['marks'], extra: RunStyle = {}): RunStyle => {
    const s: RunStyle = { ...extra };
    for (const m of marks ?? []) {
      switch (m.type) {
        case 'bold': s.bold = true; break;
        case 'italic': s.italics = true; break;
        case 'underline': s.underline = {}; break;
        case 'strike': s.strike = true; break;
        case 'code': s.font = 'Consolas'; s.shading = { type: ShadingType.CLEAR, fill: 'F2F2F2', color: 'auto' }; break;
        case 'subscript': s.subScript = true; break;
        case 'superscript': s.superScript = true; break;
        case 'link': s.style = 'Hyperlink'; s.color = s.color ?? '1155CC'; s.underline = s.underline ?? {}; break;
        case 'suggestionDelete': s.strike = true; s.color = 'B91C1C'; break;
        case 'suggestionInsert': s.underline = {}; s.color = '15803D'; break;
        case 'highlight': {
          const hex = parseColor(m.attrs?.color) ?? 'FFFF00';
          s.shading = { type: ShadingType.CLEAR, fill: hex, color: 'auto' };
          break;
        }
        case 'textStyle': {
          const c = parseColor(m.attrs?.color);
          if (c) s.color = c;
          const bg = parseColor(m.attrs?.backgroundColor);
          if (bg) s.shading = { type: ShadingType.CLEAR, fill: bg, color: 'auto' };
          if (typeof m.attrs?.fontFamily === 'string' && m.attrs.fontFamily) s.font = m.attrs.fontFamily.split(',')[0]!.replace(/["']/g, '').trim();
          const size = typeof m.attrs?.fontSize === 'string' ? m.attrs.fontSize.match(/^([\d.]+)(px|pt)?$/) : null;
          if (size) s.size = Math.round(Number(size[1]) * (size[2] === 'px' ? 0.75 : 1) * 2);
          break;
        }
      }
    }
    void HIGHLIGHTS;
    return s;
  };

  const inlines = (nodes: PMNode[] | undefined, extra: RunStyle = {}): Inline[] => {
    const out: Inline[] = [];
    for (const n of nodes ?? []) {
      if (n.type === 'text') {
        const style = runStyle(n.marks, extra);
        const link = n.marks?.find((m) => m.type === 'link')?.attrs?.href;
        const run = new TextRun({ text: n.text ?? '', ...style } as any);
        if (typeof link === 'string' && /^(https?:|mailto:)/i.test(link)) out.push(new ExternalHyperlink({ link, children: [run] }));
        else out.push(run);
      } else if (n.type === 'hardBreak') {
        out.push(new TextRun({ text: '', break: 1 }));
      } else if (n.type === 'footnote') {
        out.push(new FootnoteReferenceRun({ children: [new Paragraph(String(n.attrs?.content ?? ''))] }));
      } else if (n.type === 'inlineMath') {
        out.push(new TextRun({ text: String(n.attrs?.latex ?? ''), font: 'Cambria Math', italics: true }));
      } else if (n.type === 'image') {
        const img = imageRun(n);
        if (img) out.push(img);
      } else if (n.content) {
        out.push(...inlines(n.content, extra));
      }
    }
    return out;
  };

  /** Visible stand-in for an image Word can't embed here (EMF/WMF/TIFF/WebP/AVIF/SVG, unreadable or external). */
  const imagePlaceholder = (n: PMNode): Inline => {
    const src = typeof n.attrs?.src === 'string' ? n.attrs.src : '';
    const id = src.match(/\/api\/media\/([\w-]+)/)?.[1];
    const media = id ? mediaCache.get(id) : undefined;
    const label = String(n.attrs?.alt || n.attrs?.title || media?.name || 'image');
    const kind = media ? ` (${extForMime(media.mime, media.name).toUpperCase()})` : '';
    const run = new TextRun({ text: `[Image${kind}: ${label}]`, italics: true, color: '666666' });
    const href = id ? `${opts.webOrigin.replace(/\/+$/, '')}/api/media/${id}` : /^https?:/i.test(src) ? src : null;
    return href ? new ExternalHyperlink({ link: href, children: [run] }) : run;
  };

  const imageRun = (n: PMNode) => {
    const media = mediaCache.get(String(n.attrs?.src?.match(/\/api\/media\/([\w-]+)/)?.[1] ?? ''));
    if (!media?.type) return imagePlaceholder(n);
    const size = imageSize(media.data, media.type) ?? { w: 400, h: 300 };
    let w = size.w;
    const wAttr = n.attrs?.width;
    if (typeof wAttr === 'string' || typeof wAttr === 'number') {
      const s = String(wAttr);
      const px = s.match(/^(\d+(?:\.\d+)?)(px)?$/);
      const pct = s.match(/^(\d+(?:\.\d+)?)%$/);
      if (px) w = Number(px[1]);
      else if (pct) w = (MAX_IMAGE_WIDTH_PX * Number(pct[1])) / 100;
    }
    w = Math.max(16, Math.min(MAX_IMAGE_WIDTH_PX, w));
    const h = Math.round((w * size.h) / Math.max(1, size.w));
    return new ImageRun({ type: media.type, data: media.data, transformation: { width: Math.round(w), height: h }, altText: n.attrs?.alt ? { name: 'image', description: String(n.attrs.alt), title: String(n.attrs.alt) } : undefined } as any);
  };

  const mediaPlaceholderRun = (n: PMNode, kind: 'video' | 'audio' | 'youtube' | 'fileAttachment') => {
    const src = String(n.attrs?.src ?? '');
    const name = n.attrs?.name ?? n.attrs?.title ?? kind;
    const posterId = n.attrs?.poster?.match(/\/api\/media\/([\w-]+)/)?.[1];
    const posterMedia = posterId ? mediaCache.get(posterId) : null;
    const link = /^https?:/i.test(src) ? src : `${opts.webOrigin}/api/media/${src.split('/').pop()}`;
    const label = kind === 'video' ? `▶ Video: ${name}` : kind === 'audio' ? `🔊 Audio: ${name}` : kind === 'youtube' ? `▶ YouTube: ${name}` : `📎 File: ${name}`;
    const children: Inline[] = [new TextRun({ text: label, style: 'Hyperlink', color: '1155CC', underline: {} })];
    if (posterMedia?.type) {
      const size = imageSize(posterMedia.data, posterMedia.type) ?? { w: 200, h: 150 };
      const w = Math.min(300, size.w);
      const h = Math.round((w * size.h) / Math.max(1, size.w));
      children.unshift(new ImageRun({ type: posterMedia.type, data: posterMedia.data, transformation: { width: w, height: h } } as any));
    }
    return new ExternalHyperlink({ link, children });
  };

  const para = (n: PMNode, extra: Record<string, unknown> = {}, runExtra: RunStyle = {}) =>
    new Paragraph({
      children: inlines(n.content, runExtra),
      alignment: alignment(n.attrs?.textAlign),
      indent: n.attrs?.indent ? { left: 720 * Number(n.attrs.indent) } : undefined,
      ...extra,
    } as any);

  const blocks = (nodes: PMNode[] | undefined, ctx: { quote?: number; list?: { ref: string; level: number; instance: number } } = {}): Block[] => {
    const out: Block[] = [];
    const quoteIndent = ctx.quote ? { indent: { left: 720 * ctx.quote }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: 'CCCCCC', space: 8 } } } : {};
    for (const n of nodes ?? []) {
      switch (n.type) {
        case 'paragraph': {
          const styleName = paragraphStyleName(n.attrs);
          // Word built-in "Title" / "Subtitle" styles (round-trip through mammoth's style map)
          if (styleName) out.push(para(n, { style: styleName === 'title' ? 'Title' : 'Subtitle', ...quoteIndent }));
          else out.push(para(n, { ...quoteIndent }, ctx.quote ? { italics: true, color: '555555' } : {}));
          break;
        }
        case 'tableOfContents': {
          const { style, maxLevel } = tocOptions(n.attrs);
          hasToc = true;
          // a real Word TOC field; filled in from the headings and refreshed on open (updateFields)
          out.push(new TableOfContents('Contents', { hyperlink: style === 'links', headingStyleRange: `1-${maxLevel}` }));
          break;
        }
        case 'heading': {
          const lvl = Math.min(6, Math.max(1, Number(n.attrs?.level ?? 1)));
          out.push(para(n, { heading: headingLevels[lvl - 1] }));
          break;
        }
        case 'blockquote':
          out.push(...blocks(n.content, { ...ctx, quote: (ctx.quote ?? 0) + 1 }));
          break;
        case 'bulletList':
        case 'orderedList':
        case 'taskList': {
          const ref = n.type === 'orderedList' ? 'ordered' : n.type === 'taskList' ? 'task' : 'bullet';
          const level = ctx.list ? ctx.list.level + 1 : 0;
          const instance = ctx.list && ctx.list.ref === ref ? ctx.list.instance : ++listInstance;
          for (const item of n.content ?? []) {
            const checked = item.type === 'taskItem' ? !!item.attrs?.checked : null;
            let first = true;
            for (const child of item.content ?? []) {
              if (child.type === 'paragraph' && first) {
                first = false;
                const prefix = checked === null ? [] : [new TextRun({ text: checked ? '☒ ' : '☐ ' })];
                out.push(
                  new Paragraph({
                    children: [...prefix, ...inlines(child.content, checked ? { strike: false } : {})],
                    numbering: { reference: ref, level: Math.min(level, 8), instance },
                  } as any),
                );
              } else {
                out.push(...blocks([child], { ...ctx, list: { ref, level, instance } }));
              }
            }
          }
          break;
        }
        case 'codeBlock': {
          const lines = (n.content ?? []).map((c) => c.text ?? '').join('').split('\n');
          out.push(
            new Paragraph({
              children: lines.map((l, i) => new TextRun({ text: l, font: 'Consolas', size: 20, break: i > 0 ? 1 : undefined })),
              shading: { type: ShadingType.CLEAR, fill: 'F5F5F5', color: 'auto' },
              ...quoteIndent,
            } as any),
          );
          break;
        }
        case 'horizontalRule':
          out.push(new Paragraph({ thematicBreak: true, children: [] }));
          break;
        case 'pageBreak':
          out.push(new Paragraph({ children: [new PageBreak()] }));
          break;
        case 'image': {
          const img = imageRun(n);
          if (img) out.push(new Paragraph({ children: [img], alignment: alignment(n.attrs?.align ?? 'center') ?? AlignmentType.LEFT }));
          if (n.attrs?.caption) out.push(new Paragraph({ children: [new TextRun({ text: String(n.attrs.caption), italics: true, size: 18 })], alignment: AlignmentType.CENTER }));
          break;
        }
        case 'video':
        case 'audio':
        case 'youtube':
        case 'fileAttachment': {
          const link = mediaPlaceholderRun(n, n.type as any);
          out.push(new Paragraph({ children: [link] }));
          if (n.attrs?.caption) out.push(new Paragraph({ children: [new TextRun({ text: String(n.attrs.caption), italics: true, size: 18 })], alignment: AlignmentType.CENTER }));
          break;
        }
        case 'blockMath':
          out.push(new Paragraph({ children: [new TextRun({ text: String(n.attrs?.latex ?? ''), font: 'Cambria Math', italics: true })], alignment: AlignmentType.CENTER }));
          break;
        case 'table': {
          const rows = (n.content ?? []).filter((r) => r.type === 'tableRow');
          if (!rows.length) break;
          out.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: rows.map(
                (r) =>
                  new TableRow({
                    tableHeader: (r.content ?? []).every((c) => c.type === 'tableHeader'),
                    children: (r.content ?? []).map((c) => {
                      const kids = blocks(c.content, {}).filter((k): k is InstanceType<Docx['Paragraph']> | InstanceType<Docx['Table']> => !(k instanceof TableOfContents));
                      return new TableCell({
                        children: kids.length ? kids : [new Paragraph('')],
                        columnSpan: Number(c.attrs?.colspan ?? 1) > 1 ? Number(c.attrs?.colspan) : undefined,
                        rowSpan: Number(c.attrs?.rowspan ?? 1) > 1 ? Number(c.attrs?.rowspan) : undefined,
                        shading: c.type === 'tableHeader' ? { type: ShadingType.CLEAR, fill: 'F0F0F0', color: 'auto' } : undefined,
                      });
                    }),
                  }),
              ),
            }),
          );
          break;
        }
        case 'details':
          out.push(...blocks(n.content, ctx));
          break;
        case 'detailsSummary':
          out.push(para(n, {}, { bold: true }));
          break;
        case 'detailsContent':
          out.push(...blocks(n.content, { ...ctx, quote: (ctx.quote ?? 0) + 1 }));
          break;
        default:
          if (n.content) {
            const hasBlocks = n.content.some((c) => c.type !== 'text' && c.content);
            if (hasBlocks) out.push(...blocks(n.content, ctx));
            else out.push(para(n));
          }
      }
    }
    return out;
  };

  const levels = (kind: 'bullet' | 'ordered' | 'task') =>
    Array.from({ length: 9 }, (_, level) => {
      const bulletChars = ['•', '◦', '▪'];
      const orderedFormats = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN];
      return {
        level,
        format: kind === 'ordered' ? orderedFormats[level % 3]! : LevelFormat.BULLET,
        text: kind === 'ordered' ? `%${level + 1}.` : kind === 'task' ? '' : bulletChars[level % 3]!,
        alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
      };
    });

  const children = blocks(json.content as PMNode[] | undefined);

  // ---- header / footer: {page} → PAGE field, {pages} → NUMPAGES field
  const date = formatDate();
  const hfParagraph = (text: string) =>
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: tokenize(text, opts.title, date).map((s) =>
        s.kind === 'text'
          ? new TextRun({ text: s.text, size: 18, color: '666666' })
          : new TextRun({ children: [s.kind === 'page' ? PageNumber.CURRENT : PageNumber.TOTAL_PAGES], size: 18, color: '666666' }),
      ),
    });
  const headerText = pageSetup.pageless ? undefined : pageSetup.header;
  const footerText = pageSetup.pageless ? undefined : effectiveFooter(pageSetup);
  const blankHF = () => [new Paragraph('')];
  const titlePage = !!pageSetup.differentFirstPage && !!(headerText || footerText);
  const headers = headerText
    ? { default: new Header({ children: [hfParagraph(headerText)] }), ...(titlePage ? { first: new Header({ children: blankHF() }) } : {}) }
    : titlePage ? { first: new Header({ children: blankHF() }) } : undefined;
  const footers = footerText
    ? { default: new Footer({ children: [hfParagraph(footerText)] }), ...(titlePage ? { first: new Footer({ children: blankHF() }) } : {}) }
    : titlePage ? { first: new Footer({ children: blankHF() }) } : undefined;
  // header/footer sit in the top/bottom margin, about 40 % of the way in (Word default is 0.5in)
  const hfDist = (m: number) => inchesToTwips(Math.max(0.2, Math.min(0.5, m * 0.4)));

  const doc = new Document({
    title: opts.title,
    creator: 'Inkwell',
    // TOC fields are written dirty: Word refreshes them (page numbers) when the file is opened
    features: hasToc ? { updateFields: true } : undefined,
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22 } },
        title: { run: { font: 'Calibri Light', size: 52 }, paragraph: { spacing: { after: 80 } } },
      },
      paragraphStyles: [
        {
          id: 'Subtitle',
          name: 'Subtitle',
          basedOn: 'Normal',
          next: 'Normal',
          quickFormat: true,
          run: { size: 30, color: '666666' },
          paragraph: { spacing: { after: 240 } },
        },
      ],
    },
    numbering: {
      config: [
        { reference: 'bullet', levels: levels('bullet') },
        { reference: 'ordered', levels: levels('ordered') },
        { reference: 'task', levels: levels('task') },
      ],
    },
    sections: [{
      headers,
      footers,
      properties: {
        titlePage,
        page: {
          // docx swaps width/height itself for landscape, so pass the portrait size
          size: { width: inchesToTwips(PAGE_SIZES_IN[pageSetup.size].w), height: inchesToTwips(PAGE_SIZES_IN[pageSetup.size].h), orientation: pageSetup.orientation ?? 'portrait' },
          margin: {
            top: inchesToTwips(pageSetup.margins.top),
            right: inchesToTwips(pageSetup.margins.right),
            bottom: inchesToTwips(pageSetup.margins.bottom),
            left: inchesToTwips(pageSetup.margins.left),
            header: hfDist(pageSetup.margins.top),
            footer: hfDist(pageSetup.margins.bottom),
          },
        },
      },
      children: children.length ? children : [new Paragraph('')],
    }],
  });

  // Generate base docx buffer
  const baseBuffer = await Packer.toBuffer(doc);

  // Post-process with JSZip to add inkwell/ part
  const zip = await JSZip.loadAsync(baseBuffer);

  // Add inkwell/document.json
  // Add inkwell/media/* (+ a manifest so names and MIME types survive re-import)
  // every OPC part needs a content type, or Word reports "unreadable content" and repairs the file
  const addedMimeTypes = new Map<string, string>([['json', 'application/json']]); // ext → mime
  const mediaManifest: { id: string; file: string; name: string; mime: string }[] = [];
  // no zip directory entries ("inkwell/", "_rels/"): they are not OPC parts
  const noDirs = { createFolders: false };
  for (const id of mediaIds) {
    const media = mediaCache.get(id);
    if (!media) continue;
    const ext = extForMime(media.mime, media.name);
    const file = `inkwell/media/${id}.${ext}`;
    zip.file(file, media.data, noDirs);
    mediaManifest.push({ id, file, name: media.name, mime: media.mime });
    addedMimeTypes.set(ext, media.mime);
  }

  const inkwellDoc = {
    version: 1,
    title: opts.title,
    pageSetup,
    json,
    media: mediaManifest,
  };
  zip.file('inkwell/document.json', JSON.stringify(inkwellDoc), noDirs);

  // Update [Content_Types].xml
  const contentTypesXml = await zip.file('[Content_Types].xml')?.async('text') ?? '';
  let contentTypes = contentTypesXml;
  for (const [ext, mime] of addedMimeTypes) {
    if (!new RegExp(`Extension="${ext}"`, 'i').test(contentTypes)) {
      contentTypes = contentTypes.replace('</Types>', `  <Default Extension="${ext}" ContentType="${mime}"/>\n</Types>`);
    }
  }
  zip.file('[Content_Types].xml', contentTypes, noDirs);

  // Add package relationship for inkwell/document.json
  const relsXml = await zip.file('_rels/.rels')?.async('text') ?? '';
  let rels = relsXml;
  if (!rels.includes('inkwell/document.json')) {
    const relId = `rId${Date.now()}`;
    rels = rels.replace('</Relationships>', `  <Relationship Id="${relId}" Type="https://inkwell.app/rels/document" Target="inkwell/document.json"/>\n</Relationships>`);
    zip.file('_rels/.rels', rels, noDirs);
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
