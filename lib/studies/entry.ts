import { LOTS, type Lot, type Scene } from '../scene';
import { scopeFor, type Scope, type Stored } from './model';
import type { Repository, StudyList } from './repository';

type EntryRepository = Pick<Repository, 'list' | 'load'>;
export type StudyEntry = {
  scope: Scope;
  initial: Stored | null;
  freeDocuments: StudyList;
  intent: 'explicit' | 'new' | 'resume' | 'create';
};

function sameSet(left: readonly string[], right: readonly string[]) {
  const a = new Set(left), b = new Set(right);
  return a.size === b.size && [...a].every((value) => b.has(value));
}

/** An explicit study link may open a free document, but never cross a project boundary. */
export function projectStudy(stored: Stored, projectId: string, studyId?: string): Stored {
  if (stored?.study?.facts?.projectId !== projectId || (studyId && stored.study.id !== studyId))
    throw Error('Ce dossier ne correspond pas au projet ouvert. Revenez au projet pour choisir son étude.');
  return stored;
}

export function matchesStudyEntry(stored: Stored, projectId: string, scope: Scope, matchLots = true, matchFloors = true) {
  const study = stored?.study;
  return study?.facts?.projectId === projectId && study.markdown == null
    && Array.isArray(study.scope?.lots) && Array.isArray(study.scope?.floors)
    && Array.isArray(study.facts.sheets)
    && (!matchLots || sameSet(study.scope.lots, scope.lots))
    && (!matchFloors || sameSet(study.scope.floors, scope.floors))
    && sameSet(study.facts.sheets.map((sheet) => sheet.id), study.scope.floors);
}

/** Resume a linked dossier for the Studio's selection. Old source revisions remain
 * eligible: StudyWorkspace is responsible for presenting the source refresh. */
export async function resolveStudyEntry(scene: Scene, params: URLSearchParams, repo: EntryRepository): Promise<StudyEntry> {
  const lots = (params.get('lots') ?? '').split(',').filter((lot): lot is Lot => Object.hasOwn(LOTS, lot));
  const scope = scopeFor(scene, lots), explicit = params.get('study')?.trim();
  if (explicit) {
    return { scope, initial: projectStudy(await repo.load(explicit), scene.project_id, explicit), freeDocuments: [], intent: 'explicit' };
  }
  if (params.get('new') === '1') return { scope, initial: null, freeDocuments: [], intent: 'new' };

  const rows = [...await repo.list()].sort((a, b) => b.updated.localeCompare(a.updated) || a.id.localeCompare(b.id));
  const freeDocuments: StudyList = [];
  // The repository list intentionally contains only metadata. Read a bounded
  // batch at a time, stopping once the most recent compatible dossier is known.
  for (let offset = 0; offset < rows.length; offset += 6) {
    const batch = rows.slice(offset, offset + 6);
    const records = await Promise.all(batch.map((row) => repo.load(row.id)));
    for (let index = 0; index < records.length; index++) {
      const stored = records[index], row = batch[index];
      if (stored?.study?.id !== row.id || stored?.study?.facts?.projectId !== scene.project_id) continue;
      if (stored.study.markdown != null) {
        freeDocuments.push(row);
        continue;
      }
      // Studio supplies lots, not a replacement floor selection. Preserve the
      // dossier's scope even when floors have since been added to or removed
      // from the source; the refresh dialog reconciles those changes explicitly.
      if (matchesStudyEntry(stored, scene.project_id, scope, params.has('lots'), false))
        return { scope: { ...scope, floors: [...stored.study.scope.floors] }, initial: stored, freeDocuments, intent: 'resume' };
    }
  }
  return { scope, initial: null, freeDocuments, intent: 'create' };
}

/** Readiness describes the existing geometry flags. It is not an engineering approval. */
export function studySourceReview(scene: Scene, revision: number, scope: Scope) {
  const selected = new Set(scope.floors), lots = new Set(scope.lots);
  const floors = scene.levels.filter((floor) => selected.has(floor.level_id)).map((floor) => ({
    id: floor.level_id,
    calibrated: floor.calibrated,
    reviewed: floor.reviewed,
    devices: floor.devices.filter((device) => lots.has(device.lot)).length,
  }));
  const missingFloors = [...selected].filter((id) => !floors.some((floor) => floor.id === id));
  return {
    revision, floors, missingFloors,
    devices: floors.reduce((sum, floor) => sum + floor.devices, 0),
    calibrated: floors.filter((floor) => floor.calibrated).length,
    reviewed: floors.filter((floor) => floor.reviewed).length,
    geometryReady: !!lots.size && !!floors.length && !missingFloors.length
      && floors.every((floor) => floor.calibrated && floor.reviewed),
  };
}
