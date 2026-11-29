import { center, inside, clone, deviceAt, invalidate, uid, type Device, type Level, type Point3, type Scene } from './scene';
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

export const lightingRun = (level:Level, d:Device) => !!level.wired_lighting && d.symbol_code === 'LIGHT';
export const lightingControl = (d:Device) => d.symbol_code === 'SWITCH' || d.symbol_code === 'DIMMER';
const commandCable='Commande d’éclairage filaire';

function suggestInfrastructure(level: Level) {
  const endpoints = level.devices.filter(d => d.cable.type && d.symbol_code !== 'RACK' && !lightingRun(level,d));
  if (!endpoints.length) return;
  const corridor = level.architecture.rooms.find(r => r.type === 'CORRIDOR');
  let rack = level.devices.find(d => d.symbol_code === 'RACK');
  if (!rack) {
    const room = level.architecture.rooms.find(r => r.type === 'TECH') ?? corridor ?? level.architecture.rooms[0];
    const [x,y] = room ? center(room) : [endpoints[0].position.x, endpoints[0].position.y];
    if (level.devices.length >= 4000) throw Error('Limite de 4 000 équipements atteinte.');
    rack = deviceAt(level, 'RACK', x, y, 0, true, room?.id);
    level.devices.push(rack);
  }
  if (level.cable_trays.length) return;
  const points = level.devices.filter(d => (d.cable.type && !lightingRun(level,d)) || d.symbol_code === 'RACK').map(d => [d.position.x,d.position.y]);
  const extent = (coordinates:number[][], axis:number) => {
    const values = coordinates.map(p => p[axis]);
    return Math.max(...values) - Math.min(...values);
  };
  const footprint = corridor?.polygon ?? points;
  const axis = extent(footprint,0) >= extent(footprint,1) ? 0 : 1;
  const fixed = corridor ? center(corridor)[1-axis] : [rack.position.x,rack.position.y][1-axis];
  const along = points.map(p => p[axis]), start = Math.min(...along), end = Math.max(start + .25, ...along);
  const z = level.elevation_z + level.default_ceiling_height - .05;
  const vertex = (v:number):Point3 => axis === 0 ? [v,fixed,z] : [fixed,v,z];
  level.cable_trays.push({id:uid('ct'), generated:true, points:[vertex(start),vertex(end)], width_mm:300});
}

export const hasWiring = (level:Level) => !!level.wiring_active || level.devices.some(d => d.cable.calc_length_m != null || d.cable.override);

function measureCable(device:Device, level:Level, target:Device, vertices:Point3[], reserve:number) {
  // Tray graph nodes include every outlet projection. Keep physical bends in the saved polyline.
  const points:Point3[]=[];
  for(const p of compact(vertices)) {
    if(points.length>=2) {
      const a=points[points.length-2], b=points[points.length-1];
      if(Math.abs(dist(a,b)+dist(b,p)-dist(a,p))<1e-9)points.pop();
    }
    points.push(p);
  }
  const crosses = points.slice(1).some((p, i) => level.architecture.walls.some(wall => {
    const hit = segmentIntersection(xy(points[i]), xy(p), xy(wall.p1), xy(wall.p2));
    return hit && hit.t > 1e-5 && hit.t < 1 - 1e-5 && hit.u > 1e-5 && hit.u < 1 - 1e-5;
  }));
  Object.assign(device.cable, {target_rack:target.symbol_code==='RACK'?target.id:null, target_control:lightingControl(target)?target.id:null, route:points, calc_length_m:Math.round((lengthOf(points)+reserve)*100)/100,
    status:crosses ? 'review_penetration' : 'estimated'});
}

export function updateWiring(scene:Scene, index:number) {
  const level = scene.levels[index];
  if (hasWiring(level) && level.calibrated) calculateWiring(scene,index,false);
  else invalidate(level);
}

/** Route only on this floor. Propose missing infrastructure on explicit generation. */
export function calculateWiring(s:Scene, index:number, propose=true) {
  const level = s.levels[index];
  if (!level) throw Error('Niveau inconnu.');
  if (!level.calibrated) throw Error('Calibrez le niveau avec une distance connue avant de calculer le câblage.');
  for (const d of level.devices) {
    if (lightingRun(level,d)) d.cable.type ||= commandCable;
    else if(d.symbol_code==='LIGHT' && (d.cable.target_control || d.cable.type===commandCable)) {
      d.cable.type=''; delete d.cable.override;
    }
  }
  if (propose) suggestInfrastructure(level);
  level.wiring_active = true;
  invalidate(level);
  const racks = level.devices.filter(d => d.symbol_code === 'RACK');
  const controls = level.devices.filter(lightingControl);
  const byId = new Map([...racks,...controls].map(r => [r.id,r]));
  const roomOf = (d:Device) => d.room_id ?? level.architecture.rooms.find(r=>inside(d.position.x,d.position.y,r.polygon))?.id;
  const controlRooms = new Map(controls.map(d=>[d.id,roomOf(d)]));
  for (const d of level.devices) {
    if (!d.cable.type || d.symbol_code === 'RACK') { d.cable.status = 'not_applicable'; delete d.cable.override; continue; }
    const path = d.cable.override, target = path && byId.get(path.target_id);
    const light = lightingRun(level,d), a = d.position;
    if (path && target && (light ? lightingControl(target) : target.symbol_code==='RACK')) {
      const b=target.position;
      measureCable(d,level,target,[[a.x,a.y,a.z],...path.via,[b.x,b.y,b.z]],s.rules.service_loop);
      continue;
    }
    delete d.cable.override;
    if (light) {
      const room=roomOf(d);
      const cost=(c:Device)=>Math.abs(a.x-c.position.x)+Math.abs(a.y-c.position.y)+Math.abs(a.z-c.position.z);
      const control=room && controls.filter(c=>controlRooms.get(c.id)===room).sort((x,y)=>cost(x)-cost(y))[0];
      if(control) {
        const b=control.position;
        measureCable(d,level,control,[[a.x,a.y,a.z],[b.x,a.y,a.z],[b.x,b.y,a.z],[b.x,b.y,b.z]],s.rules.service_loop);
      }
    }
  }
  if (!racks.length || !level.cable_trays.length) return;
  const segments: Segment[] = [];
  for (const tray of level.cable_trays) for (let i = 1; i < tray.points.length; i++) {
    const a = tray.points[i - 1], b = tray.points[i];
    if (dist(a, b) > EPS) segments.push({ a, b, ts: [0, 1] });
  }
  if (!segments.length) return;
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
    if (device.cable.status === 'not_applicable' || device.cable.override || lightingRun(level,device)) continue;
    const node = key(anchors.get(device.id)!), target = targets.get(node);
    if (!target) continue;
    const network: Point3[] = [nodes.get(node)!]; let cursor = node;
    while (next.has(cursor)) { cursor = next.get(cursor)!; network.push(nodes.get(cursor)!); }
    measureCable(device,level,byId.get(target)!,[...drops.get(device.id)!, ...network, ...[...drops.get(target)!].reverse()],s.rules.service_loop);
  }
}

export function routeScene(scene:Scene, index:number):Scene {
  const next = clone(scene);
  calculateWiring(next,index);
  return next;
}
