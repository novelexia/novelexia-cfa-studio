import { clone, invalidate, type Point3, type Scene } from './scene';
type V = [number, number];
const EPS = 1e-7;
const dist = (a: Point3, b: Point3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const key = (p: Point3) => p.map(v => (Math.abs(v) < 1e-7 ? 0 : v).toFixed(6)).join(',');
const xy = (p: Point3): V => [p[0], p[1]];

export function segmentIntersection(a: V, b: V, c: V, d: V): { t: number; u: number } | null {
  const ux = b[0] - a[0], uy = b[1] - a[1], vx = d[0] - c[0], vy = d[1] - c[1], determinant = ux * vy - uy * vx;
  if (Math.abs(determinant) < 1e-10) return null;
  const dx = c[0] - a[0], dy = c[1] - a[1], t = (dx * vy - dy * vx) / determinant, u = (dx * uy - dy * ux) / determinant;
  return t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS ? { t: Math.max(0, Math.min(1, t)), u: Math.max(0, Math.min(1, u)) } : null;
}

type Segment = { a: Point3; b: Point3; ts: number[] };
const at = (segment: Segment, t: number): Point3 => segment.a.map((v, i) => v + (segment.b[i] - v) * t) as Point3;
const projection = (p: Point3, segment: Segment, dimensions = 3) => {
  const vector = segment.b.map((v, i) => v - segment.a[i]);
  const denominator = vector.slice(0, dimensions).reduce((sum, v) => sum + v * v, 0);
  return denominator ? vector.slice(0, dimensions).reduce((sum, v, i) => sum + (p[i] - segment.a[i]) * v, 0) / denominator : 0;
};
const compact = (points: Point3[]) => points.filter((p, i) => i === 0 || dist(p, points[i - 1]) > EPS);
const lengthOf = (points: Point3[]) => points.slice(1).reduce((sum, p, i) => sum + dist(p, points[i]), 0);
const drop = (origin: Point3, anchor: Point3) => compact([origin, [origin[0], origin[1], anchor[2]], [anchor[0], origin[1], anchor[2]], anchor]);

/** Connect a spatial crossing only when both interpolated Z coordinates agree. */
function nodeCrossing(a: Segment, b: Segment) {
  const add = (t: number, u: number) => {
    if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return;
    const ta = Math.max(0, Math.min(1, t)), tb = Math.max(0, Math.min(1, u));
    if (dist(at(a, ta), at(b, tb)) > 1e-5) return;
    a.ts.push(ta); b.ts.push(tb);
  };
  const vector = (start: Point3, end: Point3) => end.map((v, i) => v - start[i]);
  const dot = (u: number[], v: number[]) => u.reduce((sum, value, i) => sum + value * v[i], 0);
  const u = vector(a.a, a.b), v = vector(b.a, b.b), w = vector(b.a, a.a);
  const uu = dot(u, u), vv = dot(v, v), uv = dot(u, v), uw = dot(u, w), vw = dot(v, w), denominator = uu * vv - uv * uv;
  if (Math.abs(denominator) > 1e-12 * uu * vv) add((uv * vw - vv * uw) / denominator, (uu * vw - uv * uw) / denominator);
  // Parallel/collinear overlaps and T-junctions need shared endpoint nodes too.
  for (const t of [0, 1]) add(t, projection(at(a, t), b));
  for (const t of [0, 1]) add(projection(at(b, t), a), t);
}

/** Multi-source Dijkstra chooses the shortest available generic rack route. */
export function routeScene(scene: Scene, index: number): Scene {
  const s = clone(scene), level = s.levels[index];
  if (!level) throw Error('Niveau inconnu.');
  invalidate(level);
  const racks = level.devices.filter(d => d.symbol_code === 'RACK');
  if (!racks.length || !level.cable_trays.length) throw Error('Ajoutez une baie de brassage et un chemin de câbles.');
  const segments: Segment[] = [];
  for (const tray of level.cable_trays) for (let i = 1; i < tray.points.length; i++) {
    const a = tray.points[i - 1], b = tray.points[i];
    if (dist(a, b) > EPS) segments.push({ a, b, ts: [0, 1] });
  }
  if (!segments.length) throw Error('Chemin de câbles sans longueur.');
  if (segments.length > 1000) throw Error('Limite de la revue : 1 000 segments de chemin de câbles.');
  for (let i = 0; i < segments.length; i++) for (let j = i + 1; j < segments.length; j++) nodeCrossing(segments[i], segments[j]);

  const anchors = new Map<string, Point3>(), drops = new Map<string, Point3[]>();
  for (const device of level.devices) {
    const origin: Point3 = [device.position.x, device.position.y, device.position.z];
    let nearest = { index: 0, t: 0, cost: Infinity };
    segments.forEach((segment, segmentIndex) => {
      const vertical = Math.hypot(segment.b[0] - segment.a[0], segment.b[1] - segment.a[1]) < EPS;
      const t = Math.max(0, Math.min(1, projection(origin, segment, vertical ? 3 : 2))), cost = lengthOf(drop(origin, at(segment, t)));
      if (cost < nearest.cost - EPS) nearest = { index: segmentIndex, t, cost };
    });
    const segment = segments[nearest.index], anchor = at(segment, nearest.t);
    segment.ts.push(nearest.t); anchors.set(device.id, anchor); drops.set(device.id, drop(origin, anchor));
  }
  const nodes = new Map<string, Point3>(), edges = new Map<string, Map<string, number>>();
  for (const segment of segments) {
    const points = [...new Set(segment.ts)].sort((a, b) => a - b).map(t => at(segment, t));
    for (const p of points) { nodes.set(key(p), p); if (!edges.has(key(p))) edges.set(key(p), new Map()); }
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], ka = key(a), kb = key(b), weight = dist(a, b);
      if (ka === kb) continue;
      edges.get(ka)!.set(kb, weight); edges.get(kb)!.set(ka, weight);
    }
  }

  const costs = new Map<string, number>(), next = new Map<string, string>(), targets = new Map<string, string>();
  const heap: Array<[number, string]> = [];
  const push = (item: [number, string]) => {
    heap.push(item); let i = heap.length - 1;
    while (i > 0) { const parent = Math.floor((i - 1) / 2); if (heap[parent][0] <= item[0]) break; heap[i] = heap[parent]; i = parent; }
    heap[i] = item;
  };
  const pop = (): [number, string] => {
    const result = heap[0], last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      while (i * 2 + 1 < heap.length) { let child = i * 2 + 1; if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child++; if (heap[child][0] >= last[0]) break; heap[i] = heap[child]; i = child; }
      heap[i] = last;
    }
    return result;
  };
  for (const rack of racks) {
    const node = key(anchors.get(rack.id)!), cost = lengthOf(drops.get(rack.id)!);
    if (cost < (costs.get(node) ?? Infinity)) { costs.set(node, cost); targets.set(node, rack.id); push([cost, node]); }
  }
  while (heap.length) {
    const [cost, node] = pop(); if (cost > (costs.get(node) ?? Infinity) + EPS) continue;
    for (const [neighbor, weight] of edges.get(node) ?? []) {
      const candidate = cost + weight;
      if (candidate < (costs.get(neighbor) ?? Infinity) - EPS) {
        costs.set(neighbor, candidate); next.set(neighbor, node); targets.set(neighbor, targets.get(node)!); push([candidate, neighbor]);
      }
    }
  }

  for (const device of level.devices) {
    if (!device.cable.type || device.symbol_code === 'RACK') { device.cable.status = 'not_applicable'; continue; }
    const node = key(anchors.get(device.id)!), target = targets.get(node);
    if (!target) continue;
    const network: Point3[] = [nodes.get(node)!]; let cursor = node;
    while (next.has(cursor)) { cursor = next.get(cursor)!; network.push(nodes.get(cursor)!); }
    const points = compact([...drops.get(device.id)!, ...network, ...[...drops.get(target)!].reverse()]);
    const crosses = points.slice(1).some((p, i) => level.architecture.walls.some(wall => {
      const hit = segmentIntersection(xy(points[i]), xy(p), xy(wall.p1), xy(wall.p2));
      return hit && hit.t > 1e-5 && hit.t < 1 - 1e-5 && hit.u > 1e-5 && hit.u < 1 - 1e-5;
    }));
    device.cable = { ...device.cable, target_rack: target, calc_length_m: Math.round((lengthOf(points) + s.rules.service_loop) * 100) / 100, route: points, status: crosses ? 'review_penetration' : 'estimated' };
  }
  return s;
}
