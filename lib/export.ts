import {architecturePaths} from './drawing-paths';
import {defaults,priceLine} from './estimate';
import { CATALOG, LOTS, center, type Scene, type Level, type Point3 } from './scene';

export function download(content: string | Blob, name: string, type = 'application/json') {
  const blob = typeof content === 'string' ? new Blob([content], { type }) : content;
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
export const cell = (value: unknown) => `"${String(value ?? '').replace(/^[\t\r\n ]*[=+@-]/, "'$&").replaceAll('"', '""')}"`;
export function scheduleCsv(scene: Scene) {
  const rows: unknown[][] = [['Niveau', 'Lot', 'Repère', 'Désignation', 'X (m)', 'Y (m)', 'Z (m)', 'Câble', 'Destination provisoire', 'Longueur estimée (m)', 'Statut', 'Local', 'Référence prévue']];
  for (const level of scene.levels) for (const device of level.devices) rows.push([level.level_id, device.lot, device.id, CATALOG[device.symbol_code].label, device.position.x, device.position.y, device.position.z, device.cable.type, device.cable.target_control??device.cable.target_rack, device.cable.calc_length_m, device.cable.status, level.architecture.rooms.find(r=>r.id===device.room_id)?.name??'', priceLine(device.symbol_code,scene.estimate??defaults).reference]);
  return '\ufeff' + rows.map(row => row.map(cell).join(';')).join('\r\n');
}

/** A native, metric review drawing. Company block definitions remain a native-engine task. */
export function reviewDxf(level: Level) {
  const out: Array<string | number> = [];
  let nextHandle = 0x100;
  const handle = () => (nextHandle++).toString(16).toUpperCase();
  const pair = (code: number, value: string | number) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw Error('Coordonnée DXF invalide.');
    out.push(code, value);
  };
  const safe = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, ' ');
  const tableHandles = { layer: handle(), ltype: handle(), style: handle(), blocks: handle() };
  const modelRecord = handle(), paperRecord = handle();
  const section = (name: string) => { pair(0, 'SECTION'); pair(2, name); };
  const table = (name: string, id: string, count: number) => {
    pair(0, 'TABLE'); pair(2, name); pair(5, id); pair(330, '0'); pair(100, 'AcDbSymbolTable'); pair(70, count);
  };
  const record = (name: string, owner: string, subclass: string, id = handle()) => {
    pair(0, name); pair(5, id); pair(330, owner); pair(100, 'AcDbSymbolTableRecord'); pair(100, subclass);
  };
  const entity = (name: string, layer: string, subclass: string, owner = modelRecord) => {
    pair(0, name); pair(5, handle()); pair(330, owner); pair(100, 'AcDbEntity'); pair(8, layer); pair(100, subclass);
  };
  const location = (point: Point3, base = 10) => { pair(base, point[0]); pair(base + 10, -point[1]); pair(base + 20, point[2]); };
  const line = (a: Point3, b: Point3, layer: string) => { entity('LINE', layer, 'AcDbLine'); location(a); location(b, 11); };

  section('HEADER');
  pair(9, '$ACADVER'); pair(1, 'AC1027'); // R2013: UTF-8 text and native LWPOLYLINE support.
  pair(9, '$HANDSEED'); pair(5, '1000000');
  pair(9, '$INSUNITS'); pair(70, 6);
  pair(9, '$MEASUREMENT'); pair(70, 1);
  pair(0, 'ENDSEC');

  section('TABLES');
  table('LTYPE', tableHandles.ltype, 1);
  record('LTYPE', tableHandles.ltype, 'AcDbLinetypeTableRecord');
  pair(2, 'CONTINUOUS'); pair(70, 0); pair(3, 'Solid line'); pair(72, 65); pair(73, 0); pair(40, 0);
  pair(0, 'ENDTAB');
  const layers: Array<[string, number]> = [['0', 7], ['00_ARCHI_FOND', 8], ...['LOCAUX','PORTES','FENETRES','MOBILIER'].map((s):[string,number]=>['00_ARCHI_'+s,8]), ...Object.keys(LOTS).map((key, i): [string, number] => ['CFA_' + key, (i % 6) + 1]), ['CFA_CHEMIN_CABLE', 30], ['CFA_CABLES', 4]];
  table('LAYER', tableHandles.layer, layers.length);
  for (const [name, color] of layers) {
    record('LAYER', tableHandles.layer, 'AcDbLayerTableRecord');
    pair(2, name); pair(70, name === '00_ARCHI_FOND' ? 4 : 0); pair(62, color); pair(6, 'CONTINUOUS');
  }
  pair(0, 'ENDTAB');
  table('STYLE', tableHandles.style, 1);
  record('STYLE', tableHandles.style, 'AcDbTextStyleTableRecord');
  pair(2, 'Standard'); pair(70, 0); pair(40, 0); pair(41, 1); pair(50, 0); pair(71, 0); pair(42, .14); pair(3, 'txt'); pair(4, '');
  pair(0, 'ENDTAB');
  table('BLOCK_RECORD', tableHandles.blocks, 2);
  for (const [name, id] of [['*Model_Space', modelRecord], ['*Paper_Space', paperRecord]]) {
    record('BLOCK_RECORD', tableHandles.blocks, 'AcDbBlockTableRecord', id); pair(2, name); pair(70, 6);
  }
  pair(0, 'ENDTAB'); pair(0, 'ENDSEC');

  section('BLOCKS');
  for (const [name, owner] of [['*Model_Space', modelRecord], ['*Paper_Space', paperRecord]]) {
    entity('BLOCK', '0', 'AcDbBlockBegin', owner); pair(2, name); pair(70, 0); location([0, 0, 0]); pair(3, name); pair(1, '');
    entity('ENDBLK', '0', 'AcDbBlockEnd', owner);
  }
  pair(0, 'ENDSEC');

  section('ENTITIES');
  for (const wall of level.architecture.walls) line(wall.p1, wall.p2, '00_ARCHI_FOND');
  for (const room of level.architecture.rooms) {
    entity('TEXT','00_ARCHI_LOCAUX','AcDbText'); location(center(room));
    pair(40,.22); pair(1,safe(room.name)); pair(7,'Standard'); pair(100,'AcDbText');
  }
  for (const device of level.devices) {
    const p: Point3 = [device.position.x, device.position.y, device.position.z], layer = 'CFA_' + device.lot;
    entity('CIRCLE', layer, 'AcDbCircle'); location(p); pair(40, .16);
    entity('TEXT', layer, 'AcDbText'); location([p[0] + .23, p[1], p[2]]);
    pair(40, .14); pair(1, safe(device.id)); pair(50, -device.rotation_deg); pair(7, 'Standard'); pair(100, 'AcDbText');
  }
  const paths = [...architecturePaths(level).map(p=>({points:p.points,layer:'00_ARCHI_'+p.layer})), ...level.cable_trays.map(tray => ({ points: tray.points, layer: 'CFA_CHEMIN_CABLE' })), ...level.devices.filter(device => device.cable.route.length > 1).map(device => ({ points: device.cable.route, layer: 'CFA_CABLES' }))];
  for (const path of paths) {
    if (path.points.length < 2) continue;
    // LWPOLYLINE has one elevation. Splitting non-planar paths into native LINEs
    // preserves actual tray rises and device/rack drops instead of flattening Z.
    if (path.points.some(p => Math.abs(p[2] - path.points[0][2]) > 1e-8)) {
      for (let i = 1; i < path.points.length; i++) line(path.points[i - 1], path.points[i], path.layer);
    } else {
      entity('LWPOLYLINE', path.layer, 'AcDbPolyline'); pair(90, path.points.length); pair(70, 0); pair(38, path.points[0][2]);
      for (const p of path.points) { pair(10, p[0]); pair(20, -p[1]); }
    }
  }
  pair(0, 'ENDSEC'); pair(0, 'EOF');
  return out.join('\n') + '\n';
}
