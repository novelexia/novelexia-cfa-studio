export type AccountRole = 'admin' | 'member';
export type AccountUser = {
  id: string;
  email: string;
  display_name: string;
  role: AccountRole;
  active: boolean;
  status: 'invited' | 'active' | 'disabled';
  created_at: string;
};
export type AccountSession = {user: AccountUser | null; csrf_token: string | null; preview?: boolean};
export type SavedProject = {project_id: string; name: string; revision: number; updated_at: string};
export type Invitation = {user?: AccountUser; activation_url: string; expires_at: number | string};
let csrfToken: string | null = null;

export class AccountError extends Error {
  constructor(message: string, public status = 0, public code = 'REQUEST_FAILED') { super(message); this.name = 'AccountError'; }
}
export function rememberSession(session: AccountSession) { csrfToken = session.csrf_token; }

/** Attach the current session's CSRF token only to same-origin application mutations. */
export async function sessionFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const destination = new URL(input, window.location.origin);
  if (destination.origin !== window.location.origin) throw new AccountError('Destination non autorisée.');
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrfToken) headers.set('X-CSRF-Token', csrfToken);
  return fetch(destination.pathname + destination.search, {credentials: 'same-origin', cache: 'no-store', ...init, headers});
}

export async function accountFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try { response = await sessionFetch(url, init); }
  catch (error) {
    if (error instanceof AccountError || (error instanceof DOMException && error.name === 'AbortError')) throw error;
    throw new AccountError('La connexion au serveur a échoué. Réessayez dans un instant.');
  }
  let body: unknown;
  try { body = await response.json(); }
  catch { throw new AccountError('Le serveur a renvoyé une réponse illisible.', response.status); }
  if (!response.ok) {
    const data = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const error = data.error && typeof data.error === 'object' ? data.error as Record<string, unknown> : null;
    const detail = typeof data.detail === 'string' ? data.detail : typeof data.error === 'string' ? data.error : typeof error?.message === 'string' ? error.message : null;
    throw new AccountError(detail?.slice(0, 500) || (response.status === 401 ? 'Votre session a expiré. Reconnectez-vous.' : response.status === 403 ? 'Votre compte ne dispose pas de cette autorisation.' : 'La demande n’a pas pu être enregistrée.'), response.status, typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED');
  }
  return body as T;
}
export const jsonBody = (body: unknown): Pick<RequestInit, 'headers' | 'body'> => ({headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
export const accountMessage = (error: unknown) => error instanceof Error ? error.message : 'Une erreur est survenue. Réessayez.';
export function formatDate(value: string | number) {
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('fr-FR', {day: '2-digit', month: 'short', year: 'numeric'}).format(date) : 'Date indisponible';
}
