import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { AlignLeft, Check, CheckCheck, ChevronDown, Copy, FilePlus2, LoaderCircle, Maximize2, PencilLine, RefreshCw, Sparkles, WandSparkles, X } from 'lucide-react';
import type { Study } from '@/lib/studies/model';
import type { WritingRequest, WritingResult, WritingStatus } from '@/lib/studies/writing';
import { captureWritingTarget, writingChange, writingTargetIsCurrent, type WritingTarget } from '@/lib/studies/writing-selection';
import './writing-assistant.css';

export type WritingAssistantProps = {
  editor: Editor;
  study: Study;
  request: (request: WritingRequest) => Promise<WritingResult>;
  getStatus: () => Promise<WritingStatus>;
  close: () => void;
};
const actions = [
  { id: 'draft', label: 'Rédiger', icon: FilePlus2, description: 'Un nouveau passage à partir de votre consigne.' },
  { id: 'rewrite', label: 'Reformuler', icon: WandSparkles, description: 'Une formulation plus claire, avec le même sens.' },
  { id: 'correct', label: 'Corriger', icon: CheckCheck, description: 'Orthographe, grammaire et ponctuation du passage.' },
  { id: 'summarize', label: 'Résumer', icon: AlignLeft, description: 'Les informations essentielles, dans un texte plus court.' },
  { id: 'expand', label: 'Développer', icon: Maximize2, description: 'Un texte plus détaillé à partir des éléments connus.' },
] as const;
const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'La demande n’a pas abouti. Réessayez.';

export default function WritingAssistant({ editor, study, request, getStatus, close }: WritingAssistantProps) {
  const [target, setTarget] = useState<WritingTarget>(() => captureWritingTarget(editor.state.doc, editor.state.selection));
  const [action, setAction] = useState<WritingRequest['action']>(() => target.excerpt ? 'rewrite' : 'draft');
  const [instruction, setInstruction] = useState('');
  const [status, setStatus] = useState<WritingStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<WritingResult | null>(null);
  const [wording, setWording] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false);
  const mounted = useRef(true);
  const operation = useRef(0);
  const callbacks = useRef({ request, getStatus }); callbacks.current = { request, getStatus };
  const prompt = useRef<HTMLTextAreaElement>(null);
  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const next = await callbacks.current.getStatus();
      if (mounted.current) setStatus(next);
    } catch (error) {
      if (mounted.current) setStatus({ ready: false, demo: false, provider: '', model: '', message: messageOf(error) });
    } finally { if (mounted.current) setLoadingStatus(false); }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void loadStatus();
    prompt.current?.focus();
    return () => { mounted.current = false; operation.current++; };
  }, [loadStatus]);
  useEffect(() => {
    const changed = () => setStale(!writingTargetIsCurrent(target, editor.state.doc));
    editor.on('transaction', changed);
    changed();
    return () => { editor.off('transaction', changed); };
  }, [editor, target]);

  function recapture() {
    if (editor.isDestroyed || busy) return;
    const next = captureWritingTarget(editor.state.doc, editor.state.selection);
    setTarget(next); setStale(false); setError(''); setNotice('Passage actualisé.'); setResult(null); setWording('');
    if (!next.excerpt) setAction('draft');
  }
  async function generate() {
    if (busy || !status?.ready || stale) return;
    setError(''); setNotice('');
    if (action === 'draft' && !instruction.trim()) { setError('Décrivez le passage à rédiger.'); prompt.current?.focus(); return; }
    if (action !== 'draft' && !target.excerpt) { setError('Sélectionnez un passage dans le document, puis actualisez la sélection.'); return; }
    if (target.excerpt.length > 12000) { setError('Le passage dépasse 12 000 caractères. Sélectionnez un extrait plus court.'); return; }
    const currentOperation = ++operation.current;
    setBusy(true);
    try {
      const next = await callbacks.current.request({ action, instruction: instruction.trim(), excerpt: target.excerpt });
      if (!mounted.current || currentOperation !== operation.current) return;
      if (!next.text.trim()) throw Error('L’assistant n’a pas renvoyé de texte.');
      setResult(next); setWording(next.text); setStale(!writingTargetIsCurrent(target, editor.state.doc));
    } catch (error) {
      if (mounted.current && currentOperation === operation.current) setError(messageOf(error));
    } finally { if (mounted.current && currentOperation === operation.current) setBusy(false); }
  }
  function apply(mode: 'replace' | 'after') {
    setError(''); setNotice('');
    if (editor.isDestroyed || !writingTargetIsCurrent(target, editor.state.doc)) {
      setStale(true); setError('Le document a changé. Copiez cette proposition ou actualisez le passage avant de relancer l’assistant.'); return;
    }
    try {
      const change = writingChange(target, wording, mode);
      const previous = editor.state.doc;
      const applied = editor.chain().focus().insertContentAt(change.range, change.content).run();
      if (!applied) throw Error('Le texte n’a pas été appliqué. Vérifiez l’emplacement ou la taille du document.');
      if (previous.eq(editor.state.doc)) {
        if (mode === 'replace' && wording.replace(/\r\n?/g, '\n').trim() === target.excerpt) {
          setNotice('Le passage contient déjà ce texte. Aucune modification à appliquer.');
          return;
        }
        throw Error('Le texte n’a pas été appliqué. Vérifiez l’emplacement ou la taille du document.');
      }
      setTarget(captureWritingTarget(editor.state.doc, editor.state.selection));
      setResult(null); setWording(''); setStale(false);
      setNotice(mode === 'replace' ? 'Passage remplacé. Vous pouvez annuler dans l’éditeur.' : 'Texte inséré. Vous pouvez annuler dans l’éditeur.');
    } catch (error) { setError(messageOf(error)); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(wording); setNotice('Proposition copiée.'); }
    catch { setError('La copie automatique est indisponible. Sélectionnez le texte de la proposition pour le copier.'); }
  }
  const selectedAction = actions.find(item => item.id === action)!;
  const canGenerate = !!status?.ready && !loadingStatus && !busy && !stale && target.excerpt.length <= 12000 && (action === 'draft' ? !!instruction.trim() : !!target.excerpt);

  return <aside id="st-writing-assistant" className="st-writing-assistant" aria-label="Assistant IA de rédaction" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
    <header className="st-writing-header">
      <div className="st-writing-title"><span><Sparkles size={19} /></span><div><h2>Assistant IA</h2><p>Rédaction du document</p></div></div>
      <button type="button" className="st-writing-icon" onClick={close} aria-label="Fermer l’assistant IA"><X size={19} /></button>
    </header>
    <div className="st-writing-content">
      <div className={'st-writing-status ' + (status?.demo ? 'is-demo' : status?.ready ? 'is-ready' : '')} role="status">
        {loadingStatus ? <><LoaderCircle size={15} className="st-writing-spin" />Vérification de la connexion…</> : status?.demo ? <><Sparkles size={15} /><span>Démonstration locale · aucun appel IA</span></> : status?.ready ? <><Check size={15} /><span>{status.provider} · {status.model}</span></> : <><span>Assistant à configurer</span><button type="button" onClick={() => void loadStatus()}><RefreshCw size={13} />Réessayer</button></>}
      </div>
      {!loadingStatus && !status?.ready && <p className="st-writing-help">{status?.message || 'Activez l’assistance dans les préférences IA de CFA Studio et vérifiez le fournisseur configuré.'}</p>}
      <div className="st-writing-actions" role="group" aria-label="Action de rédaction">
        {actions.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-pressed={action === id} className={action === id ? 'is-active' : ''} disabled={busy} onClick={() => { setAction(id); setResult(null); setWording(''); setError(''); setNotice(''); }}><Icon size={16} />{label}</button>)}
      </div>
      <p className="st-writing-action-help">{selectedAction.description}</p>
      <section className="st-writing-scope" aria-label="Passage transmis à l’assistant">
        <div className="st-writing-scope-title"><span>{target.label}</span><button type="button" disabled={busy} onMouseDown={event => event.preventDefault()} onClick={recapture} title="Utiliser la sélection actuelle du document" aria-label="Actualiser le passage sélectionné"><RefreshCw size={14} /></button></div>
        {target.excerpt ? <details><summary>{wordCount(target.excerpt).toLocaleString('fr-FR')} mots <ChevronDown size={13} /></summary><p>{target.excerpt}</p></details> : <p>Le nouveau texte sera ajouté après le bloc au curseur.</p>}
        {!target.replaceable && target.excerpt && <p className="st-writing-scope-note">Ce bloc peut servir de contexte. La proposition sera insérée après ; son contenu reste en place.</p>}
      </section>
      {stale && <p className="st-writing-warning" role="status">Le document a changé depuis cette sélection. Actualisez le passage pour continuer.{result && ' Vous pouvez d’abord copier la proposition.'}</p>}
      {target.excerpt.length > 12000 && <p className="st-writing-warning">Sélectionnez un passage de moins de 12 000 caractères.</p>}
      <label className="st-writing-prompt">{action === 'draft' ? 'Que souhaitez-vous rédiger ?' : 'Votre consigne'}{action !== 'draft' && <small>Facultatif</small>}
        <textarea ref={prompt} rows={4} maxLength={3000} value={instruction} disabled={busy} onChange={event => setInstruction(event.target.value)} placeholder={action === 'draft' ? 'Ex. Rédige une introduction pour présenter le périmètre de cette étude.' : 'Ex. Adopte un ton technique, clair et concis.'} />
      </label>
      <p className="st-writing-privacy">{status?.demo ? 'Cet exemple illustre le parcours. Le fournisseur IA se connecte depuis les paramètres de CFA Studio.' : 'Le passage affiché, votre consigne et les données utiles de l’étude sont transmis au fournisseur configuré lorsque vous générez une proposition.'}</p>
      <button type="button" className="st-writing-generate" disabled={!canGenerate} onClick={() => void generate()}>{busy ? <LoaderCircle size={17} className="st-writing-spin" /> : <Sparkles size={17} />}{busy ? 'Préparation de la proposition…' : status?.demo ? result ? 'Revoir un exemple' : 'Voir un exemple' : result ? 'Générer une autre proposition' : 'Générer une proposition'}</button>
      {error && <p className="st-writing-error" role="alert">{error}</p>}
      {notice && <p className="st-writing-notice" role="status"><Check size={15} />{notice}</p>}
      {result && <section className="st-writing-result" aria-label="Proposition de rédaction">
        <div className="st-writing-result-title"><h3><PencilLine size={16} />{result.demo ? 'Exemple de proposition' : 'Proposition'}</h3><button type="button" className="st-writing-icon" onClick={() => void copy()} title="Copier la proposition" aria-label="Copier la proposition"><Copy size={15} /></button></div>
        <p>{result.demo ? 'Démonstration · sans réponse de modèle IA' : result.provider + ' · ' + result.model}</p>
        <label className="st-writing-result-label">Ajustez le texte avant de l’appliquer<textarea aria-label="Texte de la proposition" rows={9} value={wording} maxLength={24000} disabled={busy} onChange={event => setWording(event.target.value)} /></label>
        <div className="st-writing-apply">
          {action !== 'draft' && target.replaceable && <button type="button" className="is-primary" disabled={!wording.trim() || busy || stale} onClick={() => apply('replace')}><Check size={15} />Remplacer le passage</button>}
          <button type="button" disabled={!wording.trim() || busy || stale} className={action === 'draft' || !target.replaceable ? 'is-primary' : ''} onClick={() => apply('after')}><FilePlus2 size={15} />Insérer après le bloc</button>
          <button type="button" className="st-writing-discard" disabled={busy} onClick={() => { setResult(null); setWording(''); setError(''); }}>Écarter</button>
        </div>
      </section>}
      <p className="st-writing-project">{study.facts.project}<span>{study.title}</span></p>
    </div>
  </aside>;
}
