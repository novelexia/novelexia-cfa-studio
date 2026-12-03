import type { JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Selection } from '@tiptap/pm/state';

export type WritingTarget = {
  document: ProseMirrorNode;
  from: number;
  to: number;
  after: number;
  excerpt: string;
  label: string;
  replaceable: boolean;
  sectionId?: string;
  marks: NonNullable<JSONContent['marks']>;
};

/** Snapshot a deliberate scope before the assistant takes keyboard focus. */
export function captureWritingTarget(document: ProseMirrorNode, selection: Selection): WritingTarget {
  const { $from, $to } = selection;
  const paragraph = $from.sameParent($to) && ['paragraph', 'heading'].includes($from.parent.type.name);
  const from = selection.empty && paragraph ? $from.start() : selection.from;
  const to = selection.empty && paragraph ? $from.end() : selection.to;
  const excerpt = document.textBetween(from, to, '\n\n', '\n').trim();
  let sectionId: string | undefined;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).attrs.sectionId) { sectionId = String($from.node(depth).attrs.sectionId); break; }
  }
  const inTable = Array.from({ length: $from.depth }, (_, i) => $from.node(i + 1).type.name).includes('table');
  return {
    document, from, to,
    after: $to.depth ? $to.after(1) : selection.to,
    excerpt,
    label: selection.empty ? excerpt ? inTable ? 'Cellule au curseur' : 'Paragraphe au curseur' : 'Point d’insertion' : 'Passage sélectionné',
    replaceable: paragraph && to > from,
    sectionId,
    marks: $from.marks().filter(mark => !['link', 'code'].includes(mark.type.name)).map(mark => mark.toJSON()),
  };
}

/** Never apply a response against a different document, even at the same offsets. */
export function writingTargetIsCurrent(target: WritingTarget, document: ProseMirrorNode): boolean {
  return target.document.eq(document);
}

function inlineText(text: string, marks: WritingTarget['marks']): JSONContent[] {
  return text.split('\n').flatMap((line, index) => [
    ...(index ? [{ type: 'hardBreak' }] : []),
    ...(line ? [{ type: 'text', text: line, ...(marks.length ? { marks } : {}) }] : []),
  ]);
}

/** AI output is plain text; strings resembling HTML or Markdown stay literal. */
export function writingChange(target: WritingTarget, value: string, mode: 'replace' | 'after') {
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (!text) throw Error('La proposition est vide.');
  if (text.length > 24000) throw Error('La proposition dépasse 24 000 caractères.');
  if (mode === 'replace') {
    if (!target.replaceable) throw Error('Sélectionnez un passage dans un seul paragraphe pour le remplacer.');
    return { range: { from: target.from, to: target.to }, content: inlineText(text, target.marks) };
  }
  const attrs = target.sectionId ? { sectionId: target.sectionId } : undefined;
  const content: JSONContent[] = text.split(/\n{2,}/).map(part => ({ type: 'paragraph', ...(attrs ? { attrs } : {}), content: inlineText(part, target.marks) }));
  return { range: { from: target.after, to: target.after }, content };
}
