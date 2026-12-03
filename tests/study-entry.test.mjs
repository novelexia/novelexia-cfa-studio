import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: {
    contents: "export * from './lib/studies/entry'; export {newStudy, scopeFor} from './lib/studies/model'; export {sampleProject} from './lib/studies/sample';",
    resolveDir: root,
    loader: 'ts',
  },
  platform: 'node', bundle: true, format: 'esm', write: false,
});
const { resolveStudyEntry, matchesStudyEntry, projectStudy, studySourceReview, newStudy, scopeFor, sampleProject } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

function draft(scene, id, lots, updated, change = {}) {
  const study = newStudy(scene, 1, scopeFor(scene, lots), 'Ingénieur');
  Object.assign(study, { id, ...change });
  return { study, revision: 1, updated, issues: [] };
}
function repository(documents) {
  const calls = [];
  return {
    calls,
    async list() {
      calls.push('list');
      return documents.map((doc) => ({ id: doc.study.id, title: doc.study.title, updated: doc.updated }));
    },
    async load(id) {
      calls.push(id);
      const found = documents.find((doc) => doc.study.id === id);
      if (!found) throw Error('Étude introuvable.');
      return structuredClone(found);
    },
  };
}

test('Studio re-entry resumes the latest linked dossier for its lot set with a consistent saved scope', async () => {
  const scene = sampleProject();
  const older = draft(scene, 'older', ['VDI', 'SSI'], '2026-11-01T10:00:00Z');
  const latest = draft(scene, 'latest', ['SSI', 'VDI'], '2026-11-27T10:00:00Z');
  const wrongLots = draft(scene, 'other-lots', ['CCTV'], '2026-11-30T10:00:00Z');
  const free = draft(scene, 'free', ['VDI', 'SSI'], '2026-11-30T11:00:00Z', { markdown: '# Texte libre' });
  const inconsistent = draft(scene, 'inconsistent-sheets', ['VDI', 'SSI'], '2026-11-29T10:00:00Z');
  inconsistent.study.scope.floors = ['RDC'];
  const wrongProject = draft(scene, 'other-project', ['VDI', 'SSI'], '2026-11-30T12:00:00Z');
  wrongProject.study.facts.projectId = 'another-project';
  const repo = repository([older, free, wrongLots, latest, inconsistent, wrongProject]);
  const result = await resolveStudyEntry(scene, new URLSearchParams('lots=VDI,SSI,VDI'), repo);
  assert.equal(result.intent, 'resume');
  assert.equal(result.initial.study.id, 'latest');
  assert.deepEqual(result.scope.lots, ['VDI', 'SSI']);
  assert.deepEqual(result.scope.floors, scene.levels.map((floor) => floor.level_id));
  assert.deepEqual(result.freeDocuments.map((doc) => doc.id), ['free']);
  assert.equal(latest.study.facts.projectRevision, 1);
});

test('Studio re-entry retains the floor subset chosen by the engineer', async () => {
  const scene = sampleProject();
  const allFloors = draft(scene, 'all-floors', ['VDI'], '2026-11-20T10:00:00Z');
  const subset = draft(scene, 'chosen-floor', ['VDI'], '2026-11-30T10:00:00Z');
  subset.study.scope.floors = ['RDC'];
  subset.study.facts.sheets = subset.study.facts.sheets.filter((sheet) => sheet.id === 'RDC');
  subset.study.edits.VDI = 'Dossier réservé au rez-de-chaussée.';
  const before = structuredClone(subset);
  const result = await resolveStudyEntry(scene, new URLSearchParams('lots=VDI'), repository([allFloors, subset]));
  assert.equal(result.intent, 'resume');
  assert.equal(result.initial.study.id, 'chosen-floor');
  assert.deepEqual(result.scope.floors, ['RDC']);
  assert.deepEqual(result.initial, before);
  assert.equal(matchesStudyEntry(subset, scene.project_id, scopeFor(scene, ['VDI'])), false);
});

test('adding or removing source floors preserves the existing dossier for explicit refresh', async () => {
  const original = sampleProject();
  const stored = draft(original, 'linked', ['VDI'], '2026-11-25T10:00:00Z');
  stored.study.edits.VDI = 'Périmètre de la version enregistrée.';
  const before = structuredClone(stored);
  const expanded = structuredClone(original);
  expanded.levels.push({ ...structuredClone(original.levels[0]), level_id: 'R+2', devices: [] });
  const afterAddition = await resolveStudyEntry(expanded, new URLSearchParams('lots=VDI'), repository([stored]));
  assert.equal(afterAddition.intent, 'resume');
  assert.deepEqual(afterAddition.initial, before);
  assert.deepEqual(afterAddition.scope.floors, stored.study.scope.floors);
  assert.equal(afterAddition.scope.floors.includes('R+2'), false);

  const reduced = structuredClone(original);
  const removed = reduced.levels.pop().level_id;
  const afterRemoval = await resolveStudyEntry(reduced, new URLSearchParams('lots=VDI'), repository([stored]));
  assert.equal(afterRemoval.intent, 'resume');
  assert.deepEqual(afterRemoval.initial, before);
  assert.deepEqual(afterRemoval.scope.floors, stored.study.scope.floors);
  assert.deepEqual(studySourceReview(reduced, 2, afterRemoval.scope).missingFloors, [removed]);
});

test('an explicit study opens that exact saved dossier, including a free document', async () => {
  const scene = sampleProject();
  const free = draft(scene, 'free', ['VDI'], '2026-11-30T10:00:00Z', { markdown: '# Version rédigée' });
  const repo = repository([free]);
  const result = await resolveStudyEntry(scene, new URLSearchParams('study=free&new=1&lots=SSI'), repo);
  assert.equal(result.intent, 'explicit');
  assert.equal(result.initial.study.markdown, '# Version rédigée');
  assert.deepEqual(repo.calls, ['free']);
});

test('explicit entry rejects another project or an unexpected returned study identity', async () => {
  const scene = sampleProject(), stored = draft(scene, 'chosen', ['VDI'], '2026-11-30T10:00:00Z');
  const repo = repository([stored]);
  stored.study.facts.projectId = 'another-project';
  await assert.rejects(resolveStudyEntry(scene, new URLSearchParams('study=chosen'), repo), /ne correspond pas au projet/);
  stored.study.facts.projectId = scene.project_id;
  assert.throws(() => projectStudy(stored, scene.project_id, 'different-id'), /ne correspond pas au projet/);
});

test('new=1 explicitly prepares another dossier without loading or replacing existing studies', async () => {
  const scene = sampleProject(), stored = draft(scene, 'existing', ['VDI'], '2026-11-30T10:00:00Z');
  const repo = repository([stored]), before = structuredClone(stored);
  const result = await resolveStudyEntry(scene, new URLSearchParams('new=1&lots=VDI'), repo);
  assert.equal(result.intent, 'new');
  assert.equal(result.initial, null);
  assert.deepEqual(repo.calls, []);
  assert.deepEqual(stored, before);
});

test('free documents stay explicitly reachable when no linked dossier matches', async () => {
  const scene = sampleProject(), free = draft(scene, 'free', ['VDI'], '2026-11-30T10:00:00Z', { markdown: '' });
  const result = await resolveStudyEntry(scene, new URLSearchParams('lots=VDI'), repository([free]));
  assert.equal(result.intent, 'create');
  assert.equal(result.initial, null);
  assert.deepEqual(result.freeDocuments.map((doc) => doc.id), ['free']);
});

test('a direct project entry can resume its latest linked dossier while an empty explicit lot selection cannot', async () => {
  const scene = sampleProject(), stored = draft(scene, 'linked', ['CCTV'], '2026-11-30T10:00:00Z');
  const repo = repository([stored]);
  assert.equal((await resolveStudyEntry(scene, new URLSearchParams(), repo)).initial.study.id, 'linked');
  assert.equal((await resolveStudyEntry(scene, new URLSearchParams('lots=unknown'), repo)).initial, null);
});

test('a changed saved source does not discard a matching dossier or silently refresh its snapshot', async () => {
  const scene = sampleProject(), stored = draft(scene, 'linked', ['VDI'], '2026-11-25T10:00:00Z');
  stored.study.edits.VDI = 'Choix de conception de l’ingénieur';
  const snapshot = structuredClone(stored);
  scene.levels[0].devices = scene.levels[0].devices.slice(1);
  const result = await resolveStudyEntry(scene, new URLSearchParams('lots=VDI'), repository([stored]));
  assert.deepEqual(result.initial, snapshot);
  const differentSheets = structuredClone(stored);
  differentSheets.study.facts.sheets.pop();
  assert.equal(matchesStudyEntry(differentSheets, scene.project_id, scopeFor(scene, ['VDI'])), false);
});

test('readiness follows selected floors and lots without mutating geometry or implying engineering approval', () => {
  const scene = sampleProject();
  scene.levels[0].calibrated = true;
  scene.levels[0].reviewed = true;
  scene.levels[1].calibrated = false;
  scene.levels[1].reviewed = false;
  const before = structuredClone(scene), scope = scopeFor(scene, ['VDI']);
  scope.floors = [scene.levels[0].level_id];
  const selected = studySourceReview(scene, 7, scope);
  assert.equal(selected.revision, 7);
  assert.equal(selected.devices, scene.levels[0].devices.filter((device) => device.lot === 'VDI').length);
  assert.equal(selected.geometryReady, true);
  assert.equal(Object.hasOwn(selected, 'approved'), false);
  const all = studySourceReview(scene, 7, scopeFor(scene, ['VDI']));
  assert.equal(all.geometryReady, false);
  assert.equal(all.calibrated, 1);
  assert.equal(all.reviewed, 1);
  const missing = studySourceReview(scene, 7, { ...scope, floors: ['removed-floor'] });
  assert.equal(missing.geometryReady, false);
  assert.deepEqual(missing.missingFloors, ['removed-floor']);
  assert.deepEqual(scene, before);
});
