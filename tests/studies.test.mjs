import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: {
    contents:
      "export * from './lib/studies/model'; export * from './lib/studies/registers'; export * from './lib/studies/sample'; export * from './lib/estimate';",
    resolveDir: root,
    loader: 'ts',
  },
  platform: 'node',
  bundle: true,
  format: 'esm',
  write: false,
});
const {
  sampleProject,
  scopeFor,
  newStudy,
  studyTotals,
  chaptersOf,
  lotKeys,
  estimateProject,
  refreshStudy,
  refreshChanges,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('the full study reconciles with the quote and a partial scope distinguishes outlets and ports', () => {
  const s = sampleProject(),
    scope = scopeFor(s, lotKeys);
  scope.design = true;
  scope.lightingAllowance = true;
  scope.extras = ['ups'];
  const full = newStudy(s, 3, scope, 'BET');
  assert.equal(studyTotals(full).total, estimateProject(s).total);
  const subset = { ...scope, lots: ['VDI'], floors: ['RDC'], design: false, extras: [] };
  const partial = refreshStudy(full, s, 3, subset);
  const vdi = s.levels[0].devices.filter((d) => d.lot === 'VDI'),
    qty = vdi.filter((d) => d.symbol_code === 'RJ45').length;
  assert.equal(partial.facts.deviceCount, vdi.length);
  assert.equal(partial.facts.chapters.find((c) => c.id === 'VDI').tables[0].rows[0][2], String(qty * 2));
  assert.ok(partial.facts.sheets[0].devices.every((d) => d.lot === 'VDI'));
  assert.ok(!chaptersOf(partial).some((c) => c.id === 'SSI'));
  assert.ok(partial.facts.subtotal < full.facts.subtotal);
});
test('optional, recurring and shared charges reconcile once and manual edits survive refresh', () => {
  const scene = sampleProject(),
    s = newStudy(scene, 1, scopeFor(scene, ['SSI', 'SONO']), 'BET');
  s.records = {
    costs: [
      ['Rack', 'Commun', 'u', '1', '10000', '2000', 'Base', 'Saisie'],
      ['Option', 'SONO', 'u', '2', '500', '50', 'Option non retenue', 'Saisie'],
      ['Licence', 'SSI', 'an', '1', '7500', '0', 'Abonnement annuel', 'Saisie'],
      ['Option audio', 'SONO', 'u', '1', '200', '0', 'Option retenue', 'Saisie'],
    ],
  };
  s.edits.SSI = 'Texte revu';
  s.answers['SSI.interfaces'] = 'Relevé disponible';
  assert.deepEqual(
    [studyTotals(s).additions, studyTotals(s).annual, studyTotals(s).optional],
    [12200, 7500, 1100],
  );
  scene.levels[0].calibrated = false;
  const refreshed = refreshStudy(s, scene, 2, { ...s.scope, lots: ['SSI'] });
  assert.equal(studyTotals(refreshed).additions, 12000);
  assert.equal(studyTotals(refreshed).optional, 0);
  assert.ok(refreshed.facts.missingRoutes > 0);
  assert.equal(chaptersOf(refreshed).find((c) => c.id === 'SSI').text, 'Texte revu');
  refreshed.records.costs.push(['Prestation étage', 'SSI', 'u', '1', '3000', '0', 'Base', 'Manuel', 'R+1']);
  const floorOnly = refreshStudy(refreshed, scene, 2, { ...refreshed.scope, floors: ['RDC'] });
  assert.equal(studyTotals(floorOnly).additions, 12000);
  assert.equal(refreshed.answers['SSI.interfaces'], 'Relevé disponible');
  assert.ok(refreshChanges(s.facts, refreshed.facts).length);
});
test('an empty selected lot produces its chapter and unfinished measurements stay visible', () => {
  const scene = sampleProject();
  scene.levels[0].devices = [];
  const scope = scopeFor(scene, ['INTERPHONIE']);
  scope.floors = ['RDC'];
  const s = newStudy(scene, 2, scope, 'BET');
  assert.ok(
    chaptersOf(s)
      .find((c) => c.id === 'INTERPHONIE')
      .text.includes('Aucun équipement'),
  );
  assert.equal(s.facts.deviceCount, 0);
});
