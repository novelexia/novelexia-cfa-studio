import { CATALOG, LOTS, FURNITURE_TYPES, ROOM_TYPES, DEFAULT_RULES, type Point3, type Scene } from './scene';
import { knownProfile } from './plan-skills';

type RecordValue = Record<string, unknown>;
const own = (value: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key);
const isRecord = (value: unknown): value is RecordValue => value !== null && typeof value === 'object'
  && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const finite = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const text = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.trim().length >= min && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
const id = (value: unknown): value is string => text(value, 1, 96);
const nullableId = (value: unknown): value is string | null => value === null || id(value);
const point = (value: unknown): value is Point3 => Array.isArray(value) && value.length === 3
  && value.every(coordinate => finite(coordinate, -1_000_000, 1_000_000));
const height = (value: unknown) => finite(value, .1, 100);
const rotation = (value: unknown) => finite(value, -36000, 36000);
const fail = (reason: string): never => { throw Error(`Fichier projet invalide ou trop complexe : ${reason}.`); };

function record(value: unknown, label: string): RecordValue {
  if (!isRecord(value)) return fail(label);
  return value;
}

function entities(value: unknown, maximum: number, label: string): RecordValue[] {
  if (!Array.isArray(value) || value.length > maximum) return fail(label);
  const seen = new Set<string>();
  return value.map(item => {
    const result = record(item, label);
    if (!id(result.id) || seen.has(result.id)) return fail(`identifiants ${label}`);
    seen.add(result.id);
    return result;
  });
}

function points(value: unknown, minimum: number, maximum: number, label: string): Point3[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum || !value.every(point)) return fail(label);
  return value;
}

/** Sweep on edge bounding boxes; reject crossings and self-touching contours before geometry work. */
function validPolygon(input: Point3[], budget: { checks: number }) {
  const same = (a: Point3, b: Point3) => a[0] === b[0] && a[1] === b[1];
  // Explicit closure and repeated consecutive CAD vertices are legitimate input.
  const vertices = input.filter((p, index) => index === 0 || !same(p, input[index - 1]));
  if (vertices.length > 1 && same(vertices[0], vertices[vertices.length - 1])) vertices.pop();
  if (vertices.length < 3) return false;
  const origin = vertices[0];
  const area = Math.abs(vertices.reduce((total, p, index) => {
    const q = vertices[(index + 1) % vertices.length];
    return total + (p[0] - origin[0]) * (q[1] - origin[1]) - (q[0] - origin[0]) * (p[1] - origin[1]);
  }, 0)) / 2;
  if (!finite(area, .001, 1_000_000)) return false;
  const edges = vertices.map((a, index) => {
    const b = vertices[(index + 1) % vertices.length];
    return { a, b, index, minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) };
  }).sort((a, b) => a.minX - b.minX);
  const sign = (a: Point3, b: Point3, c: Point3) => {
    const left = (b[0] - a[0]) * (c[1] - a[1]), right = (b[1] - a[1]) * (c[0] - a[0]);
    const cross = left - right, tolerance = 1e-12 * Math.max(1, Math.abs(left), Math.abs(right));
    return cross > tolerance ? 1 : cross < -tolerance ? -1 : 0;
  };
  let active: typeof edges = [];
  for (const edge of edges) {
    active = active.filter(previous => previous.maxX >= edge.minX);
    for (const previous of active) {
      if (++budget.checks > 2_000_000) return fail('contours trop complexes');
      const distance = Math.abs(edge.index - previous.index);
      if (distance === 1 || distance === vertices.length - 1) continue;
      if (edge.maxY < previous.minY || previous.maxY < edge.minY) continue;
      if (sign(edge.a, edge.b, previous.a) * sign(edge.a, edge.b, previous.b) <= 0
        && sign(previous.a, previous.b, edge.a) * sign(previous.a, previous.b, edge.b) <= 0) return false;
    }
    active.push(edge);
  }
  // Adjacent collinear backtracking overlaps an edge and is also invalid.
  for (let index = 0; index < vertices.length; index++) {
    const a = vertices[(index + vertices.length - 1) % vertices.length], b = vertices[index], c = vertices[(index + 1) % vertices.length];
    if (sign(a, b, c) === 0 && (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0) return false;
  }
  return true;
}

function validateSource(value: unknown) {
  if (value === null) return;
  const source = record(value, 'référence du plan source');
  if (typeof source.id !== 'string' || !/^[a-f0-9]{32}$/.test(source.id)
    || typeof source.ext !== 'string' || !['.dxf', '.pdf', '.dwg'].includes(source.ext) || !text(source.name, 1, 255)
    || !Number.isInteger(source.page) || !finite(source.page, 1, 10000)
    || !(source.insunits === undefined || source.insunits === null || (Number.isInteger(source.insunits) && finite(source.insunits, -1_000_000, 1_000_000)))) {
    fail('référence du plan source');
  }
}

function validateBaseImage(value: unknown) {
  if (value === null) return;
  const image = record(value, 'fond de plan');
  // Embedded PNG only: remote URLs, SVG payloads and arbitrary file paths are not rendered.
  if (typeof image.data !== 'string' || image.data.length > 10_000_000
    || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image.data)
    || !finite(image.width, Number.MIN_VALUE, 1_000_000) || !finite(image.height, Number.MIN_VALUE, 1_000_000)
    || !finite(image.x, -1_000_000, 1_000_000) || !finite(image.y, -1_000_000, 1_000_000)) fail('fond de plan');
}

/** Validate every field consumed by the browser and by the Python scene model. No scene mutation. */
export function parseScene(input: unknown): Scene {
  const scene = record(input, 'structure du projet');
  if (scene.schema_version !== '0.1' || !id(scene.project_id) || !text(scene.name, 1, 200)
    || !finite(scene.scale_px_per_meter, Number.MIN_VALUE, 1_000_000)
    || scene.coordinate_system !== 'metres_x_right_y_down_z_up'
    || !Array.isArray(scene.levels) || !scene.levels.length || scene.levels.length > 20) fail('projet, unités ou niveaux');
  const rules = record(scene.rules, 'paramètres de pré-étude');
  if (Object.keys(rules).some(key => !own(DEFAULT_RULES, key))) fail('paramètre de pré-étude inconnu');
  for (const key of Object.keys(DEFAULT_RULES)) {
    if (!finite(rules[key], key === 'service_loop' ? 0 : .1, key === 'speaker_dispersion' ? 169.9 : 1000)) fail('paramètres de pré-étude');
  }
  if (scene.estimate != null) {
    const estimate=record(scene.estimate,'devis');
    for(const k of ['labour_xof_hour','design_xof_hour','cable_xof_m']) if(!finite(estimate[k],0,10000000)||!Number.isInteger(estimate[k])) fail('tarif du devis');
    if(estimate.lighting_cable_m!==undefined && !finite(estimate.lighting_cable_m,0,1000000)) fail('longueur de câble éclairage');
    if(estimate.lighting_cable_xof_m!==undefined && (!Number.isInteger(estimate.lighting_cable_xof_m)||!finite(estimate.lighting_cable_xof_m,0,10000000))) fail('prix du câble éclairage');
    if(!finite(estimate.design_hours,0,10000)||!finite(estimate.tax_percent,0,100)) fail('hypothèses du devis');
    const prices=Object.entries(record(estimate.items,'postes du devis'));
    if(prices.some(([code])=>!own(CATALOG,code))) fail('famille de prix');
    const extras=entities(estimate.extras??[],500,'postes supplémentaires');
    for(const row of extras) if(!text(row.label,1,160)||!Number.isInteger(row.qty)||!finite(row.qty,1,100000))fail('désignation ou quantité supplémentaire');
    for(const value of [...prices.map(([,value])=>value),...extras]){
      const row=record(value,'ligne du devis');
      if((row.source_id!==undefined&&!text(row.source_id,0,96))||(row.source_name!==undefined&&!text(row.source_name,0,100))||!finite(row.unit_xof,0,1000000000)||!Number.isInteger(row.unit_xof)||!finite(row.minutes,0,10000)||
        !text(row.reference,0,200)||!text(row.source,0,500)||!text(row.price_date,0,10)||!['allowance','manual','supplier'].includes(String(row.basis))) fail('référence ou prix du devis');
    }
  }
  const seenLevels = new Set<string>(), polygonBudget = { checks: 0 };
  for (const rawLevel of scene.levels as unknown[]) {
    const level = record(rawLevel, 'niveau');
    if (!id(level.level_id) || seenLevels.has(level.level_id)) fail('identifiant de niveau');
    seenLevels.add(level.level_id as string);
    if (!finite(level.elevation_z, -1000, 10000) || !height(level.default_ceiling_height)
      || typeof level.calibrated !== 'boolean' || typeof level.reviewed !== 'boolean') fail('hauteurs ou état du niveau');
    validateSource(level.source);
    if (level.reference_name != null && !text(level.reference_name, 1, 255)) fail('nom du plan de référence');
    validateBaseImage(level.base_image);
    if (level.ai_profile !== undefined && !knownProfile(level.ai_profile)) fail('profil de dessin');
    if (level.ai_note !== undefined && (typeof level.ai_note !== 'string' || [...level.ai_note].length > 1000)) fail('note du niveau');
    if (level.lighting_control !== undefined && !['switch','dimmer'].includes(String(level.lighting_control))) fail('commande d’éclairage');
    if (level.wired_lighting !== undefined && typeof level.wired_lighting !== 'boolean') fail('commande filaire');
    if (level.wiring_active !== undefined && typeof level.wiring_active !== 'boolean') fail('mode de câblage');
    for (const reference of [level.scale_hint, level.calibration_reference]) {
      if (reference == null) continue;
      const hint = record(reference, 'cote de référence');
      if (!point(hint.start) || !point(hint.end) || !finite(hint.metres, Number.MIN_VALUE, 10000) || !text(hint.label, 1, 120)) return fail('cote suggérée');
      if(reference===level.calibration_reference && (!level.calibrated ||
        Math.abs(Math.hypot(hint.end[0]-hint.start[0],hint.end[1]-hint.start[1])-hint.metres)>Math.max(1,hint.metres)*1e-5)) fail('longueur de la cote de référence');
    }
    const architecture = record(level.architecture, 'architecture');
    const walls = entities(architecture.walls, 5000, 'de murs');
    const rooms = entities(architecture.rooms, 500, 'de locaux');
    const doors = entities(architecture.doors, 1000, 'de portes');
    const windows = entities(architecture.windows === undefined ? [] : architecture.windows, 1000, 'de fenêtres');
    const furniture = entities(architecture.furniture === undefined ? [] : architecture.furniture, 1000, 'de mobilier');
    for (const item of [...windows, ...furniture]) {
      if (!point(item.position) || !finite(item.width, Number.MIN_VALUE, 1000) || !rotation(item.rotation_deg)) fail('géométrie de fenêtre ou mobilier');
    }
    for (const item of furniture) {
      if (typeof item.kind !== 'string' || !own(FURNITURE_TYPES, item.kind) || !text(item.label, 1, 100) || !finite(item.depth, Number.MIN_VALUE, 1000)) fail('mobilier');
    }
    const devices = entities(level.devices, 4000, 'd’équipements');
    const trays = entities(level.cable_trays, 500, 'de chemins de câbles');
    for (const wall of walls) {
      if (!point(wall.p1) || !point(wall.p2) || !finite(wall.thickness, Number.MIN_VALUE, 10) || !height(wall.height)
        || !(wall.source_layer === undefined || wall.source_layer === null || text(wall.source_layer, 0, 255))) fail('mur');
    }
    const roomIds = new Set(rooms.map(room => room.id));
    for (const room of rooms) {
      if(room.lighting_control!=null && !['switch','dimmer'].includes(String(room.lighting_control))) fail('commande du local');
      if (!text(room.name, 1, 160) || typeof room.type !== 'string' || !own(ROOM_TYPES, room.type) || !height(room.ceiling_height)) fail('local ou usage inconnu');
      if (!validPolygon(points(room.polygon, 3, 2000, 'contour de local'), polygonBudget)) fail('contour de local');
    }
    for (const door of doors) {
      if(door.swing_side!==undefined && !['left','right','unknown'].includes(String(door.swing_side))) fail('sens de la porte');
      if (!point(door.position) || !finite(door.width, Number.MIN_VALUE, 50) || !rotation(door.rotation_deg)
        || typeof door.is_exit !== 'boolean' || typeof door.controlled !== 'boolean' || typeof door.exterior !== 'boolean'
        || !(door.wall_id === undefined || nullableId(door.wall_id))) fail('porte');
    }
    let traySegments = 0;
    for (const tray of trays) {
      if (tray.generated !== undefined && typeof tray.generated !== 'boolean') fail('origine du chemin');
      if (!finite(tray.width_mm, 1, 5000)) fail('largeur de chemin de câbles');
      traySegments += points(tray.points, 2, 500, 'points de chemin de câbles').length - 1;
    }
    if (traySegments > 1000) fail('limite de 1 000 segments de chemin de câbles');
    const controls = new Set(devices.filter(d=>d.symbol_code==='SWITCH'||d.symbol_code==='DIMMER').map(d=>d.id));
    const racks = new Set(devices.filter(device => device.symbol_code === 'RACK').map(device => device.id));
    for (const device of devices) {
      if (typeof device.symbol_code !== 'string' || !own(CATALOG, device.symbol_code)
        || typeof device.lot !== 'string' || !own(LOTS, device.lot) || CATALOG[device.symbol_code].lot !== device.lot
        || !rotation(device.rotation_deg) || !finite(device.mounting_height, 0, 100) || !height(device.ceiling_height)
        || typeof device.generated !== 'boolean' || !nullableId(device.room_id)
        || (device.room_id !== null && !roomIds.has(device.room_id))) fail('équipement ou local associé');
      const position = record(device.position, 'position d’équipement');
      if (!finite(position.x, -1_000_000, 1_000_000) || !finite(position.y, -1_000_000, 1_000_000)
        || !finite(position.z, -1_000_000, 1_000_000)
        || Math.abs((position.z as number) - (level.elevation_z as number) - (device.mounting_height as number)) > .001) fail('coordonnées XYZ et hauteur de pose incohérentes');
      const coverage = record(device.coverage, 'couverture');
      if (typeof coverage.type !== 'string' || !['NONE', 'CIRCLE', 'CONE', 'ACOUSTIC'].includes(coverage.type)) fail('couverture');
      if (coverage.range_m !== undefined && !finite(coverage.range_m, 0, 1000)) fail('portée indicative');
      if (coverage.fov_deg !== undefined && !finite(coverage.fov_deg, Number.MIN_VALUE, 360)) fail('angle de vue');
      if (coverage.dispersion_deg !== undefined && (!finite(coverage.dispersion_deg, Number.MIN_VALUE, 170) || coverage.dispersion_deg === 170)) fail('dispersion');
      const cable = record(device.cable, 'liaison');
      const light=level.wired_lighting && device.symbol_code==='LIGHT';
      if (cable.target_control!=null && (!light || !controls.has(cable.target_control) || cable.target_rack!==null)) fail('commande d’éclairage');
      if (!text(cable.type, 0, 160) || !nullableId(cable.target_rack)
        || (cable.target_rack !== null && (!racks.has(cable.target_rack) || cable.target_rack === device.id))
        || !(cable.calc_length_m === null || finite(cable.calc_length_m, 0, 10_000_000))
        || typeof cable.status !== 'string' || !['unrouted', 'estimated', 'review_penetration', 'not_applicable'].includes(cable.status)) fail('destination, longueur ou état de liaison');
      if (cable.override != null) {
        const path = record(cable.override,'tracé personnalisé');
        if (!cable.type || device.symbol_code === 'RACK' || !(light?controls:racks).has(path.target_id)) fail('baie du tracé personnalisé');
        points(path.via,0,1998,'points du tracé personnalisé');
      }
      const route = points(cable.route, 0, 2000, 'tracé de liaison');
      if (['estimated', 'review_penetration'].includes(cable.status as string)
        && ((cable.target_rack === null && cable.target_control==null) || cable.calc_length_m === null || !route.length)) fail('liaison calculée incomplète');
      if (['unrouted', 'not_applicable'].includes(cable.status as string)
        && (cable.target_rack !== null || cable.target_control!=null || cable.calc_length_m !== null || route.length !== 0)) fail('liaison non calculée incohérente');
    }
  }
  const result=input as Scene;
  // Older projects could contain a metric takeoff calculated before the PDF scale was confirmed.
  const stale=(level:Scene['levels'][number])=>!level.calibrated && level.devices.some(d=>d.cable.calc_length_m!==null);
  if(!result.levels.some(stale))return result;
  return {...result,levels:result.levels.map(level=>stale(level)?{...level,wiring_active:true,
    devices:level.devices.map(d=>d.cable.calc_length_m===null?d:{...d,cable:{...d.cable,calc_length_m:null,target_rack:null,target_control:null,route:[],status:'unrouted'}})}:level)};
}
