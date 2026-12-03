import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  stdin: { contents: "export * from './lib/studies/writing-selection'; export { Schema } from '@tiptap/pm/model'; export { TextSelection, NodeSelection, EditorState } from '@tiptap/pm/state';", resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const schema = new lib.Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*', attrs: { sectionId: { default: null }, sourceId: { default: null } } },
    heading: { group: 'block', content: 'inline*' },
    text: { group: 'inline' },
    hardBreak: { group: 'inline', inline: true },
    image: { group: 'block', atom: true },
    table: { group: 'block', content: 'tableRow+' },
    tableRow: { content: 'tableCell+' },
    tableCell: { content: 'paragraph+' },
  },
  marks: { bold: {}, textStyle: { attrs: { fontSize: { default: null }, fontFamily: { default: null } } }, link: { attrs: { href: {} } } },
});
const p = (value, attrs, marks) => schema.nodes.paragraph.create(attrs, value ? schema.text(value, marks) : null);
const doc = (...content) => schema.nodes.doc.create(null, content);

test('writing assistant captures only the selected passage and preserves text formatting during replacement', () => {
  const marks = [schema.marks.bold.create(), schema.marks.textStyle.create({ fontFamily: 'Arial', fontSize: 16 })];
  const original = doc(p('Avant passage après', { sectionId: 'vdi', sourceId: 'vdi/prose' }, marks));
  const selection = lib.TextSelection.create(original, 7, 14);
  const target = lib.captureWritingTarget(original, selection);
  assert.equal(target.excerpt, 'passage');
  assert.equal(target.replaceable, true);
  assert.equal(target.after, original.content.size);
  const change = lib.writingChange(target, 'texte clarifié', 'replace');
  const state = lib.EditorState.create({ doc: original, selection });
  const updated = state.tr.replaceWith(change.range.from, change.range.to, change.content.map(node => schema.nodeFromJSON(node))).doc;
  assert.equal(updated.textContent, 'Avant texte clarifié après');
  assert.equal(updated.firstChild.attrs.sourceId, 'vdi/prose');
  const inserted = updated.firstChild.child(0);
  assert.deepEqual(inserted.marks.map(mark => mark.type.name), ['bold', 'textStyle']);
  assert.equal(inserted.marks[1].attrs.fontSize, 16);
});

test('a cursor selects its current paragraph while whole-table selections cannot replace technical structures', () => {
  const original = doc(p('Paragraphe courant', { sectionId: 'ssi' }));
  const target = lib.captureWritingTarget(original, lib.TextSelection.create(original, 5));
  assert.equal(target.excerpt, 'Paragraphe courant');
  assert.equal(target.label, 'Paragraphe au curseur');
  assert.equal(target.from, 1);
  assert.equal(target.to, original.content.size - 1);
  const table = schema.nodes.table.create(null, schema.nodes.tableRow.create(null, [schema.nodes.tableCell.create(null, p('AP-01')), schema.nodes.tableCell.create(null, p('24 m'))]));
  const withTable = doc(p('Introduction'), table, p('Après le tableau'));
  const tablePosition = withTable.firstChild.nodeSize;
  const selectedTable = lib.captureWritingTarget(withTable, lib.NodeSelection.create(withTable, tablePosition));
  assert.equal(selectedTable.replaceable, false);
  assert.match(selectedTable.excerpt, /AP-01/);
  assert.equal(selectedTable.after, tablePosition + table.nodeSize);
  assert.throws(() => lib.writingChange(selectedTable, 'Une synthèse', 'replace'), /un seul paragraphe/);
  const change = lib.writingChange(selectedTable, 'Une synthèse', 'after');
  const updated = lib.EditorState.create({ doc: withTable }).tr.insert(change.range.from, change.content.map(node => schema.nodeFromJSON(node))).doc;
  assert.ok(updated.child(1).eq(table), 'the original table and all quantities must remain intact');
  assert.equal(updated.child(2).textContent, 'Une synthèse');
});

test('assistant responses cannot overwrite a changed document or carry executable markup', () => {
  const original = doc(p('Texte initial', { sectionId: 'vdi', sourceId: 'vdi/prose' }));
  const target = lib.captureWritingTarget(original, lib.TextSelection.create(original, 2));
  assert.equal(lib.writingTargetIsCurrent(target, original), true);
  assert.equal(lib.writingTargetIsCurrent(target, doc(p('Texte corrigé manuellement'))), false);
  const value = '<img src=x onerror=alert(1)>\n\n```cfa-schema\nUn texte littéral';
  const change = lib.writingChange(target, value, 'after');
  assert.deepEqual(change.content.map(node => node.type), ['paragraph', 'paragraph']);
  assert.equal(change.content[0].content[0].text, '<img src=x onerror=alert(1)>');
  assert.deepEqual(change.content[1].content.map(node => node.type), ['text', 'hardBreak', 'text']);
  assert.deepEqual(change.content[0].attrs, { sectionId: 'vdi' });
  assert.ok(!JSON.stringify(change.content).includes('sourceId'), 'inserted prose must not duplicate generated block identities');
  assert.throws(() => lib.writingChange(target, ' ', 'after'), /vide/);
  assert.throws(() => lib.writingChange(target, 'a'.repeat(24001), 'after'), /24 000/);
});

test('selecting multiple paragraphs permits insertion without flattening the original blocks', () => {
  const original = doc(p('Premier'), p('Second'));
  const target = lib.captureWritingTarget(original, lib.TextSelection.create(original, 2, original.content.size - 2));
  assert.equal(target.replaceable, false);
  const change = lib.writingChange(target, 'Texte complémentaire', 'after');
  const updated = lib.EditorState.create({ doc: original }).tr.insert(change.range.from, change.content.map(node => schema.nodeFromJSON(node))).doc;
  assert.equal(updated.childCount, 3);
  assert.ok(updated.child(0).eq(original.child(0)));
  assert.ok(updated.child(1).eq(original.child(1)));
});
