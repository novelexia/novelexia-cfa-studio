import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
const { outputFiles } = await build({
  stdin: {
    contents:
      "export * from './lib/studies/document';export * from './lib/studies/figures';export * from './lib/studies/package';export * from './lib/studies/model';export * from './lib/studies/sample';export {CATALOG} from './lib/scene';",
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const lib = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64')
);
const scene = lib.sampleProject(),
  study = lib.sampleStudy(scene);

test('older study drafts generate an editable source including manual prose, answers, interfaces, and tables', () => {
  const s = { ...study, edits: { brief: 'Rédaction existante.' }, headings: { VDI: 'Réseaux du bâtiment' } };
  const source = lib.documentSource(s);
  assert.match(source, /Rédaction existante\./);
  assert.match(source, /## Réseaux du bâtiment/);
  assert.ok(source.includes(s.answers['brief.usage']));
  assert.ok(source.includes('| Poste | Montant |') && source.includes('cfa-schema'));
  const empty = lib.authored(s, '');
  assert.equal(lib.documentSource(empty), '');
  assert.equal(lib.authored(s, '# Titre **révisé**').title, 'Titre révisé');
});
test('all studio equipment symbols have a vector illustration and diagrams preserve typed connections', () => {
  for (const code of Object.keys(lib.CATALOG)) assert.ok(lib.baseEquipment[code]);
  assert.equal(Object.keys(lib.baseEquipment).length, 38);
  const row = {
    ...lib.blankWire(),
    level: 'R+1',
    from: 'Ampli | 1',
    fromCode: 'AMPLIFIER',
    to: 'Zone <Accueil>',
    toCode: 'WALLSPK',
    cable: 'Paire \\ A',
    status: 'Documentée',
  };
  const d = { title: 'Diffusion', wires: [row] };
  assert.deepEqual(lib.readDiagram(lib.diagramText(d)), d);
  const svg = lib.wireSheets(study, d)[0];
  assert.match(svg, /Zone &lt;Accueil&gt;/);
  assert.match(svg, /Documentée/);
  assert.doesNotMatch(svg, /stroke-dasharray/);
  const physical = lib.wiringFor(study, 'VDI');
  assert.ok(physical.wires.some((w) => w.fromCode === 'RACK' && w.toCode === 'RJ45'));
  const s = structuredClone(study);
  s.facts.sheets.forEach((sheet) => {
    sheet.calibrated = false;
  });
  assert.ok(
    lib.wiringFor(s, 'VDI').wires.every((w) => !w.cable.includes(' cumulés') && !/\d m\b/.test(w.cable)),
  );
  const subset = lib.newStudy(scene, 1, { ...study.scope, lots: ['SSI'] }, 'BET');
  assert.ok(lib.wiringFor(subset, 'SSI').wires.every((w) => w.fromCode !== 'RACK'));
  assert.throws(() => lib.readDiagram('Essai\nTexte incorrect'), /Liaison 1/);
});
test('the archive uses authored tables and diagrams, keeps free text and can reopen the authoring source', async () => {
  const m =
    '# Document libre\n\n## Câblage\n\n| Appareil | Nombre |\n| --- | --- |\n| Variable | 27 |\n\n' +
    lib.diagramBlock({
      title: 'Mon schéma',
      wires: [{ ...lib.blankWire(), from: 'Ampli', fromCode: 'AMPLIFIER', to: 'Accueil', toCode: 'SPEAKER' }],
    }) +
    '\n\nFin.\n';
  const s = lib.authored(study, m);
  const blob = await lib.dossierArchive(s, new Blob(['PDF']), 3);
  const zip = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(strFromU8(zip['source.md']), m);
  const portable = strFromU8(zip['rapport.md']);
  assert.ok(portable.includes('figures/schema-1-1.svg') && !portable.includes('cfa-schema'));
  assert.match(strFromU8(zip['figures/schema-1-1.svg']), /Accueil/);
  assert.deepEqual(
    Object.keys(zip).filter((k) => k.startsWith('Tableaux/')),
    ['Tableaux/001.csv'],
  );
  assert.match(strFromU8(zip['Tableaux/001.csv']), /"Variable";"27"/);
  const restored = await lib.importDocument(study, new File([blob], 'export.zip'));
  assert.equal(lib.documentSource(restored), m);
  assert.equal(lib.safeLink('javascript:alert(1)'), undefined);
  assert.equal(lib.resolveImage(study, 'https://example.org/photo.png'), undefined);
});

test('shared intermediate equipment appears once and edited planning rows determine the graphic', () => {
  const diagrams = lib.functionalDiagrams(study);
  assert.equal(diagrams.length, 3);
  const diagram = diagrams.find((d) => d.title.includes('Sonorisation'));
  const sheets = lib.wireSheets(study, diagram);
  assert.equal(sheets.length, 1);
  assert.equal((sheets[0].match(/>Amplificateur<\/text>/g) ?? []).length, 1);
  assert.match(sheets[0], /Lecteur audio/);
  assert.match(sheets[0], /Haut-parleur/);
  const source =
    '# Essai\n\n![Calendrier](figures/phasage.svg)\n\n| Phase | Semaine de début | Durée (semaines) |\n| --- | --- | --- |\n| Essais de réception | 2 | 8 |\n';
  const graphic = lib.resolveImage(lib.authored(study, source), 'figures/phasage.svg').svg;
  assert.match(graphic, /9 semaines/);
  assert.match(graphic, /Essais de réception/);
  assert.doesNotMatch(graphic, /Relevé et coordination/);
});

test('old device snapshots are enriched only from the same project revision with an identifiable placement', () => {
  const old = structuredClone(study);
  const sheet = old.facts.sheets[0];
  sheet.devices = sheet.devices.map(({ x, y, lot, target }) => ({ x, y, lot, target }));
  const restored = lib.enrichLegacySheet(old, scene, 1);
  assert.ok(restored.facts.sheets[0].devices.some((d) => d.code === 'RJ45'));
  assert.equal(lib.enrichLegacySheet(old, scene, 2), old);
  assert.equal(lib.enrichLegacySheet(study, scene, 1), study);
});

test('Markdown entities, inline formatting and repeated headings have consistent visible labels', () => {
  const tokens = lib.tokensOf('# Essais &amp; réception\n\n## Ports **réseau**\n\n## Ports réseau');
  assert.equal(lib.textOf(tokens[0]), 'Essais & réception');
  assert.deepEqual(
    [...lib.headingSlugs(tokens).values()],
    ['essais-réception', 'ports-réseau', 'ports-réseau-1'],
  );
});


test('plan annex nomenclatures and repere tables follow the same scoped source equipment', () => {
  const scoped = lib.newStudy(scene, 1, { ...study.scope, plans: true, lots: ['VDI'] }, 'BET');
  const sheet = scoped.facts.sheets[0];
  const tables = lib.planTables(sheet, scoped.scope.lots);
  assert.equal(tables[0].rows.reduce((sum, row) => sum + Number(row[4]), 0), sheet.devices.length);
  assert.deepEqual(tables[1].rows.map((row) => row[0]), sheet.devices.map((device) => device.id || '—'));
  assert.ok(tables[0].rows.every((row) => row[0] === lib.lotTitle('VDI')));
  const source = lib.documentSource(scoped);
  assert.match(source, /Nomenclature · /);
  assert.match(source, /Repérage et liaisons · /);
  for (const device of sheet.devices) assert.ok(source.includes(device.id));
  const unresolved = { ...sheet, devices: [{ ...sheet.devices[0], length: null }] };
  assert.equal(lib.planTables(unresolved, scoped.scope.lots)[1].rows[0][4], 'À mesurer');
});


test('dense plan annexes retain a synthesis and individual source-lot plans', () => {
  const sheet = study.facts.sheets[0];
  const occupied = study.scope.lots.filter(lot => sheet.devices.some(device => device.lot === lot));
  assert.ok(occupied.length > 1);
  const views = lib.planViews(sheet, 0, study.scope.lots);
  assert.equal(views.length, occupied.length + 1);
  assert.equal(views[0].path, 'figures/plan-1.svg');
  for (const lot of occupied) {
    const view = views.find(value => value.path === 'figures/plan-1-' + lot + '.svg');
    assert.deepEqual(view.lots, [lot]);
    assert.equal(lib.resolveImage(study, view.path).svg, lib.planSVG(sheet, [lot]));
    assert.ok(lib.documentSource(study).includes('](' + view.path + ')'));
  }
  assert.equal(lib.resolveImage(study, 'figures/plan-1-UNKNOWN.svg'), undefined);
  assert.equal(lib.planViews(sheet, 0, [occupied[0]]).length, 1);
});


test('imported per-lot plan snapshots remain visible even when the host project has a different scope', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZVQAAAAASUVORK5CYII=';
  const imported = { ...study, scope: { ...study.scope, lots: ['VDI'] }, images: { 'figures/plan-1-SSI.svg': png } };
  assert.ok(lib.resolveImage(imported, 'figures/plan-1-SSI.svg')?.svg.includes(png));
  assert.equal(lib.resolveImage({ ...imported, images: {} }, 'figures/plan-1-SSI.svg'), undefined);
});


test('budget report hides price provenance without shifting amounts, floor scope or technical endpoints', () => {
  const draft = structuredClone(study);
  draft.records = { ...draft.records,
    costs: [['Prestation de recette', 'Commun', 'u', '2', '1000', '300', 'Base', 'PROVENANCE-A-NE-PAS-PUBLIER', draft.scope.floors[0]]],
    links: [['VDI', 'Baie principale', 'AP-01', 'Liaison réseau', 'Documentée']],
  };
  const original = structuredClone(draft);
  const tables = lib.chaptersOf(draft).find(chapter => chapter.id === 'budget').tables;
  assert.ok(tables.every(table => !table.columns.some(column => ['Source du prix', 'Source et date'].includes(column))));
  assert.ok(tables.every(table => table.rows.every(row => row.length === table.columns.length)));
  const originalPrices = original.facts.chapters.find(chapter => chapter.id === 'budget').tables[0];
  assert.ok(originalPrices.columns.includes('Source du prix'));
  assert.deepEqual(tables[0].rows, originalPrices.rows.map(row => row.slice(0, -1)));
  const supplement = tables.find(table => table.title === 'Compléments chiffrés de l’étude');
  assert.equal(supplement.rows[0][supplement.columns.indexOf('Niveau affecté')], draft.scope.floors[0]);
  assert.equal(supplement.rows[0][supplement.columns.indexOf('Total HT')].replace(/[^0-9]/g, ''), '2600');
  const interfaces = lib.chaptersOf(draft).find(chapter => chapter.id === 'synoptic').tables.find(table => table.columns.includes('Source'));
  assert.equal(interfaces.rows[0][interfaces.columns.indexOf('Source')], 'Baie principale');
  const source = lib.documentSource(draft);
  assert.doesNotMatch(source, /Source du prix|Source et date|PROVENANCE-A-NE-PAS-PUBLIER/);
  assert.match(source, /Prestation de recette/);
  assert.deepEqual(draft, original);
});
