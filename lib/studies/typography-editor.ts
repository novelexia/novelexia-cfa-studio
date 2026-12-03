import { NodeSelection, type EditorState } from '@tiptap/pm/state';
import { normalizeFontFamily, normalizeFontSize } from './typography';

/** Change only typography inside the table containing the current selection. */
export function tableTypographyTransaction(state: EditorState, attrs: { fontFamily?: unknown; fontSize?: unknown }) {
  const { $from } = state.selection;
  let depth = $from.depth;
  while (depth > 0 && $from.node(depth).type.name !== 'table') depth--;
  const selected = state.selection instanceof NodeSelection && state.selection.node.type.name === 'table' ? state.selection : null;
  if ((!depth && !selected) || !state.schema.marks.textStyle) return null;
  const table = selected ? selected.node : $from.node(depth), start = selected ? selected.from : $from.before(depth);
  const fontFamily = normalizeFontFamily(attrs.fontFamily), fontSize = normalizeFontSize(attrs.fontSize);
  if (!fontFamily && !fontSize) return null;
  const tr = state.tr;
  table.descendants((node, pos) => {
    if (!node.isText) return;
    const previous = node.marks.find(mark => mark.type.name === 'textStyle')?.attrs ?? {};
    const mark = state.schema.marks.textStyle.create({ ...previous, ...(fontFamily ? { fontFamily } : {}), ...(fontSize ? { fontSize } : {}) });
    tr.addMark(start + 1 + pos, start + 1 + pos + node.nodeSize, mark);
  });
  return tr.docChanged ? tr : null;
}
