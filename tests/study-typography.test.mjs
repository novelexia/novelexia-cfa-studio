import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const { outputFiles } = await build({
  stdin: { contents: "export * from './lib/studies/typography';export {readRichDocument,richDocumentMarkdown} from './lib/studies/rich-serialize';export {ReportTypography} from './components/studies/ReportTypography';export {getSchema} from '@tiptap/core';export {default as StarterKit} from '@tiptap/starter-kit';export {dossierArchive,importDocument} from './lib/studies/package';export {sampleProject,sampleStudy} from './lib/studies/sample';", resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text + '\n//# sourceURL=study-typography.bundle.mjs').toString('base64'));
const content = attrs => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Étude de sécurité et contrôle d’accès.', marks: [{ type: 'textStyle', attrs }, { type: 'bold' }] }] }] });
const document = attrs => ({ version: 1, origin: 'linked', content: content(attrs), baseline: { type: 'doc', content: [] } });

test('typography accepts bounded points and safe font families and renders only normalized CSS', () => {
  assert.equal(lib.normalizeFontFamily('"Times New Roman", serif'), 'Times New Roman');
  assert.equal(lib.normalizeFontFamily('Arial;background:url(https://example.invalid)'), undefined);
  assert.equal(lib.normalizeFontSize('16px'), 12);
  assert.equal(lib.normalizeFontSize('12.5pt'), 12.5);
  for (const invalid of [0, 7, 37, Infinity, NaN, 'calc(10px + 1px)', '12pt;color:red']) assert.equal(lib.normalizeFontSize(invalid), undefined);
  const schema = lib.getSchema([lib.StarterKit, lib.ReportTypography]);
  const mark = schema.marks.textStyle.create({ fontFamily: 'Arial', fontSize: 16 });
  const dom = schema.marks.textStyle.spec.toDOM(mark, true);
  assert.equal(dom[0], 'span');
  assert.equal(dom[1].style, 'font-family:"Arial";font-size:16pt');
  const original = content({ fontFamily: 'Times New Roman', fontSize: 12.5 });
  assert.deepEqual({ ...schema.nodeFromJSON(original).toJSON().content[0].content[0].marks.find(mark => mark.type === 'textStyle').attrs }, { fontFamily: 'Times New Roman', fontSize: 12.5 });
});

test('rich document validation preserves typography and rejects unsupported imported style attributes', () => {
  const valid = document({ fontFamily: 'Chakra Petch', fontSize: 18 });
  assert.deepEqual(lib.readRichDocument(valid).content, valid.content);
  for (const attrs of [{ fontFamily: 'Unknown' }, { fontFamily: 'Arial, serif' }, { fontSize: '12' }, { fontSize: 40 }, { fontSize: 12.25 }, { color: 'red' }]) {
    assert.throws(() => lib.readRichDocument(document(attrs)), /police|mise en forme/i);
  }
  assert.equal(lib.richDocumentMarkdown(valid.content), '**Étude de sécurité et contrôle d’accès.**\n');
});

test('archive roundtrip retains text font families and sizes independently of Markdown projection', async () => {
  const study = { ...lib.sampleStudy(lib.sampleProject()), document: document({ fontFamily: 'Courier New', fontSize: 14 }) };
  const archive = await lib.dossierArchive(study);
  const restored = await lib.importDocument(study, new File([archive], 'typographie.zip'));
  assert.deepEqual(restored.document.content, study.document.content);
});
