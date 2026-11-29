import { env } from 'cloudflare:workers';
import { AIError, publicStatus, selectedModel, type AISettings, type AIPreferences } from './core.mjs';

type PreferencesRow = { enabled: number; model: string; revision: number };
function database() {
  if (!env.DB) throw new AIError('AI_STORAGE_UNAVAILABLE', 'Les réglages IA ne sont pas disponibles pour le moment.', 503);
  return env.DB;
}
async function preferences(userId: string): Promise<AIPreferences> {
  const db = database();
  await db.prepare('INSERT OR IGNORE INTO ai_preferences (user_id, enabled, model, revision, updated_at) VALUES (?, 0, ?, 0, ?)')
    .bind(userId, selectedModel(env.OPENAI_MODEL), new Date().toISOString()).run();
  const row = await db.prepare('SELECT enabled, model, revision FROM ai_preferences WHERE user_id = ?').bind(userId).first<PreferencesRow>();
  if (!row) throw new AIError('AI_STORAGE_UNAVAILABLE', 'Impossible de lire les réglages IA.', 503);
  return { enabled: row.enabled === 1, model: selectedModel(row.model), revision: row.revision };
}
export async function settingsFor(userId: string): Promise<AISettings> { return publicStatus(await preferences(userId), env); }
export async function changeSettings(userId: string, patch: { enabled?: boolean; model?: string }): Promise<AISettings> {
  await preferences(userId);
  const changes = ['revision = revision + 1', 'updated_at = ?'];
  const values: (string | number)[] = [new Date().toISOString()];
  if (patch.enabled !== undefined) { changes.push('enabled = ?'); values.push(patch.enabled ? 1 : 0); }
  if (patch.model !== undefined) { changes.push('model = ?'); values.push(patch.model); }
  await database().prepare(`UPDATE ai_preferences SET ${changes.join(', ')} WHERE user_id = ?`).bind(...values, userId).run();
  return settingsFor(userId);
}
export async function claimReviewRequest(userId: string): Promise<void> {
  const minute = Math.floor(Date.now() / 60_000);
  const row = await database().prepare(`INSERT INTO ai_request_limits (user_id, minute, requests) VALUES (?, ?, 1)
    ON CONFLICT(user_id) DO UPDATE SET
      requests = CASE WHEN ai_request_limits.minute = excluded.minute THEN ai_request_limits.requests + 1 ELSE 1 END,
      minute = excluded.minute
    RETURNING requests`).bind(userId, minute).first<{ requests: number }>();
  if (!row || row.requests > 4) throw new AIError('AI_RATE_LIMITED', 'Quatre analyses par minute maximum. Réessayez dans une minute.', 429);
}
