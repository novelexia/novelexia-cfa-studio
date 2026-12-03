import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  stdin: {
    contents: "export { richEditorExtensions } from './components/studies/UnifiedDocumentEditor'; export { MarkdownManager } from '@tiptap/markdown'; export { diagramText, readDiagram, blankWire } from './lib/studies/figures'; export { sampleProject, sampleStudy } from './lib/studies/sample'; export { documentSource, tokensOf, textOf } from './lib/studies/document';",
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
  loader: { '.css': 'empty', '.svg': 'dataurl' },
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const markdown = new lib.MarkdownManager({ extensions: lib.richEditorExtensions() });
const roundtrip = source => markdown.serialize(markdown.parse(source));

test('visual editor preserves Markdown paragraphs, marks, lists, links, tables and task state', () => {
  const source = '# Titre\n\nAvant **important** et *italique*, ~~barré~~ et [référence](https://example.org).\n\n- Élément\n- Autre\n\n1. Étape\n2. Suite\n\n> Citation\n\n| Repère | Longueur |\n| --- | --- |\n| AP-01 | 24 m |\n\n- [x] Vérifié\n- [ ] À faire';
  const result = roundtrip(source);
  for (const fragment of ['# Titre', '**important**', '*italique*', '~~barré~~', '[référence](https://example.org)', 'AP-01', '24 m', '[x] Vérifié', '[ ] À faire']) assert.ok(result.includes(fragment), fragment);
  assert.equal(roundtrip(result), result);
});

test('custom diagram and table-of-contents fences survive visual editing without flattening', () => {
  const diagram = { title: 'Interface ajoutée', wires: [{ ...lib.blankWire(), from: 'Source', to: 'Destination', fromCode: 'INTERFACE', toCode: 'INTERFACE' }] };
  const body = lib.diagramText(diagram);
  const source = 'Avant\n\n```cfa-schema\n' + body + '\n```\n\nAprès\n\n```cfa-sommaire\nSommaire\n```';
  const result = roundtrip(source);
  const schemas = lib.tokensOf(result).filter(t => t.type === 'code' && t.lang === 'cfa-schema');
  assert.equal(schemas.length, 1);
  assert.deepEqual(lib.readDiagram(schemas[0].text), lib.readDiagram(body));
  assert.ok(result.indexOf('Avant') < result.indexOf('cfa-schema'));
  assert.ok(result.indexOf('Après') > result.indexOf('cfa-schema'));
  assert.ok(result.includes('```cfa-sommaire'));
});

test('image paths, captions and their place between paragraphs persist through visual roundtrip', () => {
  const result = roundtrip('AVANT\n\n![Photo de recette](images/photo.png)\n\nAPRES\n\n![Baie](equipements/RACK.svg)');
  assert.ok(result.indexOf('AVANT') < result.indexOf('images/photo.png'));
  assert.ok(result.indexOf('images/photo.png') < result.indexOf('APRES'));
  assert.ok(result.includes('![Photo de recette](images/photo.png)'));
  assert.ok(result.includes('![Baie](equipements/RACK.svg)'));
  assert.equal(roundtrip(result), result);
});

test('legacy deep headings and literal code survive, and image captions cannot break Markdown structure', () => {
  const source = '##### Niveau cinq\n\n###### Niveau six\n\n````text\nUn exemple avec ``` et **un littéral**\n````\n\n![Photo \\[A\\] \\*test\\*](images/photo.png)';
  const result = roundtrip(source);
  assert.match(result, /##### Niveau cinq/);
  assert.match(result, /###### Niveau six/);
  const code = lib.tokensOf(result).find(t => t.type === 'code');
  assert.equal(code.text, 'Un exemple avec ``` et **un littéral**');
  const image = lib.tokensOf(result).find(t => t.type === 'paragraph')?.tokens.find(t => t.type === 'image');
  assert.equal(lib.textOf(image), 'Photo [A] *test*');
  assert.equal(roundtrip(result), result);
});

test('an existing generated full report retains all headings, tables and CFA diagram bodies when opened visually', () => {
  const study = lib.sampleStudy(lib.sampleProject());
  const before = lib.tokensOf(lib.documentSource(study));
  const after = lib.tokensOf(roundtrip(lib.documentSource(study)));
  const headings = tokens => tokens.filter(t => t.type === 'heading').map(lib.textOf);
  const diagrams = tokens => tokens.filter(t => t.type === 'code' && t.lang === 'cfa-schema').map(t => lib.readDiagram(t.text));
  assert.deepEqual(headings(after), headings(before));
  assert.deepEqual(diagrams(after), diagrams(before));
  assert.equal(after.filter(t => t.type === 'table').length, before.filter(t => t.type === 'table').length);
});
