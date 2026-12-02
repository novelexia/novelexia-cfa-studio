import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  stdin: { contents: "export * from './lib/studies/writing';export * from './lib/studies/repository';export * from './lib/studies/sample';", resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const excerpt = 'Le réseau comprend 32 prises RJ45.';
const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const content = { type: 'doc', content: [paragraph(excerpt), paragraph('Autre passage privé.'), { type: 'image', attrs: { src: 'images/secret.png', alt: 'Image privée' } }, { type: 'reportBlock', attrs: { kind: 'cfa-schema', body: 'Schéma privé' } }] };
const study = () => ({ ...lib.sampleStudy(lib.sampleProject()), document: { version: 1, origin: 'linked', content, baseline: content } });
const request = { action: 'rewrite', instruction: 'Clarifier.', excerpt };

test('writing input is bounded and context excludes diagram and image bodies', () => {
  assert.equal(lib.writingNodeText(content).trim(), excerpt + '\nAutre passage privé.');
  lib.verifyWritingExcerpt(study(), { ...request, context: excerpt + '\n\nAutre passage privé.' });
  assert.throws(() => lib.verifyWritingExcerpt(study(), { ...request, excerpt: 'Schéma privé' }));
  assert.throws(() => lib.verifyWritingExcerpt(study(), { ...request, context: 'Passage absent' }));
  for (const patch of [{ action: 'unknown' }, { action: 'draft', instruction: '' }, { excerpt: '' }, { instruction: 'x'.repeat(3001) }, { context: 'x'.repeat(12001) }, { excerpt: 'data:image/png;base64,AAA' }]) {
    assert.throws(() => lib.normalizeWritingRequest({ ...request, ...patch }));
  }
});

test('local writing explicitly returns a demonstration and never changes the saved draft', async () => {
  const repo = lib.localRepository('writing-demo'), source = study();
  const saved = await repo.save(source, 0);
  assert.equal((await repo.assistantStatus()).demo, true);
  const response = await repo.assist(source, saved.revision, request);
  assert.equal(response.demo, true);
  assert.equal(response.model, 'Exemple sans appel IA');
  assert.match(response.text, /32 prises RJ45/);
  assert.deepEqual((await repo.load(source.id)).study, source);
  assert.equal((await repo.load(source.id)).revision, saved.revision);
  await assert.rejects(repo.assist(source, saved.revision + 1, request), /dossier a changé/);
});

test('online writing uses current AI configuration and returns an unapplied real proposal', async () => {
  const previousWindow = globalThis.window, previousFetch = globalThis.fetch, calls = [];
  globalThis.window = { location: { origin: 'https://cfa.example.test' } };
  let ready = true;
  globalThis.fetch = async (path, options) => {
    calls.push({ path, options });
    if (path === '/api/ai/settings') return Response.json({ ready, enabled: ready, revision: 9, provider: 'openai', model: 'configured-model', providers: [{ id: 'openai', label: 'OpenAI', enabled: true, configured: true }] });
    return Response.json({ text: 'Le réseau comporte 32 prises RJ45.', provider: 'openai', model: 'configured-model', demo: false });
  };
  try {
    const repo = lib.onlineRepository('project'), source = study();
    assert.deepEqual(await repo.assistantStatus(), { ready: true, demo: false, provider: 'OpenAI', model: 'configured-model', message: undefined });
    const result = await repo.assist(source, 3, request);
    assert.equal(result.demo, false);
    const posts = calls.filter(call => call.options.method === 'POST');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].path, `/api/projects/project/studies/${source.id}/assist`);
    assert.deepEqual(JSON.parse(posts[0].options.body), { ...request, expected_revision: 3, configuration_revision: 9, consent: true });
    assert.equal(calls.filter(call => call.options.method === 'PUT').length, 0, 'a proposal must not save or overwrite the study');
    ready = false;
    await assert.rejects(repo.assist(source, 3, request), /préférences IA/);
    assert.equal(calls.filter(call => call.options.method === 'POST').length, 1, 'disabled AI must not call a provider endpoint');
  } finally {
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
  }
});

test('malformed or empty writing output is not accepted as a successful proposal', () => {
  const valid = { text: 'Proposition.', provider: 'openai', model: 'configured-model', demo: false };
  assert.deepEqual(lib.readWritingResult(valid), valid);
  for (const value of [null, { ...valid, text: '' }, { ...valid, text: 'x'.repeat(24001) }, { ...valid, demo: 'false' }, { ...valid, provider: '' }]) {
    assert.throws(() => lib.readWritingResult(value));
  }
});
