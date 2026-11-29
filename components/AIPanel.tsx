'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, Check, ChevronDown, CircleHelp, LoaderCircle, Settings2, ShieldCheck, Sparkles } from 'lucide-react';
import type { Scene } from '@/lib/scene';
import type { AIReviewResult, AISettings } from '@/lib/ai/core.mjs';

type PanelIssue = { code: string; message: string };
type SavedReview = { context: string; result: AIReviewResult };
type Props = { scene: Scene; levelId: string; revision: number };

class PanelError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const issueFrom = (error: unknown): PanelIssue => error instanceof PanelError
  ? { code: error.code, message: error.message }
  : { code: 'NETWORK_ERROR', message: 'La connexion au service a échoué. Réessayez dans un instant.' };
const modelLabel = (model: string) => ({ 'gpt-6.2-sol': 'GPT-6.2 Sol', 'gpt-6.2-astra': 'GPT-6.2 Astra' })[model] ?? model;

async function apiJSON(url: string, options: RequestInit): Promise<unknown> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options });
  let body: unknown;
  try { body = await response.json(); }
  catch { throw new PanelError('INVALID_RESPONSE', 'Le service a renvoyé une réponse illisible. Réessayez.'); }
  if (!response.ok) {
    const error = isRecord(body) && isRecord(body.error) ? body.error : null;
    throw new PanelError(typeof error?.code === 'string' ? error.code : 'SERVICE_ERROR',
      typeof error?.message === 'string' ? error.message.slice(0, 500) : 'L’assistance IA est momentanément indisponible.');
  }
  return body;
}

function readSettings(value: unknown): AISettings {
  if (!isRecord(value) || typeof value.enabled !== 'boolean' || typeof value.configured !== 'boolean'
    || typeof value.available !== 'boolean' || value.provider !== 'openai' || typeof value.model !== 'string'
    || !Number.isSafeInteger(value.configuration_revision) || !Array.isArray(value.allowed_models)
    || !value.allowed_models.every(model => typeof model === 'string') || !value.allowed_models.includes(value.model)) {
    throw new PanelError('INVALID_SETTINGS', 'Les réglages n’ont pas pu être chargés. Réessayez.');
  }
  return value as AISettings;
}

function readReview(value: unknown): AIReviewResult {
  const review = isRecord(value) ? value.review : null;
  if (!isRecord(value) || value.provider !== 'openai' || typeof value.model !== 'string'
    || !Number.isSafeInteger(value.configuration_revision) || !isRecord(review) || typeof review.summary !== 'string'
    || !Array.isArray(review.findings) || !review.findings.every(f => isRecord(f)
      && ['info', 'review', 'important'].includes(String(f.priority)) && typeof f.lot === 'string'
      && typeof f.observation === 'string' && typeof f.recommended_check === 'string')
    || !Array.isArray(review.questions) || !review.questions.every(q => typeof q === 'string')
    || !Array.isArray(review.limitations) || !review.limitations.every(q => typeof q === 'string')) {
    throw new PanelError('INVALID_REVIEW', 'Le format de la réponse est invalide. Relancez l’analyse.');
  }
  return value as AIReviewResult;
}

/** Only the active level's numeric inputs reach our server; the provider receives aggregate metrics. */
function reviewPayload(scene: Scene, levelId: string) {
  const level = scene.levels.find(item => item.level_id === levelId);
  if (!level) throw new PanelError('LEVEL_NOT_FOUND', 'Sélectionnez un niveau avant de lancer l’analyse.');
  const { rj45_area, ap_radius, smoke_area, smoke_radius, service_loop, speaker_dispersion } = scene.rules;
  return {
    rules: { rj45_area, ap_radius, smoke_area, smoke_radius, service_loop, speaker_dispersion },
    levels: [{
      level_id: 'active', elevation_z: level.elevation_z, default_ceiling_height: level.default_ceiling_height,
      calibrated: level.calibrated, reviewed: level.reviewed,
      architecture: { rooms: level.architecture.rooms.map(room => ({ type: room.type, polygon: room.polygon })) },
      devices: level.devices.map(device => ({
        lot: device.lot, symbol_code: device.symbol_code,
        cable: { type: device.cable.type ? 'cable' : '', calc_length_m: device.cable.calc_length_m, status: device.cable.status },
      })),
    }],
  };
}

export function AIPanel({ scene, levelId, revision }: Props) {
  const id = useId();
  const [settings, setSettings] = useState<AISettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsPending, setSettingsPending] = useState(false);
  const [settingsError, setSettingsError] = useState<PanelIssue | null>(null);
  const [question, setQuestion] = useState('');
  const [consent, setConsent] = useState(false);
  const [review, setReview] = useState<SavedReview | null>(null);
  const [reviewError, setReviewError] = useState<PanelIssue | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [notice, setNotice] = useState('');
  const alive = useRef(true);
  const settingsRef = useRef<AISettings | null>(null);
  const settingsController = useRef<AbortController | null>(null);
  const settingsGeneration = useRef(0);
  const reviewController = useRef<AbortController | null>(null);
  const reviewGeneration = useRef(0);
  const context = JSON.stringify([scene.project_id, levelId, revision]);
  const previousContext = useRef({ project: scene.project_id, level: levelId, revision });

  const applySettings = useCallback((next: AISettings | null) => {
    settingsRef.current = next;
    setSettings(next);
  }, []);

  const invalidateReview = useCallback(() => {
    reviewGeneration.current += 1;
    reviewController.current?.abort();
    reviewController.current = null;
    setReview(null);
    setReviewing(false);
    setReviewError(null);
    setNotice('');
  }, []);

  const loadSettings = useCallback(async () => {
    const generation = ++settingsGeneration.current;
    settingsController.current?.abort();
    const controller = new AbortController();
    settingsController.current = controller;
    try {
      const next = readSettings(await apiJSON('/api/ai/settings', { signal: controller.signal }));
      if (alive.current && generation === settingsGeneration.current) {
        applySettings(next);
        setSettingsError(null);
      }
    } catch (error) {
      if (alive.current && !controller.signal.aborted && generation === settingsGeneration.current) {
        applySettings(null);
        setSettingsError(issueFrom(error));
      }
    } finally {
      if (alive.current && generation === settingsGeneration.current) setSettingsLoading(false);
    }
  }, [applySettings]);

  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    // Defer bootstrap so a discarded Strict Mode effect does not start a duplicate request.
    queueMicrotask(() => { if (!cancelled) void loadSettings(); });
    return () => {
      cancelled = true;
      alive.current = false;
      settingsGeneration.current += 1;
      reviewGeneration.current += 1;
      settingsController.current?.abort();
      reviewController.current?.abort();
    };
  }, [loadSettings]);

  useEffect(() => {
    const previous = previousContext.current;
    if (previous.project !== scene.project_id || previous.level !== levelId || previous.revision !== revision) {
      invalidateReview();
      if (previous.project !== scene.project_id || previous.level !== levelId) setConsent(false);
      previousContext.current = { project: scene.project_id, level: levelId, revision };
    }
  }, [scene.project_id, levelId, revision, invalidateReview]);

  async function updateSettings(patch: { enabled?: boolean; model?: string }) {
    if (!settingsRef.current || settingsPending) return;
    // Cancel immediately, before waiting for the persisted setting to be acknowledged.
    invalidateReview();
    const generation = ++settingsGeneration.current;
    settingsController.current?.abort();
    const controller = new AbortController();
    settingsController.current = controller;
    setSettingsPending(true);
    setSettingsError(null);
    try {
      const next = readSettings(await apiJSON('/api/ai/settings', {
        method: 'PATCH', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      }));
      if (alive.current && generation === settingsGeneration.current) applySettings(next);
    } catch (error) {
      if (!alive.current || controller.signal.aborted || generation !== settingsGeneration.current) return;
      setSettingsError(issueFrom(error));
      // A lost response may follow a committed write. Re-read instead of assuming a rollback.
      try {
        const latest = readSettings(await apiJSON('/api/ai/settings', { signal: controller.signal }));
        if (alive.current && generation === settingsGeneration.current) applySettings(latest);
      } catch {
        if (alive.current && !controller.signal.aborted && generation === settingsGeneration.current) applySettings(null);
      }
    } finally {
      if (alive.current && generation === settingsGeneration.current) setSettingsPending(false);
    }
  }

  async function requestReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const current = settingsRef.current;
    if (!current?.enabled || !current.available || !current.configured || settingsPending || !consent || !question.trim() || reviewing) return;
    invalidateReview();
    const generation = reviewGeneration.current;
    const controller = new AbortController();
    reviewController.current = controller;
    setReviewing(true);
    try {
      const body = JSON.stringify({
        scene: reviewPayload(scene, levelId), level_id: 'active', question: question.trim(),
        share_summary: true, configuration_revision: current.configuration_revision,
      });
      if (new TextEncoder().encode(body).byteLength > 1_500_000) throw new PanelError('SCENE_TOO_LARGE', 'Ce niveau est trop volumineux pour la revue IA. Réduisez le périmètre de l’étude.');
      const result = readReview(await apiJSON('/api/ai/review', {
        method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body,
      }));
      const latest = settingsRef.current;
      if (alive.current && !controller.signal.aborted && generation === reviewGeneration.current && latest?.enabled
        && latest.configuration_revision === current.configuration_revision && result.configuration_revision === current.configuration_revision) {
        setReview({ context, result });
      }
    } catch (error) {
      if (alive.current && !controller.signal.aborted && generation === reviewGeneration.current) {
        const issue = issueFrom(error);
        setReviewError(issue);
        if (['AI_SETTINGS_CHANGED', 'AI_CANCELLED', 'AI_DISABLED'].includes(issue.code)) {
          setSettingsLoading(true);
          void loadSettings();
        }
      }
    } finally {
      if (alive.current && generation === reviewGeneration.current) {
        setReviewing(false);
        reviewController.current = null;
      }
    }
  }

  const currentReview = review?.context === context ? review.result : null;
  const ready = Boolean(settings?.enabled && settings.available && settings.configured && !settingsPending && !settingsLoading);
  const canSubmit = ready && consent && Boolean(question.trim()) && !reviewing;
  const statusText = settingsLoading ? 'Chargement des réglages…' : settingsPending ? 'Enregistrement…'
    : !settings ? 'Réglages indisponibles' : !settings.enabled ? 'Désactivé'
      : !settings.configured ? 'Clé OpenAI à configurer' : !settings.available ? 'Connexion désactivée côté serveur' : 'Activé · à votre demande';

  return <section className="ai-panel" aria-labelledby={`${id}-title`}>
    <header className="ai-panel-heading">
      <span className="ai-panel-emblem"><Sparkles size={20} aria-hidden="true" /></span>
      <div><h2 id={`${id}-title`}>Assistant d’étude</h2><span className="ai-eyebrow">OPENAI · OPTIONNEL</span></div>
    </header>
    <p className="ai-panel-intro">Un second regard sur les hypothèses et les points à vérifier de votre pré-étude.</p>

    <div className="ai-activation">
      <div><span className="ai-field-label" id={`${id}-switch-label`}>Activer l’assistance</span>
        <span className="ai-status" aria-live="polite">{statusText}</span></div>
      <button type="button" className="ai-switch" role="switch" aria-checked={settings?.enabled === true}
        aria-labelledby={`${id}-switch-label`} disabled={!settings || settingsLoading || settingsPending}
        onClick={() => void updateSettings({ enabled: !settings?.enabled })}>
        <span>{settingsPending ? <LoaderCircle size={13} className="ai-spinning" aria-hidden="true" />
          : settings?.enabled ? <Check size={13} aria-hidden="true" /> : null}</span>
      </button>
    </div>

    {settingsError && <div className="ai-error" role="alert">
      <AlertCircle size={17} aria-hidden="true" /><div><p>{settingsError.message}</p>
        {settingsError.code === 'AUTH_REQUIRED'
          ? <a href="/signin-with-chatgpt?return_to=%2F" target="_top">Se connecter</a>
          : <button type="button" className="ai-text-button" onClick={() => { setSettingsLoading(true); setSettingsError(null); void loadSettings(); }} disabled={settingsLoading || settingsPending}>Recharger les réglages</button>}
      </div></div>}

    {settings && <>
      <details className="ai-connection">
        <summary><Settings2 size={16} aria-hidden="true" />Connexion OpenAI<ChevronDown size={15} aria-hidden="true" /></summary>
        <div className="ai-connection-body">
          <label className="ai-field-label" htmlFor={`${id}-model`}>Modèle</label>
          <div className="ai-select-wrap"><select id={`${id}-model`} value={settings.model} disabled={settingsPending || settingsLoading}
            onChange={event => void updateSettings({ model: event.target.value })}>
            {settings.allowed_models.map(model => <option key={model} value={model}>{modelLabel(model)}</option>)}
          </select><ChevronDown size={16} aria-hidden="true" /></div>
          {!settings.configured
            ? <p>La clé API doit être ajoutée par l’administrateur dans les secrets du serveur. L’assistance sera disponible une fois la connexion autorisée.</p>
            : !settings.available
              ? <p>La clé API est présente. L’administrateur doit encore autoriser l’assistance dans la configuration du serveur.</p>
              : <p>La clé est configurée côté serveur. Son accès sera vérifié à votre première demande.</p>}
          <p className="ai-caption">La clé n’est jamais enregistrée dans votre navigateur. Activer ce réglage ne lance aucune analyse.</p>
        </div>
      </details>

      {!settings.configured && <div className="ai-setup-note"><CircleHelp size={17} aria-hidden="true" /><p>Connexion à configurer. Vous pouvez enregistrer votre préférence d’activation dès maintenant.</p></div>}

      <form onSubmit={requestReview} className="ai-question-form">
        <div className="ai-question-label"><label className="ai-field-label" htmlFor={`${id}-question`}>Votre question</label>
          <span className="ai-counter" aria-hidden="true">{question.length.toLocaleString('fr-FR')} / 3 000</span></div>
        <textarea id={`${id}-question`} rows={4} maxLength={3000} value={question}
          aria-describedby={`${id}-scope`} placeholder="Quels points vérifier avant la revue de cette implantation ?"
          onChange={event => { invalidateReview(); setQuestion(event.target.value); }} />
        <p className="ai-caption" id={`${id}-scope`}>Analyse du niveau actif. Votre question est envoyée telle que saisie.</p>

        <label className="ai-consent" htmlFor={`${id}-consent`}>
          <input id={`${id}-consent`} type="checkbox" checked={consent}
            onChange={event => { invalidateReview(); setConsent(event.target.checked); }} />
          <span>J’autorise l’envoi à OpenAI du résumé technique et de ma question.</span>
        </label>
        <details className="ai-sharing"><summary>Que contient le résumé ?</summary>
          <p>Surfaces par type de local, quantités d’équipements, estimations de câbles et paramètres de pré-étude.</p>
          <p>Les plans, images, noms de locaux et coordonnées ne sont pas transmis à OpenAI.</p>
        </details>

        <button className="ai-primary-button" type="submit" disabled={!canSubmit}>
          {reviewing ? <LoaderCircle className="ai-spinning" size={17} aria-hidden="true" /> : <Sparkles size={17} aria-hidden="true" />}
          {reviewing ? 'Analyse en cours…' : 'Analyser le niveau'}
        </button>
        {reviewing && <button type="button" className="ai-cancel-button" onClick={() => { invalidateReview(); setNotice('Analyse interrompue.'); }}>Interrompre l’analyse</button>}
        {!ready && <p className="ai-caption ai-submit-hint">{!settings.enabled ? 'Activez l’assistance pour lancer une demande.' : 'La connexion serveur doit être disponible pour lancer une demande.'}</p>}
      </form>
    </>}

    <div className="ai-live-notice" aria-live="polite" role="status">{reviewing ? 'Le résumé est en cours d’analyse par OpenAI.' : notice}</div>
    {reviewError && <div className="ai-error" role="alert"><AlertCircle size={17} aria-hidden="true" /><p>{reviewError.message}</p></div>}

    {currentReview && <section className="ai-review" aria-labelledby={`${id}-review-title`}>
      <div className="ai-review-heading"><h3 id={`${id}-review-title`}>Revue de pré-étude</h3><span>{modelLabel(currentReview.model)}</span></div>
      <p className="ai-review-summary">{currentReview.review.summary}</p>
      {currentReview.review.findings.length > 0 && <ol className="ai-findings">
        {currentReview.review.findings.map((finding, index) => <li key={index}>
          <div className="ai-finding-meta"><span className={`ai-priority ai-priority-${finding.priority}`}>
            {{ info: 'Information', review: 'À vérifier', important: 'Important' }[finding.priority]}</span><span>{finding.lot === 'GENERAL' ? 'Général' : finding.lot.replaceAll('_', ' ')}</span></div>
          <p>{finding.observation}</p><p className="ai-recommended-check"><strong>Vérification proposée</strong>{finding.recommended_check}</p>
        </li>)}
      </ol>}
      {currentReview.review.questions.length > 0 && <div className="ai-review-section"><h4>Questions à préciser</h4><ul>{currentReview.review.questions.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
      {currentReview.review.limitations.length > 0 && <div className="ai-review-section"><h4>Limites de cette revue</h4><ul>{currentReview.review.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
    </section>}
    <footer className="ai-responsibility"><ShieldCheck size={17} aria-hidden="true" /><p>Aide à la pré-étude. La validation technique et réglementaire reste à la charge de l’ingénieur.</p></footer>
  </section>;
}

export default AIPanel;
