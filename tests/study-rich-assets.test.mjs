import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const { outputFiles } = await build({ stdin: { contents: "export * from './lib/studies/rich-document-assets';export * from './lib/studies/sample';export {resolveImage} from './lib/studies/document';", resolveDir: fileURLToPath(new URL('../', import.meta.url)) }, bundle: true, platform: 'node', format: 'esm', write: false });
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
function fixture() {
  const before = lib.sampleStudy(lib.sampleProject());
  const sheet = before.facts.sheets[0];
  const node = { type: 'image', attrs: { sourceId: 'plan/retained/figure/synthesis', sectionId: 'plans', sheetId: sheet.id, src: 'figures/plan-1.svg', alt: 'Plan conservé par l’ingénieur', widthPercent: 75, align: 'right' } };
  before.document = { version: 1, origin: 'linked', baseline: { type: 'doc', content: [] }, content: { type: 'doc', content: [node] }, conflicts: [] };
  const next = structuredClone(before);
  next.facts.sheets = next.facts.sheets.filter(s => s.id !== sheet.id);
  return { before, next, node };
}
test('keeping a customized plan outside the refreshed scope preserves it as a unique attachment without a plan-index collision', async () => {
  const { before, next, node } = fixture();
  const original = structuredClone(before);
  let calls = 0;
  const kept = await lib.preserveDetachedPlans(before, next, async url => { calls++; assert.match(url, /^data:image\/svg/); return png; });
  assert.equal(calls, 1);
  const figure = kept.document.content.content[0];
  assert.match(figure.attrs.src, /^images\/plan[^/]*\.png$/);
  assert.equal(figure.attrs.widthPercent, 75);
  assert.equal(figure.attrs.align, 'right');
  assert.equal(figure.attrs.alt, node.attrs.alt);
  assert.equal(lib.resolveImage(kept, figure.attrs.src, figure.attrs.sheetId).url, png);
  assert.deepEqual(before, original);
  assert.equal(next.document.content.content[0].attrs.src, 'figures/plan-1.svg');
});
test('plans still available after a refresh are kept vectorial and are not rasterized', async () => {
  const { before } = fixture();
  const kept = await lib.preserveDetachedPlans(before, before, async () => { throw Error('Must not rasterize'); });
  assert.equal(kept, before);
});
test('failed plan conservation does not mutate or partially apply the updated document', async () => {
  const { before, next } = fixture(); const original = structuredClone(next);
  await assert.rejects(() => lib.preserveDetachedPlans(before, next, async () => { throw Error('decode failed'); }), /decode failed/);
  assert.deepEqual(next, original);
});
