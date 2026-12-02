import { CATALOG, LOTS, uid, type Scene, type Lot, type Level, type Point3 } from '../scene';
import { basisLabels, defaults, estimateProject, fcfa } from '../estimate';
import { engineeringTables } from './registers';
import { architecturePaths, type DrawingPath } from '../drawing-paths';
import { metricFactor } from '../architecture';
import type { ReportDocument } from './rich-document';

export const lotKeys = Object.keys(LOTS) as Lot[];
export const decimal = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
export const lotTitle = (lot: Lot) => (lot === 'VDI' ? 'Informatique & réseaux' : LOTS[lot].name);
export type Scope = {
  lots: Lot[];
  floors: string[];
  phase: string;
  design: boolean;
  extras: string[];
  lightingAllowance: boolean;
  plans: boolean;
  overlay: boolean;
};
export type StudyTable = { title: string; columns: string[]; rows: string[][] };
export type Question = { key: string; label: string; hint: string };
export type Chapter = {
  id: string;
  title: string;
  text: string;
  tables: StudyTable[];
  questions: Question[];
  lot?: Lot;
};
export type Sheet = {
  id: string;
  calibrated: boolean;
  reviewed: boolean;
  source: string;
  paths?: DrawingPath[];
  walls: [Point3, Point3][];
  // Optional source details keep pre-existing study snapshots readable.
  wallThickness?: number[] | null;
  doors?: Level['architecture']['doors'] | null;
  windows?: Level['architecture']['windows'] | null;
  furniture?: Level['architecture']['furniture'] | null;
  trays?: Level['cable_trays'] | null;
  scaleReference?: Level['calibration_reference'] | null;
  metresPerUnit?: number | null;
  rooms: { id?: string; type?: string; name: string; polygon: Point3[] }[];
  devices: {
    lot: Lot;
    x: number;
    y: number;
    target: string;
    id?: string;
    code?: string;
    label?: string;
    reference?: string;
    room?: string;
    cable?: string;
    length?: number | null;
    routeStatus?: string;
    rotationDeg?: number | null;
    coverageType?: Level['devices'][number]['coverage']['type'] | null;
    route?: Point3[] | null;
    manualRoute?: boolean | null;
  }[];
  image: Level['base_image'];
};
export type FactBase = {
  project: string;
  projectId: string;
  projectRevision: number;
  chapters: Chapter[];
  sheets: Sheet[];
  deviceCount: number;
  roomCount: number;
  cableMetres: number;
  missingRoutes: number;
  subtotal: number;
  tax: number;
  taxPercent?: number;
  total: number;
  counts: Partial<Record<Lot, number>>;
};
export type Study = {
  id: string;
  title: string;
  author: string;
  template: number;
  created: string;
  scope: Scope;
  facts: FactBase;
  edits: Record<string, string>;
  headings: Record<string, string>;
  answers: Record<string, string>;
  custom: Chapter[];
  order: string[];
  records?: Record<string, string[][]>;
  markdown?: string | null;
  document?: ReportDocument | null;
  illustrations?: Record<string, { label: string; png: string }>;
  images?: Record<string, string>;
};
export type Version = { number: number; date: string; author: string; projectRevision: number };
export type Stored = { study: Study; revision: number; updated: string; issues: Version[] };
export type Suggestion = { section: string; reason: string; wording: string; evidence: string };
export function scopeFor(scene: Scene, lots: Lot[] = []): Scope {
  return {
    lots: [...new Set(lots)],
    floors: scene.levels.map((l) => l.level_id),
    phase: 'Avant-projet détaillé',
    design: false,
    extras: [],
    lightingAllowance: false,
    plans: true,
    overlay: false,
  };
}
const field = (key: string, label: string, hint: string): Question => ({ key, label, hint });
const quantity = (n: number, unit: string) => decimal(n) + ' ' + unit;
const table = (title: string, columns: string[], rows: string[][]): StudyTable => ({ title, columns, rows });
const trades: Record<Lot, { method: string; brief: string; test: string }> = {
  VDI: {
    method:
      'Le réseau dessert les postes de travail et les points d’accès depuis les baies de brassage. Les prises doubles sont décomptées par appareillage et par port.',
    brief: 'Topologie, capacité des commutateurs et budget PoE',
    test: 'Certification des liaisons cuivre et relevé de couverture Wi-Fi',
  },
  SSI: {
    method:
      'L’étude décrit les dispositifs de détection, de déclenchement et de diffusion par niveau. La classification et les interfaces de mise en sécurité sont établies par le responsable de l’étude.',
    brief: 'Classement du bâtiment et référentiels applicables',
    test: 'Essais fonctionnels et procès-verbal de réception SSI',
  },
  SONO: {
    method:
      'La distribution sonore est étudiée par zone d’écoute. Les enceintes implantées, groupes de commande et sorties d’amplification sont identifiés séparément.',
    brief: 'Zones d’écoute, canaux et capacité des amplificateurs',
    test: 'Mesures acoustiques et essai des commandes par zone',
  },
  CCTV: {
    method: 'L’implantation est examinée selon les usages des espaces et les champs à couvrir.',
    brief: 'Champs utiles, occultations et conservation des images',
    test: 'Vérification des champs et des masques sur site',
  },
  CTRL_ACCES: {
    method: 'Les points de contrôle sont rattachés aux accès et aux usages prévus.',
    brief: 'Portes contrôlées, autorisations et interfaces',
    test: 'Essais des lecteurs et des commandes de sortie',
  },
  INTRUSION: {
    method: 'Les points de détection sont répartis par local et par ouvrant.',
    brief: 'Zones de surveillance et conditions d’occupation',
    test: 'Essai de détection par zone',
  },
  GTB: {
    method: 'Les passerelles, capteurs et actionneurs sont regroupés selon les fonctions du bâtiment.',
    brief: 'Liste de points, passerelles et interfaces',
    test: 'Essai point par point et réception des scénarios',
  },
  AV: {
    method: 'Les sources, liaisons et dispositifs de restitution sont recensés par espace.',
    brief: 'Sources, sorties et usages audiovisuels',
    test: 'Essai de chaque chaîne de diffusion',
  },
  INTERPHONIE: {
    method: 'Les entrées équipées sont associées aux postes de réception prévus.',
    brief: 'Correspondance entre platines et postes',
    test: 'Appel et réception par entrée',
  },
  ECLAIRAGE: {
    method:
      'Les luminaires et commandes sont relevés par local. Les passerelles domotiques éventuelles figurent parmi les interfaces.',
    brief: 'Circuits, commandes marche/arrêt, variateurs et passerelles',
    test: 'Essai des commandes, intensités et scénarios',
  },
};
function specialist(lot: Lot, levels: Level[]): StudyTable[] {
  const rows = levels.map((l) => {
    const d = l.devices.filter((item) => item.lot === lot);
    const n = (...codes: string[]) => d.filter((item) => codes.includes(item.symbol_code)).length;
    if (lot === 'VDI')
      return [l.level_id, String(n('RJ45')), String(2 * n('RJ45')), String(n('AP')), String(n('RACK'))];
    if (lot === 'SSI') return [l.level_id, String(n('SMOKE', 'HEAT')), String(n('DM')), String(n('SOUNDER'))];
    return [
      l.level_id,
      String(n('SPEAKER')),
      String(n('WALLSPK')),
      String(new Set(d.map((v) => v.room_id).filter(Boolean)).size),
    ];
  });
  if (lot === 'VDI')
    return [
      table(
        'Terminaisons et équipements actifs',
        ['Niveau', 'Prises doubles', 'Ports de prise', 'Points Wi-Fi', 'Baies'],
        rows,
      ),
    ];
  if (lot === 'SSI')
    return [
      table(
        'Répartition de la détection et de l’alarme',
        ['Niveau', 'Détecteurs', 'Déclencheurs', 'Diffuseurs'],
        rows,
      ),
    ];
  if (lot === 'SONO')
    return [table('Composants installés', ['Niveau', 'HP plafond', 'HP muraux', 'Locaux équipés'], rows)];
  return [];
}
function lotChapter(lot: Lot, levels: Level[]): Chapter {
  const rows: string[][] = [];
  levels.forEach((l) => {
    const groups = new Map<string, number>(),
      rooms = new Map(l.architecture.rooms.map((r) => [r.id, r.name]));
    for (const d of l.devices.filter((d) => d.lot === lot)) {
      const room = (d.room_id && rooms.get(d.room_id)) || 'Hors local';
      const key = JSON.stringify([room, CATALOG[d.symbol_code].label]);
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    groups.forEach((count, key) => rows.push([l.level_id, ...JSON.parse(key), String(count)]));
  });
  const spec = trades[lot];
  const questions = [
    field('design', spec.brief, 'Renseigner les choix et leur justification.'),
    field('test', spec.test, 'Indiquer le critère, le responsable et le résultat disponible.'),
  ];
  if (lot === 'VDI')
    questions.push(
      field(
        'reserve',
        'Ports libres, réserve et licences',
        'Distinguer ports installés, réserves et abonnements.',
      ),
    );
  if (lot === 'SSI')
    questions.push(
      field(
        'interfaces',
        'Matrice de mise en sécurité',
        'Événement, action attendue, lot responsable et essai.',
      ),
      field(
        'options',
        'Compléments et options',
        'Préciser la portée des équipements complémentaires et leur chiffrage.',
      ),
    );
  if (lot === 'SONO')
    questions.push(
      field(
        'groups',
        'Affectation des zones et des kits',
        'Indiquer les locaux, la commande, le canal et le contenu de chaque kit.',
      ),
    );
  return {
    id: lot,
    lot,
    title: lotTitle(lot),
    text:
      spec.method +
      (rows.length
        ? ''
        : ' Aucun équipement implanté dans le périmètre sélectionné. Le besoin reste à renseigner.'),
    questions,
    tables: [
      ...specialist(lot, levels),
      table('Nomenclature par local', ['Niveau', 'Local', 'Équipement', 'Qté'], rows),
    ],
  };
}
type EquipmentReferences = Pick<ReturnType<typeof estimateProject>['rows'][number], 'code' | 'label' | 'reference'>[];
function sheetDevices(l: Level, scope: Scope, equipment: EquipmentReferences): Sheet['devices'] {
  const references = new Map(equipment.map((row) => [row.code, row]));
  return l.devices
    .filter((d) => scope.lots.includes(d.lot))
    .map((d) => ({
      lot: d.lot,
      id: d.id,
      code: d.symbol_code,
      label: references.get(d.symbol_code)?.label ?? CATALOG[d.symbol_code]?.label ?? d.symbol_code,
      reference: references.get(d.symbol_code)?.reference ?? '',
      room: l.architecture.rooms.find((r) => r.id === d.room_id)?.name ?? '',
      cable: d.cable.type,
      length: l.calibrated ? d.cable.calc_length_m : null,
      routeStatus: d.cable.override ? 'manual' : d.cable.status,
      rotationDeg: d.rotation_deg,
      coverageType: d.coverage.type,
      route: d.cable.route.map((p) => [...p] as Point3),
      manualRoute: !!d.cable.override,
      x: d.position.x,
      y: d.position.y,
      target: d.cable.target_rack ?? d.cable.target_control ?? '',
    }));
}
export function enrichLegacySheet(study: Study, scene: Scene, revision: number): Study {
  if (study.facts.projectRevision !== revision || study.facts.projectId !== scene.project_id) return study;
  let changed = false;
  const equipment = estimateProject(scene).rows;
  const sheets = study.facts.sheets.map((sheet) => {
    const level = scene.levels.find((l) => l.level_id === sheet.id);
    if (!level) return sheet;
    const source = floorSheet(level, study.scope, equipment);
    let sheetChanged = false;
    const fillMissing = <T extends object>(saved: T, original: T): T => {
      const result = { ...saved };
      let filled = false;
      for (const key of Object.keys(original) as (keyof T)[]) {
        if (result[key] == null && original[key] != null) {
          result[key] = original[key];
          filled = true;
        }
      }
      if (filled) sheetChanged = true;
      return filled ? result : saved;
    };
    const key = (d: Sheet['devices'][number]) => JSON.stringify([d.lot, d.x, d.y, d.target]);
    const byPosition = new Map<string, Sheet['devices']>();
    for (const d of source.devices) {
      const id = key(d),
        group = byPosition.get(id) ?? [];
      group.push(d);
      byPosition.set(id, group);
    }
    const devices = sheet.devices.map((d) => {
      const candidates = byPosition.get(key(d))?.filter((candidate) =>
        (!d.id || candidate.id === d.id) && (!d.code || candidate.code === d.code),
      );
      // An ambiguous old point has no unique equipment identity.
      if (candidates?.length !== 1) return d;
      // A saved null length is a deliberate unknown, not missing metadata.
      const { length, ...metadata } = candidates[0];
      return fillMissing(d, { ...metadata, ...(d.length === undefined ? { length } : {}) });
    });
    const rooms = sheet.rooms.map((r) => {
      const candidates = source.rooms.filter((other) =>
        r.name === other.name && JSON.stringify(r.polygon) === JSON.stringify(other.polygon),
      );
      return candidates.length === 1 ? fillMissing(r, candidates[0]) : r;
    });
    // Wall widths and openings are meaningful only for this exact stored geometry.
    const geometryMatches = JSON.stringify(sheet.walls) === JSON.stringify(source.walls) &&
      JSON.stringify(sheet.rooms.map(({ name, polygon }) => ({ name, polygon }))) ===
      JSON.stringify(source.rooms.map(({ name, polygon }) => ({ name, polygon })));
    const enriched = geometryMatches
      ? fillMissing(sheet, {
          ...sheet,
          paths: source.paths,
          wallThickness: source.wallThickness,
          doors: source.doors,
          windows: source.windows,
          furniture: source.furniture,
          trays: source.trays,
          scaleReference: source.scaleReference,
          metresPerUnit: source.metresPerUnit,
        })
      : sheet;
    if (!sheetChanged) return sheet;
    changed = true;
    return { ...enriched, devices, rooms };
  });
  return changed ? { ...study, facts: { ...study.facts, sheets } } : study;
}
function floorSheet(l: Level, scope: Scope, equipment: EquipmentReferences): Sheet {
  return structuredClone({
    id: l.level_id,
    calibrated: l.calibrated,
    reviewed: l.reviewed,
    source: l.source ? 'Plan source · page ' + l.source.page : 'Géométrie du studio',
    paths: architecturePaths(l).filter((p) => p.layer !== 'LOCAUX'),
    walls: l.architecture.walls.map((w) => [w.p1, w.p2]),
    wallThickness: l.architecture.walls.map((w) => w.thickness),
    doors: l.architecture.doors.map(({ id, position, width, rotation_deg, swing_side, is_exit, controlled, exterior }) =>
      ({ id, position, width, rotation_deg, swing_side: swing_side ?? 'left', is_exit, controlled, exterior })),
    windows: (l.architecture.windows ?? []).map(({ id, position, width, rotation_deg }) =>
      ({ id, position, width, rotation_deg })),
    furniture: (l.architecture.furniture ?? []).map(({ id, position, width, depth, rotation_deg, kind, label }) =>
      ({ id, position, width, depth, rotation_deg, kind, label })),
    trays: l.cable_trays.map(({ id, points, width_mm, generated }) =>
      ({ id, points, width_mm, generated: !!generated })),
    scaleReference: l.calibration_reference ?? null,
    metresPerUnit: metricFactor(l),
    rooms: l.architecture.rooms.map((r) => ({ id: r.id, type: r.type, name: r.name, polygon: r.polygon })),
    devices: sheetDevices(l, scope, equipment),
    image: scope.overlay ? l.base_image : null,
  });
}
export function projectFacts(scene: Scene, revision: number, scope: Scope): FactBase {
  if (!scope.lots.length || !scope.floors.length) throw Error('Sélectionnez au moins un lot et un niveau.');
  const levels = scene.levels.filter((l) => scope.floors.includes(l.level_id));
  if (levels.length !== scope.floors.length || scope.lots.some((l) => !lotKeys.includes(l)))
    throw Error('Le périmètre contient un lot ou un niveau introuvable.');
  const selected = levels.map((l) => ({
    ...l,
    devices: l.devices.filter((d) => scope.lots.includes(d.lot)),
  }));
  const settings = { ...defaults, ...scene.estimate };
  const quote = estimateProject({
    ...scene,
    levels: selected,
    estimate: {
      ...settings,
      design_hours: scope.design ? settings.design_hours : 0,
      lighting_cable_m:
        scope.lightingAllowance && scope.lots.includes('ECLAIRAGE') ? settings.lighting_cable_m : 0,
      extras: (settings.extras ?? []).filter((e) => scope.extras.includes(e.id)),
    },
  });
  const sheets = selected.map((l) => floorSheet(l, scope, quote.rows));
  const devices = selected.flatMap((l) => l.devices),
    counts: FactBase['counts'] = {};
  devices.forEach((d) => {
    counts[d.lot] = (counts[d.lot] ?? 0) + 1;
  });
  const roomCount = sheets.reduce((n, l) => n + l.rooms.length, 0);
  const quantities = quote.rows.map((r) => [
    r.label,
    String(r.qty),
    fcfa(r.unit_xof),
    fcfa(r.material),
    fcfa(r.labour),
    [basisLabels[r.basis], r.reference, r.price_date].filter(Boolean).join(' · '),
  ]);
  for (const r of quote.extras)
    quantities.push([
      r.label,
      String(r.qty),
      fcfa(r.unit_xof),
      fcfa(r.material),
      fcfa(r.labour),
      'Poste commun affecté · ' + basisLabels[r.basis],
    ]);
  const totals = [
    ['Matériel', fcfa(quote.supplies)],
    ['Pose des équipements', fcfa(quote.labour)],
    ['Câbles CFA et éclairage', fcfa(quote.cable)],
    ['Étude et plans', fcfa(quote.design)],
    ['Total HT', fcfa(quote.subtotal)],
    ['TVA · ' + decimal(settings.tax_percent) + ' %', fcfa(quote.tax)],
    ['Total TTC', fcfa(quote.total)],
  ];
  const scopeNames = scope.lots.map(lotTitle).join(', ');
  const links = selected.flatMap((l) => {
    const groups = new Map<string, number>(),
      byId = new Map(l.devices.map((d) => [d.id, d]));
    for (const device of l.devices.filter((d) => d.cable.type)) {
      const target = device.cable.target_rack ?? device.cable.target_control;
      const targetDevice = target ? byId.get(target) : undefined;
      const name = targetDevice
        ? CATALOG[targetDevice.symbol_code].label
        : target
          ? 'Interface hors périmètre'
          : 'À déterminer';
      const key = JSON.stringify([l.level_id, LOTS[device.lot].short, name]);
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    return Array.from(groups, ([k, n]) => [...JSON.parse(k), String(n)]);
  });
  const chapters: Chapter[] = [
    {
      id: 'brief',
      title: 'Présentation du projet',
      text:
        'La présente étude porte sur ' +
        scene.name +
        '. Elle couvre ' +
        scopeNames +
        ' pour les niveaux ' +
        scope.floors.join(', ') +
        '. Le dossier rassemble les choix techniques, les quantités issues des plans et les éléments à confirmer avant exécution.',
      tables: [
        table(
          'Niveaux étudiés',
          ['Niveau', 'Locaux', 'Équipements', 'Échelle'],
          sheets.map((s) => [
            s.id,
            String(s.rooms.length),
            String(s.devices.length),
            s.calibrated ? 'Calibrée' : 'À calibrer',
          ]),
        ),
      ],
      questions: [
        field(
          'usage',
          'Programme et occupation',
          'Préciser les usages du bâtiment et les besoins du maître d’ouvrage.',
        ),
        field(
          'references',
          'Références applicables',
          'Indiquer les textes, éditions et champ d’application retenus.',
        ),
        field(
          'site',
          'Site et maître d’ouvrage',
          'Renseigner le site, le client et les destinataires du dossier.',
        ),
      ],
    },
    ...scope.lots.map((lot) => lotChapter(lot, selected)),
    {
      id: 'synoptic',
      title: 'Synoptique et interfaces',
      text: 'Les destinations ci-dessous proviennent du routage de pré-étude. Le bureau d’études peut préciser les connexions fonctionnelles et leur statut.',
      tables: [
        table('Destinations des liaisons proposées', ['Niveau', 'Lot', 'Destination', 'Liaisons'], links),
      ],
      questions: [],
    },
    {
      id: 'cables',
      title: 'Câblage et métrés',
      text: 'Les longueurs proviennent des liaisons calculées aux niveaux calibrés. Les liaisons sans métré restent à compléter. Les quantités d’achat dépendent des conditionnements et réserves retenus.',
      tables: [
        table(
          'Carnet de câbles',
          ['Niveau', 'Lot', 'Type de câble', 'Métré estimé', 'Sans métré'],
          selected.flatMap((l) =>
            scope.lots.flatMap((lot) => {
              const groups = new Map<string, { m: number; missing: number; known: number }>();
              l.devices
                .filter((d) => d.lot === lot && d.cable.type)
                .forEach((d) => {
                  const k = d.cable.type,
                    g = groups.get(k) ?? { m: 0, missing: 0, known: 0 };
                  if (l.calibrated && d.cable.calc_length_m != null) {
                    g.m += d.cable.calc_length_m;
                    g.known++;
                  } else g.missing++;
                  groups.set(k, g);
                });
              return Array.from(groups, ([k, g]) => [
                l.level_id,
                LOTS[lot].short,
                k,
                g.known ? quantity(g.m, 'm') : 'À mesurer',
                String(g.missing),
              ]);
            }),
          ),
        ),
      ],
      questions: [
        field(
          'purchase',
          'Réserves et conditionnement',
          'Indiquer le métrage posé, la réserve et les longueurs achetées.',
        ),
      ],
    },
    {
      id: 'budget',
      title: 'Estimatif budgétaire',
      text:
        'L’estimatif en francs CFA couvre les équipements des niveaux et lots sélectionnés. Les postes communs retenus sont comptés une fois. Les prix et durées de pose suivent la base du devis du projet.' +
        (quote.unrouted ? ' Le montant du câblage est partiel.' : ''),
      tables: [
        table(
          'Détail des prix',
          ['Désignation', 'Qté', 'PU HT', 'Matériel HT', 'Pose HT', 'Source du prix'],
          quantities,
        ),
        table('Synthèse en XOF', ['Poste', 'Montant'], totals),
      ],
      questions: [
        field(
          'terms',
          'Hypothèses de prix et options',
          'Indiquer les frais, validités et récurrences éventuelles.',
        ),
      ],
    },
    {
      id: 'works',
      title: 'Exécution et réception',
      text: 'Le programme de travaux est à coordonner avec les autres corps d’état. Les essais ci-dessous sont prévus pour la réception des lots retenus.',
      tables: [
        table(
          'Essais à prévoir',
          ['Lot', 'Objet de la réception'],
          scope.lots.map((l) => [LOTS[l].name, trades[l].test]),
        ),
      ],
      questions: [
        field(
          'schedule',
          'Planning et intervenants',
          'Préciser les phases, les dépendances, les durées et les responsables.',
        ),
        field(
          'records',
          'Procès-verbaux et résultats',
          'Référencer les mesures réalisées et les réserves ouvertes.',
        ),
      ],
    },
  ];
  if (scope.plans)
    chapters.push({
      id: 'plans',
      title: 'Plans en annexe',
      text: 'Implantation des équipements du périmètre par niveau. Chaque figure reprend la géométrie du projet à la révision indiquée.',
      tables: [],
      questions: [],
    });
  return {
    project: scene.name,
    projectId: scene.project_id,
    projectRevision: revision,
    chapters,
    sheets,
    deviceCount: devices.length,
    roomCount,
    cableMetres: quote.cableMetres + quote.calculatedLightingMetres,
    missingRoutes: quote.unrouted,
    counts,
    subtotal: quote.subtotal,
    tax: quote.tax,
    taxPercent: settings.tax_percent,
    total: quote.total,
  };
}
export function newStudy(scene: Scene, revision: number, scope: Scope, author: string): Study {
  const facts = projectFacts(scene, revision, scope);
  return {
    id: uid('etude'),
    title: 'Étude technique CFA',
    author,
    created: new Date().toISOString(),
    scope,
    template: 1,
    facts,
    edits: {},
    headings: {},
    answers: {},
    custom: [],
    order: facts.chapters.map((c) => c.id),
  };
}
function budgetReportTable(table: StudyTable): StudyTable {
  // Keep the stored price evidence and positional registers intact; omit provenance from the report.
  const indexes = table.columns.flatMap((column, index) =>
    ['Source du prix', 'Source et date'].includes(column) ? [] : [index],
  );
  if (indexes.length === table.columns.length) return table;
  return {
    ...table,
    columns: indexes.map((index) => table.columns[index]),
    rows: table.rows.map((row) => indexes.map((index) => row[index])),
  };
}
export function chaptersOf(study: Study): Chapter[] {
  const all = [...study.facts.chapters, ...study.custom],
    byId = new Map(all.map((c) => [c.id, c]));
  const ids = new Set([...study.order, ...all.map((c) => c.id)]);
  return [...ids].flatMap((id) => {
    const c = byId.get(id);
    return c
      ? [
          {
            ...c,
            title: study.headings[id] ?? c.title,
            text: study.edits[id] ?? c.text,
            tables: [...c.tables, ...engineeringTables(study, id)].map((table) =>
              id === 'budget' ? budgetReportTable(table) : table,
            ),
          },
        ]
      : [];
  });
}
export function refreshStudy(study: Study, scene: Scene, revision: number, scope: Scope): Study {
  const facts = projectFacts(scene, revision, scope);
  return {
    ...study,
    scope,
    facts,
    order: [...new Set([...study.order, ...facts.chapters.map((c) => c.id)])],
  };
}
export function refreshChanges(previous: FactBase, next: FactBase): string[] {
  const old = new Map(previous.chapters.map((c) => [c.id, c]));
  const changed = next.chapters
    .filter((c) => JSON.stringify(c) !== JSON.stringify(old.get(c.id)))
    .map((c) => c.title);
  const ids = new Set(next.chapters.map((c) => c.id));
  previous.chapters.filter((c) => !ids.has(c.id)).forEach((c) => changed.push(c.title + ' (retiré)'));
  if (JSON.stringify(previous.sheets) !== JSON.stringify(next.sheets) && !changed.includes('Plans en annexe'))
    changed.push('Géométrie et implantations');
  return changed;
}
export function missingQuestions(s: Study, c: Chapter) {
  return c.questions.filter((q) => !s.answers[c.id + '.' + q.key]?.trim());
}
