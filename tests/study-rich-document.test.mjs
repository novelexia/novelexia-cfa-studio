import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  stdin: { contents: "export * from './lib/studies/rich-document'; export { parseRichMarkdown, richEditorExtensions } from './components/studies/UnifiedDocumentEditor'; export { getSchema } from '@tiptap/core'; export { sampleProject, sampleStudy } from './lib/studies/sample';", resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'node', format: 'esm', write: false,
  loader: { '.css': 'empty', '.svg': 'dataurl' },
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const doc = (...content) => ({ type: 'doc', content });
const text = value => ({ type: 'text', text: value });
const paragraph = (id, value, sectionId = 'VDI') => ({ type: 'paragraph', attrs: { sourceId: id, sectionId, blockLabel: 'Rédaction réseau' }, content: [text(value)] });
const report = content => ({ version: 1, origin: 'linked', content: structuredClone(content), baseline: structuredClone(content), conflicts: [] });
const find = (document, id) => document.content.content.find(node => node.attrs?.sourceId === id);
const table = value => ({ type: 'table', attrs: { sourceId: 'VDI/table/0', sectionId: 'VDI', blockLabel: 'Quantités' }, content: [
  { type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [text('Équipement')] }] }, { type: 'tableHeader', content: [{ type: 'paragraph', content: [text('Qté')] }] }] },
  { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [text('Prises')] }] }, { type: 'tableCell', content: [{ type: 'paragraph', content: [text(value)] }] }] },
] });
const quantity = node => node.content[1].content[1].content[0].content[0];

test('legacy dossier migration includes author prose, answers, tables, figures and stable plan identities', () => {
  const study = lib.sampleStudy(lib.sampleProject());
  study.edits.brief = 'Texte déjà rédigé.\n\nDeuxième paragraphe.';
  study.headings.VDI = 'Réseaux personnalisés';
  study.answers['brief.usage'] = 'Un bâtiment administratif.';
  const before = structuredClone(study), document = lib.ensureRichDocument(study, lib.parseRichMarkdown);
  assert.equal(document.origin, 'linked');
  assert.ok(document.content.content.some(node => node.attrs?.sourceId === 'chapter/brief/prose' && JSON.stringify(node).includes('déjà rédigé')));
  assert.ok(document.content.content.some(node => node.attrs?.sourceId === 'chapter/brief/prose/1'));
  assert.ok(document.content.content.some(node => node.attrs?.sourceId === 'chapter/brief/question/usage' && JSON.stringify(node).includes('administratif')));
  assert.ok(lib.richDocumentOutline(document.content).some(item => item.title === 'Réseaux personnalisés' && item.sectionId === 'VDI'));
  assert.ok(document.content.content.filter(node => node.type === 'table').length > 8);
  assert.ok(document.content.content.some(node => node.type === 'reportBlock' && node.attrs.kind === 'cfa-schema'));
  for (const sheet of study.facts.sheets) assert.ok(document.content.content.some(node => node.type === 'image' && node.attrs.sheetId === sheet.id));
  assert.doesNotMatch(JSON.stringify(document.content), /Source du prix|Source et date/);
  assert.deepEqual(study, before);
  assert.equal(lib.ensureRichDocument({ ...study, document }, lib.parseRichMarkdown), document);
});

test('Tiptap default attributes do not cause false conflicts or block refreshed values', () => {
  const study = lib.sampleStudy(lib.sampleProject()), generated = lib.generateRichDocument(study, lib.parseRichMarkdown);
  const schema = lib.getSchema(lib.richEditorExtensions());
  const current = report(generated);
  current.content = schema.nodeFromJSON(generated).toJSON();
  const same = lib.refreshRichDocument(current, generated);
  assert.deepEqual(same.conflicts, []);
  const incoming = structuredClone(generated), target = incoming.content.find(node => node.type === 'table');
  target.content[1].content[1].content[0].content = [text('987')];
  const updated = lib.refreshRichDocument(current, incoming);
  assert.deepEqual(updated.conflicts, []);
  assert.ok(JSON.stringify(find(updated, target.attrs.sourceId)).includes('987'));
});

test('refresh preserves free content and reordered source blocks, and inserts new source blocks once', () => {
  const a = paragraph('a', 'Ancien A'), b = paragraph('b', 'Ancien B');
  const current = report(doc(a, b));
  current.content = doc(b, { type: 'paragraph', content: [text('Note libre entre les blocs')] }, a);
  const incoming = doc(paragraph('a', 'Nouveau A'), paragraph('n', 'Bloc ajouté'), paragraph('b', 'Nouveau B'));
  const updated = lib.refreshRichDocument(current, incoming);
  assert.equal(updated.conflicts.length, 0);
  assert.ok(updated.content.content.indexOf(find(updated, 'b')) < updated.content.content.indexOf(find(updated, 'a')));
  assert.ok(JSON.stringify(updated.content).includes('Note libre entre les blocs'));
  assert.equal(updated.content.content.filter(node => node.attrs?.sourceId === 'n').length, 1);
  const again = lib.refreshRichDocument(updated, incoming);
  assert.equal(again.content.content.filter(node => node.attrs?.sourceId === 'n').length, 1);
});

test('quantity conflict keeps 32 until the engineer explicitly selects project 34', () => {
  const current = report(doc(table('30')));
  quantity(current.content.content[0]).text = '32';
  current.content.content[0].content[0].content[0].attrs = { colwidth: [240] };
  const unchanged = structuredClone(current);
  const updated = lib.refreshRichDocument(current, doc(table('34')));
  assert.equal(quantity(updated.content.content[0]).text, '32');
  assert.equal(updated.conflicts.length, 1);
  assert.equal(updated.conflicts[0].label, 'Quantités');
  assert.match(lib.richConflictPreview(updated.conflicts[0].local), /32/);
  assert.match(lib.richConflictPreview(updated.conflicts[0].source), /34/);
  assert.deepEqual(current, unchanged);
  const again = lib.refreshRichDocument(updated, doc(table('34')));
  assert.equal(again.conflicts.length, 1, 'unresolved conflicts remain reviewable on repeated refresh');
  const accepted = lib.resolveRichConflict(again, 'VDI/table/0', 'source');
  assert.equal(quantity(accepted.content.content[0]).text, '34');
  assert.deepEqual(accepted.content.content[0].content[0].content[0].attrs.colwidth, [240]);
  assert.equal(accepted.conflicts.length, 0);
  const retained = lib.resolveRichConflict(updated, 'VDI/table/0', 'local');
  assert.equal(quantity(retained.content.content[0]).text, '32');
  assert.equal(lib.refreshRichDocument(retained, doc(table('34'))).conflicts.length, 0);
  assert.equal(lib.refreshRichDocument(retained, doc(table('36'))).conflicts.length, 1);
});

test('presentation-only changes survive changed source quantities without a conflict', () => {
  const current = report(doc(table('30')));
  current.content.content[0].content[0].content[0].attrs = { colwidth: [240] };
  quantity(current.content.content[0]).marks = [{ type: 'bold' }];
  const updated = lib.refreshRichDocument(current, doc(table('34')));
  assert.equal(updated.conflicts.length, 0);
  assert.equal(quantity(updated.content.content[0]).text, '34');
  assert.deepEqual(quantity(updated.content.content[0]).marks, [{ type: 'bold' }]);
  assert.deepEqual(updated.content.content[0].content[0].content[0].attrs.colwidth, [240]);
});

test('deleted generated blocks stay deleted even after source removal and later reappearance', () => {
  const a = paragraph('a', 'A'), b = paragraph('b', 'B');
  const current = report(doc(a, b));
  current.content = doc(a);
  const refreshed = lib.refreshRichDocument(current, doc(a, paragraph('b', 'B modifié')));
  assert.equal(find(refreshed, 'b'), undefined);
  const removed = lib.refreshRichDocument(refreshed, doc(a));
  assert.ok(removed.baseline.content.some(node => node.attrs?.sourceId === 'b'));
  const returned = lib.refreshRichDocument(removed, doc(a, paragraph('b', 'B revenu')));
  assert.equal(find(returned, 'b'), undefined);
});

test('a removed project block is deleted only when not customized; explicit choice resolves removal', () => {
  const a = paragraph('a', 'A'), b = paragraph('b', 'B');
  const current = report(doc(a, b));
  current.content.content[1].content = [text('B personnalisé')];
  const updated = lib.refreshRichDocument(current, doc());
  assert.equal(find(updated, 'a'), undefined);
  assert.equal(updated.conflicts.length, 1);
  assert.equal(updated.conflicts[0].source, null);
  assert.equal(lib.refreshRichDocument(updated, doc()).conflicts.length, 1);
  assert.equal(lib.resolveRichConflict(updated, 'b', 'source').content.content.length, 0);
  assert.match(JSON.stringify(lib.resolveRichConflict(updated, 'b', 'local').content), /personnalisé/);
});

test('deleting a whole chapter suppresses newly generated additions to that chapter', () => {
  const current = report(doc(paragraph('a', 'A', 'VDI'), paragraph('b', 'B', 'SSI')));
  current.content = doc(paragraph('b', 'B', 'SSI'));
  const updated = lib.refreshRichDocument(current, doc(paragraph('a', 'A', 'VDI'), paragraph('n', 'Ajout VDI', 'VDI'), paragraph('b', 'B', 'SSI')));
  assert.equal(find(updated, 'n'), undefined);
  assert.equal(find(updated, 'a'), undefined);
});

test('a removed lot keeps its chapter title beside retained customized or manual content', () => {
  const heading = { type: 'heading', attrs: { level: 2, sourceId: 'VDI/heading', sectionId: 'VDI' }, content: [text('Réseaux VDI')] };
  const current = report(doc(heading, paragraph('VDI/prose', 'Texte initial'), paragraph('SSI/prose', 'Autre lot', 'SSI')));
  current.content.content[1].content = [text('Justification personnalisée')];
  const updated = lib.refreshRichDocument(current, doc(paragraph('SSI/prose', 'Autre lot', 'SSI')));
  assert.equal(updated.conflicts.length, 1, 'title context does not create another conflict');
  assert.equal(updated.content.content[0].attrs.sourceId, 'VDI/heading');
  assert.equal(updated.content.content[1].attrs.sourceId, 'VDI/prose');
  assert.ok(lib.richDocumentOutline(updated.content).some(entry => entry.title === 'Réseaux VDI'));
  const retained = lib.resolveRichConflict(updated, 'VDI/prose', 'local');
  const again = lib.refreshRichDocument(retained, doc(paragraph('SSI/prose', 'Autre lot', 'SSI')));
  assert.equal(again.conflicts.length, 0);
  assert.ok(find(again, 'VDI/heading'));
});

test('plan paths remap by stable source identity without losing an edited caption and size', () => {
  const image = (src, alt) => ({ type: 'image', attrs: { sourceId: 'plan/RDC/figure/synthesis', sectionId: 'plans', sheetId: 'RDC', src, alt } });
  const current = report(doc(image('figures/plan-1.svg', 'Plan du RDC')));
  current.content.content[0].attrs.alt = 'Implantation commentée';
  current.content.content[0].attrs.widthPercent = 75;
  current.content.content[0].attrs.align = 'left';
  const updated = lib.refreshRichDocument(current, doc(image('figures/plan-2.svg', 'Plan du RDC')));
  assert.equal(updated.conflicts.length, 0);
  assert.equal(updated.content.content[0].attrs.src, 'figures/plan-2.svg');
  assert.equal(updated.content.content[0].attrs.alt, 'Implantation commentée');
  assert.equal(updated.content.content[0].attrs.widthPercent, 75);
  assert.equal(updated.content.content[0].attrs.align, 'left');
});

test('pasted or split source bindings become independent prose rather than duplicate update targets', () => {
  const a = paragraph('a', 'A'), current = report(doc(a));
  current.content.content.push(paragraph('a', 'Suite manuelle'));
  const updated = lib.refreshRichDocument(current, doc(paragraph('a', 'Nouvelle source')));
  assert.equal(updated.conflicts.length, 0);
  assert.equal(updated.content.content.filter(node => node.attrs?.sourceId === 'a').length, 1);
  assert.ok(JSON.stringify(updated.content).includes('Suite manuelle'));
  assert.equal(updated.content.content[1].attrs.sectionId, 'VDI');
});

test('legacy complete Markdown remains independently authored and is not silently rebound', () => {
  const study = lib.sampleStudy(lib.sampleProject());
  study.markdown = '# Dossier importé\n\nTexte conservé\n\n| Valeur |\n| --- |\n| 32 |';
  const document = lib.ensureRichDocument(study, lib.parseRichMarkdown);
  assert.equal(document.origin, 'imported');
  assert.ok(document.content.content.every(node => !node.attrs?.sourceId));
  assert.ok(JSON.stringify(document.content).includes('Texte conservé'));
  assert.equal(lib.refreshRichDocument(document, lib.generateRichDocument(study, lib.parseRichMarkdown)), document);
});
