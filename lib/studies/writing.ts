import type { JSONContent } from '@tiptap/core';
import { chaptersOf, type Study } from './model';

export const writingActions = ['draft', 'rewrite', 'correct', 'summarize', 'expand'] as const;
export type WritingAction = typeof writingActions[number];
export type WritingRequest = {
  action: WritingAction;
  instruction: string;
  excerpt: string;
  context?: string;
};
export type WritingResult = { text: string; provider: string; model: string; demo: boolean };
export type WritingStatus = { ready: boolean; demo: boolean; provider: string; model: string; message?: string };

export function normalizeWritingRequest(request: WritingRequest): WritingRequest {
  if (!writingActions.includes(request.action)) throw Error('Choisissez une action de rédaction.');
  const bounded = (value: unknown, maximum: number, label: string) => {
    if (typeof value !== 'string' || value.length > maximum) throw Error(label + ' est trop long ou invalide.');
    return value.trim();
  };
  const instruction = bounded(request.instruction, 3000, 'La consigne');
  const excerpt = bounded(request.excerpt, 12000, 'L’extrait');
  const context = bounded(request.context ?? '', 12000, 'Le contexte');
  if (request.action === 'draft' && !instruction) throw Error('Précisez le passage que vous souhaitez rédiger.');
  if (request.action !== 'draft' && !excerpt) throw Error('Sélectionnez un passage ou placez le curseur dans un paragraphe.');
  if (/data:[^\s]+/i.test(excerpt + context)) throw Error('Transmettez uniquement du texte, sans image incorporée.');
  return { action: request.action, instruction, excerpt, ...(context ? { context } : {}) };
}

// Same text projection as the server: no image, plan or diagram body is sent.
export function writingNodeText(node: JSONContent): string {
  if (['image', 'reportBlock', 'horizontalRule'].includes(node.type ?? '')) return '';
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const separator = ['doc', 'table', 'tableRow', 'tableCell', 'tableHeader', 'bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'blockquote'].includes(node.type ?? '') ? '\n' : '';
  return (node.content ?? []).map(writingNodeText).join(separator);
}

function savedWritingText(study: Study): string {
  if (study.document) return writingNodeText(study.document.content);
  if (typeof study.markdown === 'string') return study.markdown;
  return chaptersOf(study).map(chapter => [chapter.title, chapter.text].join('\n')).join('\n');
}

export function verifyWritingExcerpt(study: Study, request: WritingRequest) {
  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
  const source = normalize(savedWritingText(study));
  for (const value of [request.excerpt, request.context]) {
    if (value && !source.includes(normalize(value))) throw Error('Le passage a changé. Actualisez la sélection avant de poursuivre.');
  }
}

export function readWritingResult(value: unknown): WritingResult {
  if (!value || typeof value !== 'object') throw Error('La réponse de rédaction est illisible.');
  const result = value as Record<string, unknown>;
  if (typeof result.text !== 'string' || !result.text.trim() || result.text.length > 24000
    || typeof result.provider !== 'string' || !result.provider.trim() || result.provider.length > 160
    || typeof result.model !== 'string' || !result.model.trim() || result.model.length > 160
    || typeof result.demo !== 'boolean') throw Error('La réponse de rédaction est invalide. Aucun texte n’a été appliqué.');
  return { text: result.text.trim(), provider: result.provider, model: result.model, demo: result.demo };
}

/** Demonstrates proposal/acceptance locally. It never calls or impersonates a model. */
export function demoWriting(study: Study, input: WritingRequest): WritingResult {
  const request = normalizeWritingRequest(input);
  verifyWritingExcerpt(study, request);
  const excerpt = request.excerpt.replace(/[\t ]+/g, ' ').replace(/ +\n/g, '\n').trim();
  let text = excerpt;
  if (request.action === 'draft') {
    text = `Objet du passage : ${request.instruction}\n\nL’étude concerne le projet « ${study.facts.project} », à la phase ${study.scope.phase}. Le périmètre retenu couvre les lots ${study.scope.lots.join(', ')}. La rédaction s’appuie sur la révision ${study.facts.projectRevision} du projet.\n\nLes dispositions de mise en œuvre et les critères de réception restent à préciser avec les intervenants du projet.`;
  } else if (request.action === 'summarize') {
    text = excerpt.split(/\n\s*\n/)[0];
  } else if (request.action === 'expand') {
    text = excerpt + '\n\nLes interfaces, les modalités de mise en œuvre et les vérifications à prévoir restent à documenter à partir des données validées du projet.';
  } else if (request.action === 'correct') {
    text = excerpt.replace(/\s+([,.])/g, '$1').replace(/([,.])(?=[A-Za-zÀ-ÿ])/g, '$1 ');
  } else if (text) {
    text = text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1);
  }
  return { text, provider: 'Démonstration locale', model: 'Exemple sans appel IA', demo: true };
}
