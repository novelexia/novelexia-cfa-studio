import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { accountFetch, accountMessage } from '@/lib/account-client';
import type { Scene } from '@/lib/scene';
import { parseScene } from '@/lib/validation';
import { newStudy, type Stored, type Scope } from '@/lib/studies/model';
import { projectStudy, resolveStudyEntry, studySourceReview, type StudyEntry } from '@/lib/studies/entry';
import { localRepository, onlineRepository } from '@/lib/studies/repository';
import { useAccount } from '../AccountGate';
import StudyWorkspace, { type ProjectVersion } from './StudyWorkspace';
import { ScopeForm } from './Controls';

export default function StudiesPage() {
  const { user, preview } = useAccount(),
    params = useMemo(() => new URLSearchParams(location.search), []);
  const project = params.get('project') ?? '';
  const repo = useMemo(
    () => (preview ? localRepository(project, user.id) : onlineRepository(project)),
    [preview, project, user.id],
  );
  const loadProject = useCallback(async () => {
    if (!project) throw Error('Ouvrez les études depuis un projet enregistré.');
    const r = await accountFetch<{ scene: unknown; revision: number }>(
      '/api/projects?id=' + encodeURIComponent(project),
    );
    const scene = parseScene(r.scene);
    if (scene.project_id !== project || !Number.isSafeInteger(r.revision) || r.revision < 1)
      throw Error('La source reçue ne correspond pas au projet enregistré. Revenez au Studio pour le rouvrir.');
    return { scene, revision: r.revision };
  }, [project]);
  const [data, setData] = useState<(StudyEntry & { project: ProjectVersion }) | null>(
      null,
    ),
    [error, setError] = useState(''),
    [openingStudy, setOpeningStudy] = useState('');
  const opening = useRef(false);
  useEffect(() => {
    let active = true;
    async function load() {
      const p = await loadProject();
      const entry = await resolveStudyEntry(p.scene, params, repo);
      if (active) {
        if (entry.initial) history.replaceState(null, '', '/etudes?' + new URLSearchParams({ project, study: entry.initial.study.id }));
        setData({ project: p, ...entry });
      }
    }
    load().catch((e) => {
      if (active) setError(accountMessage(e));
    });
    return () => {
      active = false;
    };
  }, [repo, loadProject, params, project]);
  if (!data)
    return (
      <main className="st-loading">
        {error || 'Ouverture des études…'} {error && <a href="/dashboard">Mes projets</a>}
      </main>
    );
  const enter = (s: Stored) => {
    projectStudy(s, project);
    history.replaceState(null, '', '/etudes?' + new URLSearchParams({ project, study: s.study.id }));
    setData((value) => value ? { ...value, initial: s } : value);
  };
  const openFreeDocument = async (id: string) => {
    if (opening.current) return;
    opening.current = true;
    setOpeningStudy(id); setError('');
    try { enter(projectStudy(await repo.load(id), project, id)); }
    catch (e) { setError(accountMessage(e)); }
    finally { opening.current = false; setOpeningStudy(''); }
  };
  if (!data.initial)
    return (
      <ScopeForm
        scope={data.scope}
        scene={data.project.scene}
        title="Étude technique CFA"
        creating
        close={() => location.assign('/studio?project=' + encodeURIComponent(project))}
        review={(scope) => <>
          <SourceReview scene={data.project.scene} revision={data.project.revision} scope={scope} />
          {data.intent === 'new' && <p>Un nouveau dossier sera créé pour ce projet. Les dossiers existants sont conservés.</p>}
          {data.freeDocuments.length > 0 && <fieldset>
            <legend>Documents libres conservés</legend>
            <p>Ces documents restent accessibles. Ils ne sont pas repris automatiquement comme étude liée au plan.</p>
            {data.freeDocuments.map((document) => <p key={document.id}>
              <button type="button" className="st-btn" disabled={!!openingStudy}
                onClick={() => void openFreeDocument(document.id)}>
                {openingStudy === document.id ? 'Ouverture…' : 'Ouvrir le document libre'} · {document.title}
              </button>
            </p>)}
          </fieldset>}
          {error && <p className="st-alert" role="alert">{error}</p>}
        </>}
        onApply={(scope, title) => {
          if (opening.current) return;
          const study = newStudy(data.project.scene, data.project.revision, scope, user.display_name);
          study.title = title;
          enter({ study, revision: 0, updated: '', issues: [] });
        }}
      />
    );
  return (
    <StudyWorkspace
      key={data.initial.study.id}
      initial={data.initial}
      project={data.project}
      repo={repo}
      author={user.display_name}
      chooseScope={false}
      standalone={false}
      reload={loadProject}
      open={enter}
    />
  );
}

function SourceReview({ scene, revision, scope }: { scene: Scene; revision: number; scope: Scope }) {
  const source = studySourceReview(scene, revision, scope);
  return <fieldset>
    <legend>Source du dossier</legend>
    <p><strong>{scene.name}</strong> · révision enregistrée {source.revision}</p>
    <p>{source.floors.length} niveau{source.floors.length > 1 ? 'x' : ''} et {source.devices} équipement{source.devices > 1 ? 's' : ''} dans les lots sélectionnés.</p>
    <ul>{source.floors.map((floor) => <li key={floor.id}>
      <strong>{floor.id}</strong> · {floor.devices} équipement{floor.devices > 1 ? 's' : ''} · {floor.calibrated ? 'échelle calibrée' : 'échelle à vérifier'} · {floor.reviewed ? 'géométrie revue' : 'géométrie à revoir'}
    </li>)}</ul>
    {!scope.lots.length ? <p>Choisissez les lots à étudier pour reprendre leurs équipements.</p>
      : !scope.floors.length ? <p>Choisissez les niveaux à inclure dans le dossier.</p>
      : !source.geometryReady && <p className="st-alert">La géométrie des niveaux sélectionnés doit encore être vérifiée dans le Studio. Le dossier peut être préparé en brouillon ; ses métrés et ses hypothèses restent à examiner.</p>}
    <p>Les états d’échelle et de géométrie proviennent de CFA Studio. La revue technique et l’approbation du dossier par l’ingénieur restent une étape distincte.</p>
  </fieldset>;
}
