import dagre from '@dagrejs/dagre';
import art from './equipment-art.json';
import { CATALOG, LOTS, area, center, type Lot, type Point3 } from '../scene';
import { roomDimensions } from '../architecture';
import { decimal, lotTitle, type Sheet, type Study } from './model';
import { registers, relevant } from './registers';

const drawings: Record<string, string> = art;
const extra: Record<string, string> = {
  NETWORK_SWITCH: 'Commutateur réseau',
  AMPLIFIER: 'Amplificateur',
  PLAYER: 'Lecteur audio',
  FIRE_PANEL: 'Centrale incendie',
  INTERFACE: 'Interface',
};
export const baseEquipment: Record<string, string> = Object.fromEntries(
  Object.keys(drawings).map((code) => [code, CATALOG[code]?.label ?? extra[code]]),
);
export const validCode = (value: string) => /^[A-Z][A-Z0-9_-]{0,47}$/.test(value);
export const validPng = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length < 1500000 &&
  /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(value);
export const xml = (v: string | number) =>
  String(v).replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[ch]!,
  );
export const svgURL = (svg: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
export const equipmentNames = (s: Study) => ({
  ...baseEquipment,
  ...Object.fromEntries(Object.entries(s.illustrations ?? {}).map(([k, v]) => [k, v.label])),
});
function artFor(s: Study, code: string) {
  const uploaded = s.illustrations?.[code]?.png;
  if (validPng(uploaded))
    return (
      '<image href="' +
      uploaded +
      '" x="0" y="0" width="64" height="48" preserveAspectRatio="xMidYMid meet"/>'
    );
  return drawings[code] ?? drawings.INTERFACE;
}
export function equipmentSVG(s: Study, code: string) {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="192" viewBox="0 0 64 48"><title>' +
    xml(equipmentNames(s)[code] ?? code) +
    '</title>' +
    artFor(s, code) +
    '</svg>'
  );
}
export type Wire = {
  level: string;
  from: string;
  fromCode: string;
  to: string;
  toCode: string;
  cable: string;
  status: string;
};
export type DiagramPosition = { x: number; y: number };
export type DiagramEquipment = { code: string; label: string };
export type Diagram = { title: string; wires: Wire[]; nodes?: DiagramEquipment[]; layout?: Record<string, DiagramPosition> };
export const diagramNodeKey = (label: string, code: string) => JSON.stringify([code, label.trim()]);
const diagramKeys = (wires: Wire[], nodes: DiagramEquipment[] = []) => new Set([...nodes.map(node => diagramNodeKey(node.label, node.code)), ...wires.flatMap(w => [diagramNodeKey(w.from, w.fromCode), diagramNodeKey(w.to, w.toCode)])]);
function readNodes(value: unknown): DiagramEquipment[] {
  if (!Array.isArray(value) || value.length > 800) throw Error('La liste des équipements du schéma est invalide.');
  const found = new Set<string>();
  return value.map(node => {
    if (!node || typeof node !== 'object' || Array.isArray(node) || typeof node.label !== 'string' || !node.label.trim() || node.label.length > 180 || typeof node.code !== 'string' || !validCode(node.code))
      throw Error('Chaque équipement doit avoir un libellé et un code valides.');
    return { label: node.label.trim(), code: node.code };
  }).filter(node => { const key = diagramNodeKey(node.label, node.code); if (found.has(key)) return false; found.add(key); return true; });
}
function readLayout(value: unknown, wires: Wire[], nodes?: DiagramEquipment[]): Record<string, DiagramPosition> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 800)
    throw Error('La disposition du schéma est invalide.');
  const keys = diagramKeys(wires, nodes);
  const entries = Object.entries(value).map(([key, position]) => {
    if (!keys.has(key) || !position || typeof position !== 'object' || Array.isArray(position))
      throw Error('La disposition référence un équipement absent du schéma.');
    const { x, y } = position as DiagramPosition;
    if (![x, y].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 10000))
      throw Error('Les positions du schéma doivent être comprises entre 0 et 10 000.');
    return [key, { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }] as const;
  });
  return Object.fromEntries(entries);
}
export const blankWire = (): Wire => ({
  level: '',
  from: '',
  fromCode: 'INTERFACE',
  to: '',
  toCode: 'INTERFACE',
  cable: '',
  status: 'Proposée',
});
const fields = ['level', 'from', 'fromCode', 'to', 'toCode', 'cable', 'status'] as const;
export function diagramText(d: Diagram) {
  const clean = (v: string) =>
    v
      .replace(/[\r\n]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\|/g, '\\|');
  const nodes = d.nodes && readNodes(d.nodes);
  const layout = d.layout && readLayout(d.layout, d.wires, nodes);
  return [d.title.trim(), ...(nodes?.length ? ['@nodes ' + JSON.stringify(nodes)] : []), ...(layout && Object.keys(layout).length ? ['@layout ' + JSON.stringify(layout)] : []), ...d.wires.map((row) => fields.map((k) => clean(row[k])).join(' | '))].join('\n');
}
export function readDiagram(body: string): Diagram {
  const [title, ...lines] = body.trim().split(/\r?\n/);
  let placement: unknown, equipment: unknown;
  const directives = new Set<string>();
  while (lines[0]?.startsWith('@layout ') || lines[0]?.startsWith('@nodes ')) {
    const line = lines.shift()!, kind = line.slice(0, line.indexOf(' '));
    if (directives.has(kind)) throw Error('Une directive du schéma apparaît plusieurs fois.');
    directives.add(kind);
    try { if (kind === '@layout') placement = JSON.parse(line.slice(8)); else equipment = JSON.parse(line.slice(7)); }
    catch { throw Error('La disposition ou les équipements du schéma ne peuvent pas être lus.'); }
  }
  if (!title) throw Error('Donnez un titre au schéma.');
  const wires = lines
    .filter((l) => l.trim())
    .map((line, i) => {
      const pieces = line.match(/(?:\\.|[^|\\])+|\|/g) ?? [];
      const cells = [''];
      for (const p of pieces) {
        if (p === '|') cells.push('');
        else cells[cells.length - 1] += p.replace(/\\([|\\])/g, '$1');
      }
      const [level, from, fromCode, to, toCode, cable, status] = cells.map((v) => v.trim());
      if (cells.length !== 7 || !from || !to || !validCode(fromCode) || !validCode(toCode))
        throw Error(
          'Liaison ' +
            (i + 1) +
            ' · renseignez les sept colonnes, les deux extrémités et leurs codes équipement.',
        );
      return { level, from, fromCode, to, toCode, cable, status };
    });
  const nodes = equipment === undefined ? undefined : readNodes(equipment);
  if (!wires.length && !nodes?.length) throw Error('Ajoutez au moins un équipement ou une liaison au schéma.');
  return { title, wires, ...(nodes ? { nodes } : {}), ...(placement !== undefined ? { layout: readLayout(placement, wires, nodes) } : {}) };
}
export function wiringFor(s: Study, lot: Lot): Diagram {
  const names = equipmentNames(s);
  const wires: Wire[] = [];
  for (const floor of s.facts.sheets) {
    const devices = new Map(floor.devices.filter((d) => d.id).map((d) => [d.id, d]));
    const groups = new Map<string, { wire: Wire; qty: number; length: number; measured: boolean }>();
    for (const d of floor.devices.filter((d) => d.lot === lot && d.code && (d.cable || d.target))) {
      const end = devices.get(d.target);
      const fromCode = end?.code ?? 'INTERFACE';
      const from = end
        ? (names[fromCode] ?? fromCode) + ' · ' + end.id
        : d.target
          ? 'Interface hors périmètre'
          : 'Destination à définir';
      const to = names[d.code!] ?? d.code!;
      const status = !d.target
        ? 'À raccorder'
        : d.routeStatus === 'manual' || d.routeStatus === 'manual_review_penetration'
          ? 'Tracé manuel'
          : 'Tracé estimé';
      const wire = {
        level: floor.id,
        from,
        fromCode,
        to,
        toCode: d.code!,
        cable: d.cable || 'À préciser',
        status,
      };
      const key = JSON.stringify([from, d.target, d.code, wire.cable, status]);
      const group = groups.get(key) ?? { wire, qty: 0, length: 0, measured: true };
      group.qty++;
      if (floor.calibrated && typeof d.length === 'number') group.length += d.length;
      else group.measured = false;
      groups.set(key, group);
    }
    for (const g of groups.values())
      wires.push({
        ...g.wire,
        to: (g.qty > 1 ? g.qty + ' × ' : '') + g.wire.to,
        cable:
          g.wire.cable + (g.measured ? ' · ' + decimal(g.length) + ' m' + (g.qty > 1 ? ' cumulés' : '') : ''),
      });
  }
  if (!wires.length) {
    const rows = s.facts.chapters.find((c) => c.id === 'synoptic')?.tables[0]?.rows ?? [];
    for (const [level, tag, target, qty] of rows.filter((row) => row[1] === LOTS[lot].short))
      wires.push({
        level,
        from: target,
        fromCode: 'INTERFACE',
        to: qty + ' liaison(s) · ' + tag,
        toCode: 'INTERFACE',
        cable: 'Type à préciser',
        status: 'Tracé estimé',
      });
  }
  return { title: 'Cheminements de câbles · ' + lotTitle(lot), wires };
}
export function functionalDiagrams(s: Study): Diagram[] {
  const rows = relevant(s, registers.find((r) => r.key === 'links')!);
  const codes = new Map(
    Object.entries(equipmentNames(s)).map(([code, label]) => [label.toLocaleLowerCase('fr'), code]),
  );
  const groups = new Map<string, Diagram>();
  for (const [lot, from, to, cable, status] of rows) {
    if (!from || !to) continue;
    const group = groups.get(lot) ?? {
      title: 'Synoptique fonctionnel · ' + (LOTS[lot as Lot] ? lotTitle(lot as Lot) : 'Interfaces communes'),
      wires: [],
    };
    group.wires.push({
      level: LOTS[lot as Lot]?.short ?? 'Commun',
      from,
      to,
      fromCode: codes.get(from.toLocaleLowerCase('fr')) ?? 'INTERFACE',
      toCode: codes.get(to.toLocaleLowerCase('fr')) ?? 'INTERFACE',
      cable,
      status,
    });
    groups.set(lot, group);
  }
  return [...groups.values()];
}
const text = (x: number, y: number, v: string, size = 13, color = '#213b51', weight = 500) =>
  '<text x="' +
  x +
  '" y="' +
  y +
  '" font-family="Arial, sans-serif" font-size="' +
  size +
  '" font-weight="' +
  weight +
  '" fill="' +
  color +
  '">' +
  xml(v) +
  '</text>';
function lines(v: string, chars: number): string[] {
  const words = v.match(new RegExp('[^\\s]{1,' + chars + '}', 'gu')) ?? [];
  const out: string[] = [];
  for (const w of words) {
    const i = out.length - 1;
    if (i >= 0 && out[i].length + w.length + 1 <= chars) out[i] += ' ' + w;
    else out.push(w);
  }
  return out.length ? out : [''];
}
export const diagramLabelLines = (value: string, max = 24) => lines(value, max);
const lineFamily = (s: string) => {
  if (/cat\s*\d|ethernet|rj45|cuivre/i.test(s)) return '#227c99';
  if (/ssi|alarme|incendie/i.test(s)) return '#b85240';
  if (/audio|hp|enceinte|mm²/i.test(s)) return '#956321';
  if (/fibre|optic/i.test(s)) return '#765b9e';
  return '#4f7369';
};
export const diagramCableColor = lineFamily;
function svg(w: number, h: number, title: string, body: string, view?: string) {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    w +
    '" height="' +
    h +
    '" viewBox="' +
    (view ?? '0 0 ' + w + ' ' + h) +
    '"><title>' +
    xml(title) +
    '</title>' +
    body +
    '</svg>'
  );
}
const nodeKey = diagramNodeKey;
const provisional = (w: Wire) => /estim|propos|définir|raccorder|confirmer/i.test(w.status);

/** Editing a connection must not leave placement entries for removed equipment. */
export function withDiagramWires(diagram: Diagram, wires: Wire[]): Diagram {
  if (!diagram.layout) return { ...diagram, wires };
  const keys = diagramKeys(wires, diagram.nodes);
  const layout = Object.fromEntries(Object.entries(diagram.layout).filter(([key]) => keys.has(key)));
  return { ...diagram, wires, layout };
}

/** Freeze the visible equipment inventory when entering the visual editing surface. */
export function materializeDiagramNodes(diagram: Diagram): Diagram {
  const nodes = new Map((diagram.nodes ?? []).map(node => [nodeKey(node.label, node.code), node]));
  for (const wire of diagram.wires) {
    nodes.set(nodeKey(wire.from, wire.fromCode), { label: wire.from.trim(), code: wire.fromCode });
    nodes.set(nodeKey(wire.to, wire.toCode), { label: wire.to.trim(), code: wire.toCode });
  }
  return { ...diagram, nodes: [...nodes.values()] };
}

export function renameDiagramNode(diagram: Diagram, key: string, label: string, code: string): Diagram {
  const nextLabel = label.trim();
  if (!nextLabel || !validCode(code)) throw Error('Indiquez un libellé et une illustration valides.');
  const keys = diagramKeys(diagram.wires, diagram.nodes), nextKey = nodeKey(nextLabel, code);
  if (!keys.has(key)) throw Error('Cet équipement ne fait plus partie du schéma.');
  if (nextKey !== key && keys.has(nextKey)) throw Error('Un équipement porte déjà ce libellé et cette illustration.');
  const wires = diagram.wires.map(wire => ({
    ...wire,
    ...(nodeKey(wire.from, wire.fromCode) === key ? { from: nextLabel, fromCode: code } : {}),
    ...(nodeKey(wire.to, wire.toCode) === key ? { to: nextLabel, toCode: code } : {}),
  }));
  const layout = diagram.layout && { ...diagram.layout };
  if (layout && nextKey !== key && Object.hasOwn(layout, key)) {
    layout[nextKey] = layout[key];
    delete layout[key];
  }
  const nodes = diagram.nodes?.map(node => nodeKey(node.label, node.code) === key ? { label: nextLabel, code } : node);
  return { ...diagram, wires, ...(nodes ? { nodes } : {}), ...(layout ? { layout } : {}) };
}

export function removeDiagramNode(diagram: Diagram, key: string): Diagram {
  const nodes = diagram.nodes?.filter(node => nodeKey(node.label, node.code) !== key);
  return withDiagramWires({ ...diagram, ...(nodes ? { nodes } : {}) }, diagram.wires.filter(w => nodeKey(w.from, w.fromCode) !== key && nodeKey(w.to, w.toCode) !== key));
}

export type DiagramGraphNode = { key: string; label: string; code: string; x: number; y: number; width: number; height: number };
export type DiagramGraphEdge = { index: number; wire: Wire; points: DiagramPosition[]; label: DiagramPosition & { width: number; height: number; detail: string[]; state: string[] } };
export type DiagramGraph = { width: number; height: number; header: number; nodes: DiagramGraphNode[]; edges: DiagramGraphEdge[] };

/** A common geometry for the visual editor and all SVG/PDF/ZIP exports. */
export function diagramGraph(diagram: Diagram): DiagramGraph {
  const graph = new dagre.graphlib.Graph({ multigraph: true });
  graph.setGraph({ rankdir: 'LR', ranksep: 190, nodesep: 76, edgesep: 25, marginx: 28, marginy: 30 });
  const metadata = new Map<string, { label: string; code: string; width: number; height: number }>();
  function node(label: string, code: string) {
    const key = nodeKey(label, code);
    if (!metadata.has(key)) {
      const value = { label: label.trim(), code, width: 184, height: 66 + lines(label.trim(), 24).length * 15 };
      metadata.set(key, value);
      graph.setNode(key, value);
    }
    return key;
  }
  diagram.nodes?.forEach(equipment => node(equipment.label, equipment.code));
  diagram.wires.forEach((wire, index) => graph.setEdge(node(wire.from, wire.fromCode), node(wire.to, wire.toCode), {}, String(index)));
  if (metadata.size) dagre.layout(graph);
  const layout = diagram.layout ? readLayout(diagram.layout, diagram.wires, diagram.nodes) : {};
  const nodes = [...metadata].map(([key, data]) => {
    const auto = graph.node(key);
    return { key, ...data, x: layout[key]?.x ?? Math.max(0, auto.x - data.width / 2), y: layout[key]?.y ?? Math.max(0, auto.y - data.height / 2) };
  });
  const lookup = new Map(nodes.map(node => [node.key, node]));
  const parallelGroups = new Map<string, number[]>();
  diagram.wires.forEach((wire, index) => {
    const key = JSON.stringify([nodeKey(wire.from, wire.fromCode), nodeKey(wire.to, wire.toCode)]);
    const group = parallelGroups.get(key) ?? [];
    group.push(index); parallelGroups.set(key, group);
  });
  const edges = diagram.wires.map((wire, index) => {
    const from = lookup.get(nodeKey(wire.from, wire.fromCode))!, to = lookup.get(nodeKey(wire.to, wire.toCode))!;
    const a = { x: from.x + from.width / 2, y: from.y + from.height / 2 }, b = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
    const detail = lines(wire.cable || 'Liaison à préciser', 24), state = lines([wire.level, wire.status].filter(Boolean).join(' · '), 25);
    const box = { width: 156, height: Math.max(38, 12 + 14 * (detail.length + state.length)) };
    const parallel = parallelGroups.get(JSON.stringify([from.key, to.key]))!;
    const offset = (parallel.indexOf(index) - (parallel.length - 1) / 2) * (box.height + 16);
    let points: DiagramPosition[], middle: DiagramPosition;
    if (from.key === to.key) {
      points = [{ x: from.x + from.width, y: a.y - 16 }, { x: from.x + from.width + 95, y: a.y - 16 }, { x: from.x + from.width + 95, y: a.y + 38 }, { x: from.x + from.width, y: a.y + 38 }];
      middle = { x: from.x + from.width + 98, y: a.y + 11 };
    } else if (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)) {
      const direction = b.x >= a.x ? 1 : -1;
      const start = { x: a.x + direction * from.width / 2, y: a.y }, end = { x: b.x - direction * to.width / 2, y: b.y };
      const x = (start.x + end.x) / 2;
      middle = { x, y: Math.max(box.height / 2 + 3, (start.y + end.y) / 2 + offset) };
      points = parallel.length > 1 ? [start, { x: x - 12, y: start.y }, { x: x - 12, y: middle.y }, { x: x + 12, y: middle.y }, { x: x + 12, y: end.y }, end] : [start, { x, y: start.y }, { x, y: end.y }, end];
    } else {
      const direction = b.y >= a.y ? 1 : -1;
      const start = { x: a.x, y: a.y + direction * from.height / 2 }, end = { x: b.x, y: b.y - direction * to.height / 2 };
      const y = (start.y + end.y) / 2;
      middle = { x: Math.max(box.width / 2 + 3, (start.x + end.x) / 2 + offset), y };
      points = parallel.length > 1 ? [start, { x: start.x, y: y - 12 }, { x: middle.x, y: y - 12 }, { x: middle.x, y: y + 12 }, { x: end.x, y: y + 12 }, end] : [start, { x: start.x, y }, { x: end.x, y }, end];
    }
    return { index, wire, points, label: { ...box, x: Math.max(3, middle.x - box.width / 2), y: Math.max(3, middle.y - box.height / 2), detail, state } };
  });
  const header = 62 + Math.max(0, lines(diagram.title || 'Schéma', 60).length - 1) * 22;
  const width = Math.max(740, ...nodes.map(node => node.x + node.width + 28), ...edges.map(edge => edge.label.x + edge.label.width + 28));
  const bodyHeight = Math.max(280, ...nodes.map(node => node.y + node.height + 28), ...edges.map(edge => edge.label.y + edge.label.height + 28));
  return { width, height: bodyHeight + header, header, nodes, edges };
}

function positionedDiagramSheet(study: Study, diagram: Diagram): string {
  const geometry = diagramGraph(diagram);
  const out = [
    '<rect width="100%" height="100%" fill="#f7fafb"/>',
    '<rect width="100%" height="' + geometry.header + '" fill="#142e46"/>',
    ...lines(diagram.title, 60).map((title, i) => text(20, 34 + i * 22, title, 18, 'white', 700)),
    '<g transform="translate(0 ' + geometry.header + ')">',
  ];
  for (const edge of geometry.edges) {
    const color = lineFamily(edge.wire.cable);
    out.push('<polyline points="' + edge.points.map(point => point.x + ',' + point.y).join(' ') + '" fill="none" stroke="' + color + '" stroke-width="2.4" ' + (provisional(edge.wire) ? 'stroke-dasharray="6 4"' : '') + '/>');
  }
  for (const edge of geometry.edges) {
    const { x, y, width, height, detail, state } = edge.label, color = lineFamily(edge.wire.cable);
    out.push('<rect x="' + x + '" y="' + y + '" width="' + width + '" height="' + height + '" rx="5" fill="#f7fafb" stroke="#d4e0e6"/>',
      ...detail.map((line, i) => text(x + 7, y + 15 + i * 14, line, 11, color, 700)),
      ...state.map((line, i) => text(x + 7, y + 15 + (i + detail.length) * 14, line, 10.5, '#50687a')));
  }
  for (const node of geometry.nodes) {
    out.push('<rect x="' + node.x + '" y="' + node.y + '" width="' + node.width + '" height="' + node.height + '" rx="8" fill="white" stroke="#a9bfcb"/>',
      '<g transform="translate(' + (node.x + node.width / 2 - 27) + ' ' + (node.y + 7) + ') scale(.85)">' + artFor(study, node.code) + '</g>',
      ...lines(node.label, 24).map((line, i) => '<text x="' + (node.x + node.width / 2) + '" y="' + (node.y + 61 + i * 15) + '" text-anchor="middle" font-family="Arial,sans-serif" font-size="12.5" font-weight="700" fill="#213c53">' + xml(line) + '</text>'));
  }
  return svg(geometry.width, geometry.height, diagram.title, out.join('') + '</g>');
}

function connectedSheet(s: Study, d: Diagram, wires: Wire[], number: number, total: number) {
  const graph = new dagre.graphlib.Graph({ multigraph: true });
  graph.setGraph({
    rankdir: wires.length > 3 ? 'TB' : 'LR',
    ranksep: 26,
    nodesep: 28,
    edgesep: 12,
    marginx: 14,
    marginy: 18,
  });
  function device(label: string, code: string) {
    const id = nodeKey(label, code);
    if (!graph.hasNode(id)) {
      const title = lines(label, 19);
      graph.setNode(id, { width: 146, height: 54 + title.length * 15, code, title });
    }
    return id;
  }
  wires.forEach((w, i) => {
    const detail = lines(w.cable || 'Liaison à préciser', 24);
    const state = lines([w.level, w.status].filter(Boolean).join(' · '), 25);
    graph.setEdge(
      device(w.from, w.fromCode),
      device(w.to, w.toCode),
      {
        width: 143,
        height: 7 + 14 * (detail.length + state.length),
        labelpos: 'c',
        detail,
        state,
        w,
      },
      String(i),
    );
  });
  dagre.layout(graph);
  const W = Math.max(740, graph.graph().width + 12),
    titles = lines(d.title, 60),
    header = 48 + 22 * (titles.length - 1);
  const H = Math.ceil(graph.graph().height + header + 20);
  const gx = (W - graph.graph().width) / 2,
    gy = header + 6;
  const content = [
    '<rect width="100%" height="100%" fill="#f7fafb"/>',
    '<rect width="100%" height="' + header + '" fill="#142e46"/>',
    ...titles.map((v, i) => text(18, 31 + 22 * i, v, 18, 'white', 700)),
    text(W - 63, 29, number + ' / ' + total, 12, '#d3e3eb'),
    '<g transform="translate(' + gx + ' ' + gy + ')">',
  ];
  for (const id of graph.edges()) {
    const e = graph.edge(id),
      color = lineFamily(e.w.cable);
    content.push(
      '<polyline points="' +
        e.points.map((p: { x: number; y: number }) => p.x + ',' + p.y).join(' ') +
        '" fill="none" stroke="' +
        color +
        '" stroke-width="2" ' +
        (provisional(e.w) ? 'stroke-dasharray="6 4"' : '') +
        '/>',
    );
  }
  for (const id of graph.edges()) {
    const e = graph.edge(id),
      color = lineFamily(e.w.cable),
      x = e.x - e.width / 2,
      y = e.y - e.height / 2;
    content.push(
      '<rect x="' +
        x +
        '" y="' +
        y +
        '" width="' +
        e.width +
        '" height="' +
        e.height +
        '" rx="4" fill="#f7fafb" stroke="#d4e0e6"/>',
      ...e.detail.map((v: string, i: number) => text(x + 5, y + 13 + 14 * i, v, 10.8, color, 700)),
      ...e.state.map((v: string, i: number) =>
        text(x + 5, y + 13 + 14 * (i + e.detail.length), v, 10.2, '#50687a'),
      ),
    );
  }
  for (const id of graph.nodes()) {
    const n = graph.node(id),
      x = n.x - n.width / 2,
      y = n.y - n.height / 2;
    content.push(
      '<rect x="' +
        x +
        '" y="' +
        y +
        '" width="' +
        n.width +
        '" height="' +
        n.height +
        '" rx="7" fill="white" stroke="#a9bfcb"/>',
      '<g transform="translate(' + (n.x - 27) + ' ' + (y + 2) + ') scale(.85)">' + artFor(s, n.code) + '</g>',
      ...n.title.map(
        (v: string, i: number) =>
          '<text x="' +
          n.x +
          '" y="' +
          (y + 49 + 15 * i) +
          '" text-anchor="middle" font-family="Arial,sans-serif" font-size="12.5" font-weight="700" fill="#213c53">' +
          xml(v) +
          '</text>',
      ),
    );
  }
  return svg(W, H, d.title, content.join('') + '</g>');
}

export function wireSheets(s: Study, diagram: Diagram): string[] {
  if (diagram.nodes?.length || (diagram.layout && Object.keys(diagram.layout).length)) return [positionedDiagramSheet(s, diagram)];
  const origins = new Set(diagram.wires.map((w) => nodeKey(w.from, w.fromCode)));
  // Keep intermediate equipment as one shared node when a path continues across it.
  if (diagram.wires.some((w) => origins.has(nodeKey(w.to, w.toCode)))) {
    const count = Math.ceil(diagram.wires.length / 6);
    return Array.from({ length: count }, (_, i) =>
      connectedSheet(s, diagram, diagram.wires.slice(i * 6, i * 6 + 6), i + 1, count),
    );
  }
  const pages: { level: string; from: string; fromCode: string; wires: Wire[] }[] = [];
  const grouped = new Map<string, Wire[]>();
  for (const w of diagram.wires) {
    const key = JSON.stringify([w.level, w.from, w.fromCode]);
    const group = grouped.get(key) ?? [];
    group.push(w);
    grouped.set(key, group);
  }
  for (const group of grouped.values())
    for (let i = 0; i < group.length; i += 5) pages.push({ ...group[0], wires: group.slice(i, i + 5) });
  return pages.map(({ level, from, fromCode, wires }, p) => {
    const titleLines = lines(diagram.title, 60),
      start = 77 + (titleLines.length - 1) * 22;
    let y = start;
    const rows = wires.map((w) => {
      const a = lines(w.to, 31),
        b = lines(w.cable || 'Liaison à préciser', 27),
        state = lines(w.status || 'À confirmer', 26);
      const h = Math.max(66, 19 + 15 * (b.length + state.length), 22 + 16 * a.length);
      const geom = { w, a, b, state, y, h, mid: y + h / 2 };
      y += h + 9;
      return geom;
    });
    const origin = lines(from, 21);
    const h = Math.max(y + 13, start + 73 + 17 * origin.length);
    const mid = (rows[0].mid + rows[rows.length - 1].mid) / 2;
    const cardHeight = Math.max(61, 18 + 17 * origin.length);
    const glyph = (code: string, x: number, yy: number) =>
      '<g transform="translate(' + x + ' ' + yy + ') scale(.78)">' + artFor(s, code) + '</g>';
    const out = [
      '<rect width="740" height="' + h + '" rx="9" fill="#f8fafb"/>',
      '<path fill="#122d45" d="M0 0h740v' + (start - 16) + 'H0z"/>',
      text(20, 20, level || 'Schéma fonctionnel', 11, '#ffad71', 700),
      ...titleLines.map((t, i) => text(20, 43 + 22 * i, t, 19, '#ffffff', 700)),
      text(676, 26, p + 1 + ' / ' + pages.length, 13, '#dce7ec'),
      '<path d="M232 ' +
        mid +
        'H250 M250 ' +
        rows[0].mid +
        'V' +
        rows[rows.length - 1].mid +
        '" fill="none" stroke="#8297a6" stroke-width="2"/>',
      '<rect x="15" y="' +
        (mid - cardHeight / 2) +
        '" width="217" height="' +
        cardHeight +
        '" rx="7" fill="#e8eff3" stroke="#c0cfd8"/>',
      glyph(fromCode, 22, mid - 19),
      ...origin.map((t, i) => text(77, mid - (origin.length - 1) * 8 + 5 + 16 * i, t, 13, '#1a344a', 700)),
    ];
    for (const r of rows) {
      const color = lineFamily(r.w.cable),
        yy = r.mid;
      const proposed = provisional(r.w);
      out.push(
        '<path d="M250 ' +
          yy +
          'H456" fill="none" stroke="' +
          color +
          '" stroke-width="2.4" ' +
          (proposed ? 'stroke-dasharray="6 4"' : '') +
          '/>',
        '<circle cx="250" cy="' + yy + '" r="3.3" fill="' + color + '"/>',
        '<rect x="455" y="' +
          r.y +
          '" width="270" height="' +
          r.h +
          '" rx="7" fill="#ffffff" stroke="#cbd9e1"/>',
        glyph(r.w.toCode, 464, yy - 19),
        ...r.a.map((t, i) => text(526, yy - (r.a.length - 1) * 8 + 5 + i * 16, t, 13, '#1b364a', 700)),
        ...r.b.map((t, i) => text(259, yy - 7 - (r.b.length - i - 1) * 14, t, 12, color, 650)),
        ...r.state.map((t, i) => text(259, yy + 16 + i * 14, t, 11, '#506679')),
      );
    }
    return svg(740, h, diagram.title, out.join(''));
  });
}
export type PlanNomenclature = {
  lot: Lot;
  code: string;
  label: string;
  reference?: string;
  glyph: string;
  count: number;
  ids: string[];
};
export function planNomenclature(sheet: Sheet, lots: Lot[] = Object.keys(LOTS) as Lot[]): PlanNomenclature[] {
  const groups = new Map<string, PlanNomenclature>();
  for (const d of sheet.devices.filter((d) => lots.includes(d.lot))) {
    const code = d.code || '', item = CATALOG[code];
    const key = JSON.stringify([d.lot, code, d.label ?? item?.label, d.reference ?? '']);
    const group = groups.get(key) ?? {
      lot: d.lot,
      code,
      label: d.label || item?.label || code || 'Équipement non identifié',
      reference: d.reference ?? '',
      glyph: item?.glyph ?? '?',
      count: 0,
      ids: [],
    };
    group.count++;
    if (d.id) group.ids.push(d.id);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) =>
    lots.indexOf(a.lot) - lots.indexOf(b.lot) || a.code.localeCompare(b.code, 'fr'),
  ).map((row) => ({ ...row, ids: row.ids.sort((a, b) => a.localeCompare(b, 'fr', { numeric: true })) }));
}

/** The study preview, PDF and ZIP all use this frozen Studio plan renderer. */
export function planSVG(sheet: Sheet, lots: Lot[]) {
  const devices = sheet.devices.filter((d) => lots.includes(d.lot));
  // Like the Studio export, synthesis stays uncluttered; lot views carry the repères and liaisons.
  const detail = lots.length === 1;
  const nomenclature = planNomenclature(sheet, lots);
  const pts = [
    ...sheet.walls.flat(),
    ...(sheet.paths ?? []).flatMap((p) => p.points),
    ...sheet.rooms.flatMap((r) => r.polygon),
    ...(sheet.trays ?? []).flatMap((t) => t.points),
    ...devices.flatMap((d) => [[d.x, d.y], ...(d.route ?? [])]),
    ...(sheet.scaleReference ? [sheet.scaleReference.start, sheet.scaleReference.end] : []),
  ];
  const im = sheet.image;
  if (im) pts.push([im.x, im.y], [im.x + im.width, im.y + im.height]);
  if (!pts.length) pts.push([0, 0], [16, 10]);
  const [x, y, X, Y] = pts.reduce(
    ([x, y, X, Y], p) => [Math.min(x, p[0]), Math.min(y, p[1]), Math.max(X, p[0]), Math.max(Y, p[1])],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
  const scale = Math.min(620 / Math.max(1, X - x), 330 / Math.max(1, Y - y));
  const mapHeight = Math.max(170, (Y - y) * scale + 68);
  const px = (v: number) => 58 + (620 - (X - x) * scale) / 2 + (v - x) * scale;
  const py = (v: number) => 84 + (mapHeight - 68 - (Y - y) * scale) / 2 + (v - y) * scale;
  const points = (path: Point3[]) => path.map((p) => px(p[0]) + ',' + py(p[1])).join(' ');
  const occupiedLots = lots.filter((lot, i) => lots.indexOf(lot) === i && devices.some((d) => d.lot === lot));
  const legendY = mapHeight + 82, legendRows = Math.ceil(occupiedLots.length / 5);
  const tableY = legendY + legendRows * 23 + 22;
  const height = tableY + 31 + Math.max(1, Math.ceil(nomenclature.length / 3)) * 42 + 30;
  const out = [
    '<rect width="100%" height="100%" fill="#fff"/>',
    '<rect width="740" height="48" rx="4" fill="#07152e"/>',
    text(18, 19, 'CFA STUDIO · PLAN D’IMPLANTATION', 11, '#ffffff', 700),
    text(18, 37, sheet.id + ' · ' + (lots.length === 1 ? LOTS[lots[0]].name : 'Synthèse des lots retenus'), 12, '#e4ebf4', 600),
    '<rect x="16" y="58" width="708" height="' + mapHeight + '" rx="3" fill="#f6f8fb" stroke="#e1e7ef"/>',
  ];
  const grid = .5 * scale;
  if (grid >= 5) {
    out.push(
      '<defs><pattern id="cfa-study-grid" width="' + grid + '" height="' + grid +
      '" patternUnits="userSpaceOnUse"><path d="M' + grid + ' 0H0V' + grid +
      '" fill="none" stroke="#dde4ec" stroke-width=".45"/></pattern></defs>',
      '<rect x="17" y="59" width="706" height="' + (mapHeight - 2) + '" fill="url(#cfa-study-grid)"/>',
    );
  }
  if (im && /^data:image\/(?:png|jpeg|webp);base64,/i.test(im.data))
    out.push(
      '<image href="' + xml(im.data) + '" x="' + px(im.x) + '" y="' + py(im.y) +
      '" width="' + im.width * scale + '" height="' + im.height * scale +
      '" opacity=".32" preserveAspectRatio="none"/>',
    );
  for (const room of sheet.rooms) {
    const fill = room.type === 'CORRIDOR' ? '#e8edf2' : room.type === 'TECH' ? '#e9edf5' : '#fcfdff';
    out.push('<polygon data-kind="room" points="' + points(room.polygon) + '" fill="' + fill +
      '" fill-opacity="' + (im ? '.12' : '1') + '" stroke="#dde3ec" stroke-width="1"/>');
  }
  // Older saved studies retain their original vector outlines when source detail is unavailable.
  for (const p of sheet.paths ?? []) {
    if (p.layer === 'LOCAUX' || (p.layer === 'PORTES' && sheet.doors != null) ||
      (p.layer === 'FENETRES' && sheet.windows != null) || (p.layer === 'MOBILIER' && sheet.furniture != null)) continue;
    out.push('<polyline fill="none" stroke="' + (p.layer === 'MOBILIER' ? '#79909d' : '#91a1b5') +
      '" stroke-width="1" points="' + points(p.points) + '"/>');
  }
  for (const o of sheet.furniture ?? []) {
    const w = o.width * scale, h = o.depth * scale;
    out.push('<g data-kind="furniture" transform="translate(' + px(o.position[0]) + ' ' + py(o.position[1]) +
      ') rotate(' + o.rotation_deg + ')" stroke="#79909d" fill="#e8eef2" stroke-width="1"><title>' + xml(o.label) +
      '</title><rect x="' + -w / 2 + '" y="' + -h / 2 + '" width="' + w + '" height="' + h +
      '" rx="' + Math.min(w, h) * .08 + '" fill-opacity=".68"/>');
    if (['bed', 'sofa', 'chair', 'desk', 'storage'].includes(o.kind))
      out.push('<path d="M' + -w * .45 + ' ' + -h * .22 + 'h' + w * .9 + '"/>');
    if (o.kind === 'sanitary') out.push('<ellipse rx="' + w * .34 + '" ry="' + h * .35 + '"/>');
    out.push('</g>');
  }
  for (const tray of sheet.trays ?? []) {
    out.push('<g data-kind="tray" data-id="' + xml(tray.id) + '"><polyline points="' + points(tray.points) +
      '" fill="none" stroke="#edac62" stroke-opacity=".7" stroke-width="' + Math.max(tray.width_mm / 1000 * scale, 4) +
      '" stroke-linejoin="round"/><polyline points="' + points(tray.points) +
      '" fill="none" stroke="#ad752f" stroke-width=".8" stroke-dasharray="4 4"/></g>');
  }
  for (const d of detail ? devices : []) {
    if ((d.route?.length ?? 0) < 2) continue;
    out.push('<polyline data-kind="cable" data-id="' + xml(d.id ?? '') + '" points="' + points(d.route!) +
      '" fill="none" stroke="' + LOTS[d.lot].color + '" stroke-opacity=".65" stroke-width="1"' +
      (d.manualRoute ? '' : ' stroke-dasharray="4 3"') + '><title>' + xml('Liaison ' + (d.id ?? '')) + '</title></polyline>');
  }
  for (const [i, [a, b]] of sheet.walls.entries())
    out.push(
      '<line data-kind="wall" x1="' + px(a[0]) + '" y1="' + py(a[1]) + '" x2="' + px(b[0]) +
      '" y2="' + py(b[1]) + '" stroke="#506074" stroke-width="' +
      Math.max((sheet.wallThickness?.[i] ?? 0) * scale, 2) + '" stroke-linecap="square"/>',
    );
  for (const o of sheet.windows ?? []) {
    const w = o.width * scale, h = .07 * scale;
    out.push('<g data-kind="window" transform="translate(' + px(o.position[0]) + ' ' + py(o.position[1]) +
      ') rotate(' + o.rotation_deg + ')" stroke="#456579" stroke-width="1"><title>Fenêtre</title><rect x="' +
      -w / 2 + '" y="' + -h + '" width="' + w + '" height="' + 2 * h + '" fill="white"/><path d="M' +
      -w / 2 + ' 0h' + w + ' M0 ' + -h + 'v' + 2 * h + '"/></g>');
  }
  for (const d of sheet.doors ?? []) {
    const w = d.width * scale;
    const path = d.swing_side === 'unknown' ? 'M' + -w / 2 + ' 0h' + w :
      'M' + -w / 2 + ' 0v' + -w + ' A' + w + ' ' + w + ' 0 0 1 ' + w / 2 + ' 0';
    out.push('<g data-kind="door" transform="translate(' + px(d.position[0]) + ' ' + py(d.position[1]) +
      ') rotate(' + d.rotation_deg + ')" stroke="#91a1b5" fill="none" stroke-width="1.1"><path d="' + path + '"' +
      (d.swing_side === 'right' ? ' transform="scale(1 -1)"' : '') + '/><circle r="5" fill="#fff"/></g>');
  }
  const factor = sheet.metresPerUnit ?? (sheet.calibrated ? 1 : null);
  type LabelBox = { x: number; y: number; w: number; h: number };
  const labels: LabelBox[] = [];
  for (const r of sheet.rooms.filter((r) => r.polygon.length)) {
    const [a, b] = center(r);
    labels.push({ x: px(a) - r.name.length * 3.25, y: py(b) - .38 * scale - 12, w: r.name.length * 6.5, h: 15 });
    out.push('<g text-anchor="middle" font-family="Arial, sans-serif"><text x="' + px(a) + '" y="' +
      (py(b) - .38 * scale) + '" font-size="12" font-weight="600" fill="#56677e">' + xml(r.name) + '</text>');
    if (factor != null) {
      const dimensions = roomDimensions({ ...r, id: r.id ?? '', type: r.type ?? '', ceiling_height: 0 }, factor);
      const label = (sheet.calibrated ? '' : '≈ ') + dimensions.map((n) => n.toFixed(1)).join(' × ') +
        ' m · ' + (area(r.polygon) * factor * factor).toFixed(1) + ' m²';
      labels.push({ x: px(a) - label.length * 2.7, y: py(b) + .16 * scale - 11, w: label.length * 5.4, h: 14 });
      out.push('<text x="' + px(a) + '" y="' + (py(b) + .16 * scale) + '" font-size="10.8" fill="#7b899b">' +
        xml(label) + '</text>');
    }
    out.push('</g>');
  }
  const symbol = (code: string, color: string, size: number, stroke = 1.7) =>
    '<rect x="' + -size + '" y="' + -size + '" width="' + size * 2 + '" height="' + size * 2 +
    '" rx="' + (code === 'RACK' ? 2 : size) + '" fill="#fff" stroke="' + color + '" stroke-width="' + stroke +
    '"/><text text-anchor="middle" dominant-baseline="central" fill="' + color +
    '" font-family="Arial, sans-serif" font-size="' + size * .95 + '" font-weight="800">' +
    xml(CATALOG[code]?.glyph ?? '?') + '</text>';
  const obstacles = devices.map((d) => ({ x: px(d.x) - 10, y: py(d.y) - 10, w: 20, h: 20 }));
  const overlap = (a: LabelBox, b: LabelBox) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const repere = (d: Sheet['devices'][number]) => {
    const w = (d.id?.length ?? 0) * 5.3 + 3, xx = px(d.x), yy = py(d.y);
    const candidates = [[11.05, -11.9], [11.05, 18], [-w - 11.05, -11.9], [-w - 11.05, 18],
      [-w / 2, -19], [-w / 2, 24], [16, -29], [16, 34], [-w - 16, -29], [-w - 16, 34]];
    let chosen = candidates[0], score = Infinity;
    for (const candidate of candidates) {
      const box = { x: xx + candidate[0] - 1, y: yy + candidate[1] - 10, w, h: 14 };
      const outside = box.x < 21 || box.y < 63 || box.x + box.w > 719 || box.y + box.h > mapHeight + 53;
      let cost = (outside ? 1e6 : 0) + Math.hypot(candidate[0], candidate[1]) * .01;
      for (const other of obstacles) cost += overlap(box, other);
      for (const other of labels) cost += overlap(box, other);
      if (cost < score) { chosen = candidate; score = cost; }
    }
    labels.push({ x: xx + chosen[0] - 1, y: yy + chosen[1] - 10, w, h: 14 });
    return chosen;
  };
  for (const d of devices) {
    const color = LOTS[d.lot].color, item = CATALOG[d.code ?? ''];
    out.push('<g data-kind="device" data-id="' + xml(d.id ?? '') + '" data-code="' + xml(d.code ?? '') +
      '" transform="translate(' + px(d.x) + ' ' + py(d.y) + ')"><title>' +
      xml([d.id, item?.label ?? d.code ?? 'Équipement non identifié', d.room].filter(Boolean).join(' · ')) +
      '</title>' + symbol(d.code ?? '', color, 8.5));
    if ((d.coverageType ?? item?.coverage.type) === 'CONE' && d.rotationDeg != null)
      out.push('<path data-kind="orientation" d="M10.625 -2.975L16.15 0L10.625 2.975Z" fill="' +
        color + '" transform="rotate(' + d.rotationDeg + ')"/>');
    if (detail && d.id) {
      const [labelX, labelY] = repere(d);
      if (labelX !== 11.05 || labelY !== -11.9) {
        const endX = Math.max(labelX - 2, Math.min(0, labelX + d.id.length * 5.3 + 2));
        const endY = Math.max(labelY - 11, Math.min(0, labelY + 2));
        const length = Math.hypot(endX, endY);
        if (length > 11) out.push('<path data-kind="repere-leader" d="M' + endX / length * 9 + ' ' +
          endY / length * 9 + 'L' + endX + ' ' + endY + '" fill="none" stroke="' + color + '" stroke-opacity=".45" stroke-width=".7"/>');
      }
      out.push('<text data-kind="repere" x="' + labelX + '" y="' + labelY +
        '" font-family="Arial, sans-serif" font-size="9.6" fill="' + color +
        '" font-weight="600" stroke="#fff" stroke-width="2.8" paint-order="stroke">' + xml(d.id) + '</text>');
    }
    out.push('</g>');
  }
  if (sheet.scaleReference) {
    const ref = sheet.scaleReference;
    out.push('<g data-kind="calibration" stroke="#51647c"><line x1="' + px(ref.start[0]) + '" y1="' + py(ref.start[1]) +
      '" x2="' + px(ref.end[0]) + '" y2="' + py(ref.end[1]) + '" stroke-width="1" stroke-dasharray="4 3"/>' +
      '<text x="' + (px(ref.start[0]) + px(ref.end[0])) / 2 + '" y="' + ((py(ref.start[1]) + py(ref.end[1])) / 2 - 5) +
      '" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" fill="#51647c" stroke="white" stroke-width="3" ' +
      'paint-order="stroke">' + xml('Réf. ' + decimal(ref.metres) + ' m') + '</text></g>');
  }
  out.push(text(20, legendY - 7, sheet.source + ' · ' + (sheet.calibrated ? 'Échelle calibrée' : 'Échelle à confirmer'), 10.5, '#66788d'));
  occupiedLots.forEach((lot, i) => {
    const xx = 22 + i % 5 * 142, yy = legendY + 13 + Math.floor(i / 5) * 23;
    out.push('<rect x="' + xx + '" y="' + (yy - 8) + '" width="8" height="8" rx="1" fill="' + LOTS[lot].color + '"/>',
      text(xx + 14, yy, LOTS[lot].short + ' · ' + devices.filter((d) => d.lot === lot).length, 10.5, '#506074', 600));
  });
  out.push('<path d="M20 ' + (tableY - 3) + 'H720" stroke="#e1e7ef"/>',
    text(20, tableY + 15, 'Nomenclature des équipements', 12, '#07152e', 700),
    text(530, tableY + 15, devices.length + ' équipement' + (devices.length === 1 ? '' : 's') + ' sur ce niveau', 10.5, '#66788d'));
  nomenclature.forEach((row, i) => {
    const xx = 20 + i % 3 * 239, yy = tableY + 39 + Math.floor(i / 3) * 42;
    const reference = row.reference || 'À spécifier';
    out.push('<g data-kind="nomenclature" data-code="' + xml(row.code) + '" data-count="' + row.count +
      '" data-ids="' + xml(row.ids.join(', ')) + '"><title>' + xml(reference + ' · ' + (row.ids.join(', ') || 'Repères non disponibles')) + '</title>' +
      '<g transform="translate(' + (xx + 8) + ' ' + (yy + 2) + ')">' + symbol(row.code, LOTS[row.lot].color, 7.5, 1.2) + '</g>' +
      text(xx + 22, yy, row.label, 10.5, '#354b64', 600) +
      text(xx + 22, yy + 12, (row.code || 'Code à renseigner') + ' · Qté ' + row.count, 9.5, LOTS[row.lot].color) +
      text(xx + 22, yy + 24, reference.length > 40 ? reference.slice(0, 39) + '…' : reference, 9, '#66788d') + '</g>');
  });
  if (!nomenclature.length) out.push(text(20, tableY + 41, 'Aucun équipement implanté dans les lots retenus.', 11, '#66788d'));
  out.push(text(20, height - 10, 'Repères, symboles et tracés issus du plan CFA Studio enregistré.', 9.5, '#7b899b'));
  return svg(740, Math.ceil(height), 'CFA Studio · Plan ' + sheet.id, out.join('')).replace(
    '<svg ', '<svg data-plan-renderer="cfa-studio" ',
  );
}
export function programmeSVG(s: Study, rows = relevant(s, registers.find((r) => r.key === 'tasks')!)) {
  const tasks = rows.filter(
    (r) => r[0] && Number.isFinite(Number(r[2]) + Number(r[3])) && Number(r[2]) >= 1 && Number(r[3]) > 0,
  );
  if (!tasks.length) return;
  const end = Math.max(...tasks.map((r) => Number(r[2]) + Number(r[3]) - 1));
  const out = [text(12, 22, 'Phasage des travaux · ' + end + ' semaines', 16, '#18344a', 700)];
  let y = 34;
  for (const [name, , first, duration] of tasks) {
    const title = lines(name, 27),
      h = Math.max(34, 17 * title.length + 7);
    out.push(
      ...title.map((t, i) => text(12, y + 14 + 16 * i, t)),
      text(203, y + 14, 'S' + first + ' · ' + duration + ' sem.', 11),
      '<rect x="295" y="' + y + '" width="425" height="14" rx="3" fill="#e5ebef"/>',
      '<rect x="' +
        (295 + (425 * (Number(first) - 1)) / end) +
        '" y="' +
        y +
        '" width="' +
        (425 * Number(duration)) / end +
        '" height="14" rx="3" fill="#d67025"/>',
    );
    y += h;
  }
  return svg(740, y + 8, 'Phasage des travaux', out.join(''));
}
