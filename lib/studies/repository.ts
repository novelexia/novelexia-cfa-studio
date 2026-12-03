import { dossierArchive } from './package';
import { accountFetch, jsonBody, sessionFetch } from '../account-client';
import { richNodeText, richSectionProse } from './rich-serialize';
import { demoWriting, normalizeWritingRequest, readWritingResult, type WritingRequest, type WritingResult, type WritingStatus } from './writing';
import {
  chaptersOf,
  missingQuestions,
  type Study,
  type Stored,
  type Version,
  type Suggestion,
} from './model';
export type StudyList = { id: string; title: string; updated: string }[];
type Saved = { revision: number; updated: string };
export type Repository = {
  local: boolean;
  list(): Promise<StudyList>;
  load(id: string): Promise<Stored>;
  save(s: Study, expected: number): Promise<Saved>;
  issue(s: Study, revision: number, pdf: Blob): Promise<Version[]>;
  pdf(id: string, num: number): Promise<Blob>;
  archive(id: string, n: number): Promise<Blob>;
  engineering?(id: string, n: number): Promise<Blob>;
  review(s: Study, id: string, revision: number, excerpt?: string): Promise<Suggestion[]>;
  assistantStatus(): Promise<WritingStatus>;
  assist(s: Study, revision: number, request: WritingRequest): Promise<WritingResult>;
};
type AssistantSettings = {
  ready: boolean; enabled: boolean; revision: number; provider: string; model: string;
  providers: { id: string; label: string; enabled: boolean; configured: boolean }[];
};
function writingStatus(settings: AssistantSettings): WritingStatus {
  const provider = settings.providers?.find(item => item.id === settings.provider);
  const message = settings.ready ? undefined : !settings.enabled ? 'Activez l’assistant dans les préférences IA de CFA Studio.'
    : !provider?.enabled ? 'Le fournisseur sélectionné doit être activé par un administrateur.'
    : !provider.configured ? 'La clé du fournisseur doit être configurée sur le serveur CFA Studio.'
    : 'Choisissez un modèle autorisé dans les préférences IA de CFA Studio.';
  return { ready: !!settings.ready, demo: false, provider: provider?.label ?? settings.provider, model: settings.model, message };
}
function dataBody(blob: Blob): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1]);
    r.onerror = () => fail(Error('Lecture du PDF impossible.'));
    r.readAsDataURL(blob);
  });
}
export function onlineRepository(project: string): Repository {
  const base = '/api/projects/' + encodeURIComponent(project) + '/studies',
    item = (id: string) => base + '/' + encodeURIComponent(id);
  const retrieve = async (url: string) => {
    const r = await sessionFetch(url);
    if (!r.ok) {
      const data = await r.json().catch(() => null);
      throw Error(data?.detail ?? 'Téléchargement impossible.');
    }
    return r.blob();
  };
  return {
    local: false,
    list: async () => (await accountFetch<{ studies: StudyList }>(base)).studies,
    load: (id) => accountFetch<Stored>(item(id)),
    save: (s, expected) =>
      accountFetch<Saved>(item(s.id), {
        method: 'PUT',
        ...jsonBody({ study: s, expected_revision: expected }),
      }),
    issue: async (s, revision, pdf) =>
      (
        await accountFetch<{ issues: Version[] }>(item(s.id) + '/issues', {
          method: 'POST',
          ...jsonBody({ expected_revision: revision, pdf: await dataBody(pdf) }),
        })
      ).issues,
    pdf: async (id, n) => {
      const r = await sessionFetch(item(id) + '/issues/' + n + '.pdf');
      if (!r.ok) throw Error('Téléchargement de la révision impossible.');
      return r.blob();
    },
    archive: async (id, n) => {
      const base = item(id) + '/issues/' + n;
      const [snapshot, pdf] = await Promise.all([
        accountFetch<{ study: Study }>(base + '/snapshot'),
        retrieve(base + '.pdf'),
      ]);
      return dossierArchive(snapshot.study, pdf, n);
    },
    engineering: (id, n) => retrieve(item(id) + '/issues/' + n + '/engineering.zip'),
    assistantStatus: async () => writingStatus(await accountFetch<AssistantSettings>('/api/ai/settings')),
    assist: async (study, revision, input) => {
      const request = normalizeWritingRequest(input);
      const settings = await accountFetch<AssistantSettings>('/api/ai/settings');
      const status = writingStatus(settings);
      if (!status.ready) throw Error(status.message);
      const result = readWritingResult(await accountFetch<WritingResult>(item(study.id) + '/assist', {
        method: 'POST',
        ...jsonBody({ ...request, expected_revision: revision, configuration_revision: settings.revision, consent: true }),
      }));
      if (result.demo) throw Error('Le serveur a renvoyé une démonstration au lieu d’une réponse IA. Aucun texte n’a été appliqué.');
      return result;
    },
    review: async (s, section, revision, excerpt) => {
      const settings = await accountFetch<{ ready: boolean; revision: number }>('/api/ai/settings');
      if (!settings.ready)
        throw Error('Activez l’assistant dans vos préférences IA et vérifiez le fournisseur configuré.');
      return (
        await accountFetch<{ suggestions: Suggestion[] }>(item(s.id) + '/review', {
          method: 'POST',
          ...jsonBody({
            section,
            excerpt,
            expected_revision: revision,
            configuration_revision: settings.revision,
            consent: true,
          }),
        })
      ).suggestions;
    },
  };
}
type Row = Stored & { key: string; project: string };
type IssueFile = { draft: number; pdf: Blob; study: Study };
const transientDrafts = new Map<string, Row>(),
  transientFiles = new Map<string, IssueFile>();
type Writer = { draft(row: Row & { lastIssued?: number }): void; file(key: string, file: IssueFile): void };
let opening: Promise<IDBDatabase | null> | undefined;
function database() {
  if (!opening)
    opening = new Promise<IDBDatabase>((ok, fail) => {
      const req = indexedDB.open('novelexia-etudes-prototype-v1', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('drafts', { keyPath: 'key' }).createIndex('project', 'project');
        req.result.createObjectStore('pdfs');
      };
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    }).catch(() => null);
  return opening;
}
export async function durableStudyStorage() {
  return Boolean(await database());
}
async function lookup<T>(store: string, key: string, byProject = false): Promise<T> {
  const db = await database();
  if (!db)
    return structuredClone(
      byProject
        ? [...transientDrafts.values()].filter((r) => r.project === key)
        : store === 'drafts'
          ? transientDrafts.get(key)
          : transientFiles.get(key),
    ) as T;
  return new Promise((ok, fail) => {
    const st = db.transaction(store).objectStore(store),
      req = byProject ? st.index('project').getAll(key) : st.get(key);
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
}
export function localRepository(project: string, owner = 'atelier'): Repository {
  const prefix = JSON.stringify([owner, project]),
    key = (id: string) => prefix + '/' + id;
  async function change<T>(id: string, expected: number, fn: (old: Row | undefined, writer: Writer) => T) {
    const db = await database();
    function check(row: Row | undefined) {
      if ((row?.revision ?? 0) !== expected)
        throw Error('Ce dossier a changé dans un autre onglet. Rouvrez-le ou conservez une copie.');
    }
    if (!db) {
      const row = transientDrafts.get(key(id));
      check(row);
      return fn(row, {
        draft: (r) => transientDrafts.set(r.key, structuredClone(r)),
        file: (k, f) => transientFiles.set(k, structuredClone(f)),
      });
    }
    return new Promise<T>((ok, fail) => {
      const tx = db.transaction(['drafts', 'pdfs'], 'readwrite');
      let value: T;
      const req = tx.objectStore('drafts').get(key(id));
      req.onsuccess = () => {
        try {
          const row = req.result as Row | undefined;
          check(row);
          value = fn(row, {
            draft: (r) => tx.objectStore('drafts').put(r),
            file: (k, f) => tx.objectStore('pdfs').put(f, k),
          });
        } catch (e) {
          tx.abort();
          fail(e);
        }
      };
      tx.oncomplete = () => ok(value);
      tx.onabort = () => fail(tx.error ?? Error('Enregistrement interrompu.'));
      tx.onerror = () => fail(tx.error);
    });
  }
  return {
    local: true,
    list: async () =>
      (await lookup<Row[]>('drafts', prefix, true))
        .sort((a, b) => b.updated.localeCompare(a.updated))
        .map((r) => ({ id: r.study.id, title: r.study.title, updated: r.updated })),
    load: async (id) => {
      const r = await lookup<Row>('drafts', key(id));
      if (!r) throw Error('Étude introuvable.');
      return r;
    },
    save: (s, expected) =>
      change(s.id, expected, (old, writer) => {
        const meta = { revision: expected + 1, updated: new Date().toISOString() };
        writer.draft({ study: s, key: key(s.id), project: prefix, issues: old?.issues ?? [], ...meta });
        return meta;
      }),
    issue: (s, rev, pdf) =>
      change(s.id, rev, (old, writer) => {
        if (!old) throw Error('Enregistrez le dossier.');
        const issued = old as Row & { lastIssued?: number };
        if (issued.lastIssued === rev) return issued.issues;
        const version = {
          number: old.issues.length + 1,
          date: new Date().toISOString(),
          author: s.author,
          projectRevision: s.facts.projectRevision,
        };
        const issues = [version, ...old.issues];
        writer.file(key(s.id) + '/' + version.number, { draft: rev, pdf, study: old.study });
        writer.draft({ ...old, issues, lastIssued: rev });
        return issues;
      }),
    pdf: async (id, n) => {
      const r = await lookup<IssueFile>('pdfs', key(id) + '/' + n);
      if (!r) throw Error('PDF introuvable.');
      return r.pdf;
    },
    archive: async (id, n) => {
      const r = await lookup<IssueFile>('pdfs', key(id) + '/' + n);
      if (!r?.study) throw Error('Archive indisponible pour cette révision.');
      return dossierArchive(r.study, r.pdf, n);
    },
    assistantStatus: async () => ({ ready: true, demo: true, provider: 'Démonstration locale', model: 'Exemple sans appel IA', message: 'Cet aperçu permet de tester la rédaction et l’insertion. Aucun fournisseur IA n’est appelé.' }),
    assist: async (study, revision, request) => {
      const stored = await lookup<Row>('drafts', key(study.id));
      if (!stored) throw Error('Enregistrez le dossier avant de préparer une proposition.');
      if (stored.revision !== revision) throw Error('Le dossier a changé. Actualisez la sélection avant de poursuivre.');
      return demoWriting(stored.study, request);
    },
    review: async (s, id, _revision, excerpt) => {
      if (id === '__document__' && s.document) {
        if (!excerpt || !richNodeText(s.document.content).includes(excerpt)) throw Error('L’extrait a changé.');
        return [{ section: id, evidence: 'Révision ' + s.facts.projectRevision, reason: 'Préciser la révision utilisée permet de retrouver la source.', wording: excerpt.trimEnd() + '\n\nRéférence de travail · révision projet ' + s.facts.projectRevision + '.' }];
      }
      if (id === '__markdown__') {
        if (!excerpt || !s.markdown?.includes(excerpt)) throw Error('L’extrait a changé.');
        const wording =
          excerpt.trimEnd() + '\n\nRéférence de travail · révision projet ' + s.facts.projectRevision + '.';
        return [
          {
            section: id,
            evidence: 'Révision ' + s.facts.projectRevision,
            reason: 'Préciser la révision utilisée permet de retrouver la source.',
            wording,
          },
        ];
      }
      const chapters = chaptersOf(s).map(c => s.document ? { ...c, text: richSectionProse(s.document.content, c.id) } : c).filter((c) =>
        id === '__all__' ? s.facts.chapters.some((raw) => raw.id === c.id) && c.id !== 'plans' : c.id === id,
      );
      return chapters.slice(0, 5).map((ch) => {
        const q = missingQuestions(s, ch)[0];
        const evidence = q ? 'Champ à renseigner · ' + q.label : 'Révision projet ' + s.facts.projectRevision;
        const note = q
          ? 'Le point « ' + q.label + ' » reste à documenter lors de la revue technique.'
          : 'Les données de ce chapitre proviennent de la révision ' +
            s.facts.projectRevision +
            ' du projet.';
        return {
          section: ch.id,
          evidence,
          reason: q
            ? 'Un élément de justification reste ouvert dans ce chapitre.'
            : 'Préciser la révision utilisée permet de retrouver la source.',
          wording: ch.text.includes(note) ? ch.text : ch.text + '\n\n' + note,
        };
      });
    },
  };
}
