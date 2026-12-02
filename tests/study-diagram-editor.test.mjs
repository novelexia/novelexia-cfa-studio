import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';

const { outputFiles } = await build({
  stdin: { contents: "export * from './lib/studies/figures';export * from './lib/studies/sample';export * from './lib/studies/document';export * from './lib/studies/package';", resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const study = lib.sampleStudy(lib.sampleProject());
const connection = (from, to, cable = 'Cat. 6A') => ({ ...lib.blankWire(), from, fromCode: 'INTERFACE', to, toCode: 'INTERFACE', cable });
const key = label => lib.diagramNodeKey(label, 'INTERFACE');

test('a manually arranged diagram survives serialization and exported SVG retains its actual placement', async () => {
  const diagram = { title: 'Réseau <étage>', wires: [connection('Baie | 1', 'Bureau <A>')], layout: { [key('Baie | 1')]: { x: 41.5, y: 33 }, [key('Bureau <A>')]: { x: 640, y: 270 } } };
  const body = lib.diagramText(diagram);
  assert.match(body, /\n@layout /);
  assert.deepEqual(lib.readDiagram(body), diagram);
  const svg = lib.wireSheets(study, diagram)[0];
  assert.match(svg, /<rect x="41\.5" y="33"/);
  assert.match(svg, /<rect x="640" y="270"/);
  assert.match(svg, /Bureau &lt;A&gt;/);
  const archive = await lib.dossierArchive(lib.authored(study, lib.fence('cfa-schema', body)), new Blob(['PDF']), 1);
  const zip = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  assert.match(strFromU8(zip['figures/schema-1-1.svg']), /<rect x="640" y="270"/);
  const restored = await lib.importDocument(study, new File([archive], 'schema.zip'));
  const token = lib.tokensOf(lib.documentSource(restored)).find(token => token.type === 'code' && token.lang === 'cfa-schema');
  assert.deepEqual(lib.readDiagram(token.text), diagram);
});

test('renaming one shared equipment preserves every connection and its manual position', () => {
  const diagram = { title: 'Distribution', wires: [connection('Source', 'Interface'), connection('Interface', 'Zone 1'), connection('Interface', 'Zone 2')], layout: { [key('Source')]: { x: 20, y: 20 }, [key('Interface')]: { x: 330, y: 70 }, [key('Zone 1')]: { x: 600, y: 20 }, [key('Zone 2')]: { x: 600, y: 220 } } };
  const renamed = lib.renameDiagramNode(diagram, key('Interface'), 'Commutateur étage', 'NETWORK_SWITCH');
  const replacement = lib.diagramNodeKey('Commutateur étage', 'NETWORK_SWITCH');
  assert.equal(renamed.wires[0].to, 'Commutateur étage');
  assert.equal(renamed.wires[1].fromCode, 'NETWORK_SWITCH');
  assert.equal(renamed.wires[2].from, 'Commutateur étage');
  assert.deepEqual(renamed.layout[replacement], { x: 330, y: 70 });
  assert.equal(renamed.layout[key('Interface')], undefined);
  assert.equal(diagram.wires[0].to, 'Interface');
  assert.deepEqual(lib.readDiagram(lib.diagramText(renamed)), renamed);
  assert.throws(() => lib.renameDiagramNode(diagram, key('Interface'), 'Source', 'INTERFACE'), /déjà/);
});

test('removing equipment or a connection removes stale layout entries without changing the original', () => {
  const diagram = { title: 'Distribution', wires: [connection('Source', 'Zone 1'), connection('Source', 'Zone 2')], layout: { [key('Source')]: { x: 20, y: 20 }, [key('Zone 1')]: { x: 500, y: 20 }, [key('Zone 2')]: { x: 500, y: 220 } } };
  const deleted = lib.removeDiagramNode(diagram, key('Zone 1'));
  assert.equal(deleted.wires.length, 1);
  assert.deepEqual(Object.keys(deleted.layout), [key('Source'), key('Zone 2')]);
  assert.equal(diagram.wires.length, 2);
  const disconnected = lib.withDiagramWires(diagram, [diagram.wires[0]]);
  assert.equal(disconnected.layout[key('Zone 2')], undefined);
  assert.deepEqual(lib.readDiagram(lib.diagramText(disconnected)), disconnected);
});

test('moving an equipment updates connector anchors and bounds in the same graph used by exports', () => {
  const diagram = { title: 'Implantation du schéma', wires: [connection('Source', 'Destination')], layout: { [key('Source')]: { x: 25, y: 35 }, [key('Destination')]: { x: 750, y: 350 } } };
  const graph = lib.diagramGraph(diagram), from = graph.nodes.find(node => node.label === 'Source'), to = graph.nodes.find(node => node.label === 'Destination');
  assert.equal(graph.edges[0].points[0].x, from.x + from.width);
  assert.equal(graph.edges[0].points.at(-1).x, to.x);
  assert.ok(graph.width >= to.x + to.width);
  assert.ok(graph.height >= to.y + to.height + graph.header);
  const parallel = lib.diagramGraph({ ...diagram, wires: [...diagram.wires, connection('Source', 'Destination', 'Fibre optique')] });
  assert.notEqual(parallel.edges[0].label.y, parallel.edges[1].label.y);
});

test('legacy schemas remain unchanged and malformed positioning is rejected before rendering', () => {
  const diagram = { title: 'Ancien schéma', wires: [connection('A', 'B')] };
  assert.deepEqual(lib.readDiagram(lib.diagramText(diagram)), diagram);
  assert.doesNotMatch(lib.diagramText(diagram), /@layout/);
  assert.match(lib.wireSheets(study, diagram)[0], /width="740"/);
  const row = lib.diagramText(diagram).split('\n').slice(1).join('\n');
  const body = layout => 'Ancien schéma\n@layout ' + JSON.stringify(layout) + '\n' + row;
  for (const invalid of [null, [], { [key('A')]: { x: -1, y: 4 } }, { [key('A')]: { x: 10001, y: 4 } }, { [key('A')]: { x: '12', y: 4 } }, { [key('Inconnu')]: { x: 0, y: 0 } }])
    assert.throws(() => lib.readDiagram(body(invalid)));
  assert.throws(() => lib.readDiagram('Ancien schéma\n@layout {"bad":}\n' + row), /peuvent pas être lus/);
  assert.throws(() => lib.readDiagram('Ancien schéma\n@layout {}'), /au moins un équipement/);
});

test('isolated equipment remains editable and exportable without inventing a connection', () => {
  const diagram = { title: 'Équipement à raccorder', wires: [], nodes: [{ label: 'Baie annexe', code: 'RACK' }], layout: { [lib.diagramNodeKey('Baie annexe', 'RACK')]: { x: 90, y: 55 } } };
  assert.deepEqual(lib.readDiagram(lib.diagramText(diagram)), diagram);
  const graph = lib.diagramGraph(diagram);
  assert.equal(graph.nodes.length, 1);
  assert.equal(graph.edges.length, 0);
  const svg = lib.wireSheets(study, diagram)[0];
  assert.match(svg, /Baie annexe/);
  assert.match(svg, /<rect x="90" y="55"/);
  assert.doesNotMatch(svg, /<polyline/);
});

test('deleting a connection in a visual document keeps both equipment nodes and their arrangement', () => {
  const original = { title: 'Distribution', wires: [connection('Source', 'Destination')], layout: { [key('Source')]: { x: 30, y: 20 }, [key('Destination')]: { x: 400, y: 20 } } };
  const editable = lib.materializeDiagramNodes(original);
  const disconnected = lib.withDiagramWires(editable, []);
  assert.equal(disconnected.nodes.length, 2);
  assert.equal(disconnected.wires.length, 0);
  assert.deepEqual(disconnected.layout, original.layout);
  assert.deepEqual(lib.readDiagram(lib.diagramText(disconnected)), disconnected);
  const deleted = lib.removeDiagramNode(disconnected, key('Destination'));
  assert.equal(deleted.nodes.length, 1);
  assert.equal(deleted.layout[key('Destination')], undefined);
  assert.equal(deleted.nodes[0].label, 'Source');
  assert.equal(original.nodes, undefined);
});

test('equipment metadata rejects invalid codes and unbounded inventories before creating SVG', () => {
  for (const nodes of [{}, [{ label: '', code: 'RACK' }], [{ label: 'Baie', code: '<script>' }], [{ label: 'a'.repeat(181), code: 'RACK' }], Array.from({ length: 801 }, (_, i) => ({ label: String(i), code: 'RACK' }))])
    assert.throws(() => lib.readDiagram('Schéma\n@nodes ' + JSON.stringify(nodes)));
  assert.throws(() => lib.readDiagram('Schéma\n@nodes []\n@nodes []'), /plusieurs fois/);
});
