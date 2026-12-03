import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  stdin: { contents: "export {tableTypographyTransaction} from './lib/studies/typography-editor';export {richEditorExtensions} from './components/studies/UnifiedDocumentEditor';export {getSchema} from '@tiptap/core';export {EditorState,TextSelection,NodeSelection} from '@tiptap/pm/state';", resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.css': 'empty', '.svg': 'dataurl' },
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const schema = lib.getSchema(lib.richEditorExtensions());
const text = (text, marks = []) => ({ type: 'text', text, marks });
const p = (...content) => ({ type: 'paragraph', content });
const doc = schema.nodeFromJSON({ type: 'doc', content: [
  p(text('Avant')),
  { type: 'table', content: [{ type: 'tableRow', content: [
    { type: 'tableCell', content: [p(text('Un', [{ type: 'bold' }]))] },
    { type: 'tableCell', content: [p(text('Deux', [{ type: 'textStyle', attrs: { fontFamily: 'Arial', fontSize: 9 } }]))] },
  ] }] },
  p(text('Après')),
] });
const positions = {};
doc.descendants((node, pos) => { if (node.isText) positions[node.text] = pos; if (node.type.name === 'table') positions.table = pos; });

test('uniform table typography affects every cell while preserving nearby prose, bold and selection', () => {
  const state = lib.EditorState.create({ doc, schema, selection: lib.TextSelection.create(doc, positions.Un) });
  const tr = lib.tableTypographyTransaction(state, { fontFamily: 'Times New Roman', fontSize: 14 });
  assert.ok(tr?.docChanged);
  assert.equal(tr.selection.from, state.selection.from);
  const output = tr.doc.toJSON();
  assert.deepEqual(output.content[0], doc.toJSON().content[0]);
  assert.deepEqual(output.content[2], doc.toJSON().content[2]);
  const [first, second] = output.content[1].content[0].content.map(cell => cell.content[0].content[0]);
  for (const value of [first, second]) assert.deepEqual({ ...value.marks.find(mark => mark.type === 'textStyle').attrs }, { fontFamily: 'Times New Roman', fontSize: 14 });
  assert.ok(first.marks.some(mark => mark.type === 'bold'));
});

test('whole-table selection is supported and invalid or outside-table requests do not mutate the document', () => {
  const state = lib.EditorState.create({ doc, schema, selection: lib.NodeSelection.create(doc, positions.table) });
  const tr = lib.tableTypographyTransaction(state, { fontSize: 16 });
  assert.ok(tr?.docChanged);
  const second = tr.doc.toJSON().content[1].content[0].content[1].content[0].content[0];
  assert.equal(second.marks.find(mark => mark.type === 'textStyle').attrs.fontFamily, 'Arial');
  assert.equal(second.marks.find(mark => mark.type === 'textStyle').attrs.fontSize, 16);
  assert.equal(lib.tableTypographyTransaction(state, { fontFamily: 'bad;position:fixed', fontSize: 200 }), null);
  const prose = lib.EditorState.create({ doc, schema, selection: lib.TextSelection.create(doc, positions.Avant) });
  assert.equal(lib.tableTypographyTransaction(prose, { fontSize: 16 }), null);
});
