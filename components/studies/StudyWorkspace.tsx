import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/core';
import {
  ArrowDownToLine, ArrowLeft, Archive, Check, CheckCircle2, ChevronRight,
  Download, FileCheck2, FilePlus2, FileText, FolderOpen, History, Layers3,
  Menu, PenLine, Plus, RefreshCw, Settings2, Sparkles, Upload, X,
} from 'lucide-react';
import { LOTS, uid, type Scene } from '@/lib/scene';
import { fcfa } from '@/lib/estimate';
import { accountMessage, formatDate } from '@/lib/account-client';
import {
  chaptersOf,
  enrichLegacySheet,
  missingQuestions,
  newStudy,
  refreshChanges,
  refreshStudy,
  scopeFor,
  type Chapter,
  type Scope,
  type Stored,
  type Study,
  type Suggestion,
} from '@/lib/studies/model';
import { durableStudyStorage, type Repository, type StudyList } from '@/lib/studies/repository';
import { studyPDF, saveBlob } from '@/lib/studies/pdf';
import { download as downloadFile } from '@/lib/export';
import { studyTotals } from '@/lib/studies/registers';
import UnifiedDocumentEditor, { parseRichMarkdown } from './UnifiedDocumentEditor';
import { documentSource, resolveImage } from '@/lib/studies/document';
import { ensureRichDocument, generateRichDocument, refreshRichDocument, resolveRichConflict, richConflictPreview, richDocumentOutline } from '@/lib/studies/rich-document';
import { richSectionProse, replaceRichSectionProse, richNodeText } from '@/lib/studies/rich-serialize';
import { preserveDetachedPlans } from '@/lib/studies/rich-document-assets';
import type { WritingRequest } from '@/lib/studies/writing';
import { dossierArchive, importDocument } from '@/lib/studies/package';
import { freeDocumentCopy, linkedRefreshCopy } from '@/lib/studies/linked-dossier';
import { ScopeForm, Dialog } from './Controls';
import { useDraft } from './useDraft';
import { DiagramView } from './MarkdownView';
import brand from '/brand/novelexia-horizontal-dark.svg?url&inline';
import './studies.css';
import './document.css';
import './unified-shell.css';
import './rich-editor.css';

type Tab = 'editor' | 'history';
type Modal = 'scope' | 'new' | 'list' | 'review' | 'issue' | 'refresh' | 'custom' | 'tools' | null;
export type ProjectVersion = { scene: Scene; revision: number };
type Props = {
  initial: Stored;
  project: ProjectVersion;
  repo: Repository;
  author: string;
  standalone: boolean;
  chooseScope: boolean;
  reload: () => Promise<ProjectVersion>;
  open: (record: Stored) => void;
  importFile?: (f: File) => Promise<void>;
  restoreExample?: () => Promise<void>;
};
const counter = (n: number) => String(n).padStart(2, '0');
function ConflictBlock({ node, study }: { node: JSONContent | null; study: Study }) {
  if (!node) return <p>Élément retiré</p>;
  if (node.type === 'image') {
    const image = resolveImage(study, String(node.attrs?.src ?? ''), node.attrs?.sheetId);
    return <figure>{image && <img src={image.url} alt={String(node.attrs?.alt ?? 'Plan du dossier')} />}<figcaption>{String(node.attrs?.alt ?? 'Illustration')}</figcaption></figure>;
  }
  if (node.type === 'reportBlock' && node.attrs?.kind === 'cfa-schema') return <DiagramView study={study} body={String(node.attrs.body ?? '')} />;
  if (node.type === 'table') return <div className="st-conflict-table"><table><tbody>{node.content?.map((row, i) => <tr key={i}>{row.content?.map((cell, j) => { const Tag = cell.type === 'tableHeader' ? 'th' : 'td'; return <Tag key={j} colSpan={cell.attrs?.colspan ?? 1} rowSpan={cell.attrs?.rowspan ?? 1}>{richNodeText(cell)}</Tag>; })}</tr>)}</tbody></table></div>;
  return <p>{richNodeText(node)}</p>;
}
export default function StudyWorkspace({
  initial,
  project,
  repo,
  author,
  standalone,
  chooseScope,
  reload,
  open,
  importFile,
  restoreExample,
}: Props) {
  const draft = useDraft(initial, repo),
    { study, update } = draft;
  useEffect(() => {
    const previous = draft.current.current;
    const upgraded = enrichLegacySheet(previous, project.scene, project.revision);
    if (upgraded !== previous) update(upgraded, false);
  }, [draft.current, project, update]);
  const sections = chaptersOf(study);
  const [transient, setTransient] = useState(false);
  useEffect(() => {
    let active = true;
    if (repo.local)
      durableStudyStorage().then((ok) => {
        if (active) setTransient(!ok);
      });
    return () => {
      active = false;
    };
  }, [repo]);
  const [section, setSection] = useState('brief'),
    [tab, setTab] = useState<Tab>('editor'),
    [modal, setModal] = useState<Modal>(chooseScope ? 'scope' : null),
    [drawer, setDrawer] = useState(false);
  const [issues, setIssues] = useState(initial.issues),
    [list, setList] = useState<StudyList>([]),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [toast, setToast] = useState(''),
    [available, setAvailable] = useState(project);
  const [pending, setPending] = useState<Study | null>(null),
    [suggestion, suggest] = useState<Suggestion | null>(null),
    [consent, giveConsent] = useState(false),
    [customName, setCustomName] = useState('');
  const [reviewAll, setReviewAll] = useState(false),
    [remaining, setRemaining] = useState<Suggestion[]>([]);
  const richDocument = useMemo(() => ensureRichDocument(study, parseRichMarkdown), [study]);
  const documentMode = richDocument.origin === 'imported';
  const outline = useMemo(() => richDocumentOutline(richDocument.content).filter(h => h.level <= 2), [richDocument.content]);
  const [jump, setJump] = useState<{ id: string; serial: number }>();
  const fileInput = useRef<HTMLInputElement>(null);
  const documentImportInput = useRef<HTMLInputElement>(null);
  const suggestionBase = useRef<Study | null>(null),
    actionLock = useRef(false),
    scroll = useRef<HTMLDivElement>(null);
  const activeSection = outline.find(h => h.id === section)?.sectionId ?? section;
  const ch = sections.find((c) => c.id === activeSection) ?? sections[0];
  const facts = study.facts,
    missing = sections.reduce((n, c) => n + missingQuestions(study, c).length, 0);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!drawer) return;
    const off = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawer(false);
    };
    window.addEventListener('keydown', off);
    return () => window.removeEventListener('keydown', off);
  }, [drawer]);
  async function act(name: string, fn: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(name);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(accountMessage(e));
    } finally {
      actionLock.current = false;
      setBusy('');
    }
  }
  function go(id: string) {
    setSection(id);
    setTab('editor');
    setDrawer(false);
    setJump((previous) => ({ id, serial: (previous?.serial ?? 0) + 1 }));
  }
  function openTab(t: Tab) {
    setTab(t);
    setDrawer(false);
    scroll.current?.scrollTo({ top: 0 });
  }
  const close = () => {
    setModal(null);
    setError('');
  };
  function startReview() {
    suggest(null);
    setRemaining([]);
    setReviewAll(true);
    giveConsent(false);
    setModal('review');
  }
  function openScope(m: 'scope' | 'new') {
    void act('Périmètre', async () => {
      setAvailable(await reload());
      setModal(m);
    });
  }
  async function openExisting(id: string) {
    await draft.flush();
    open(await repo.load(id));
  }
  function scopeChange(value: Scope, title: string) {
    void act('Génération', async () => {
      if (modal === 'new') {
        await draft.flush();
        const s = newStudy(available.scene, available.revision, value, author);
        s.title = title;
        const saved = await repo.save(s, 0);
        open({ study: s, ...saved, issues: [] });
        return;
      }
      const next = { ...refreshStudy(draft.current.current, available.scene, available.revision, value), title };
      setPending(prepareRefresh(next));
      setModal('refresh');
    });
  }
  function prepareRefresh(next: Study): Study {
    const current = ensureRichDocument(draft.current.current, parseRichMarkdown);
    if (current.origin === 'imported') return next;
    return { ...next, document: refreshRichDocument(current, generateRichDocument(next, parseRichMarkdown)) };
  }
  async function refresh() {
    const latest = await reload();
    setAvailable(latest);
    const current = draft.current.current;
    const scoped = {
      ...current.scope,
      floors: current.scope.floors.filter((f) => latest.scene.levels.some((l) => l.level_id === f)),
    };
    if (!scoped.floors.length) {
      setModal('scope');
      return;
    }
    setPending(prepareRefresh(refreshStudy(current, latest.scene, latest.revision, scoped)));
    setModal('refresh');
  }
  const download = () =>
    act('Export PDF', async () => {
      const file = await studyPDF(draft.current.current);
      saveBlob(file, 'Novelexia-' + study.id + '.pdf');
      setToast('Rapport PDF téléchargé.');
    });
  function review() {
    void act('Relecture', async () => {
      const revision = await draft.flush(),
        source = draft.current.current;
      suggestionBase.current = source;
      const result = await repo.review(source, reviewAll ? '__all__' : ch.id, revision);
      if (draft.current.current !== source) throw Error('Le chapitre a changé. Relancez la relecture.');
      if (!result.length) {
        close();
        setToast('Aucune suggestion pour ce texte.');
        return;
      }
      suggest(result[0]);
      setRemaining(result.slice(1));
    });
  }
  async function writeWithAssistant(request: WritingRequest) {
    // Persist the exact document displayed by the rich editor before sending an
    // excerpt, including when an older dossier has not been edited yet.
    const current = draft.current.current;
    if (!current.document) update({ ...current, document: ensureRichDocument(current, parseRichMarkdown) }, false);
    const source = draft.current.current;
    const revision = await draft.flush();
    if (draft.current.current !== source) throw Error('Le document a changé. Actualisez le passage dans l’assistant.');
    return repo.assist(source, revision, request);
  }
  function copyAfterConflict() {
    void act('Copie', async () => {
      const s = { ...study, id: uid('etude'), title: (study.title + ' · copie').slice(0, 180) };
      const saved = await repo.save(s, 0);
      open({ study: s, ...saved, issues: [] });
    });
  }
  function nextSuggestion() {
    if (remaining.length) {
      suggest(remaining[0]);
      setRemaining(remaining.slice(1));
    } else close();
  }
  const reviewLotText = !reviewAll && ch.lot ? [ch.lot] : study.scope.lots;
  const transmittedSections = reviewAll
    ? sections.filter((c) => c.id !== 'plans' && facts.chapters.some((f) => f.id === c.id))
    : [ch];
  const transmitted = transmittedSections.map(c => ({ ...c, text: richSectionProse(richDocument.content, c.id) }));
  async function importReport(file: File) {
    await draft.flush();
    const copy = { ...freeDocumentCopy(draft.current.current), title: (file.name.replace(/\.[^.]+$/, '') || 'Rapport importé').slice(0, 180) };
    const next = await importDocument(copy, file);
    const saved = await repo.save(next, 0);
    open({ study: next, ...saved, issues: [] });
  }
  function addChapter() {
    setCustomName('');
    setModal('custom');
    setDrawer(false);
  }
  return (
    <div className="st-app st-unified">
      {drawer && (
        <button className="st-scrim" aria-label="Fermer la navigation" onClick={() => setDrawer(false)} />
      )}
      <aside className={'st-rail ' + (drawer ? 'is-open' : '')} aria-label="Navigation des études">
        <div className="st-identity">
          <img src={brand} alt="Novelexia" />
          <span>CFA STUDIO</span>
          <button className="st-mobile-close" onClick={() => setDrawer(false)} aria-label="Fermer le menu">
            <X />
          </button>
        </div>
        <div className="st-rail-scroll">
          <div className="st-rail-label">Espace projet</div>
          <button
            className={'st-nav ' + (tab === 'editor' ? 'selected' : '')}
            onClick={() => openTab('editor')}
          >
            <PenLine />
            Document d’étude
          </button>
          <button
            className={'st-nav ' + (tab === 'history' ? 'selected' : '')}
            onClick={() => openTab('history')}
          >
            <History />
            Révisions<span className="st-nav-count">{issues.length}</span>
          </button>
          <button
            className="st-nav"
            onClick={() => {
              setDrawer(false);
              void act('Études', async () => {
                await draft.flush();
                setList(await repo.list());
                setModal('list');
              });
            }}
          >
            <FolderOpen />
            Mes études
          </button>
          <div className="st-rail-rule" />
          <div className="st-rail-label">
            Sommaire{' '}
            {(
              <button
                disabled={study.custom.length >= 60}
                onClick={addChapter}
                title="Ajouter un chapitre"
                aria-label="Ajouter un chapitre"
              >
                <Plus size={15} />
              </button>
            )}
          </div>
          <nav className="st-outline">
            {outline.map((h, i) => (
              <button key={h.id} className={tab === 'editor' && (section === h.id || (h.level === 2 && activeSection === h.sectionId)) ? 'current' : ''} onClick={() => go(h.id)}>
                <span>{counter(i + 1)}</span>{h.title || 'Titre à compléter'}
              </button>
            ))}
          </nav>
        </div>
        <div className="st-rail-bottom">
          <span className="st-avatar">
            {author
              .split(' ')
              .slice(0, 2)
              .map((t) => t[0])
              .join('')}
          </span>
          <div>
            <b>{author}</b>
            <small>{standalone ? 'Atelier de démonstration' : 'Bureau d’études'}</small>
          </div>
        </div>
      </aside>
      <main className="st-main">
        <header className="st-top">
          <button
            className="st-icon st-menu"
            aria-label="Ouvrir la navigation"
            onClick={() => setDrawer(true)}
          >
            <Menu />
          </button>
          <div className="st-crumb">
            <FolderOpen size={15} />
            <span>{facts.project}</span>
            <ChevronRight size={13} />
            <strong>Études techniques</strong>
          </div>
          <div className="st-top-right">
            <span className="st-saved" role="status">
              <CheckCircle2 size={14} />
              {draft.status}
            </span>
            {!standalone && (
              <a
                className="st-back"
                href={'/studio?project=' + encodeURIComponent(facts.projectId)}
                onClick={(e) => {
                  e.preventDefault();
                  void act('Studio', async () => {
                    await draft.flush();
                    location.assign('/studio?project=' + encodeURIComponent(facts.projectId));
                  });
                }}
              >
                <ArrowLeft size={14} />
                Studio
              </a>
            )}
          </div>
        </header>
        <div className="st-scroll" ref={scroll}>
          <div className="st-wrap">
            <div className="st-page-heading">
              <div>
                <h1>Études techniques</h1>
                <p>
                  {study.scope.phase} <span>·</span> Dossier de conception CFA
                </p>
              </div>
              <div className="st-actions">
                <button className="st-btn" disabled={!!busy} onClick={() => setModal('tools')}>
                  <FolderOpen />
                  Fichier
                </button>
                <button className="st-btn" disabled={!!busy} onClick={() => openScope('scope')}>
                  <Settings2 />
                  Périmètre
                </button>
                <button className="st-btn primary" disabled={!!busy} onClick={download}>
                  <Download />
                  {busy === 'Export PDF' ? 'Export en cours…' : 'Exporter le PDF'}
                </button>
              </div>
            </div>
            {transient && (
              <p className="st-alert">
                Stockage temporaire dans cet onglet. Téléchargez le PDF avant de fermer.
              </p>
            )}
            {(error || draft.error) && !modal && (
              <div className="st-alert" role="alert">
                {error || draft.error}
                {draft.error && <button onClick={copyAfterConflict}>Enregistrer une copie</button>}
              </div>
            )}
            <div className="st-document-source">
              <span><Layers3 size={15} /><strong>{documentMode ? 'Document importé' : 'Projet lié'}</strong></span>
              <span>{facts.deviceCount} équipements</span>
              <span>{facts.sheets.length} {facts.sheets.length > 1 ? 'plans' : 'plan'}</span>
              <span>Révision projet {counter(facts.projectRevision)}</span>
              <button className="st-mini-btn" disabled={!!busy} onClick={() => void act('Actualisation', refresh)}>
                <RefreshCw />{documentMode ? 'Générer depuis le projet' : 'Actualiser'}
              </button>
              {available.revision > facts.projectRevision && <p className="st-source-change">Le projet dispose d’une nouvelle révision ({available.revision}). Actualisez pour reprendre les données enregistrées.</p>}
            </div>
            <div className="st-unified-content">
              <div className="st-content">
                {tab === 'editor' && (
                  <UnifiedDocumentEditor
                    study={study}
                    change={update}
                    undo={draft.undo}
                    canUndo={draft.canUndo}
                    redo={draft.redo}
                    canRedo={draft.canRedo}
                    jump={jump}
                    activeChapter={setSection}
                    addChapter={study.custom.length < 60 ? addChapter : undefined}
                    review={!documentMode ? startReview : undefined}
                    write={writeWithAssistant}
                    writingStatus={repo.assistantStatus}
                  />
                )}
                {tab === 'history' && (
                  <article className="st-card">
                    <span className="st-labelcap">
                      <History />
                      Diffusion
                    </span>
                    <h2>Révisions du rapport</h2>
                    <p className="st-prose">
                      Chaque diffusion conserve son PDF et la révision du projet utilisée.
                    </p>
                    <button className="st-btn" onClick={() => setModal('issue')}>
                      <FileCheck2 />
                      Émettre une révision
                    </button>
                    {!issues.length ? (
                      <p className="st-note">Aucune révision diffusée.</p>
                    ) : (
                      issues.map((v) => (
                        <div className="st-version" key={v.number}>
                          <b>Révision {counter(v.number)}</b>
                          <span>
                            {formatDate(v.date)} · {v.author}
                          </span>
                          <button
                            className="st-icon"
                            title={'Télécharger la révision ' + v.number}
                            onClick={() =>
                              void act('PDF', async () =>
                                saveBlob(
                                  await repo.pdf(study.id, v.number),
                                  'Novelexia-R' + v.number + '.pdf',
                                ),
                              )
                            }
                          >
                            <ArrowDownToLine />
                          </button>
                          <button
                            className="st-mini-btn"
                            title="Télécharger le dossier PDF et ses tableaux CSV"
                            onClick={() =>
                              void act('ZIP', async () =>
                                saveBlob(
                                  await repo.archive(study.id, v.number),
                                  'Novelexia-dossier-R' + v.number + '.zip',
                                ),
                              )
                            }
                          >
                            ZIP du dossier
                          </button>
                          {repo.engineering && (
                            <button
                              className="st-mini-btn"
                              onClick={() =>
                                void act('ZIP CAO', async () =>
                                  saveBlob(
                                    await repo.engineering!(study.id, v.number),
                                    'Novelexia-ingenierie-R' + v.number + '.zip',
                                  ),
                                )
                              }
                            >
                              ZIP avec plans CAO du projet
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </article>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
      {toast && (
        <div className="st-toast" role="status">
          <CheckCircle2 size={16} />
          {toast}
        </div>
      )}
      <input ref={documentImportInput} hidden type="file" accept=".md,.markdown,.txt,.zip" aria-label="Importer un rapport"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void act('Import du rapport', () => importReport(file));
        }} />
      {modal === 'tools' && <Dialog title="Fichier" close={close}>
        <div className="st-dialog-body st-doc-files st-linked-tools">
          <button disabled={!!busy} onClick={download}><Download /><span><b>Exporter le PDF</b><small>Le rapport complet, avec la rédaction, les tableaux, les schémas et les plans.</small></span></button>
          <button disabled={!!busy} onClick={() => downloadFile(documentSource(draft.current.current), 'Novelexia-' + study.id + '.md', 'text/markdown;charset=utf-8')}><FileText /><span><b>Exporter le Markdown</b><small>La source lisible du rapport actuel.</small></span></button>
          <button disabled={!!busy} onClick={() => void act('Dossier ZIP', async () => {
            const source = draft.current.current;
            const pdf = await studyPDF(source);
            saveBlob(await dossierArchive(source, pdf), 'Novelexia-' + source.id + '.zip');
            setToast('Dossier PDF, Markdown, schémas, images et tableaux CSV téléchargé.');
          })}><Archive /><span><b>Exporter le dossier complet</b><small>PDF, Markdown, schémas SVG, plans, images et nomenclatures dans une archive ZIP.</small></span></button>
          <div className="st-tool-divider" />
          <button disabled={!!busy} onClick={() => documentImportInput.current?.click()}><Upload /><span><b>Importer un rapport</b><small>Ouvrir un fichier Markdown ou un dossier ZIP dans un nouveau document, avec le même éditeur.</small></span></button>
          {error && <p className="st-alert" role="alert">{error}</p>}
        </div>
        <div className="st-dialog-actions"><button className="st-btn" onClick={close}>Fermer</button></div>
      </Dialog>}
      {(modal === 'scope' || modal === 'new') && (
        <ScopeForm
          scope={modal === 'new' ? scopeFor(available.scene, study.scope.lots) : study.scope}
          scene={available.scene}
          title={modal === 'new' ? 'Étude technique CFA' : study.title}
          creating={modal === 'new'}
          close={close}
          onApply={scopeChange}
        />
      )}
      {modal === 'refresh' && pending && (
        <Dialog title="Actualiser le document" close={close}>
          <div className="st-dialog-body">
            <p>
              Révision projet {facts.projectRevision} → {pending.facts.projectRevision}.{' '}
              {!documentMode
                ? 'Les éléments non modifiés suivent le projet. Vos ajouts, votre ordre et vos suppressions sont conservés.'
                : 'Un nouveau dossier lié sera généré pour ce périmètre. Votre document importé actuel restera accessible dans Mes études.'}
            </p>
            <div className="st-compare">
              <div>
                <small>Équipements</small>
                <b>
                  {facts.deviceCount} → {pending.facts.deviceCount}
                </b>
              </div>
              <div>
                <small>Estimatif HT</small>
                <b>
                  {fcfa(studyTotals(study).subtotal)} → {fcfa(studyTotals(pending).subtotal)}
                </b>
              </div>
            </div>
            <h4>Chapitres concernés</h4>
            <ul>
              {(refreshChanges(facts, pending.facts).length
                ? refreshChanges(facts, pending.facts)
                : ['Aucun changement des données calculées']
              ).map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            {!!pending.document?.conflicts?.length && <section className="st-refresh-conflicts" aria-label="Modifications à comparer">
              <div className="st-conflict-heading"><div><h3>{pending.document.conflicts.length} {pending.document.conflicts.length === 1 ? 'modification à comparer' : 'modifications à comparer'}</h3><p>Le projet et votre document ont modifié le même élément. Choisissez la version à conserver.</p></div><button className="st-btn" onClick={() => {
                let document = pending.document!;
                for (const conflict of document.conflicts ?? []) document = resolveRichConflict(document, conflict.id, 'local');
                setPending({ ...pending, document });
              }}>Conserver toutes mes modifications</button></div>
              {pending.document.conflicts.map(conflict => <article className="st-refresh-conflict" key={conflict.id}>
                <h4>{conflict.label}</h4>
                <div className="st-conflict-versions"><div><b>Votre document</b><p>{richConflictPreview(conflict.local)}</p></div><div><b>Projet actualisé</b><p>{richConflictPreview(conflict.source)}</p></div></div>
                <details className="st-conflict-full"><summary>Afficher la comparaison complète</summary><div className="st-conflict-versions"><div><b>Votre document</b><ConflictBlock node={conflict.local} study={study} /></div><div><b>Projet actualisé</b><ConflictBlock node={conflict.source} study={pending} /></div></div></details>
                <div className="st-conflict-actions"><button className="st-btn" onClick={() => setPending({ ...pending, document: resolveRichConflict(pending.document!, conflict.id, 'local') })}>Conserver ma version</button><button className="st-btn" onClick={() => setPending({ ...pending, document: resolveRichConflict(pending.document!, conflict.id, 'source') })}>Utiliser le projet</button></div>
              </article>)}
            </section>}
          </div>
          <div className="st-dialog-actions">
            <button className="st-btn" onClick={close}>
              Annuler
            </button>
            <button
              className="st-btn primary"
              disabled={!!busy || (!documentMode && !!pending.document?.conflicts?.length)}
              onClick={() => {
                if (documentMode) {
                  void act('Nouvelle étude', async () => {
                    await draft.flush();
                    const next = linkedRefreshCopy(pending);
                    const saved = await repo.save(next, 0);
                    open({ study: next, ...saved, issues: [] });
                  });
                  return;
                }
                void act('Actualisation', async () => {
                  const next = await preserveDetachedPlans(draft.current.current, pending);
                  if (next.document && JSON.stringify(next.document).length > 1500000) throw Error('Cette actualisation dépasse la taille maximale du document. Exportez votre dossier avant de créer une nouvelle étude.');
                  update(next);
                  close();
                  setToast('Dossier actualisé. Vos modifications ont été conservées.');
                });
              }}
            >
              <Check />
              {!documentMode ? 'Appliquer l’actualisation' : 'Créer un dossier lié actualisé'}
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'list' && (
        <Dialog title="Études du projet" close={close}>
          <div className="st-dialog-body st-library">
            {importFile && (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".json,application/json"
                  hidden
                  aria-label="Projet CFA JSON"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f)
                      void act('Import', async () => {
                        await draft.flush();
                        await importFile(f);
                        close();
                      });
                  }}
                />
                <button onClick={() => fileInput.current?.click()}>
                  <FolderOpen />
                  <span>
                    <b>Ouvrir un projet CFA JSON</b>
                    <small>Lecture dans ce navigateur</small>
                  </span>
                  <ChevronRight />
                </button>
                {restoreExample && (
                  <button
                    onClick={() =>
                      void act('Exemple', async () => {
                        await draft.flush();
                        await restoreExample();
                        close();
                      })
                    }
                  >
                    <ArrowLeft />
                    Revenir au projet d’exemple
                  </button>
                )}
              </>
            )}
            {list.map((l) => (
              <button
                key={l.id}
                disabled={!!busy}
                onClick={() => void act('Ouverture', () => openExisting(l.id))}
              >
                <FileText />
                <span>
                  <b>{l.title}</b>
                  <small>{formatDate(l.updated)}</small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
          <div className="st-dialog-actions">
            <button className="st-btn primary" onClick={() => openScope('new')}>
              <FilePlus2 />
              Nouvelle étude
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'custom' && (
        <Dialog title="Ajouter un chapitre" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!customName.trim()) return;
              const c: Chapter = {
                id: uid('chap'),
                title: customName.trim(),
                text: '',
                questions: [],
                tables: [],
              };
              const nextStudy = { ...study, custom: [...study.custom, c], order: [...sections.map((c) => c.id), c.id] };
              const added = generateRichDocument(nextStudy, parseRichMarkdown).content?.filter(node => node.attrs?.sectionId === c.id) ?? [];
              const document = ensureRichDocument(study, parseRichMarkdown);
              update({ ...nextStudy, document: {
                ...document,
                content: { type: 'doc', content: [...(document.content.content ?? []), ...added, { type: 'paragraph', attrs: { sectionId: c.id } }] },
                baseline: { type: 'doc', content: [...(document.baseline.content ?? []), ...added] },
              } });
              go(c.id);
              close();
            }}
          >
            <div className="st-dialog-body">
              <label className="st-label">
                Titre
                <input
                  autoFocus
                  required
                  maxLength={200}
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                />
              </label>
            </div>
            <div className="st-dialog-actions">
              <button className="st-btn primary">
                <Plus />
                Ajouter
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {modal === 'review' && (
        <Dialog title={repo.local ? 'Relecture de démonstration' : 'Relire avec l’IA'} close={close}>
          <div className="st-dialog-body">
            <p className="st-labelcap">
              {suggestion
                ? (sections.find((c) => c.id === suggestion.section)?.title ?? ch.title)
                : study.title}
            </p>
            {!suggestion ? (
              <>
                <label className="st-label">
                  Périmètre de relecture
                  <select
                    value={reviewAll ? 'all' : 'one'}
                    onChange={(e) => {
                      setReviewAll(e.target.value === 'all');
                      giveConsent(false);
                    }}
                  >
                    <option value="one">Section active du document</option>
                    <option value="all">Dossier · chapitres techniques</option>
                  </select>
                </label>
                <p>
                  {repo.local
                    ? 'La démonstration utilise une règle locale pour illustrer la révision d’un texte.'
                    : 'L’assistant reçoit les paragraphes affichés et les nombres d’équipements des lots indiqués.'}
                </p>
                {reviewAll ? (
                  <details>
                    <summary>Voir les {transmitted.length} paragraphes transmis</summary>
                    {transmitted.map((c) => (
                      <blockquote key={c.id}>
                        <b>{c.title}</b>
                        <br />
                        {c.text}
                      </blockquote>
                    ))}
                  </details>
                ) : (
                  <blockquote>{transmitted[0]?.text || 'Paragraphe vide'}</blockquote>
                )}
                <p className="st-note">
                  {reviewLotText.map((l) => LOTS[l].short + ' · ' + (facts.counts[l] ?? 0)).join(' / ')}
                </p>
                <label className="st-consent">
                  <input type="checkbox" checked={consent} onChange={(e) => giveConsent(e.target.checked)} />
                  {repo.local
                    ? 'Voir une suggestion locale'
                    : 'Autoriser l’envoi de ces éléments au fournisseur IA'}
                </label>
              </>
            ) : (
              <>
                <h4>Motif</h4>
                <p>{suggestion.reason}</p>
                <small>{suggestion.evidence}</small>
                <label className="st-label">
                  Proposition modifiable
                  <textarea
                    rows={7}
                    maxLength={24000}
                    value={suggestion.wording}
                    onChange={(e) => suggest({ ...suggestion, wording: e.target.value })}
                  />
                </label>
              </>
            )}
            {error && (
              <p className="st-alert" role="alert">
                {error}
              </p>
            )}
          </div>
          <div className="st-dialog-actions">
            <button className="st-btn" onClick={suggestion ? nextSuggestion : close}>
              {suggestion ? 'Écarter' : 'Fermer'}
            </button>
            {suggestion ? (
              <button
                className="st-btn primary"
                onClick={() => {
                  const original = suggestionBase.current;
                  if (
                    !original ||
                    draft.current.current.facts !== original.facts ||
                    JSON.stringify(ensureRichDocument(original, parseRichMarkdown).content) !==
                      JSON.stringify(ensureRichDocument(draft.current.current, parseRichMarkdown).content)
                  ) {
                    setError('Le texte a changé. Relancez la relecture.');
                    return;
                  }
                  const document = ensureRichDocument(study, parseRichMarkdown);
                  const next = { ...study, edits: { ...study.edits, [suggestion.section]: suggestion.wording }, document: { ...document, content: replaceRichSectionProse(document.content, suggestion.section, suggestion.wording, parseRichMarkdown) } };
                  update(next);
                  suggestionBase.current = next;
                  nextSuggestion();
                  setToast('Proposition appliquée.');
                }}
              >
                <Check />
                Appliquer au chapitre
              </button>
            ) : (
              <button className="st-btn primary" disabled={!consent || !!busy} onClick={review}>
                <Sparkles />
                {busy ? 'Relecture…' : 'Obtenir une suggestion'}
              </button>
            )}
          </div>
        </Dialog>
      )}
      {modal === 'issue' && (
        <Dialog title="Émettre une révision" close={close}>
          <div className="st-dialog-body">
            <p>Conserver le PDF actuel dans l’historique du projet.</p>
            {!study.document && study.markdown == null && (
              <p className="st-note">{missing} champs à renseigner dans ce dossier.</p>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
          <div className="st-dialog-actions">
            <button className="st-btn" onClick={close}>
              Annuler
            </button>
            <button
              className="st-btn primary"
              disabled={!!busy}
              onClick={() =>
                void act('Diffusion', async () => {
                  const rev = await draft.flush(),
                    source = draft.current.current;
                  const pdf = await studyPDF(source, 'Révision diffusée');
                  setIssues(await repo.issue(source, rev, pdf));
                  close();
                  setToast('Révision conservée.');
                })
              }
            >
              <FileCheck2 />
              {busy ? 'Diffusion…' : 'Émettre la révision'}
            </button>
          </div>
        </Dialog>
      )}
      {error && modal && !['issue', 'review'].includes(modal) && (
        <div className="st-toast" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
