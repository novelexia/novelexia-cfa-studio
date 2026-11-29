import test, {after, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../lib/account-client.ts', import.meta.url))],
  absWorkingDir: root, bundle: true, platform: 'node', format: 'esm', write: false,
});
const {AccountError, accountFetch, sessionFetch, rememberSession, jsonBody, formatDate} = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
);
const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
globalThis.window = {location: {origin: 'https://cfa-studio.novelexia.com'}};
let requests = [];
beforeEach(() => {
  rememberSession({user: null, csrf_token: null});
  requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({url, init});
    return Response.json({ok: true});
  };
});
after(() => { globalThis.fetch = originalFetch; if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow; });

test('anonymous reads use same-origin credentials and never include a stale CSRF token', async () => {
  rememberSession({user: null, csrf_token: 'previous-session'});
  rememberSession({user: null, csrf_token: null});
  const response = await sessionFetch('/api/account/me');
  assert.equal(response.status, 200);
  assert.equal(requests[0].url, '/api/account/me');
  assert.equal(requests[0].init.credentials, 'same-origin');
  assert.equal(requests[0].init.cache, 'no-store');
  assert.equal(requests[0].init.headers.has('X-CSRF-Token'), false);
});

test('mutations use the current server-issued CSRF token while preserving JSON headers', async () => {
  rememberSession({user: null, csrf_token: 'token-from-login'});
  await sessionFetch('/api/account/me', {method: 'PATCH', ...jsonBody({display_name: 'Novelexia'})});
  assert.equal(requests[0].init.headers.get('X-CSRF-Token'), 'token-from-login');
  assert.equal(requests[0].init.headers.get('Content-Type'), 'application/json');
  assert.deepEqual(JSON.parse(requests[0].init.body), {display_name: 'Novelexia'});
  rememberSession({user: null, csrf_token: 'rotated-after-password-change'});
  await sessionFetch('/api/projects', {method: 'POST', headers: {'X-CSRF-Token': 'obsolete-token'}});
  assert.equal(requests[1].init.headers.get('X-CSRF-Token'), 'rotated-after-password-change');
});

test('safe reads do not automatically attach mutation credentials', async () => {
  rememberSession({user: null, csrf_token: 'session-secret'});
  for (const method of ['GET', 'HEAD', 'OPTIONS']) await sessionFetch('/api/projects', {method});
  assert.ok(requests.every(({init}) => !init.headers.has('X-CSRF-Token')));
});

test('cross-origin URLs are rejected before any request can disclose a session token', async () => {
  rememberSession({user: null, csrf_token: 'session-secret'});
  for (const destination of ['https://other.example/api/projects', '//other.example/api/projects', 'http://cfa-studio.novelexia.com/api/projects']) {
    await assert.rejects(sessionFetch(destination, {method: 'POST'}), AccountError);
  }
  assert.equal(requests.length, 0);
});

test('absolute same-origin API URLs are normalized without losing encoded query parameters', async () => {
  await sessionFetch('https://cfa-studio.novelexia.com/api/projects?id=project%2Fone');
  assert.equal(requests[0].url, '/api/projects?id=project%2Fone');
});

test('abort signals are forwarded and cancellations retain their identity', async () => {
  const controller = new AbortController();
  await sessionFetch('/api/projects', {signal: controller.signal});
  assert.equal(requests[0].init.signal, controller.signal);
  const aborted = new DOMException('The user aborted a request.', 'AbortError');
  globalThis.fetch = async () => { throw aborted; };
  await assert.rejects(accountFetch('/api/projects', {signal: controller.signal}), error => error === aborted);
});

test('network failures produce a useful UI error without exposing connection internals', async () => {
  globalThis.fetch = async () => { throw new TypeError('Failed fetch: internal host trace'); };
  await assert.rejects(accountFetch('/api/projects'), error => error instanceof AccountError && /connexion au serveur/.test(error.message) && !error.message.includes('internal host'));
});

test('backend rejection details retain their status and machine code', async () => {
  globalThis.fetch = async () => Response.json({error: {message: 'Le projet a été modifié ailleurs.', code: 'REVISION_CONFLICT'}}, {status: 409});
  await assert.rejects(accountFetch('/api/projects', {method: 'POST'}), error => error instanceof AccountError && error.status === 409 && error.code === 'REVISION_CONFLICT' && error.message === 'Le projet a été modifié ailleurs.');
});

test('session expiration and access denial have actionable fallback errors', async () => {
  globalThis.fetch = async () => Response.json({}, {status: 401});
  await assert.rejects(accountFetch('/api/projects'), error => error.status === 401 && /Reconnectez-vous/.test(error.message));
  globalThis.fetch = async () => Response.json({}, {status: 403});
  await assert.rejects(accountFetch('/api/admin/users'), error => error.status === 403 && /autorisation/.test(error.message));
});

test('unreadable responses and oversized error strings cannot become unchecked UI data', async () => {
  globalThis.fetch = async () => new Response('<html>upstream failed</html>', {status: 502});
  await assert.rejects(accountFetch('/api/account/me'), error => error.status === 502 && /illisible/.test(error.message));
  globalThis.fetch = async () => Response.json({detail: 'x'.repeat(10000)}, {status: 422});
  await assert.rejects(accountFetch('/api/account/me'), error => error.status === 422 && error.message.length === 500);
});

test('successful session payloads are returned intact for explicit adoption by the account context', async () => {
  const payload = {user: {id: 'member-1', role: 'member'}, csrf_token: 'new-session', preview: false};
  globalThis.fetch = async () => Response.json(payload);
  assert.deepEqual(await accountFetch('/api/account/login', {method: 'POST'}), payload);
});

test('invitation Unix-second expiration and account ISO dates render consistently', () => {
  assert.equal(formatDate(1796256000), formatDate('2026-12-03T00:00:00.000Z'));
  assert.equal(formatDate('invalid date'), 'Date indisponible');
});
