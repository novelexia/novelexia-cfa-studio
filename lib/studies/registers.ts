import { LOTS, type Lot } from '../scene';
import { fcfa } from '../estimate';
import type { Study, StudyTable } from './model';

type Column = { name: string; type?: 'number' | 'lot' | 'floor'; choices?: string[] };
type Register = { key: string; section: string; title: string; singular: string; columns: Column[] };
const col = (name: string): Column => ({ name });
const num = (name: string): Column => ({ name, type: 'number' });
const lot: Column = { name: 'Lot', type: 'lot' };
export const registers: Register[] = [
  {
    key: 'switches',
    section: 'VDI',
    title: 'Affectation des commutateurs',
    singular: 'un commutateur',
    columns: [
      col('Commutateur'),
      col('Niveau / baie'),
      num('Ports disponibles'),
      num('Ports demandés'),
      num('PoE disponible (W)'),
      num('PoE demandé (W)'),
    ],
  },
  {
    key: 'effects',
    section: 'SSI',
    title: 'Matrice de cause et effet',
    singular: 'une interface SSI',
    columns: [
      col('Zone / événement'),
      col('Réponse attendue'),
      col('Lot responsable'),
      col('Essai et référence'),
    ],
  },
  {
    key: 'zones',
    section: 'SONO',
    title: 'Zones d’écoute et amplification',
    singular: 'une zone audio',
    columns: [
      col('Zone'),
      col('Locaux desservis'),
      col('Groupe de commande'),
      col('Sortie ampli'),
      num('Enceintes'),
      col('Objectif ou mesure'),
    ],
  },
  {
    key: 'links',
    section: 'synoptic',
    title: 'Interfaces définies par le bureau d’études',
    singular: 'une interface',
    columns: [
      lot,
      col('Source'),
      col('Destination'),
      col('Fonction'),
      { name: 'Statut', choices: ['Proposée', 'Documentée'] },
    ],
  },
  {
    key: 'costs',
    section: 'budget',
    title: 'Compléments chiffrés de l’étude',
    singular: 'un poste de chiffrage',
    columns: [
      col('Désignation'),
      lot,
      col('Unité'),
      num('Quantité'),
      num('PU HT (XOF)'),
      num('Pose unitaire HT (XOF)'),
      { name: 'Traitement', choices: ['Base', 'Option retenue', 'Option non retenue', 'Abonnement annuel'] },
      col('Source et date'),
      { name: 'Niveau affecté', type: 'floor' },
    ],
  },
  {
    key: 'tasks',
    section: 'works',
    title: 'Planning prévisionnel',
    singular: 'une phase',
    columns: [
      col('Phase'),
      lot,
      num('Semaine de début'),
      num('Durée (semaines)'),
      col('Dépendance'),
      col('Responsable'),
    ],
  },
  {
    key: 'acceptance',
    section: 'works',
    title: 'Registre de réception',
    singular: 'un essai',
    columns: [
      lot,
      col('Objet de l’essai'),
      col('Critère'),
      { name: 'Statut', choices: ['Prévu', 'Mesuré', 'À reprendre'] },
      col('Résultat / preuve'),
    ],
  },
];
export const numberValue = (s: string | undefined) =>
  s?.trim() && Number.isFinite(Number(s)) && Number(s) >= 0 ? Number(s) : null;
export function relevant(s: Study, r: Register) {
  const idx = r.columns.findIndex((c) => c.type === 'lot');
  const floor = r.columns.findIndex((c) => c.type === 'floor');
  return (s.records?.[r.key] ?? []).filter(
    (row) =>
      (idx < 0 || row[idx] === 'Commun' || s.scope.lots.includes(row[idx] as Lot)) &&
      (floor < 0 || !row[floor] || row[floor] === 'Tous les niveaux' || s.scope.floors.includes(row[floor])),
  );
}
function amount(row: string[]) {
  const qty = numberValue(row[3]),
    unit = numberValue(row[4]),
    pose = numberValue(row[5] || '0');
  return qty === null || unit === null || pose === null ? null : Math.round(qty * (unit + pose));
}
export function studyTotals(s: Study) {
  const costs = relevant(s, registers.find((r) => r.key === 'costs')!);
  let additions = 0,
    optional = 0,
    annual = 0,
    unpriced = 0;
  costs.forEach((row) => {
    const v = amount(row);
    if (v === null) {
      unpriced++;
      return;
    }
    if (row[6] === 'Option non retenue') optional += v;
    else if (row[6] === 'Abonnement annuel') annual += v;
    else additions += v;
  });
  const subtotal = s.facts.subtotal + additions;
  const tax = Math.round(
    (subtotal * (s.facts.taxPercent ?? (s.facts.subtotal ? (100 * s.facts.tax) / s.facts.subtotal : 0))) /
      100,
  );
  return { subtotal, tax, total: subtotal + tax, additions, optional, annual, unpriced };
}
export function engineeringTables(s: Study, id: string): StudyTable[] {
  const tables: StudyTable[] = [];
  for (const r of registers.filter((r) => r.section === id)) {
    const rows = relevant(s, r);
    if (!rows.length) continue;
    const columns = r.columns.map((c) => c.name);
    if (r.key === 'costs') columns.push('Total HT');
    if (r.key === 'switches') columns.push('Marge ports / PoE');
    const display = rows.map((row) => {
      const values = r.columns.map((c, i) =>
        c.type === 'lot' && Object.hasOwn(LOTS, row[i])
          ? LOTS[row[i] as Lot].short
          : row[i] || (c.type === 'floor' ? 'Tous les niveaux' : 'À renseigner'),
      );
      if (r.key === 'costs') {
        const v = amount(row);
        values.push(v === null ? 'À chiffrer' : fcfa(v));
      }
      if (r.key === 'switches') {
        const diff = (a: number, b: number) =>
          numberValue(row[a]) === null || numberValue(row[b]) === null
            ? '?'
            : String(Number(row[a]) - Number(row[b]));
        values.push(diff(2, 3) + ' ports / ' + diff(4, 5) + ' W');
      }
      return values;
    });
    tables.push({ title: r.title, columns, rows: display });
  }
  if (id === 'budget' && (s.records?.costs ?? []).length) {
    const t = studyTotals(s);
    tables.push({
      title: 'Budget consolidé du dossier',
      columns: ['Poste', 'Montant'],
      rows: [
        ['Base du devis projet HT', fcfa(s.facts.subtotal)],
        ['Compléments retenus HT', fcfa(t.additions)],
        ['Total dossier HT', fcfa(t.subtotal)],
        ['TVA', fcfa(t.tax)],
        ['Total dossier TTC', fcfa(t.total)],
        ['Options restantes HT', fcfa(t.optional)],
        ['Abonnements annuels HT', fcfa(t.annual)],
        ['Postes à chiffrer', String(t.unpriced)],
      ],
    });
  }
  return tables;
}

export function diagramLinks(s: Study): string[][] {
  const declared = relevant(s, registers.find((r) => r.key === 'links')!)
    .filter((r) => r[1] && r[2])
    .map((r) => [r[1], r[2], r[4] || 'Proposée']);
  const routed = s.facts.chapters.find((c) => c.id === 'synoptic')?.tables[0]?.rows ?? [];
  return [...declared, ...routed.map((r) => [r[0] + ' · ' + r[1], r[2], r[3] + ' liaisons proposées'])];
}
