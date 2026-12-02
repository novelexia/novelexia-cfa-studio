import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './lib/studies/linked-dossier'; export * from './lib/studies/model'; export * from './lib/studies/document'; export * from './lib/studies/figures'; export * from './lib/studies/sample';",
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));

test('free-document creation copies the whole rendered dossier without detaching or mutating its linked source', () => {
  const scene = lib.sampleProject(), linked = lib.sampleStudy(scene);
  linked.edits.brief = 'Rédaction propre au bureau d’études.';
  const before = structuredClone(linked), expected = lib.documentSource(linked);
  const copy = lib.freeDocumentCopy(linked);
  assert.notEqual(copy.id, linked.id);
  assert.equal(copy.markdown, expected);
  assert.equal(copy.title, linked.title + ' · document libre');
  assert.deepEqual(linked, before);
  assert.equal(linked.markdown, undefined);
  copy.edits.brief = 'Texte modifié dans la copie';
  copy.facts.sheets[0].devices[0].x += 1;
  assert.deepEqual(linked, before);
  assert.ok(expected.includes('cfa-schema') && expected.includes('Rédaction propre'));
});

test('chapter images and supplementary diagrams remain linked and survive a project refresh with new quantities', () => {
  const scene = lib.sampleProject(), original = lib.sampleStudy(scene);
  const image = '![Vue du local](images/local.png)';
  const diagram = lib.diagramBlock({ title: 'Interface complémentaire', wires: [{ ...lib.blankWire(), from: 'Contrôleur', to: 'Passerelle', fromCode: 'INTERFACE', toCode: 'INTERFACE' }] });
  const written = lib.appendChapterBlock(lib.appendChapterBlock(original, 'brief', image), 'synoptic', diagram);
  const originalIds = written.order.slice();
  const changed = structuredClone(scene), level = changed.levels.find((item) => item.devices.some((device) => device.symbol_code === 'AP'));
  const ap = structuredClone(level.devices.find((device) => device.symbol_code === 'AP'));
  ap.id += '-ajout';
  level.devices.push(ap);
  const refreshed = lib.refreshStudy(written, changed, 2, written.scope);
  assert.equal(refreshed.id, original.id);
  assert.equal(refreshed.markdown, undefined);
  assert.equal(refreshed.facts.deviceCount, original.facts.deviceCount + 1);
  assert.deepEqual(refreshed.records, written.records);
  assert.deepEqual(refreshed.order, originalIds);
  assert.equal(refreshed.edits.brief, written.edits.brief);
  assert.equal(refreshed.edits.synoptic, written.edits.synoptic);
  assert.match(lib.documentSource(refreshed), /Vue du local/);
  assert.match(lib.documentSource(refreshed), /Interface complémentaire/);
  assert.equal(original.edits.brief?.includes('images/local.png') ?? false, false);
});

test('a linked refresh copy drops archived plan overrides while preserving free-document history and attachments', () => {
  const free = lib.freeDocumentCopy(lib.sampleStudy(lib.sampleProject()));
  free.images = { 'figures/plan-1.svg': 'old-plan', 'figures/plan-2.svg': 'other-old-plan', 'figures/plan-1-VDI.svg': 'old-lot-plan', 'images/photo.png': 'attachment' };
  free.illustrations = { RACK: { label: 'Baie personnalisée', png: 'custom-art' } };
  const before = structuredClone(free), linked = lib.linkedRefreshCopy(free);
  assert.notEqual(linked.id, free.id);
  assert.equal(linked.markdown, undefined);
  assert.deepEqual(linked.images, { 'images/photo.png': 'attachment' });
  assert.deepEqual(linked.illustrations, free.illustrations);
  assert.deepEqual(free, before);
  assert.equal(typeof free.markdown, 'string');
  assert.deepEqual(linked.facts, free.facts);
});

test('chapter additions enforce the saved prose budget and never write into an unrelated free document', () => {
  const linked = lib.sampleStudy(lib.sampleProject()), before = structuredClone(linked);
  assert.throws(() => lib.setChapterText(linked, 'brief', 'x'.repeat(24001)), /24 000/);
  assert.throws(() => lib.appendChapterBlock(linked, 'absent', 'Note'), /chapitre/);
  assert.throws(() => lib.appendChapterBlock(lib.freeDocumentCopy(linked), 'brief', 'Note'), /document libre/);
  assert.deepEqual(linked, before);
});
