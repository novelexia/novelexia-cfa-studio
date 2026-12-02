import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const { outputFiles } = await build({
  stdin: { contents: "export * from './lib/studies/rich-serialize';export * from './lib/studies/document';export * from './lib/studies/package';export * from './lib/studies/linked-dossier';export * from './lib/studies/repository';export * from './lib/studies/sample';", resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text + '\n//# sourceURL=study-rich-exports.bundle.mjs').toString('base64'));
const text = value => ({ type: 'text', text: value });
const paragraph = (value, attrs) => ({ type: 'paragraph', ...(attrs ? { attrs } : {}), content: value ? [text(value)] : [] });
const cell = (value, attrs, header = false) => ({ type: header ? 'tableHeader' : 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null, ...attrs }, content: [paragraph(value)] });
const row = (...content) => ({ type: 'tableRow', content });
const table = { type: 'table', attrs: { sourceId: 'chapter/budget/table/0', sectionId: 'budget' }, content: [
  row(cell('Équipements', { colspan: 2, colwidth: [120, 80] }, true), cell('Notes', { rowspan: 2, colwidth: [100] }, true)),
  row(cell('RACK', { colwidth: [120] }), cell('2', { colwidth: [80] })),
  row(cell('FIN'), cell('3'), cell('OK')),
] };
const content = { type: 'doc', content: [
  { type: 'heading', attrs: { level: 1 }, content: [text('Rapport personnalisé')] },
  paragraph('Texte actuel de l’ingénieur.', { sourceId: 'chapter/brief/prose', sectionId: 'brief', textAlign: 'right' }),
  table,
  { type: 'reportBlock', attrs: { kind: 'cfa-pagebreak', body: '' } },
  { type: 'image', attrs: { src: 'images/atelier.png', alt: 'Vue du local', widthPercent: 50, align: 'right' } },
] };
const richStudy = () => ({ ...lib.sampleStudy(lib.sampleProject()), markdown: '# Ancienne source à ignorer', document: { version: 1, origin: 'linked', content: structuredClone(content), baseline: structuredClone(content), conflicts: [] } });

test('rich table projection preserves spans and widths, with each visible value present exactly once in portable exports', () => {
  const layout = lib.richTableLayout(table);
  assert.equal(layout.columns, 3);
  assert.deepEqual(layout.widths, [120, 80, 100]);
  assert.deepEqual(layout.rows, [['Équipements', '', 'Notes'], ['RACK', '2', ''], ['FIN', '3', 'OK']]);
  assert.equal(layout.cells[0].colspan, 2);
  assert.equal(layout.cells[1].rowspan, 2);
  const source = lib.documentSource(richStudy());
  assert.match(source, /Rapport personnalisé/);
  assert.doesNotMatch(source, /Ancienne source à ignorer/);
  assert.equal(source.match(/Notes/g).length, 1);
  assert.match(source, /cfa-pagebreak/);
  assert.match(source, /!\[Vue du local\]\(images\/atelier.png\)/);
});

test('PDF token bridge retains rich table geometry, image placement and paragraph alignment', () => {
  const tokens = lib.richDocumentTokens(content);
  const printTable = tokens.find(token => token.type === 'table');
  assert.deepEqual(printTable.reportNode, table);
  const image = tokens.find(token => token.reportNode?.type === 'image').reportNode;
  assert.equal(image.attrs.widthPercent, 50);
  assert.equal(image.attrs.align, 'right');
  assert.equal(tokens.find(token => token.reportNode?.attrs?.sectionId === 'brief').reportNode.attrs.textAlign, 'right');
  assert.equal(tokens.filter(token => token.type === 'code' && token.lang === 'cfa-pagebreak').length, 1);
});

test('archive roundtrip preserves rich document layout and CSV values while creating an independent imported copy', async () => {
  const original = richStudy();
  const before = structuredClone(original);
  const archive = await lib.dossierArchive(original);
  const entries = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  assert.deepEqual(JSON.parse(strFromU8(entries['document.json'])).content, content);
  assert.match(strFromU8(entries['source.md']), /Rapport personnalisé/);
  assert.match(strFromU8(entries['Tableaux/001.csv']), /"RACK";"2";""/);
  const imported = await lib.importDocument(original, new File([archive], 'dossier.zip'));
  assert.deepEqual(imported.document.content, content);
  assert.equal(imported.document.origin, 'imported');
  assert.deepEqual(imported.document.conflicts, []);
  assert.deepEqual(imported.document.baseline, { type: 'doc', content: [] });
  assert.deepEqual(original, before);
});

test('plain Markdown import clears previous rich content and rich copies preserve layout without retaining live bindings', async () => {
  const original = richStudy();
  const imported = await lib.importDocument(original, new File(['# Nouveau texte\n\nDocument reçu.'], 'nouveau.md'));
  assert.equal(imported.document, undefined);
  assert.match(lib.documentSource(imported), /Nouveau texte/);
  assert.doesNotMatch(lib.documentSource(imported), /Rapport personnalisé/);
  const independent = lib.freeDocumentCopy(original);
  assert.notEqual(independent.id, original.id);
  assert.equal(independent.document.origin, 'imported');
  assert.deepEqual(independent.document.content, content);
  const linked = lib.linkedRefreshCopy(original);
  assert.equal(linked.document, undefined);
  assert.equal(linked.markdown, undefined);
});

test('rich import rejects malformed node structures, unsupported links and unbounded figure/table dimensions', async () => {
  const valid = richStudy().document;
  const bad = node => ({ ...valid, content: { type: 'doc', content: [node] } });
  assert.throws(() => lib.readRichDocument(bad({ type: 'script', text: 'alert(1)' })), /non reconnu|Structure/);
  assert.throws(() => lib.readRichDocument(bad({ type: 'paragraph', content: [table] })), /Structure/);
  assert.throws(() => lib.readRichDocument(bad({ type: 'image', attrs: { src: 'images/local.png', widthPercent: 200 } })), /Taille/);
  assert.throws(() => lib.readRichDocument(bad({ type: 'image', attrs: { src: ['images/local.png'] } })), /Référence d’image/);
  assert.throws(() => lib.readRichDocument(bad({ type: 'reportBlock', attrs: { kind: 'cfa-schema', body: [] } })), /Bloc technique/);
  assert.throws(() => lib.readRichDocument(bad(paragraph('Texte', { sourceId: ['reference'] }))), /Référence de bloc/);
  assert.throws(() => lib.readRichDocument(bad({ type: 'table', content: [row(cell('Test', { colspan: 500 }))] })), /Fusion/);
  assert.throws(() => lib.readRichDocument(bad({ type: 'paragraph', content: [{ type: 'text', text: 'Lien', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] })), /Lien/);
  const files = { 'source.md': strToU8('# Texte'), 'document.json': strToU8(JSON.stringify(bad({ type: 'image', attrs: { src: 'images/local.png', widthPercent: 999 } }))) };
  await assert.rejects(() => lib.importDocument(richStudy(), new File([zipSync(files)], 'invalide.zip')), /Taille/);
});

test('review and replacement use current section prose and preserve questions, tables and figures', async () => {
  const study = richStudy();
  const question = paragraph('Réponse de sécurité à conserver.', { sourceId: 'chapter/brief/question/usage', sectionId: 'brief' });
  const manual = paragraph('Précision manuelle.', { sectionId: 'brief' });
  study.document.content.content.push(question, manual);
  assert.equal(lib.richSectionProse(study.document.content, 'brief'), 'Texte actuel de l’ingénieur.\n\nPrécision manuelle.');
  const reviewed = await lib.localRepository('review-test').review(study, 'brief', 1);
  assert.match(reviewed[0].wording, /Texte actuel de l’ingénieur/);
  assert.doesNotMatch(reviewed[0].wording, /Réponse de sécurité/);
  const updated = lib.replaceRichSectionProse(study.document.content, 'brief', 'Nouvelle rédaction.', value => ({ type: 'doc', content: [paragraph(value)] }));
  assert.equal(lib.richSectionProse(updated, 'brief'), 'Nouvelle rédaction.');
  assert.deepEqual(updated.content.find(node => node.type === 'table'), table);
  assert.deepEqual(updated.content.find(node => node.attrs?.sourceId === question.attrs.sourceId), question);
  assert.deepEqual(updated.content.find(node => node.type === 'image'), content.content.find(node => node.type === 'image'));
});

test('portable inline formatting escapes literal syntax while retaining authored marks', () => {
  const doc = { type: 'doc', content: [paragraph('# Ceci reste un paragraphe'), { type: 'paragraph', content: [{ type: 'text', text: 'Souligné', marks: [{ type: 'underline' }] }, text(' et '), { type: 'text', text: 'fort', marks: [{ type: 'bold' }] }] }] };
  const source = lib.richDocumentMarkdown(doc);
  assert.match(source, /\\# Ceci reste un paragraphe/);
  assert.match(source, /<u>Souligné<\/u>/);
  assert.match(source, /\*\*fort\*\*/);
});

test('a plan figure keeps its source floor when the project sheet order changes', () => {
  const study = richStudy();
  const floor = study.facts.sheets[0].id;
  const expected = lib.resolveImage(study, 'figures/plan-1.svg', floor).svg;
  study.facts.sheets.reverse();
  assert.equal(lib.resolveImage(study, 'figures/plan-1.svg', floor).svg, expected);
  assert.notEqual(lib.resolveImage(study, 'figures/plan-1.svg').svg, expected);
});
