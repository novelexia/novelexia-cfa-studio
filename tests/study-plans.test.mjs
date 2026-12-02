import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const bundle = await build({
  stdin: {
    contents: [
      "export * from './lib/studies/model';",
      "export * from './lib/studies/figures';",
      "export * from './lib/studies/document';",
      "export * from './lib/studies/sample';",
      "export {FloorDrawing} from './components/studies/Graphics';",
      "export {CATALOG, LOTS} from './lib/scene';",
    ].join('\n'),
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    loader: 'ts',
  },
  platform: 'node', bundle: true, format: 'esm', write: false,
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

function sourceFixture() {
  const scene = lib.sampleProject();
  scene.levels = [scene.levels[0]];
  const level = scene.levels[0];
  level.architecture.walls[0].thickness = .36;
  level.architecture.doors[0].swing_side = 'right';
  level.architecture.windows = [{ id: 'win-1', position: [3, 0, 0], width: 1.8, rotation_deg: 0 }];
  level.architecture.rooms[0].name = 'Bureau <A> & B';
  level.calibration_reference = { start: [0, -1, 0], end: [10, -1, 0], metres: 10, label: 'Relevé' };
  const camera = level.devices.find((d) => d.symbol_code === 'DOME');
  camera.rotation_deg = 137;
  const terminal = level.devices.find((d) => d.symbol_code === 'RJ45');
  terminal.cable.override = { target_id: terminal.cable.target_rack, via: [[3, 7.25, 2.75]] };
  scene.estimate.items.RJ45 = { reference: 'Modèle choisi & <A>', unit_xof: 1000, minutes: 10,
    basis: 'manual', source: '', price_date: '' };
  return { scene, level, camera, terminal };
}

test('the study freezes the Studio architecture, symbols, orientation and routed geometry', () => {
  const { scene, level, camera, terminal } = sourceFixture();
  const study = lib.newStudy(scene, 7, lib.scopeFor(scene, ['VDI', 'CCTV']), 'BET');
  const sheet = study.facts.sheets[0];
  assert.deepEqual(sheet.wallThickness, level.architecture.walls.map((w) => w.thickness));
  assert.deepEqual(sheet.windows, level.architecture.windows);
  assert.equal(sheet.doors[0].swing_side, 'right');
  assert.deepEqual(sheet.furniture, level.architecture.furniture);
  assert.deepEqual(sheet.trays.map((t) => t.points), level.cable_trays.map((t) => t.points));
  assert.deepEqual(sheet.scaleReference, level.calibration_reference);
  assert.equal(sheet.rooms[0].type, level.architecture.rooms[0].type);
  const saved = sheet.devices.find((d) => d.id === camera.id);
  assert.equal(saved.rotationDeg, 137);
  assert.equal(saved.coverageType, 'CONE');
  const wired = sheet.devices.find((d) => d.id === terminal.id);
  assert.equal(wired.manualRoute, true);
  assert.equal(wired.label, lib.CATALOG.RJ45.label);
  assert.equal(wired.reference, 'Modèle choisi & <A>');
  assert.deepEqual(wired.route, terminal.cable.route);
  const before = structuredClone(sheet);
  level.architecture.walls[0].p1[0] += 2;
  level.architecture.furniture[0].position[0] += 3;
  terminal.cable.route[0][0] += 4;
  scene.estimate.items.RJ45.reference = 'Autre référence';
  assert.deepEqual(sheet, before, 'a frozen report cannot follow later mutable scene geometry');
});

test('annex preview and exported figure use the same Studio glyphs, IDs, geometry and scope', () => {
  const { scene, camera } = sourceFixture();
  const study = lib.newStudy(scene, 7, lib.scopeFor(scene, ['VDI', 'CCTV']), 'BET');
  const sheet = study.facts.sheets[0], graphic = lib.planSVG(sheet, study.scope.lots);
  assert.match(graphic, /data-plan-renderer="cfa-studio"/);
  assert.match(graphic, /Bureau &lt;A&gt; &amp; B/);
  for (const kind of ['door', 'window', 'furniture', 'tray', 'wall', 'calibration'])
    assert.ok(graphic.includes('data-kind="' + kind + '"'), kind);
  assert.doesNotMatch(graphic, /data-kind="cable"|data-kind="repere"/);
  assert.match(graphic, /data-kind="orientation"[^>]*transform="rotate\(137\)"/);
  assert.ok(graphic.includes('data-id="' + camera.id + '" data-code="DOME"'));
  for (const d of sheet.devices) {
    assert.ok(graphic.includes('data-id="' + d.id + '" data-code="' + d.code + '"'));
    assert.ok(graphic.includes(lib.LOTS[d.lot].color));
    assert.ok(graphic.includes('>' + lib.CATALOG[d.code].glyph + '</text>'));
  }
  const image = lib.FloorDrawing({ sheet, lots: study.scope.lots });
  assert.equal(image.props.src, lib.svgURL(graphic));
  assert.equal(lib.resolveImage(study, 'figures/plan-1.svg').svg, graphic);
  const cctv = lib.planSVG(sheet, ['CCTV']);
  assert.ok(cctv.includes('data-code="DOME"'));
  assert.ok(!cctv.includes('data-code="RACK"'));
  assert.ok(cctv.includes('data-kind="repere"'));
  assert.ok(lib.planSVG(sheet, ['VDI']).includes('data-kind="cable"'));
  assert.ok(graphic.includes('Modèle choisi &amp; &lt;A&gt;'));
  assert.equal(lib.planNomenclature(sheet, ['VDI']).find((g) => g.code === 'RJ45').reference, 'Modèle choisi & <A>');
  const groups = lib.planNomenclature(sheet, ['CCTV']);
  assert.equal(groups.reduce((n, row) => n + row.count, 0), sheet.devices.filter((d) => d.lot === 'CCTV').length);
  assert.deepEqual(groups.flatMap((g) => g.ids).sort(), sheet.devices.filter((d) => d.lot === 'CCTV').map((d) => d.id).sort());
});

test('new plan detail only backfills from the identical source revision and never overwrites saved values', () => {
  const { scene } = sourceFixture();
  const study = lib.newStudy(scene, 7, lib.scopeFor(scene, ['VDI', 'CCTV']), 'BET');
  const old = structuredClone(study), sheet = old.facts.sheets[0];
  for (const key of ['wallThickness', 'doors', 'windows', 'furniture', 'trays', 'scaleReference', 'metresPerUnit'])
    delete sheet[key];
  sheet.rooms.forEach((r) => { delete r.id; delete r.type; });
  sheet.devices.forEach((d) => {
    delete d.rotationDeg; delete d.coverageType; delete d.route; delete d.manualRoute;
    delete d.label; delete d.reference;
  });
  sheet.devices[0].length = null;
  sheet.devices[0].rotationDeg = 48;
  const restored = lib.enrichLegacySheet(old, scene, 7);
  assert.deepEqual(restored.facts.sheets[0].wallThickness, study.facts.sheets[0].wallThickness);
  assert.deepEqual(restored.facts.sheets[0].devices[1].route, study.facts.sheets[0].devices[1].route);
  assert.equal(restored.facts.sheets[0].devices.find((d) => d.code === 'RJ45').reference, 'Modèle choisi & <A>');
  assert.equal(restored.facts.sheets[0].devices[0].length, null);
  assert.equal(restored.facts.sheets[0].devices[0].rotationDeg, 48);
  assert.equal(lib.enrichLegacySheet(old, scene, 8), old);
  assert.equal(lib.enrichLegacySheet(old, { ...scene, project_id: 'another-project' }, 7), old);
  assert.equal(lib.enrichLegacySheet(study, scene, 7), study);
  const changedGeometry = structuredClone(old);
  changedGeometry.facts.sheets[0].walls[0][0][0] += 1;
  assert.equal(lib.enrichLegacySheet(changedGeometry, scene, 7).facts.sheets[0].wallThickness, undefined);
});

test('unidentified legacy placements stay explicit and never invent a source symbol or route', () => {
  const { scene } = sourceFixture();
  const study = lib.newStudy(scene, 7, lib.scopeFor(scene, ['VDI']), 'BET');
  const old = structuredClone(study), sheet = old.facts.sheets[0];
  sheet.devices = [{ lot: 'VDI', x: -70, y: -80, target: '' }];
  const restored = lib.enrichLegacySheet(old, scene, 7);
  assert.deepEqual(restored.facts.sheets[0].devices, sheet.devices);
  const graphic = lib.planSVG(sheet, ['VDI']);
  assert.match(graphic, /Équipement non identifié/);
  assert.doesNotMatch(graphic, /data-kind="cable"|data-kind="orientation"/);
});
