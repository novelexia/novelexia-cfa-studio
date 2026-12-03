import { decodeHTMLStrict } from 'entities/decode';
import { Lexer, type Token, type Tokens } from 'marked';
import { chaptersOf, decimal, lotTitle, type Sheet, type Study, type StudyTable } from './model';
import { LOTS, type Lot } from '../scene';
import { richDocumentMarkdown } from './rich-serialize';
import {
  diagramText,
  equipmentNames,
  equipmentSVG,
  functionalDiagrams,
  planSVG,
  planNomenclature,
  programmeSVG,
  svgURL,
  validPng,
  wiringFor,
  type Diagram,
} from './figures';

export const maxSource = 1500000;
export const escapeMarkdown = (s: string) => s.replace(/([\\`*_[\]<>~|])/g, '\\$1').replace(/[\r\n]+/g, ' ');
const row = (cells: string[]) => '| ' + cells.map(escapeMarkdown).join(' | ') + ' |';
export const tableMarkdown = (t: StudyTable) =>
  [row(t.columns), '| ' + t.columns.map(() => '---').join(' | ') + ' |', ...t.rows.map(row)].join('\n');
export function fence(kind: string, body: string) {
  const matches = body.match(/`+/g) ?? [];
  const marker = '`'.repeat(Math.max(3, ...matches.map((m) => m.length + 1)));
  return marker + kind + '\n' + body + '\n' + marker;
}
export const diagramBlock = (d: Diagram) => fence('cfa-schema', diagramText(d));
export type PlanView = { title: string; path: string; lots: Lot[] };
export function planViews(sheet: Sheet, index: number, lots: Lot[]): PlanView[] {
  const selected = [...new Set(lots)];
  const occupied = selected.filter((lot) => sheet.devices.some((device) => device.lot === lot));
  const prefix = 'Plan d’implantation CFA Studio · ' + sheet.id;
  const views = [{
    title: prefix + (occupied.length > 1 ? ' · Synthèse' : occupied.length ? ' · ' + LOTS[occupied[0]].short : ''),
    path: 'figures/plan-' + (index + 1) + '.svg',
    lots: selected,
  }];
  if (occupied.length > 1) for (const lot of occupied) views.push({
    title: prefix + ' · ' + LOTS[lot].short,
    path: 'figures/plan-' + (index + 1) + '-' + lot + '.svg',
    lots: [lot],
  });
  return views;
}
export function planTables(sheet: Sheet, lots: Lot[]): StudyTable[] {
  const devices = sheet.devices.filter((device) => lots.includes(device.lot));
  return [
    {
      title: 'Nomenclature · ' + sheet.id,
      columns: ['Lot', 'Code', 'Désignation', 'Référence', 'Quantité', 'Repères'],
      rows: planNomenclature(sheet, lots).map((item) => [
        lotTitle(item.lot), item.code, item.label, item.reference || 'À spécifier', String(item.count), item.ids.join(', '),
      ]),
    },
    {
      title: 'Repérage et liaisons · ' + sheet.id,
      columns: ['Repère', 'Code', 'Local', 'Liaison / câble', 'Longueur'],
      rows: devices.map((device) => [
        device.id || '—', device.code || '—', device.room || '—',
        [device.target, device.cable].filter(Boolean).join(' · ') || 'À renseigner',
        device.length == null ? 'À mesurer' : decimal(device.length) + ' m',
      ]),
    },
  ];
}
export function generatedMarkdown(s: Study) {
  const chunks = [
    '# ' + escapeMarkdown(s.title),
    '**' + escapeMarkdown(s.facts.project) + '**',
    [
      s.scope.phase,
      'Auteur · ' + s.author,
      'Révision projet · ' + s.facts.projectRevision,
      'Niveaux · ' + s.scope.floors.join(', '),
      'Lots · ' + s.scope.lots.map(lotTitle).join(', '),
    ]
      .map((v) => '- ' + escapeMarkdown(v))
      .join('\n'),
    fence('cfa-sommaire', 'Sommaire'),
  ];
  for (const c of chaptersOf(s)) {
    chunks.push('## ' + escapeMarkdown(c.title), c.text);
    if (c.id === 'synoptic') {
      const diagrams = [...functionalDiagrams(s), ...s.scope.lots.map((l) => wiringFor(s, l))].filter(
        (d) => d.wires.length,
      );
      chunks.push(...diagrams.map(diagramBlock));
    }
    if (c.id === 'works' && programmeSVG(s)) chunks.push('![Phasage des travaux](figures/phasage.svg)');
    for (const t of c.tables) chunks.push('### ' + escapeMarkdown(t.title), tableMarkdown(t));
    for (const q of c.questions)
      chunks.push('#### ' + escapeMarkdown(q.label), s.answers[c.id + '.' + q.key]?.trim() || 'À renseigner');
    if (c.id === 'plans')
      s.facts.sheets.forEach((sheet, i) => {
        chunks.push('### ' + escapeMarkdown('Plans d’implantation · ' + sheet.id));
        for (const view of planViews(sheet, i, s.scope.lots))
          chunks.push('![' + escapeMarkdown(view.title) + '](' + view.path + ')');
        for (const table of planTables(sheet, s.scope.lots))
          chunks.push('#### ' + escapeMarkdown(table.title), tableMarkdown(table));
      });
  }
  return chunks.filter(Boolean).join('\n\n') + '\n';
}
export const documentSource = (s: Study) => s.document ? richDocumentMarkdown(s.document.content) : s.markdown ?? generatedMarkdown(s);
let lastParse: { source: string; tokens: ReturnType<typeof Lexer.lex> } | undefined;
export function tokensOf(source: string) {
  if (lastParse?.source === source) return lastParse.tokens;
  const tokens = Lexer.lex(source, { gfm: true });
  lastParse = { source, tokens };
  return tokens;
}
export const codeOf = (t: Token, kind: string) => t.type === 'code' && t.lang === kind;
export const textOf = (t: Token): string => {
  if (t.type === 'br') return '\n';
  if (t.type === 'checkbox') return '';
  if ('tokens' in t && t.tokens?.length) return (t.tokens as Token[]).map(textOf).join('');
  if (t.type === 'text' || t.type === 'image') return decodeHTMLStrict(t.text);
  return 'text' in t ? String(t.text) : t.raw;
};
export function headingSlugs(tokens: Token[]) {
  const used = new Set<string>(),
    result = new Map<number, string>();
  tokens.forEach((t, i) => {
    if (t.type !== 'heading') return;
    const base =
      textOf(t)
        .toLocaleLowerCase('fr')
        .replace(/[^\p{L}\p{M}\p{N} _-]/gu, '')
        .trim()
        .replace(/\s+/g, '-') || 'section';
    let slug = base,
      sequence = 1;
    while (used.has(slug)) slug = base + '-' + sequence++;
    used.add(slug);
    result.set(i, slug);
  });
  return result;
}
export function fragmentName(link: string) {
  try {
    return decodeURIComponent(link.slice(1));
  } catch {
    return link.slice(1);
  }
}
export const tableOf = (t: Tokens.Table, title: string): StudyTable => {
  const name = (c: Tokens.TableCell) => c.tokens.map(textOf).join('');
  return { title, columns: t.header.map(name), rows: t.rows.map((r) => r.map(name)) };
};
export const outlineOf = (tokens: Token[]) =>
  tokens.flatMap((t, i) =>
    t.type === 'heading' && t.depth <= 2 ? [{ index: i, title: textOf(t), depth: t.depth as number }] : [],
  );
export function offsetsOf(source: string, tokens: Token[]) {
  let pos = 0;
  return tokens.map((t) => {
    const idx = source.indexOf(t.raw, pos);
    if (idx >= 0) pos = idx + t.raw.length;
    return idx;
  });
}
export function authored(s: Study, source: string): Study {
  if (source.length > maxSource) throw Error('Le document dépasse la limite de 1,5 million de caractères.');
  const heading = tokensOf(source).find((t) => t.type === 'heading' && t.depth === 1);
  return {
    ...s,
    document: undefined,
    markdown: source,
    title: heading ? textOf(heading).trim().slice(0, 180) || s.title : s.title,
  };
}
export function safeLink(url: string) {
  if (/^(https?:\/\/|mailto:|#)/i.test(url)) return url;
}
export type DocumentImage = { url: string; svg?: string };
export function resolveImage(study: Study, path: string, sheetId?: string): DocumentImage | undefined {
  let svg: string | undefined;
  const code = /^equipements\/([A-Z][A-Z\d_-]{0,47})\.svg$/.exec(path)?.[1];
  const floorMatch = /^figures\/plan-([1-9]\d*)(?:-([A-Z_]+))?\.svg$/.exec(path);
  const floor = floorMatch?.[1], lot = floorMatch?.[2] as Lot | undefined;
  if (lot && !Object.hasOwn(LOTS, lot)) return undefined;
  if (code && Object.hasOwn(equipmentNames(study), code)) svg = equipmentSVG(study, code);
  else if (floor) {
    const snapshot = study.images?.[path];
    if (validPng(snapshot)) {
      const header = atob(snapshot.split(',')[1].slice(0, 32));
      const dimension = (offset: number) =>
        Array.from(header.slice(offset, offset + 4)).reduce((n, ch) => n * 256 + ch.charCodeAt(0), 0);
      const w = dimension(16),
        h = dimension(20);
      svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="' +
        w +
        '" height="' +
        h +
        '" viewBox="0 0 ' +
        w +
        ' ' +
        h +
        '"><image width="' +
        w +
        '" height="' +
        h +
        '" href="' +
        snapshot +
        '"/></svg>';
    } else {
      const sheet = sheetId ? study.facts.sheets.find(value => value.id === sheetId) : study.facts.sheets[+floor - 1];
      if (sheet && (!lot || study.scope.lots.includes(lot))) svg = planSVG(sheet, lot ? [lot] : study.scope.lots);
    }
  } else if (path === 'figures/phasage.svg') {
    if (study.markdown == null && !study.document) svg = programmeSVG(study);
    else {
      const tables = tokensOf(documentSource(study))
        .filter((t): t is Tokens.Table => t.type === 'table')
        .map((t) => tableOf(t, ''));
      const plan = tables.find((t) =>
        ['Phase', 'Semaine de début', 'Durée (semaines)'].every((k) => t.columns.includes(k)),
      );
      if (plan)
        svg = programmeSVG(
          study,
          plan.rows.map((r) => [
            r[plan.columns.indexOf('Phase')],
            '',
            r[plan.columns.indexOf('Semaine de début')],
            r[plan.columns.indexOf('Durée (semaines)')],
          ]),
        );
    }
  } else if (/^images\/[a-zA-Z0-9_-]{1,80}\.png$/.test(path) && validPng(study.images?.[path]))
    return { url: study.images![path] };
  if (svg) return { url: svgURL(svg), svg };
}
