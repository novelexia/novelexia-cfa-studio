import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: { contents: "export * from './lib/scene'; export * from './lib/routing'; export * from './lib/dxf-import'; export * from './lib/validation'; export * from './lib/plan-skills'; export * from './lib/export'; export * from './lib/architecture'; export * from './lib/estimate';", resolveDir: root, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { LOTS, DEFAULT_RULES, blankLevel, point, deviceAt, demoScene, generate, coveragePolygon, calculateWiring, updateWiring, routeScene, importReviewDxf, parseScene, suggestedProfile, reviewDxf, scheduleCsv, calibrateLevel, metricFactor, roomDimensions, defaults, estimateProject } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=novelexia-domain-bundle.mjs').toString('base64'));
const sceneFor = level => ({ schema_version: '0.1', project_id: 'test-project', name: 'Technical review', scale_px_per_meter: 50, coordinate_system: 'metres_x_right_y_down_z_up', rules: structuredClone(DEFAULT_RULES), levels: [level] });
const add = (level, symbol, x, y, angle = 0, generated = false, room = null) => { const device = deviceAt(level, symbol, x, y, angle, generated, room); level.devices.push(device); return device; };
const room = (id = 'r1', type = 'OFFICE', ceiling = 2.8) => ({ id, name: 'Local', type, ceiling_height: ceiling, polygon: [point(0, 0), point(10, 0), point(10, 6), point(0, 6)] });
const lineDxf = units => `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n${units}\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nWALLS\n10\n1000\n20\n2000\n30\n300\n11\n5000\n21\n2000\n31\n300\n0\nENDSEC\n0\nEOF\n`;


test('automatic infrastructure, manual bends and calibrated reference survive recalculation and round trip', () => {
  const l=blankLevel(), s=sceneFor(l);
  add(l,'RJ45',0,0);add(l,'RJ45',8,0);
  calculateWiring(s,0);
  const rack=l.devices.find(d=>d.symbol_code==='RACK'), outlet=l.devices[1];
  assert.equal(l.cable_trays.length,1);
  assert.equal(l.cable_trays[0].generated,true);
  assert.equal(outlet.cable.target_rack,rack.id);
  outlet.cable.override={target_id:rack.id,via:[[8,2,.3],[0,2,.3]]};
  updateWiring(s,0);
  assert.equal(outlet.cable.calc_length_m,Math.round((2+8+Math.hypot(2,.3)+2)*100)/100);
  calibrateLevel(l,2,{a:point(0,0),b:point(8,0),metres:16});calculateWiring(s,0,false);
  assert.deepEqual(l.calibration_reference.end,[16,0,0]);
  assert.deepEqual(outlet.cable.override.via,[[16,4,.3],[0,4,.3]]);
  // Last segment is a diagonal into the rack, with only horizontal distances rescaled.
  assert.equal(outlet.cable.calc_length_m,Math.round((4+16+Math.hypot(4,.3)+2)*100)/100);
  calculateWiring(s,0);
  assert.equal(l.devices.filter(d=>d.symbol_code==='RACK').length,1);
  assert.equal(l.cable_trays.length,1);
  parseScene(JSON.parse(JSON.stringify(s)));
  l.calibrated=false;
  assert.throws(()=>routeScene(s,0),/Calibrez/);
  assert.equal(estimateProject(s).cableMetres,0);
});

test('wired lighting goes to the local control at its own rate and leaves wireless equipment alone',()=>{
  const l=blankLevel(),s=sceneFor(l);l.architecture.rooms=[room('balcon','BALCONY')];
  const light=add(l,'LIGHT',6,3,0,false,'balcon'),control=add(l,'DIMMER',2,0,0,false,'balcon');
  const gateway=add(l,'GATEWAY',0,0);
  l.wired_lighting=true;calculateWiring(s,0);
  assert.equal(light.cable.target_control,control.id);assert.equal(light.cable.target_rack,null);
  assert.equal(light.cable.calc_length_m,10.65);assert.equal(gateway.cable.calc_length_m,null);
  assert.equal(l.cable_trays.length,0);assert.equal(l.devices.length,3);
  const q=estimateProject(s);assert.equal(q.cableMetres,0);assert.equal(q.lightingCable,Math.round(10.65*850));
  parseScene(s);
  l.wired_lighting=false;calculateWiring(s,0);assert.equal(light.cable.calc_length_m,null);
});

test('old uncalibrated project distances do not reach a quote or schedule',()=>{
  const old=routeScene(demoScene(),0);
  old.levels[0].calibrated=false;
  const loaded=parseScene(old);
  assert.ok(old.levels[0].devices.some(d=>d.cable.calc_length_m>0));
  assert.ok(loaded.levels[0].devices.every(d=>d.cable.calc_length_m===null));
  assert.equal(estimateProject(loaded).cableMetres,0);
  assert.equal(loaded.levels[0].wiring_active,true);
});

test('calibration preserves a traced footprint, openings, furniture and elevation together', () => {
  const level=blankLevel('R+1',3);
  level.calibrated=false;level.scale_hint={start:point(0,0,3),end:point(5,0,3),metres:10,label:'10 m'};
  level.architecture.rooms.push(room('r','WC'));
  const window={id:'w',position:point(2,3,3),width:1,rotation_deg:90};
  level.architecture.windows=[window];level.architecture.furniture=[{...window,id:'f',position:point(4,2,3),kind:'desk',label:'Bureau',depth:.6}];
  const rotated={...room(),polygon:room().polygon.map(([x,y,z])=>point((x-y)/Math.SQRT2,(x+y)/Math.SQRT2,z))};
  assert.deepEqual(roomDimensions(rotated,1).map(n=>Math.round(n)),[10,6]);
  assert.equal(metricFactor(level),2);calibrateLevel(level,2);
  assert.deepEqual(window.position,[4,6,3]);assert.equal(level.architecture.furniture[0].depth,1.2);
  assert.equal(level.scale_hint,null);assert.equal(level.reviewed,false);
  assert.match(reviewDxf(level),/00_ARCHI_FENETRES/);
});
test('mixed room controls and project quote retain whole FCFA supply and installation totals', () => {
  const first=blankLevel();first.reviewed=true;first.lighting_control='dimmer';
  first.architecture.rooms=[{...room('l','LIVING'),lighting_control:'switch'},room('t','TECH')];
  const generated=generate(sceneFor(first),0,['GTB','ECLAIRAGE']);
  const devices=generated.levels[0].devices;
  for(const code of ['GATEWAY','SWITCH','DIMMER'])assert.equal(devices.filter(d=>d.symbol_code===code).length,1);
  const l=blankLevel();add(l,'DIMMER',0,0);add(l,'DIMMER',0,1);
  const s=sceneFor(l);s.estimate={...defaults,design_hours:3,items:{DIMMER:{reference:'Wiser test',basis:'manual',source:'',price_date:'',unit_xof:41000,minutes:30}}};
  const q=estimateProject(parseScene(s));
  assert.deepEqual([q.supplies,q.labour,q.design,q.tax,q.total],[82000,5000,22500,19710,129210]);
});
test('floor context supports legacy projects, reference suggestions and explicit profiles', () => {
  const scene = sceneFor(blankLevel());
  const level = scene.levels[0];
  assert.doesNotThrow(() => parseScene(scene));
  assert.equal(suggestedProfile('002-Studio_APD-Bureaux.pdf').id, 'office-apd');
  assert.equal(suggestedProfile('RDC PRISE-Model.pdf').id, 'outlet-overlay');
  assert.equal(suggestedProfile('Bureaux-Prises.pdf'), undefined);
  assert.equal(suggestedProfile('surprise.pdf'), undefined);
  level.ai_profile = 'office-apd';
  level.ai_note = 'Vérifier les ateliers.\nConfirmer les postes.';
  assert.deepEqual(parseScene(JSON.parse(JSON.stringify(scene))).levels[0], level);
  level.ai_profile = '../custom';
  assert.throws(() => parseScene(scene), /profil de dessin/);
  level.ai_profile = 'general';
  level.ai_note = 'x'.repeat(1001);
  assert.throws(() => parseScene(scene), /note du niveau/);
});

test('all lots generate deterministically while preserving manual devices and input', () => {
  const scene = demoScene(), level = scene.levels[0], manual = add(level, 'BULLET', 2, 3, 120);
  const before = JSON.stringify(scene), lots = Object.keys(LOTS), first = generate(scene, 0, lots), second = generate(first, 0, lots);
  assert.equal(JSON.stringify(scene), before, 'generator must not mutate a caller-owned project');
  assert.deepEqual(new Set(first.levels[0].devices.map(d => d.lot)), new Set(lots));
  assert.deepEqual(first.levels[0].devices.find(d => d.id === manual.id), manual);
  assert.deepEqual(second, first, 'running the same generation replaces, rather than duplicates, generated equipment');
  assert.equal(new Set(first.levels[0].devices.map(d => d.id)).size, first.levels[0].devices.length);
});

test('partial regeneration preserves other lots and invalidates obsolete cable estimates', () => {
  const scene = routeScene(demoScene(), 0), cctv = scene.levels[0].devices.filter(d => d.lot === 'CCTV').map(d => [d.id, d.position]);
  assert.ok(scene.levels[0].devices.some(d => d.cable.calc_length_m > 0));
  const next = generate(scene, 0, ['SSI']);
  assert.deepEqual(next.levels[0].devices.filter(d => d.lot === 'CCTV').map(d => [d.id, d.position]), cctv);
  assert.ok(next.levels[0].devices.every(d => d.cable.calc_length_m === null && d.cable.route.length === 0));
});

test('generation requires calibrated, reviewed, qualified rooms', () => {
  for (const mutate of [s => { s.levels[0].calibrated = false; }, s => { s.levels[0].reviewed = false; }, s => { s.levels[0].architecture.rooms[0].type = 'UNASSIGNED'; }, s => { s.levels[0].architecture.rooms = []; }]) {
    const scene = demoScene(); mutate(scene); assert.throws(() => generate(scene, 0, ['SSI']));
  }
});

test('room ceiling and absolute level elevation determine device mounting Z', () => {
  const level = blankLevel('R1', 4); level.architecture.rooms = [room('room-low', 'OFFICE', 2.3)];
  const smoke = deviceAt(level, 'SMOKE', 1, 1, 0, false, 'room-low');
  assert.equal(smoke.mounting_height, 2.25); assert.equal(smoke.position.z, 6.25); assert.equal(smoke.ceiling_height, 2.3);
});

test('camera visibility stops at a wall and responds to rotation', () => {
  const level = blankLevel(); level.architecture.walls = [{ id: 'barrier', p1: point(5, -10), p2: point(5, 10), thickness: .2, height: 3 }];
  const camera = deviceAt(level, 'DOME', 0, 0, 0); const clipped = coveragePolygon(camera, level);
  assert.equal(clipped.length, 92); assert.ok(clipped.every(p => p[0] <= 5 + 1e-8)); assert.ok(Math.abs(clipped[46][0] - 5) < 1e-8);
  camera.rotation_deg = 180; const away = coveragePolygon(camera, level);
  assert.ok(away[46][0] < -11.99);
});

test('cable takeoff preserves endpoint Z and includes both vertical drops and service loop', () => {
  const level = blankLevel(); const outlet = add(level, 'RJ45', 0, 2); const rack = add(level, 'RACK', 10, 0);
  level.cable_trays = [{ id: 'tray', width_mm: 300, points: [point(0, 0, 2.75), point(10, 0, 2.75)] }];
  const routed = routeScene(sceneFor(level), 0), device = routed.levels[0].devices.find(d => d.id === outlet.id);
  assert.equal(device.cable.calc_length_m, 19.2); // 12 horizontal + 2.45 + 2.75 vertical + 2 service loop.
  assert.deepEqual(device.cable.route[0], [0, 2, .3]); assert.deepEqual(device.cable.route.at(-1), [10, 0, 0]);
  assert.equal(device.cable.target_rack, rack.id); assert.equal(device.cable.status, 'estimated');
  assert.equal(outlet.cable.calc_length_m, null, 'routing must preserve caller-owned scene');
});

test('sloped trays use true 3D length rather than projected length', () => {
  const level = blankLevel(); const outlet = add(level, 'RJ45', 0, 0); add(level, 'RACK', 10, 0);
  outlet.position.z = outlet.mounting_height = 1;
  level.cable_trays = [{ id: 'slope', width_mm: 300, points: [point(0, 0, 2), point(10, 0, 4)] }];
  const device = routeScene(sceneFor(level), 0).levels[0].devices[0];
  assert.equal(device.cable.calc_length_m, Math.round((Math.hypot(10, 2) + 1 + 4 + 2) * 100) / 100);
  assert.ok(device.cable.route.some(p => p[2] === 4));
});

test('trays crossing in plan stay disconnected at different elevations', () => {
  const level = blankLevel(); add(level, 'RJ45', -5, 0); add(level, 'RACK', 0, 5);
  level.cable_trays = [
    { id: 'lower', width_mm: 300, points: [point(-5, 0, 2), point(5, 0, 2)] },
    { id: 'upper', width_mm: 300, points: [point(0, -5, 4), point(0, 5, 4)] },
  ];
  const disconnected = routeScene(sceneFor(level), 0).levels[0].devices[0];
  assert.equal(disconnected.cable.status, 'unrouted'); assert.equal(disconnected.cable.calc_length_m, null);
  level.cable_trays[1].points.forEach(p => { p[2] = 2; });
  assert.ok(routeScene(sceneFor(level), 0).levels[0].devices[0].cable.calc_length_m > 0);
});

test('explicit vertical risers connect different tray elevations and retain their length', () => {
  const level = blankLevel(); add(level, 'RJ45', 0, 0); add(level, 'RACK', 10, 0);
  level.cable_trays = [
    { id: 'a', width_mm: 300, points: [point(0, 0, 2), point(5, 0, 2)] },
    { id: 'riser', width_mm: 300, points: [point(5, 0, 2), point(5, 0, 4)] },
    { id: 'b', width_mm: 300, points: [point(5, 0, 4), point(10, 0, 4)] },
  ];
  const cable = routeScene(sceneFor(level), 0).levels[0].devices[0].cable;
  assert.equal(cable.calc_length_m, 19.7); // 10 horizontal + 2 riser + 1.7 and 4 drops + 2 loop.
  assert.ok(cable.route.some((p, i, ps) => i && p[0] === ps[i - 1][0] && p[1] === ps[i - 1][1] && p[2] !== ps[i - 1][2]));
});

test('wall crossings are flagged and disconnected routes never retain a previous estimate', () => {
  const level = blankLevel(); add(level, 'RJ45', 0, 0); add(level, 'RACK', 10, 0);
  level.architecture.walls = [{ id: 'wall', p1: point(5, -2), p2: point(5, 2), thickness: .2, height: 3 }];
  level.cable_trays = [{ id: 'tray', width_mm: 300, points: [point(0, 0, 2.75), point(10, 0, 2.75)] }];
  const scene = routeScene(sceneFor(level), 0); assert.equal(scene.levels[0].devices[0].cable.status, 'review_penetration');
  scene.levels[0].cable_trays = [{ id: 'left', width_mm: 300, points: [point(0, 0, 2.75), point(2, 0, 2.75)] }, { id: 'right', width_mm: 300, points: [point(8, 0, 2.75), point(10, 0, 2.75)] }];
  const stale = routeScene(scene, 0).levels[0].devices[0].cable;
  assert.equal(stale.calc_length_m, null); assert.deepEqual(stale.route, []); assert.equal(stale.target_rack, null);
});

test('weighted routing selects the shorter rack and connects overlapping collinear trays', () => {
  const level = blankLevel(); const outlet = add(level, 'RJ45', 8, 0); add(level, 'RACK', 0, 0); const nearer = add(level, 'RACK', 10, 0);
  level.cable_trays = [{ id: 'one', width_mm: 300, points: [point(0, 0, 2), point(7, 0, 2)] }, { id: 'two', width_mm: 300, points: [point(5, 0, 2), point(10, 0, 2)] }];
  const routed = routeScene(sceneFor(level), 0).levels[0].devices.find(d => d.id === outlet.id);
  assert.equal(routed.cable.target_rack, nearer.id); assert.equal(routed.cable.calc_length_m, 7.7);
});

test('spatial tray intersection is recognized even when projections are collinear', () => {
  const level = blankLevel(); const outlet = add(level, 'RJ45', 0, 0); const rack = add(level, 'RACK', 10, 0);
  outlet.position.z = outlet.mounting_height = 2;
  rack.position.z = rack.mounting_height = 3;
  level.cable_trays = [{ id: 'slope', width_mm: 300, points: [point(0, 0, 2), point(10, 0, 4)] }, { id: 'flat', width_mm: 300, points: [point(0, 0, 3), point(10, 0, 3)] }];
  const cable = routeScene(sceneFor(level), 0).levels[0].devices[0].cable;
  assert.equal(cable.calc_length_m, Math.round((Math.hypot(5, 1) + 5 + 2) * 100) / 100);
  assert.ok(cable.route.some(p => Math.abs(p[0] - 5) < 1e-8 && Math.abs(p[2] - 3) < 1e-8));
});

test('review DXF import respects millimetres, CAD Y direction and unknown-unit calibration', () => {
  const metric = importReviewDxf(lineDxf(4), 'drawing.dxf');
  assert.deepEqual(metric.architecture.walls[0].p1, [1, -2, .3]); assert.deepEqual(metric.architecture.walls[0].p2, [5, -2, .3]);
  assert.equal(metric.calibrated, true); assert.equal(metric.reviewed, false);
  assert.equal(importReviewDxf(lineDxf(0), 'unitless.dxf').calibrated, false);
  assert.throws(() => importReviewDxf(lineDxf(99), 'unknown.dxf'));
  assert.throws(() => importReviewDxf('not a drawing', 'bad.dxf'));
  assert.throws(() => importReviewDxf(lineDxf(4).replace('1000\n20', 'NaN\n20'), 'bad.dxf'));
});

test('review importer refuses curved polylines instead of silently flattening geometry', () => {
  const curved = '0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n90\n2\n10\n0\n20\n0\n42\n1\n10\n4\n20\n0\n0\nENDSEC\n0\nEOF\n';
  assert.throws(() => importReviewDxf(curved, 'curve.dxf'), /courbe/);
});

test('project validator accepts the demonstration and a zero service loop', () => {
  const scene = demoScene(); assert.deepEqual(parseScene(scene), scene);
  scene.rules.service_loop = 0; assert.equal(parseScene(scene).rules.service_loop, 0);
});

for (const [name, mutate] of [
  ['non-finite coordinates', s => { s.levels[0].architecture.walls[0].p1[0] = Infinity; }],
  ['inconsistent elevation and mounting height', s => { s.levels[0].devices[0].position.z += 1; }],
  ['negative room ceiling', s => { s.levels[0].architecture.rooms[0].ceiling_height = -1; }],
  ['negative wall height', s => { s.levels[0].architecture.walls[0].height = -1; }],
  ['duplicate wall identifiers', s => { s.levels[0].architecture.walls[1].id = s.levels[0].architecture.walls[0].id; }],
  ['duplicate room identifiers', s => { s.levels[0].architecture.rooms[1].id = s.levels[0].architecture.rooms[0].id; }],
  ['duplicate tray identifiers', s => { s.levels[0].cable_trays[1].id = s.levels[0].cable_trays[0].id; }],
  ['self-intersecting room polygon', s => { s.levels[0].architecture.rooms[0].polygon = [point(0, 0), point(4, 4), point(0, 4), point(4, 0)]; }],
  ['zero-area room polygon', s => { s.levels[0].architecture.rooms[0].polygon = [point(0, 0), point(1, 1), point(2, 2)]; }],
  ['unknown equipment symbol', s => { s.levels[0].devices[0].symbol_code = 'FAKE'; }],
  ['lot/symbol mismatch', s => { s.levels[0].devices[0].lot = 'SSI'; }],
]) test(`project validator rejects ${name}`, () => { const scene = demoScene(); mutate(scene); assert.throws(() => parseScene(scene)); });

test('schedule CSV treats hostile spreadsheet cells as literal text', () => {
  const scene = demoScene(); scene.levels[0].level_id = ' =HYPERLINK("https://invalid")';
  const csv = scheduleCsv(scene); assert.ok(csv.includes('"\' =HYPERLINK(""https://invalid"")"'));
  assert.ok(csv.startsWith('\ufeff')); assert.ok(csv.includes('Longueur estimée (m)'));
});

const python = process.env.CFA_TEST_PYTHON || fileURLToPath(new URL('../backend/.venv/bin/python', import.meta.url));
test('browser DXF opens with zero ezdxf audit errors or repairs and preserves XYZ/Unicode', { skip: !existsSync(python) && !process.env.CFA_TEST_PYTHON }, () => {
  const scene = routeScene(demoScene(), 0), level = scene.levels[0]; level.devices[0].id = 'Prise-électricité';
  const result = spawnSync(python, ['-c', `
import io,json,sys,ezdxf
text=sys.stdin.read()
doc=ezdxf.read(io.StringIO(text)); audit=doc.audit(); model=doc.modelspace()
assert not audit.errors, [(e.code,e.message) for e in audit.errors]
assert not audit.fixes, [(e.code,e.message) for e in audit.fixes]
assert doc.header['$INSUNITS']==6
assert doc.layers.get('00_ARCHI_FOND').is_locked()
assert any(e.dxf.text=='Prise-électricité' for e in model.query('TEXT'))
assert any(e.dxf.layer=='CFA_CABLES' and abs(e.dxf.start.z-e.dxf.end.z)>.1 for e in model.query('LINE'))
assert any(e.dxf.layer=='CFA_CHEMIN_CABLE' for e in model.query('LWPOLYLINE'))
print(json.dumps({'entities':len(model),'audit_errors':0,'audit_fixes':0}))
`], { input: reviewDxf(level), encoding: 'utf8', cwd: root });
  assert.equal(result.status, 0, result.stderr || result.stdout); assert.ok(JSON.parse(result.stdout).entities > 100);
});
