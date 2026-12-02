import type { JSONContent } from '@tiptap/core';
import { LOTS } from '../scene';
import { chaptersOf, lotTitle, type Study } from './model';
import { diagramBlock, escapeMarkdown, fence, planTables, planViews, tableMarkdown } from './document';
import { functionalDiagrams, programmeSVG, wiringFor } from './figures';

/** A source link belongs to a document block, never to its visible wording. */
export type ReportConflict = {
  id: string;
  label: string;
  sectionId: string;
  local: JSONContent | null;
  source: JSONContent | null;
};
export type ReportDocument = {
  version: 1;
  content: JSONContent;
  baseline: JSONContent;
  origin: 'linked' | 'imported';
  conflicts?: ReportConflict[];
};
type ParseMarkdown = (markdown: string) => JSONContent;
const clone = <T>(value: T): T => structuredClone(value);
const key = (node: JSONContent | undefined) => typeof node?.attrs?.sourceId === 'string' && node.attrs.sourceId ? node.attrs.sourceId : undefined;
const section = (node: JSONContent | undefined) => typeof node?.attrs?.sectionId === 'string' ? node.attrs.sectionId : '';
const label = (node: JSONContent | undefined) => String(node?.attrs?.blockLabel || richConflictPreview(node ?? null) || 'Élément du document');
const blockId = (...parts: (string | number)[]) => parts.map(value => encodeURIComponent(String(value))).join('/');

/** All generated content uses ordinary editable nodes, including quantities and annex tables. */
export function generateRichDocument(study: Study, parse: ParseMarkdown): JSONContent {
  const content: JSONContent[] = [];
  const add = (markdown: string, sourceId: string, sectionId: string, blockLabel: string, attrs: Record<string, unknown> = {}) => {
    const nodes = parse(markdown).content ?? [];
    nodes.forEach((node, index) => content.push({
      ...clone(node),
      attrs: { ...node.attrs, sourceId: index === 0 ? sourceId : sourceId + '/' + index, sectionId, blockLabel, ...attrs },
    }));
  };
  add('# ' + escapeMarkdown(study.title), 'cover/title', 'cover', 'Titre du document');
  add('**' + escapeMarkdown(study.facts.project) + '**', 'cover/project', 'cover', 'Nom du projet');
  add([
    study.scope.phase,
    'Auteur · ' + study.author,
    'Révision projet · ' + study.facts.projectRevision,
    'Niveaux · ' + study.scope.floors.join(', '),
    'Lots · ' + study.scope.lots.map(lotTitle).join(', '),
  ].map(value => '- ' + escapeMarkdown(value)).join('\n'), 'cover/metadata', 'cover', 'Informations du dossier');
  add(fence('cfa-sommaire', 'Sommaire'), 'cover/outline', 'cover', 'Sommaire');

  for (const chapter of chaptersOf(study)) {
    const base = blockId('chapter', chapter.id);
    add('## ' + escapeMarkdown(chapter.title), base + '/heading', chapter.id, chapter.title);
    add(chapter.text, base + '/prose', chapter.id, chapter.title + ' · rédaction');
    if (chapter.id === 'synoptic') {
      const common = new Map<string, number>();
      for (const diagram of functionalDiagrams(study).filter(value => value.wires.length)) {
        const lot = Object.entries(LOTS).find(([, info]) => info.short === diagram.wires[0]?.level)?.[0] ?? 'common';
        const occurrence = common.get(lot) ?? 0;
        common.set(lot, occurrence + 1);
        add(diagramBlock(diagram), blockId('diagram', 'functional', lot, occurrence), chapter.id, diagram.title);
      }
      for (const lot of study.scope.lots) {
        const diagram = wiringFor(study, lot);
        if (diagram.wires.length) add(diagramBlock(diagram), blockId('diagram', 'wiring', lot), chapter.id, diagram.title);
      }
    }
    if (chapter.id === 'works' && programmeSVG(study))
      add('![Phasage des travaux](figures/phasage.svg)', 'programme/figure', chapter.id, 'Phasage des travaux');
    chapter.tables.forEach((table, index) => {
      const id = base + '/table/' + index;
      add('### ' + escapeMarkdown(table.title), id + '/heading', chapter.id, table.title + ' · titre');
      add(tableMarkdown(table), id, chapter.id, table.title);
    });
    for (const question of chapter.questions) {
      const id = base + '/question/' + encodeURIComponent(question.key);
      add('#### ' + escapeMarkdown(question.label), id + '/heading', chapter.id, question.label + ' · titre');
      add(study.answers[chapter.id + '.' + question.key]?.trim() || 'À renseigner', id, chapter.id, question.label);
    }
    if (chapter.id === 'plans') {
      study.facts.sheets.forEach((sheet, sheetIndex) => {
        const id = blockId('plan', sheet.id);
        add('### ' + escapeMarkdown('Plans d’implantation · ' + sheet.id), id + '/heading', chapter.id, 'Plans · ' + sheet.id);
        for (const view of planViews(sheet, sheetIndex, study.scope.lots)) {
          const isSynthesis = view.path === 'figures/plan-' + (sheetIndex + 1) + '.svg';
          const viewKey = isSynthesis ? 'synthesis' : [...view.lots].sort().join('-');
          add('![' + escapeMarkdown(view.title) + '](' + view.path + ')', id + '/figure/' + viewKey, chapter.id, view.title, { sheetId: sheet.id });
        }
        planTables(sheet, study.scope.lots).forEach((table, index) => {
          add('#### ' + escapeMarkdown(table.title), id + '/table/' + index + '/heading', chapter.id, table.title + ' · titre');
          add(tableMarkdown(table), id + '/table/' + index, chapter.id, table.title);
        });
      });
    }
  }
  // A final writing paragraph remains outside the generated source bindings.
  content.push({ type: 'paragraph' });
  return { type: 'doc', content };
}

/** Legacy fields remain intact; opening a dossier does not rewrite it or change its identity. */
export function ensureRichDocument(study: Study, parse: ParseMarkdown): ReportDocument {
  if (study.document) {
    if (study.document.version !== 1 || study.document.content?.type !== 'doc' || study.document.baseline?.type !== 'doc')
      throw Error('Cette version du document n’est pas prise en charge.');
    return study.document;
  }
  const imported = study.markdown != null;
  const content = imported ? parse(study.markdown ?? '') : generateRichDocument(study, parse);
  return { version: 1, origin: imported ? 'imported' : 'linked', content, baseline: clone(content), conflicts: [] };
}

const tracking = new Set(['sourceId', 'sectionId', 'blockLabel']);
const presentation = new Set(['textAlign', 'widthPercent', 'align', 'colwidth', 'backgroundColor', 'color', 'fontSize', 'fontFamily', 'lineHeight']);
const defaultAttribute = (type: string | undefined, name: string, value: unknown) =>
  ((type === 'image' || type === 'reportBlock') && ((name === 'widthPercent' && value === 100) || (name === 'align' && value === 'center'))) ||
  ((type === 'tableCell' || type === 'tableHeader') && ((name === 'colspan' || name === 'rowspan') && value === 1)) ||
  (type === 'orderedList' && name === 'start' && value === 1) ||
  (type === 'link' && ((name === 'target' && value === '_blank') || (name === 'rel' && ['noopener noreferrer', 'noopener noreferrer nofollow'].includes(String(value))))) ||
  (name === 'alt' && value === '') || (name === 'checked' && value === false);

/** Tiptap adds defaults when loading JSON; these must not turn every generated block into an override. */
function comparable(node: JSONContent, semantic = false): unknown {
  const attrs = Object.fromEntries(Object.entries(node.attrs ?? {}).filter(([name, value]) =>
    value != null && !tracking.has(name) && !defaultAttribute(node.type, name, value) && (!semantic || !presentation.has(name)),
  ).sort(([a], [b]) => a.localeCompare(b)));
  return {
    type: node.type,
    ...(node.text !== undefined ? { text: node.text } : {}),
    ...(Object.keys(attrs).length ? { attrs } : {}),
    ...(!semantic && node.marks?.length ? { marks: node.marks.map(mark => comparable(mark)) } : {}),
    ...(node.content?.length ? { content: node.content.map(child => comparable(child, semantic)) } : {}),
  };
}
const equal = (a: JSONContent | undefined | null, b: JSONContent | undefined | null) => a == null || b == null ? a == null && b == null : JSON.stringify(comparable(a)) === JSON.stringify(comparable(b));
const sameMeaning = (a: JSONContent, b: JSONContent) => JSON.stringify(comparable(a, true)) === JSON.stringify(comparable(b, true));
const plain = (node: JSONContent): string => node.text ?? (node.content ?? []).map(plain).join(node.type === 'tableRow' ? ' · ' : '');

function matchingStructure(a: JSONContent, b: JSONContent): boolean {
  return a.type === b.type && (a.content?.length ?? 0) === (b.content?.length ?? 0) &&
    (a.content ?? []).every((node, index) => matchingStructure(node, b.content![index]));
}
function stableTableRows(before: JSONContent, incoming: JSONContent): boolean {
  if (before.type !== 'table') return true;
  return (before.content ?? []).every((row, index) => {
    const next = incoming.content?.[index];
    return !!next && plain(row.content?.[0] ?? {}) === plain(next.content?.[0] ?? {});
  });
}
function keepPresentation(local: JSONContent, incoming: JSONContent): JSONContent {
  const attrs = { ...incoming.attrs };
  for (const [name, value] of Object.entries(local.attrs ?? {})) if (presentation.has(name)) attrs[name] = clone(value);
  const result = { ...clone(incoming), ...(Object.keys(attrs).length ? { attrs } : {}) };
  if (matchingStructure(local, incoming)) {
    if (local.marks?.length) result.marks = clone(local.marks);
    if (incoming.content) result.content = incoming.content.map((child, index) => keepPresentation(local.content![index], child));
  }
  return result;
}
function mergeImage(before: JSONContent, local: JSONContent, incoming: JSONContent): JSONContent | undefined {
  if (before.type !== 'image' || local.type !== 'image' || incoming.type !== 'image') return undefined;
  const attrs = { ...incoming.attrs };
  for (const name of new Set([...Object.keys(before.attrs ?? {}), ...Object.keys(local.attrs ?? {}), ...Object.keys(incoming.attrs ?? {})])) {
    if (tracking.has(name)) continue;
    const old = before.attrs?.[name], ours = local.attrs?.[name], theirs = incoming.attrs?.[name];
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    if (same(ours, old)) continue;
    if (same(theirs, old) || same(ours, theirs) || presentation.has(name) || name === 'alt' || name === 'title') attrs[name] = clone(ours);
    else return undefined;
  }
  return { ...clone(incoming), attrs };
}

function byId(nodes: JSONContent[]) {
  return new Map(nodes.flatMap(node => { const id = key(node); return id ? [[id, node] as const] : []; }));
}
function uniqueBindings(nodes: JSONContent[]) {
  const seen = new Set<string>();
  return nodes.map(node => {
    const id = key(node);
    if (!id) return clone(node);
    if (!seen.has(id)) { seen.add(id); return clone(node); }
    // A pasted block or a paragraph split is user content, not a second source target.
    const attrs = { ...node.attrs };
    delete attrs.sourceId;
    return { ...clone(node), attrs };
  });
}
function insertAtSourceNeighbour(content: JSONContent[], node: JSONContent, sourceNodes: JSONContent[]) {
  const id = key(node), sourceIndex = sourceNodes.findIndex(value => key(value) === id);
  for (let index = sourceIndex + 1; index < sourceNodes.length; index++) {
    const nextId = key(sourceNodes[index]);
    if (!nextId) continue;
    const nextIndex = content.findIndex(value => key(value) === nextId);
    if (nextIndex >= 0) { content.splice(nextIndex, 0, clone(node)); return; }
  }
  for (let index = sourceIndex - 1; index >= 0; index--) {
    const previousId = key(sourceNodes[index]);
    if (!previousId) continue;
    const previousIndex = content.findIndex(value => key(value) === previousId);
    if (previousIndex >= 0) { content.splice(previousIndex + 1, 0, clone(node)); return; }
  }
  // Retain a blank trailing paragraph as the normal place to keep writing.
  const last = content[content.length - 1];
  const at = last?.type === 'paragraph' && !last.content?.length && !key(last) ? content.length - 1 : content.length;
  content.splice(Math.max(0, at), 0, clone(node));
}

/** A conservative three-way merge: content is never discarded merely because the project changed. */
export function refreshRichDocument(current: ReportDocument, incoming: JSONContent): ReportDocument {
  if (incoming.type !== 'doc') throw Error('Le document généré est invalide.');
  if (current.origin === 'imported') return current;
  const locals = uniqueBindings(current.content.content ?? []);
  const previous = current.baseline.content ?? [], sources = uniqueBindings(incoming.content ?? []);
  const oldById = byId(previous), newById = byId(sources), localById = byId(locals);
  const outstanding = new Map((current.conflicts ?? []).map(conflict => [conflict.id, conflict]));
  const conflicts: ReportConflict[] = [];
  const content: JSONContent[] = [];
  const conflict = (id: string, local: JSONContent, source: JSONContent | undefined, old?: JSONContent) => {
    conflicts.push({ id, label: label(source ?? old ?? local), sectionId: section(source ?? old ?? local), local: clone(local), source: source ? clone(source) : null });
    content.push(clone(local));
  };
  for (const local of locals) {
    const id = key(local);
    if (!id) { content.push(local); continue; }
    const old = oldById.get(id), source = newById.get(id);
    if (!old) {
      if (source && !equal(local, source)) conflict(id, local, source);
      else if (outstanding.has(id) && !source) conflict(id, local, undefined);
      else content.push(source ? keepPresentation(local, source) : local);
      continue;
    }
    if (!source) {
      if (!equal(local, old)) conflict(id, local, undefined, old);
      continue;
    }
    if (equal(local, source)) { content.push(keepPresentation(local, source)); continue; }
    if (equal(source, old)) {
      if (outstanding.has(id)) conflict(id, local, source, old);
      else content.push(local);
      continue;
    }
    if (equal(local, old)) { content.push(clone(source)); continue; }
    const image = mergeImage(old, local, source);
    if (image) { content.push(image); continue; }
    if (sameMeaning(old, local) && matchingStructure(local, source) && stableTableRows(old, source)) {
      content.push(keepPresentation(local, source));
      continue;
    }
    conflict(id, local, source, old);
  }
  const oldSections = new Set(previous.map(section).filter(Boolean));
  const survivingSections = new Set(locals.map(section).filter(Boolean));
  for (const source of sources) {
    const id = key(source);
    if (!id || oldById.has(id) || localById.has(id)) continue;
    const chapter = section(source);
    // Deleting an entire chapter also suppresses future generated additions to it.
    if (chapter && oldSections.has(chapter) && !survivingSections.has(chapter)) continue;
    insertAtSourceNeighbour(content, source, sources);
  }
  // A retained manual paragraph/table must not lose its chapter title when that lot is removed.
  const survivingContentSections = new Set(content.filter(node => node.type !== 'heading').map(section).filter(Boolean));
  const incomingSections = new Set(sources.map(section).filter(Boolean));
  for (const local of locals) {
    const id = key(local), chapter = section(local);
    if (local.type === 'heading' && Number(local.attrs?.level) <= 2 && id && chapter &&
        !incomingSections.has(chapter) && survivingContentSections.has(chapter) && !content.some(node => key(node) === id))
      insertAtSourceNeighbour(content, local, locals);
  }
  const baseline = clone(incoming);
  baseline.content = [...sources];
  // Keep tombstones in the invisible baseline even if a source item disappears and later returns.
  for (const old of previous) {
    const id = key(old);
    if (id && !localById.has(id) && !newById.has(id)) baseline.content.push(clone(old));
  }
  return { ...current, content: { ...clone(current.content), content }, baseline, conflicts };
}

export function resolveRichConflict(document: ReportDocument, id: string, choice: 'local' | 'source'): ReportDocument {
  const conflict = document.conflicts?.find(value => value.id === id);
  if (!conflict) return document;
  const content = clone(document.content.content ?? []);
  if (choice === 'source') {
    const index = content.findIndex(node => key(node) === id);
    if (conflict.source) {
      const node = conflict.local ? keepPresentation(conflict.local, conflict.source) : clone(conflict.source);
      if (index >= 0) content[index] = node;
      else insertAtSourceNeighbour(content, node, document.baseline.content ?? []);
    } else if (index >= 0) content.splice(index, 1);
  }
  return { ...document, content: { ...clone(document.content), content }, conflicts: document.conflicts?.filter(value => value.id !== id) ?? [] };
}

export function richConflictPreview(node: JSONContent | null): string {
  if (!node) return 'Élément retiré';
  const text = node.type === 'image' ? String(node.attrs?.alt || 'Illustration') : node.type === 'reportBlock' ? String(node.attrs?.body || node.attrs?.kind || '') : plain(node);
  return text.replace(/\s+/g, ' ').trim().slice(0, 280) || 'Élément vide';
}

export function richDocumentOutline(content: JSONContent): { id: string; title: string; level: number; index: number; sourceId?: string; sectionId?: string }[] {
  return (content.content ?? []).flatMap((node, index) => node.type === 'heading' ? [{
    id: key(node) ?? 'document-' + index,
    title: plain(node).trim() || 'Sans titre',
    level: Number(node.attrs?.level ?? 1),
    index,
    ...(key(node) ? { sourceId: key(node) } : {}),
    ...(section(node) ? { sectionId: section(node) } : {}),
  }] : []);
}
