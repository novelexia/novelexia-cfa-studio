import type { JSONContent } from '@tiptap/core';
import { Lexer, type Token } from 'marked';
import type { Study } from './model';
import { normalizeFontFamily, normalizeFontSize } from './typography';

/** Portable text and print projections; the saved rich document remains canonical. */
export type RichToken = Token & { reportNode?: JSONContent };
export type RichCell = { node: JSONContent; row: number; column: number; rowspan: number; colspan: number; text: string; header: boolean };
export type RichTableLayout = { cells: RichCell[]; rows: string[][]; columns: number; widths: number[] };
const escape = (text: string) => text.replace(/([\\`*_[\]<>~|])/g, '\\$1');
const link = (value: unknown) => typeof value === 'string' && /^(https?:\/\/|mailto:|#)/i.test(value) ? value.replace(/[()\s]/g, c => encodeURIComponent(c)) : '';
const codeFence = (kind: string, text: string) => {
  const marker = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map(item => item.length + 1)));
  return marker + kind + '\n' + text + '\n' + marker;
};
export function richNodeText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'image') return String(node.attrs?.alt ?? '');
  if (node.type === 'reportBlock') return String(node.attrs?.body ?? '');
  const separator = ['doc', 'table', 'tableRow', 'tableCell', 'tableHeader', 'bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'blockquote'].includes(node.type ?? '') ? '\n' : '';
  return (node.content ?? []).map(richNodeText).join(separator);
}
const integer = (value: unknown, fallback: number, maximum = 100) => Number.isInteger(value) && Number(value) > 0 ? Math.min(Number(value), maximum) : fallback;

/** Expands spans into a rectangular logical grid without duplicating cell values. */
export function richTableLayout(table: JSONContent): RichTableLayout {
  const cells: RichCell[] = [], occupied: boolean[][] = [], rows: string[][] = [];
  const widths: number[] = [];
  let columns = 0;
  (table.content ?? []).forEach((row, rowIndex) => {
    occupied[rowIndex] ??= [];
    rows[rowIndex] ??= [];
    let column = 0;
    for (const cell of row.content ?? []) {
      while (occupied[rowIndex][column]) column++;
      const colspan = integer(cell.attrs?.colspan, 1, 100), rowspan = Math.min(integer(cell.attrs?.rowspan, 1, 100), (table.content?.length ?? 1) - rowIndex);
      const item: RichCell = { node: cell, row: rowIndex, column, colspan, rowspan, text: richNodeText(cell), header: cell.type === 'tableHeader' };
      cells.push(item);
      rows[rowIndex][column] = item.text;
      for (let r = rowIndex; r < rowIndex + rowspan; r++) {
        occupied[r] ??= [];
        rows[r] ??= [];
        for (let c = column; c < column + colspan; c++) { occupied[r][c] = true; rows[r][c] ??= ''; }
      }
      const specified = cell.attrs?.colwidth;
      if (Array.isArray(specified)) specified.slice(0, colspan).forEach((value, i) => { if (typeof value === 'number' && Number.isFinite(value) && value > 0) widths[column + i] = value; });
      column += colspan;
      columns = Math.max(columns, column);
    }
  });
  const samples = widths.filter(value => value > 0), typical = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 100;
  return {
    cells, columns,
    rows: rows.map(row => Array.from({ length: columns }, (_, index) => row[index] ?? '')),
    widths: Array.from({ length: columns }, (_, index) => widths[index] ?? typical),
  };
}

function inline(node: JSONContent): string {
  if (node.type === 'hardBreak') return '  \n';
  if (node.type !== 'text') return nodeMarkdown(node);
  let text = escape(node.text ?? '');
  for (const mark of node.marks ?? []) {
    if (mark.type === 'code') {
      const raw = node.text ?? '', marker = '`'.repeat(Math.max(1, ...(raw.match(/`+/g) ?? []).map(value => value.length + 1)));
      text = marker + (raw.startsWith('`') || raw.endsWith('`') ? ' ' + raw + ' ' : raw) + marker;
    } else if (mark.type === 'bold') text = '**' + text + '**';
    else if (mark.type === 'italic') text = '*' + text + '*';
    else if (mark.type === 'strike') text = '~~' + text + '~~';
    else if (mark.type === 'underline') text = '<u>' + text + '</u>';
    else if (mark.type === 'link' && link(mark.attrs?.href)) text = '[' + text + '](' + link(mark.attrs?.href) + ')';
  }
  return text;
}
function nodeMarkdown(node: JSONContent): string {
  const children = node.content ?? [], content = () => children.map(inline).join('');
  switch (node.type) {
    case 'doc': return children.map(nodeMarkdown).join('\n\n');
    case 'text': case 'hardBreak': return inline(node);
    case 'paragraph': return content().replace(/^([#>+-])(?=\s)/gm, '\\$1').replace(/^(\d+)\.(?=\s)/gm, '$1\\.');
    case 'heading': return '#'.repeat(Math.min(6, integer(node.attrs?.level, 2, 6))) + ' ' + content();
    case 'blockquote': return children.map(nodeMarkdown).join('\n\n').split('\n').map(line => '> ' + line).join('\n');
    case 'horizontalRule': return '---';
    case 'codeBlock': return codeFence(String(node.attrs?.language ?? ''), richNodeText(node));
    case 'reportBlock': return codeFence(String(node.attrs?.kind ?? 'cfa-schema'), String(node.attrs?.body ?? ''));
    case 'image': return '![' + escape(String(node.attrs?.alt ?? '')).replace(/\r?\n/g, ' ') + '](' + String(node.attrs?.src ?? '').replace(/[()\s]/g, c => encodeURIComponent(c)) + ')';
    case 'bulletList': case 'orderedList': case 'taskList': return children.map((item, index) => {
      const marker = node.type === 'orderedList' ? String(integer(node.attrs?.start, 1, 99999) + index) + '. ' : '- ';
      const prefix = marker + (node.type === 'taskList' ? item.attrs?.checked ? '[x] ' : '[ ] ' : '');
      const lines = (item.content ?? []).map(nodeMarkdown).join('\n\n').split('\n');
      return prefix + (lines.shift() ?? '') + (lines.length ? '\n' + lines.map(line => ' '.repeat(prefix.length) + line).join('\n') : '');
    }).join('\n');
    case 'listItem': case 'taskItem': return children.map(nodeMarkdown).join('\n\n');
    case 'table': {
      const table = richTableLayout(node);
      if (!table.columns || !table.rows.length) return '';
      const rows = table.rows.map(cells => cells.map(() => ''));
      for (const cell of table.cells) rows[cell.row][cell.column] = (cell.node.content ?? []).map(nodeMarkdown).join('<br>');
      const row = (cells: string[]) => '| ' + cells.map(cell => cell.replace(/\r?\n/g, '<br>')).join(' | ') + ' |';
      return [row(rows[0]), row(Array.from({ length: table.columns }, () => '---')), ...rows.slice(1).map(row)].join('\n');
    }
    default: return children.map(nodeMarkdown).join('\n\n');
  }
}
export function richDocumentMarkdown(content: JSONContent): string {
  const source = nodeMarkdown(content);
  return source ? source + '\n' : '';
}

/** Each token carries its rich source node so print does not lose spans or figure layout. */
export function richDocumentTokens(content: JSONContent): RichToken[] {
  return (content.content ?? []).flatMap(node => {
    const tokens = Lexer.lex(nodeMarkdown(node), { gfm: true }) as RichToken[];
    if (!tokens.length && node.type === 'paragraph') return [{ type: 'space', raw: '\n\n', reportNode: node } as RichToken];
    tokens.forEach(token => {
      token.reportNode = node;
      if (token.type === 'heading' && node.type === 'heading') token.tokens = Lexer.lexInline(escape(richNodeText(node)));
    });
    return tokens;
  });
}

const nodeTypes = new Set(['doc', 'paragraph', 'text', 'heading', 'blockquote', 'horizontalRule', 'codeBlock', 'hardBreak', 'image', 'reportBlock', 'bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'table', 'tableRow', 'tableCell', 'tableHeader']);
const markTypes = new Set(['bold', 'italic', 'strike', 'code', 'underline', 'link', 'textStyle']);
/** Validate before feeding imported JSON to the editor or retaining it in a dossier. */
export function readRichDocument(value: unknown): NonNullable<Study['document']> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Document éditable invalide.');
  const record = value as Record<string, unknown>;
  if (record.version !== 1 || !['linked', 'imported'].includes(String(record.origin))) throw Error('Version de document éditable non prise en charge.');
  if (JSON.stringify(value).length > 1_500_000) throw Error('Document éditable trop volumineux.');
  let count = 0, characters = 0;
  const visit = (input: unknown, depth = 0): void => {
    if (++count > 60000 || depth > 40 || !input || typeof input !== 'object' || Array.isArray(input)) throw Error('Structure du document éditable invalide.');
    const node = input as JSONContent;
    if (!nodeTypes.has(String(node.type))) throw Error('Élément du document non reconnu.');
    if (node.type === 'text' && typeof node.text !== 'string') throw Error('Texte du document invalide.');
    if (node.text !== undefined) {
      if (typeof node.text !== 'string') throw Error('Texte du document invalide.');
      characters += node.text.length;
    }
    if (node.attrs != null) {
      if (typeof node.attrs !== 'object' || Array.isArray(node.attrs)) throw Error('Présentation du document invalide.');
      for (const [key, val] of Object.entries(node.attrs)) {
        if (['__proto__', 'constructor', 'prototype'].includes(key) || typeof val === 'object' && val !== null && !Array.isArray(val)) throw Error('Attribut du document invalide.');
        if (typeof val === 'string') characters += val.length;
        if (typeof val === 'number' && !Number.isFinite(val)) throw Error('Valeur du document invalide.');
      }
      for (const key of ['sourceId', 'sectionId', 'blockLabel', 'sheetId']) if (node.attrs[key] != null && (typeof node.attrs[key] !== 'string' || node.attrs[key].length > 4096)) throw Error('Référence de bloc invalide.');
      if (node.type === 'image') {
        if (typeof node.attrs.src !== 'string' || node.attrs.src.length > 300 || !/^(?:images\/[A-Za-z0-9_-]{1,80}\.png|equipements\/[A-Z][A-Z0-9_-]{0,47}\.svg|figures\/(?:plan-[1-9]\d{0,2}(?:-[A-Z_]+)?|phasage)\.svg)$/.test(node.attrs.src)) throw Error('Référence d’image invalide.');
        for (const key of ['alt', 'title']) if (node.attrs[key] != null && (typeof node.attrs[key] !== 'string' || node.attrs[key].length > 1000)) throw Error('Légende d’image invalide.');
      }
      if (node.attrs.widthPercent != null && (typeof node.attrs.widthPercent !== 'number' || node.attrs.widthPercent < 25 || node.attrs.widthPercent > 100)) throw Error('Taille de figure invalide.');
      if (node.attrs.align != null && !['left', 'center', 'right'].includes(node.attrs.align)) throw Error('Alignement de figure invalide.');
      if (node.attrs.textAlign != null && !['left', 'center', 'right', 'justify'].includes(node.attrs.textAlign)) throw Error('Alignement de texte invalide.');
      if (node.type === 'heading' && (!Number.isInteger(node.attrs.level) || node.attrs.level < 1 || node.attrs.level > 6)) throw Error('Niveau de titre invalide.');
      if (node.type === 'reportBlock' && (typeof node.attrs.kind !== 'string' || !['cfa-schema', 'cfa-sommaire', 'cfa-pagebreak'].includes(node.attrs.kind) || typeof node.attrs.body !== 'string')) throw Error('Bloc technique invalide.');
      for (const key of ['colspan', 'rowspan']) if (node.attrs[key] != null && (!Number.isInteger(node.attrs[key]) || node.attrs[key] < 1 || node.attrs[key] > 100)) throw Error('Fusion de cellules invalide.');
      if (node.attrs.colwidth != null && (!Array.isArray(node.attrs.colwidth) || node.attrs.colwidth.length > 100 || node.attrs.colwidth.some((w: unknown) => typeof w !== 'number' || !Number.isFinite(w) || w < 0 || w > 5000))) throw Error('Largeur de colonne invalide.');
    }
    if (['image', 'reportBlock'].includes(String(node.type)) && !node.attrs) throw Error('Attributs de figure manquants.');
    if (node.marks != null) {
      if (!Array.isArray(node.marks)) throw Error('Mise en forme du document invalide.');
      for (const mark of node.marks) {
        if (!mark || !markTypes.has(mark.type) || mark.type === 'link' && !link(mark.attrs?.href)) throw Error('Lien ou mise en forme du document invalide.');
        if (mark.attrs != null && (typeof mark.attrs !== 'object' || Array.isArray(mark.attrs) || Object.entries(mark.attrs).some(([key, val]) => ['__proto__', 'constructor', 'prototype'].includes(key) || val != null && typeof val !== 'string' && !(mark.type === 'textStyle' && key === 'fontSize' && typeof val === 'number')))) throw Error('Attribut de mise en forme invalide.');
        if (mark.type === 'textStyle') {
          if (Object.keys(mark.attrs ?? {}).some(key => !['fontFamily', 'fontSize'].includes(key))) throw Error('Attribut de police invalide.');
          const family = mark.attrs?.fontFamily, size = mark.attrs?.fontSize;
          if (family != null && normalizeFontFamily(family) !== family) throw Error('Police de caractère invalide.');
          if (size != null && (typeof size !== 'number' || normalizeFontSize(size) !== size)) throw Error('Taille de police invalide.');
        }
      }
    }
    if (node.content != null) {
      if (!Array.isArray(node.content)) throw Error('Contenu du document invalide.');
      const permitted: Record<string, string[]> = {
        doc: ['paragraph', 'heading', 'blockquote', 'horizontalRule', 'codeBlock', 'image', 'reportBlock', 'bulletList', 'orderedList', 'taskList', 'table'],
        paragraph: ['text', 'hardBreak'], heading: ['text', 'hardBreak'], codeBlock: ['text'],
        table: ['tableRow'], tableRow: ['tableCell', 'tableHeader'],
        bulletList: ['listItem'], orderedList: ['listItem'], taskList: ['taskItem'],
        text: [], hardBreak: [], image: [], reportBlock: [], horizontalRule: [],
      };
      if (permitted[node.type ?? ''] && node.content.some(child => !permitted[node.type ?? ''].includes(String(child.type)))) throw Error('Structure des blocs du document invalide.');
      node.content.forEach(child => visit(child, depth + 1));
    }
  };
  for (const field of ['content', 'baseline']) {
    const node = record[field] as JSONContent;
    if (node?.type !== 'doc') throw Error('Le document doit posséder une racine de rédaction.');
    visit(node);
  }
  if (characters > 3_000_000) throw Error('Texte du document trop volumineux.');
  // Conflicts are session/project-specific; imported copies are standalone documents.
  return { version: 1, origin: 'imported', content: structuredClone(record.content as JSONContent), baseline: { type: 'doc', content: [] }, conflicts: [] };
}

export function richSectionMarkdown(content: JSONContent, sectionId: string): string {
  return richDocumentMarkdown({ type: 'doc', content: (content.content ?? []).filter(node => node.attrs?.sectionId === sectionId) });
}

const proseTypes = new Set(['paragraph', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock']);
const sectionProse = (node: JSONContent, sectionId: string) => {
  if (node.attrs?.sectionId !== sectionId || !proseTypes.has(String(node.type))) return false;
  const source = String(node.attrs?.sourceId ?? '');
  return !source || /\/prose(?:\/\d+)?$/.test(source);
};
/** Review prose only: figures, tables and separately answered questions stay outside the prompt. */
export function richSectionProse(content: JSONContent, sectionId: string): string {
  return (content.content ?? []).filter(node => sectionProse(node, sectionId)).map(richNodeText).join('\n\n');
}
export function replaceRichSectionProse(content: JSONContent, sectionId: string, wording: string, parse: (source: string) => JSONContent): JSONContent {
  if (wording.length > 24000) throw Error('La proposition dépasse 24 000 caractères.');
  const original = content.content ?? [], indexes = original.flatMap((node, index) => sectionProse(node, sectionId) ? [index] : []);
  const first = indexes[0] ?? Math.max(0, original.findIndex(node => node.type === 'heading' && node.attrs?.sectionId === sectionId) + 1);
  const inherited = indexes.length ? original[first].attrs ?? {} : {};
  const replacement = (parse(wording).content ?? []).map((node, index) => ({
    ...node, attrs: { ...(index === 0 ? inherited : {}), ...node.attrs, sectionId, blockLabel: inherited.blockLabel ?? 'Rédaction', ...(index === 0 && inherited.sourceId ? { sourceId: inherited.sourceId } : {}) },
  }));
  const removed = new Set(indexes), next: JSONContent[] = [];
  original.forEach((node, index) => {
    if (index === first) next.push(...replacement);
    if (!removed.has(index)) next.push(node);
  });
  if (first === original.length) next.push(...replacement);
  return { ...content, content: next };
}
