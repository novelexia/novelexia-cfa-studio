import { getChatGPTUser } from '@/app/chatgpt-auth';
import { AIError } from './core.mjs';

export async function requireAIUser(request: Request, mutation = false) {
  const user = await getChatGPTUser();
  if (!user) throw new AIError('AUTH_REQUIRED', 'Connectez-vous pour gérer et utiliser l’assistance IA.', 401);
  if (mutation) {
    const origin = request.headers.get('origin');
    if (!origin || origin !== new URL(request.url).origin || request.headers.get('sec-fetch-site') === 'cross-site') {
      throw new AIError('INVALID_ORIGIN', 'Cette action doit être lancée depuis CFA Studio.', 403);
    }
  }
  return user.userId;
}
export async function readJSON(request: Request, maxBytes = 1_500_000): Promise<unknown> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new AIError('INVALID_CONTENT_TYPE', 'Le format JSON est requis.', 415);
  const length = Number(request.headers.get('content-length'));
  if (Number.isFinite(length) && length > maxBytes) throw new AIError('REQUEST_TOO_LARGE', 'Le résumé de projet dépasse la limite autorisée.', 413);
  if (!request.body) throw new AIError('INVALID_JSON', 'Le corps de la requête est vide.');
  const reader = request.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); throw new AIError('REQUEST_TOO_LARGE', 'Le projet dépasse la limite autorisée pour l’analyse IA.', 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new AIError('INVALID_JSON', 'Le JSON de la requête est invalide.'); }
}
export function aiJSON(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie' } });
}
export function aiFailure(error: unknown) {
  if (error instanceof AIError) return aiJSON({ error: { code: error.code, message: error.message } }, error.status);
  // Never echo provider content, a database statement or secret-bearing exception.
  return aiJSON({ error: { code: 'AI_SERVICE_UNAVAILABLE', message: 'L’assistance IA est momentanément indisponible.' } }, 503);
}
