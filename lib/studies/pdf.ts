import { jsPDF } from 'jspdf';
import 'svg2pdf.js';
import type { Study, StudyTable } from './model';
import type { Token, Tokens } from 'marked';
import type { JSONContent } from '@tiptap/core';
import { richDocumentTokens, richTableLayout, type RichToken } from './rich-serialize';
import { DEFAULT_FONT_SIZE, DEFAULT_TABLE_FONT_SIZE, DEFAULT_TABLE_HEADER_FONT_SIZE, HEADING_FONT_SIZES, normalizeFontFamily, normalizeFontSize, type ReportFontFamily } from './typography';
import {
  codeOf,
  documentSource,
  fragmentName,
  headingSlugs,
  outlineOf,
  resolveImage,
  safeLink,
  tableOf,
  textOf,
  tokensOf,
} from './document';
import { readDiagram, svgURL, wireSheets } from './figures';
import logo from '/brand/novelexia-primary-horizontal.svg?url&inline';
import manrope from './fonts/manrope.ttf?inline';
import chakra from './fonts/chakra-petch.ttf?inline';
import manropeBold from './fonts/manrope-bold.ttf?inline';
import chakraBold from './fonts/chakra-petch-bold.ttf?inline';

const ink = '#102640',
  slate = '#506379';
const txt = (s: string) =>
  s
    .normalize('NFC')
    .replace(/[\u202f\u00a0]/g, ' ')
    .replace(/[’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/œ/g, 'oe')
    .replace(/…/g, '...');
async function raster(src: string, opacity = 1) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = src.startsWith('data:image/svg')
    ? Math.min(1500, image.naturalWidth * 2)
    : Math.min(image.naturalWidth, 1500);
  canvas.height = Math.max(1, Math.round((canvas.width * image.naturalHeight) / image.naturalWidth));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Rendu du PDF indisponible.');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalAlpha = opacity;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
export async function studyPDF(study: Study, status = 'Brouillon'): Promise<Blob> {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true }),
    mark = await raster(logo),
    tokens = study.document ? richDocumentTokens(study.document.content) : tokensOf(documentSource(study));
  pdf.addFileToVFS('Manrope.ttf', manrope.split(',')[1]);
  pdf.addFont('Manrope.ttf', 'Manrope', 'normal');
  pdf.addFileToVFS('ChakraPetch.ttf', chakra.split(',')[1]);
  pdf.addFont('ChakraPetch.ttf', 'Chakra Petch', 'normal');
  pdf.addFileToVFS('Manrope-Bold.ttf', manropeBold.split(',')[1]);
  pdf.addFont('Manrope-Bold.ttf', 'Manrope', 'bold');
  pdf.addFileToVFS('ChakraPetch-Bold.ttf', chakraBold.split(',')[1]);
  pdf.addFont('ChakraPetch-Bold.ttf', 'Chakra Petch', 'bold');
  pdf.setProperties({
    title: study.title + ' · ' + study.facts.project,
    author: study.author,
    subject: status,
  });
  const W = 210,
    H = 297,
    left = 18,
    width = W - 2 * left,
    bottom = 273;
  let y = 35,
    current = '',
    first = true;
  function font(size: number, bold: boolean) {
    pdf.setFont(bold ? 'Chakra Petch' : 'Manrope', bold ? 'bold' : 'normal');
    pdf.setFontSize(size);
  }
  function write(s: string, x: number, yy: number, size = 10, bold = false, color = ink) {
    font(size, bold);
    pdf.setTextColor(color);
    pdf.text(txt(s), x, yy);
  }
  function wrap(s: string, w: number, size: number, bold = false): string[] {
    font(size, bold);
    return pdf.splitTextToSize(txt(s), w);
  }
  function page() {
    if (!first) pdf.addPage();
    first = false;
    pdf.setDrawColor('#cbd5de');
    pdf.line(left, 20, W - left, 20);
    pdf.addImage(mark, 'PNG', left, 9, 39, (39 * mark.height) / mark.width, 'brand');
    write('CFA STUDIO  /  ÉTUDES TECHNIQUES', W - 84, 14, 8, false, slate);
    y = 31;
  }
  function need(n: number) {
    if (y + n > bottom) {
      page();
      if (current) {
        write(wrap(current, width, 9, true)[0], left, y, 9, true, slate);
        y += 9;
      }
      return true;
    }
    return false;
  }
  function paragraph(s: string, size = DEFAULT_FONT_SIZE, bold = false, color = ink, align = 'left') {
    for (const line of wrap(s, width, size, bold)) {
      need(6);
      font(size, bold);
      const x = align === 'center' ? left + (width - pdf.getTextWidth(line)) / 2 : align === 'right' ? W - left - pdf.getTextWidth(line) : left;
      write(line, x, y, size, bold, color);
      y += size * 0.49;
    }
    y += 4;
  }
  function grid(t: StudyTable) {
    if (t.columns.length > 8) {
      for (let i = 1; i < t.columns.length; i += 7) {
        const subset = (row: string[]) => [row[0], ...row.slice(i, i + 7)];
        grid({ title: t.title, columns: subset(t.columns), rows: t.rows.map(subset) });
      }
      return;
    }
    need(25);
    if (t.title) paragraph(t.title, 12, true);
    // Legacy Markdown tables share the same readable type and safe pagination.
    richGrid({ type: 'table', content: [t.columns, ...t.rows].map((row, index) => ({
      type: 'tableRow', content: row.map(value => ({ type: index ? 'tableCell' : 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }] })),
    })) });
  }
  function richGrid(node: JSONContent) {
    const layout = richTableLayout(node);
    if (!layout.columns || !layout.rows.length) return;
    const cellPadding = 4, pageCapacity = bottom - 31 - 2;
    const minRow = lineMetrics([], DEFAULT_TABLE_FONT_SIZE).height + cellPadding;
    const cells = layout.cells.map(cell => {
      const defaultSize = cell.header ? DEFAULT_TABLE_HEADER_FONT_SIZE : DEFAULT_TABLE_FONT_SIZE;
      const content = (cell.node.content ?? []).flatMap((child, index): Run[] => [...(index ? [{ value: '\n', style: {} }] : []), ...nodeRuns(child)])
        .map(run => ({ ...run, style: { ...run.style, bold: cell.header || run.style.bold, fontSize: run.style.fontSize ?? defaultSize } }));
      // Advance widths do not include italic ink overhang, especially the
      // synthetic shear used for the two embedded brand fonts.
      const italicEm = Math.max(0, ...content.filter(run => run.style.italic).map(run => run.style.fontSize * 25.4 / 72));
      const insetLeft = italicEm * 0.08, insetRight = italicEm * 0.24;
      let glyphWidth = 0;
      for (const run of content) {
        runFont(run.style, defaultSize);
        for (const glyph of txt(run.value)) if (!/\s/.test(glyph)) glyphWidth = Math.max(glyphWidth, pdf.getTextWidth(glyph));
      }
      return { ...cell, defaultSize, content, insetLeft, insetRight, minimumWidth: cellPadding + insetLeft + insetRight + Math.max(0.5, glyphWidth) };
    });
    // Saved editor widths are proportions on paper. Retain them whenever they
    // fit; reserve enough room for one glyph before wrapping narrow columns.
    const minimums = layout.widths.map(() => cellPadding + 0.5);
    for (const cell of cells) for (let column = cell.column; column < cell.column + cell.colspan; column++) {
      minimums[column] = Math.max(minimums[column], cell.minimumWidth / cell.colspan);
    }
    if (minimums.reduce((total, value) => total + value, 0) > width) {
      throw Error('Ce tableau est trop large pour les tailles de texte choisies. Réduisez la police ou le nombre de colonnes avant l’export PDF.');
    }
    const widths = layout.widths.map(() => 0);
    let remainingWidth = width, remainingWeight = layout.widths.reduce((a, b) => a + b, 0), flexible = layout.widths.map((_, column) => column);
    while (flexible.length) {
      const narrow = flexible.filter(column => remainingWidth * layout.widths[column] / remainingWeight < minimums[column]);
      if (!narrow.length) {
        for (const column of flexible) widths[column] = remainingWidth * layout.widths[column] / remainingWeight;
        break;
      }
      for (const column of narrow) {
        widths[column] = minimums[column];
        remainingWidth -= widths[column];
        remainingWeight -= layout.widths[column];
      }
      flexible = flexible.filter(column => !narrow.includes(column));
    }
    const xs = [left];
    widths.forEach(value => xs.push(xs[xs.length - 1] + value));
    const heights = layout.rows.map(() => minRow);
    const prepared = cells.map(cell => {
      const cellWidth = xs[cell.column + cell.colspan] - xs[cell.column];
      const available = cellWidth - cellPadding - cell.insetLeft - cell.insetRight;
      type Part = Run & { width: number };
      const lines: { parts: Part[]; width: number; height: number; baseline: number }[] = [];
      let parts: Part[] = [], length = 0, pending = false;
      const flush = () => { lines.push({ parts, width: length, ...lineMetrics(parts, cell.defaultSize) }); parts = []; length = 0; pending = false; };
      for (const run of cell.content) for (const word of txt(run.value).split(/(\n|[^\S\n]+)/)) {
        if (!word) continue;
        if (word === '\n') { flush(); continue; }
        if (/^\s+$/.test(word)) { pending = true; continue; }
        const style = run.style;
        runFont(style, cell.defaultSize);
        const chunks: string[] = [];
        let chunk = '';
        // Measure the actual selected font for each candidate. Iterating code
        // points also keeps non-BMP characters intact when splitting a token.
        for (const glyph of word) {
          if (chunk && pdf.getTextWidth(chunk + glyph) > available + 0.001) { chunks.push(chunk); chunk = glyph; }
          else chunk += glyph;
        }
        if (chunk) chunks.push(chunk);
        for (const value of chunks) {
          runFont(style, cell.defaultSize);
          const partWidth = pdf.getTextWidth(value), space = pending && parts.length ? pdf.getTextWidth(' ') : 0;
          if (length + space + partWidth > available && parts.length) flush();
          else if (space) { parts.push({ value: ' ', style, width: space }); length += space; }
          parts.push({ value, style, width: partWidth }); length += partWidth; pending = false;
        }
      }
      if (parts.length || !lines.length) flush();
      return { ...cell, cellWidth, lines, printed: 0, required: Math.max(minRow, lines.reduce((sum, line) => sum + line.height, cellPadding)) };
    });
    // A spanning cell expands only the rows it covers.
    for (const cell of [...prepared].sort((a, b) => a.rowspan - b.rowspan)) {
      const total = heights.slice(cell.row, cell.row + cell.rowspan).reduce((a, b) => a + b, 0);
      if (cell.required > total) {
        const extra = (cell.required - total) / cell.rowspan;
        for (let r = cell.row; r < cell.row + cell.rowspan; r++) heights[r] += extra;
      }
    }
    const ys = [0];
    heights.forEach(value => ys.push(ys[ys.length - 1] + value));
    let offset = 0;
    while (offset < ys[ys.length - 1] - 0.01) {
      // A continued cell needs fresh padding. Grow its final row to retain all
      // remaining text, including in rowspans that cross a page boundary.
      for (const cell of prepared) {
        const endRow = cell.row + cell.rowspan, remaining = cell.lines.length - cell.printed;
        if (!remaining || ys[endRow] <= offset + 0.01) continue;
        const remainingHeight = ys[endRow] - Math.max(offset, ys[cell.row]);
        const extra = cell.lines.slice(cell.printed).reduce((sum, line) => sum + line.height, cellPadding) - remainingHeight;
        if (extra > 0.01) for (let r = endRow; r < ys.length; r++) ys[r] += extra;
      }
      const available = bottom - y - 2;
      const minFragment = Math.max(minRow, ...prepared.filter(cell => ys[cell.row] <= offset + 0.01 && ys[cell.row + cell.rowspan] > offset + 0.01).map(cell => (cell.lines[cell.printed]?.height ?? 0) + cellPadding));
      if (available < minFragment - 0.01) { page(); continue; }
      let end = Math.min(ys[ys.length - 1], offset + available);
      const breaks = ys.filter(value => value > offset + 0.01 && value <= end + 0.01);
      const nextRowEnd = ys.find(value => value > offset + 0.01)!;
      // A normal row moves intact to the next page. Only rows taller than a
      // fresh page may be split, never at an arbitrary text baseline.
      if (!breaks.length && nextRowEnd - offset <= pageCapacity + 0.01 && y > 31.01) {
        page();
        continue;
      }
      if (breaks.length) {
        const rowEnd = breaks[breaks.length - 1];
        const following = ys.find(value => value > rowEnd + 0.01);
        // Let an oversized row start after preceding rows on the same page.
        if (!following || following - rowEnd <= pageCapacity + 0.01 || end - rowEnd < minFragment) end = rowEnd;
      }
      const top = y;
      for (const cell of prepared) {
        const start = ys[cell.row], finish = ys[cell.row + cell.rowspan];
        if (finish <= offset || start >= end) continue;
        const cellTop = top + Math.max(start, offset) - offset;
        const cellBottom = top + Math.min(finish, end) - offset;
        if (cell.header) { pdf.setFillColor('#eaf0f4'); pdf.rect(xs[cell.column], cellTop, cell.cellWidth, cellBottom - cellTop, 'F'); }
        pdf.setDrawColor('#dbe1e6');
        pdf.rect(xs[cell.column], cellTop, cell.cellWidth, cellBottom - cellTop);
        const alignment = cell.node.content?.find(item => item.type === 'paragraph')?.attrs?.textAlign ?? cell.node.attrs?.textAlign ?? 'left';
        let count = 0, used = cellPadding;
        while (cell.printed + count < cell.lines.length && used + cell.lines[cell.printed + count].height <= cellBottom - cellTop + 0.01) used += cell.lines[cell.printed + count++].height;
        let lineTop = cellTop + cellPadding / 2;
        cell.lines.slice(cell.printed, cell.printed + count).forEach(line => {
          const contentLeft = xs[cell.column] + cellPadding / 2 + cell.insetLeft;
          const contentWidth = cell.cellWidth - cellPadding - cell.insetLeft - cell.insetRight;
          let x = alignment === 'center' ? contentLeft + (contentWidth - line.width) / 2 : alignment === 'right' ? contentLeft + contentWidth - line.width : contentLeft;
          const yy = lineTop + line.baseline;
          for (const part of line.parts) {
            runFont(part.style, cell.defaultSize);
            drawRun(part.value, x, yy, part.style);
            if (part.style.link && !part.style.link.startsWith('#')) pdf.link(x, lineTop, part.width, line.height, { url: part.style.link });
            if (part.style.strike || part.style.underline) {
              pdf.setDrawColor(ink);
              if (part.style.strike) pdf.line(x, yy - 0.8, x + part.width, yy - 0.8);
              if (part.style.underline) pdf.line(x, yy + 0.6, x + part.width, yy + 0.6);
            }
            x += part.width;
          }
          lineTop += line.height;
        });
        cell.printed += count;
      }
      y += end - offset;
      offset = end;
      if (offset < ys[ys.length - 1] - 0.01) page();
    }
    y += 6;
  }
  type Style = { bold?: boolean; italic?: boolean; link?: string; code?: boolean; strike?: boolean; underline?: boolean; fontFamily?: ReportFontFamily; fontSize?: number };
  type Run = { value: string; style: Style; image?: string };
  function lineMetrics(parts: { style: Style }[], fallback: number) {
    const size = parts.length ? Math.max(...parts.map(part => part.style.fontSize ?? fallback)) : fallback;
    const em = size * 25.4 / 72;
    // Leave room for Manrope's ascenders/descenders as well as inline size changes.
    return { height: em * 1.55, baseline: em * 1.14 };
  }
  function runFont(style: Style, size: number) {
    const family = style.fontFamily ?? (style.code ? 'Courier New' : 'Manrope');
    if (family === 'Manrope' || family === 'Chakra Petch') pdf.setFont(family, style.bold ? 'bold' : 'normal');
    else {
      const face = family === 'Times New Roman' ? 'times' : family === 'Courier New' ? 'courier' : 'helvetica';
      pdf.setFont(face, style.bold ? style.italic ? 'bolditalic' : 'bold' : style.italic ? 'italic' : 'normal');
    }
    pdf.setFontSize(style.fontSize ?? size);
    pdf.setTextColor(style.link ? '#22687f' : ink);
  }
  function drawRun(value: string, x: number, baseline: number, style: Style) {
    const family = style.fontFamily ?? (style.code ? 'Courier New' : 'Manrope');
    if (style.italic && (family === 'Manrope' || family === 'Chakra Petch')) {
      // Brand fonts have upright outlines. A text-only shear preserves their
      // family, weight and baseline instead of substituting a different font.
      pdf.advancedAPI(instance => instance.text(value, x, baseline, { angle: instance.Matrix(1, 0, -0.2, 1, baseline * 0.2, 0) }));
    } else pdf.text(value, x, baseline);
  }
  function runs(list: Token[], style: Style = {}): Run[] {
    return list.flatMap((t): Run[] => {
      if (t.type === 'image') return [{ value: textOf(t), style, image: t.href }];
      if (t.type === 'br') return [{ value: '\n', style }];
      if (t.type === 'codespan') return [{ value: t.text, style: { ...style, code: true } }];
      if ('tokens' in t && t.tokens?.length)
        return runs(t.tokens, {
          ...style,
          bold: style.bold || t.type === 'strong',
          italic: style.italic || t.type === 'em',
          strike: style.strike || t.type === 'del',
          link: t.type === 'link' ? safeLink(t.href) : style.link,
        });
      return [{ value: textOf(t), style }];
    });
  }
  async function picture(url: string, label: string, small = false, vector?: string, presentation?: JSONContent['attrs']) {
    const percentage = Math.max(25, Math.min(100, Number(presentation?.widthPercent) || 100));
    const targetWidth = (small && !presentation?.widthPercent ? 45 : width) * percentage / 100;
    const alignment = presentation ? presentation.align ?? 'center' : 'left';
    const position = (w: number) => alignment === 'center' ? left + (width - w) / 2 : alignment === 'right' ? W - left - w : left;
    if (vector) {
      const el = new DOMParser().parseFromString(vector, 'image/svg+xml')
        .documentElement as unknown as SVGSVGElement;
      const ratio = Number(el.getAttribute('width')) / Number(el.getAttribute('height'));
      const w = Math.min(targetWidth, 193 * ratio),
        h = w / ratio;
      need(h + 13);
      el.setAttribute('width', String(w));
      el.setAttribute('height', String(h));
      el.querySelectorAll('text').forEach((t) => t.setAttribute('font-family', 'helvetica'));
      await pdf.svg(el, { x: position(w), y, width: w, height: h, loadExternalStyleSheets: false });
      y += h + 5;
    } else {
      const bitmap = await raster(url);
      const w = Math.min(targetWidth, (193 * bitmap.width) / bitmap.height),
        h = (w * bitmap.height) / bitmap.width;
      need(h + 13);
      pdf.addImage(bitmap, 'PNG', position(w), y, w, h);
      y += h + 5;
    }
    if (label) paragraph(label, 8, false, slate, alignment);
  }
  function nodeRuns(node: JSONContent, inherited: Style = {}): Run[] {
    if (node.type === 'hardBreak') return [{ value: '\n', style: inherited }];
    if (node.type === 'image') return [{ value: String(node.attrs?.alt ?? ''), style: inherited, image: String(node.attrs?.src ?? '') }];
    const style = { ...inherited };
    for (const mark of node.marks ?? []) {
      if (mark.type === 'bold') style.bold = true;
      if (mark.type === 'italic') style.italic = true;
      if (mark.type === 'strike') style.strike = true;
      if (mark.type === 'underline') style.underline = true;
      if (mark.type === 'code') style.code = true;
      if (mark.type === 'link') style.link = safeLink(String(mark.attrs?.href ?? ''));
      if (mark.type === 'textStyle') {
        style.fontFamily = normalizeFontFamily(mark.attrs?.fontFamily) ?? style.fontFamily;
        style.fontSize = normalizeFontSize(mark.attrs?.fontSize) ?? style.fontSize;
      }
    }
    if (node.type === 'text') return [{ value: node.text ?? '', style }];
    return (node.content ?? []).flatMap(child => nodeRuns(child, style));
  }
  async function rich(items: Run[], indent = 0, leader = '', align = 'left', defaultSize = DEFAULT_FONT_SIZE) {
    type Part = { value: string; style: Style; width: number };
    let line: Part[] = [], length = 0, pending = false, printed = false;
    const available = width - indent, origin = left + indent;
    const apply = (style: Style) => runFont(style, defaultSize);
    function flush(force = false) {
      if (!line.length && !force) return;
      const metrics = lineMetrics(line, defaultSize);
      need(metrics.height + 2);
      const baseline = y + metrics.baseline;
      let x = align === 'center' ? origin + Math.max(0, available - length) / 2 : align === 'right' ? origin + Math.max(0, available - length) : origin;
      const spaces = align === 'justify' ? line.filter(part => /^\s+$/.test(part.value)).length : 0;
      const gap = spaces && length > available * 0.75 ? (available - length) / spaces : 0;
      for (const part of line) {
        apply(part.style);
        drawRun(part.value, x, baseline, part.style);
        if (part.style.link?.startsWith('#')) anchors.push({ from: pdf.getNumberOfPages(), x, y, width: part.width, target: fragmentName(part.style.link) });
        else if (part.style.link) pdf.link(x, y, part.width, metrics.height, { url: part.style.link });
        if (part.style.strike || part.style.underline) {
          pdf.setDrawColor(part.style.link ? '#22687f' : ink);
          if (part.style.strike) pdf.line(x, baseline - (part.style.fontSize ?? defaultSize) * 0.1, x + part.width, baseline - (part.style.fontSize ?? defaultSize) * 0.1);
          if (part.style.underline) pdf.line(x, baseline + 0.7, x + part.width, baseline + 0.7);
        }
        x += part.width + (/^\s+$/.test(part.value) ? gap : 0);
      }
      y += metrics.height;
      line = []; length = 0; pending = false; printed = true;
    }
    if (leader) { apply({ bold: true }); const value = leader + ' '; line.push({ value, style: { bold: true }, width: pdf.getTextWidth(value) }); length = line[0].width; }
    for (const item of items) {
      if (item.image) {
        flush();
        const img = resolveImage(study, item.image);
        if (img) await picture(img.url, item.value, item.image.startsWith('equipements/'), img.svg);
        else paragraph('Image indisponible · ' + (item.value || item.image), 9, false, slate);
        continue;
      }
      for (const word of txt(item.value).split(/(\n|[^\S\n]+)/)) {
        if (!word) continue;
        if (word === '\n') { flush(true); continue; }
        if (/^\s+$/.test(word)) { pending = true; continue; }
        apply(item.style);
        const chunks = pdf.getTextWidth(word) > available ? pdf.splitTextToSize(word, available) as string[] : [word];
        for (const chunk of chunks) {
          apply(item.style);
          const size = pdf.getTextWidth(chunk), space = pending && line.length ? pdf.getTextWidth(' ') : 0;
          if (length + space + size > available && line.length) flush();
          else if (space) { line.push({ value: ' ', style: item.style, width: space }); length += space; }
          line.push({ value: chunk, style: item.style, width: size }); length += size; pending = false;
        }
      }
    }
    flush();
    if (printed) y += 2.8;
  }
  const headings = outlineOf(tokens).filter((t) => t.depth === 2);
  const entryPages = new Map<number, number>();
  const slugs = headingSlugs(tokens),
    destinations = new Map<string, { pageNumber: number; top: number }>();
  const anchors: { from: number; x: number; y: number; width: number; target: string }[] = [];
  const toc: { pages: number[]; label: string }[] = [];
  async function block(t: Token, idx = -1, indent = 0): Promise<void> {
    const node = (t as RichToken).reportNode;
    if (node?.type === 'image') {
      const path = String(node.attrs?.src ?? ''), image = resolveImage(study, path, node.attrs?.sheetId);
      if (image) await picture(image.url, String(node.attrs?.alt ?? ''), path.startsWith('equipements/'), image.svg, node.attrs);
      else paragraph('Image indisponible · ' + (node.attrs?.alt || path), 9, false, slate);
      return;
    }
    if (codeOf(t, 'cfa-pagebreak')) { page(); return; }
    if (codeOf(t, 'cfa-schema')) {
      const diagram = readDiagram((t as Tokens.Code).text);
      for (const [i, svg] of wireSheets(study, diagram).entries())
        await picture(svgURL(svg), diagram.title + ' · feuille ' + (i + 1), false, svg, node?.attrs);
      return;
    }
    if (codeOf(t, 'cfa-sommaire')) {
      const places: number[] = [];
      for (let j = 0; j < Math.max(1, Math.ceil(headings.length / 21)); j++) {
        if (y > 32 || j) page();
        places.push(pdf.getNumberOfPages());
      }
      toc.push({ pages: places, label: (t as Tokens.Code).text || 'Sommaire' });
      if (tokens.slice(idx + 1).some((next) => next.type !== 'space' && next.type !== 'def')) page();
      return;
    }
    switch (t.type) {
      case 'heading':
        if (!study.document && t.depth === 2 && y > 60) page();
        need(18);
        const slug = slugs.get(idx);
        if (slug) destinations.set(slug, { pageNumber: pdf.getNumberOfPages(), top: y - 5 });
        if (t.depth <= 2 && idx >= 0) {
          current = textOf(t);
          entryPages.set(idx, pdf.getNumberOfPages());
        }
        if (t.depth === 1) {
          pdf.setFillColor('#fe6c02');
          pdf.rect(left, y, 19, 1, 'F');
          y += 12;
        }
        const headingSize = HEADING_FONT_SIZES[t.depth];
        if (node?.type === 'heading') await rich(nodeRuns(node, { bold: true, fontFamily: 'Chakra Petch' }), indent, '', node.attrs?.textAlign ?? 'left', headingSize);
        else paragraph(textOf(t), headingSize, true, ink, node?.attrs?.textAlign ?? 'left');
        break;
      case 'table':
        if (node?.type === 'table') richGrid(node);
        else grid(tableOf(t as Tokens.Table, ''));
        break;
      case 'paragraph':
        if (node?.type === 'paragraph') await rich(nodeRuns(node), indent, '', node.attrs?.textAlign ?? 'left');
        else await rich(runs(t.tokens ?? []), indent);
        break;
      case 'list':
        if (node && ['bulletList', 'orderedList', 'taskList'].includes(String(node.type))) {
          for (const [index, item] of (node.content ?? []).entries()) {
            const leader = node.type === 'taskList' ? item.attrs?.checked ? '[x]' : '[ ]' : node.type === 'orderedList' ? String(Number(node.attrs?.start ?? 1) + index) + '.' : '•';
            const [first, ...rest] = item.content ?? [];
            if (first?.type === 'paragraph') await rich(nodeRuns(first), indent + 3, leader, first.attrs?.textAlign ?? 'left');
            else {
              await rich([{ value: leader, style: {} }], indent + 3);
              if (first) for (const token of richDocumentTokens({ type: 'doc', content: [first] })) await block(token, -1, indent + 4);
            }
            for (const child of rest) for (const token of richDocumentTokens({ type: 'doc', content: [child] })) await block(token, -1, indent + 4);
          }
          break;
        }
        for (const [i, item] of (t.items as Tokens.ListItem[]).entries()) {
          const leader = item.task
            ? item.checked
              ? '[x]'
              : '[ ]'
            : t.ordered
              ? Number(t.start) + i + '.'
              : '•';
          const [first, ...rest] = item.tokens.filter((t) => t.type !== 'checkbox');
          if (
            first &&
            'tokens' in first &&
            first.tokens &&
            (first.type === 'text' || first.type === 'paragraph')
          )
            await rich(runs(first.tokens), indent + 3, leader);
          else {
            await rich([{ value: leader, style: {} }], indent + 3);
            if (first) await block(first, -1, indent + 4);
          }
          for (const child of rest) await block(child, -1, indent + 4);
        }
        break;
      case 'blockquote':
        if (node?.type === 'blockquote') for (const child of node.content ?? []) for (const token of richDocumentTokens({ type: 'doc', content: [child] })) await block(token, -1, indent + 6);
        else for (const child of t.tokens ?? []) await block(child, -1, indent + 6);
        break;
      case 'hr':
        need(10);
        pdf.setDrawColor('#a6b6bc');
        pdf.line(left, y, W - left, y);
        y += 9;
        break;
      case 'code':
        await rich([{ value: t.text, style: { code: true } }], indent);
        break;
      case 'space':
      case 'def':
        break;
      default:
        await rich('tokens' in t && t.tokens ? runs(t.tokens) : [{ value: textOf(t), style: {} }], indent);
    }
  }
  page();
  for (const [i, t] of tokens.entries()) await block(t, i);
  for (const t of toc)
    for (const [i, no] of t.pages.entries()) {
      pdf.setPage(no);
      y = 35;
      paragraph(t.label, 19, true);
      y += 7;
      for (const [j, e] of headings.slice(i * 21, (i + 1) * 21).entries()) {
        const dest = entryPages.get(e.index);
        write(String(i * 21 + j + 1).padStart(2, '0') + '   ' + wrap(e.title, width - 18, 10)[0], left, y);
        if (dest) {
          write(String(dest), W - left - 7, y);
          pdf.link(left, y - 4, width, 8, { pageNumber: dest });
        }
        y += 9;
      }
    }
  for (const a of anchors) {
    const dest = destinations.get(a.target);
    if (dest) {
      pdf.setPage(a.from);
      pdf.link(a.x, a.y, a.width, 4.5, dest);
    }
  }
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.setDrawColor('#cbd5de');
    pdf.line(left, 279, W - left, 279);
    write(status + ' · Rév. projet ' + study.facts.projectRevision, left, 285, 8, false, slate);
    write(i + ' / ' + pages, 174, 285, 8, false, slate);
  }
  return pdf.output('blob');
}
export { download as saveBlob } from '../export';
