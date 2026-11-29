# Optional AI assistance

CFA Studio can request a French technical review through the OpenAI Responses API. AI is advisory. It does not change the scene, place devices, draw cable routes or certify a project. Those features continue to work independently of AI.

## Activation

The Sites application has two independent controls:

1. Deployment capability: `AI_ENABLED=true` plus `OPENAI_API_KEY` configured in the server's secret settings.
2. Each authenticated user's preference: **Assistance IA**, off initially. Enabling the preference alone sends no project data and makes no model request.

`OPENAI_MODEL` sets the initial model for a new preference record. The default is `gpt-6.2-sol`; the initial allowed list is `gpt-6.2-sol` and `gpt-6.2-astra`. Available model access still depends on the connected OpenAI project. API usage is billed to that project's key. No key has been installed by this repository, and tests do not make paid requests.

Use the Sites secret configuration for hosted credentials; local environment files must be untracked. Never put `OPENAI_API_KEY` in a `NEXT_PUBLIC_*`/`VITE_*` variable, project JSON, browser storage, Git, screenshot or client bundle. The settings API exposes only whether a server key is present, never its value. A configured status does not claim that the key, model access or billing has been live-tested.

Safe configuration names (values below are defaults/placeholders, not credentials):

```dotenv
AI_ENABLED=false
OPENAI_MODEL=gpt-6.2-sol
OPENAI_API_KEY=
```

For Sites, use the supported OpenAI Developers key-creation or connection workflow and save the resulting key as a runtime secret. A deployment without that setup remains useful with AI disabled. Do not make the AI endpoint public to work around authentication.

## Data sent on an explicit review

Submitting an AI question sends the question and an aggregate summary of the active level:

- Room types, counts and areas; floor and ceiling elevations; calibration/review status.
- Device counts by known lot and catalog symbol.
- Total estimated cable length, unrouted count and penetrations needing review.
- The preliminary numeric rule assumptions and known engine limitations.

The server reconstructs that summary from an allowlist. Custom project/room names, addresses, original plan filenames, source-file references, coordinate arrays, arbitrary metadata, API keys and base64 previews are excluded. It does not send a PDF, DWG, image or any attached file to the model. The question is user-entered text, so do not type client details that are not needed. The browser should remove original source/background fields before posting large scenes to the app API; the request body is capped at 1.5 MB.

OpenAI requests use `store: false`, no tools, a bounded response and strict JSON Structured Outputs. `store: false` is **not** a promise of zero retention: applicable provider abuse-monitoring and account data controls still apply. See the official data documentation below.

## API contract

All endpoints require the Site's ChatGPT identity. Configuration and rate-limit rows are scoped to the stable authenticated user ID. PATCH and POST additionally require the request's Origin to match the Site. API responses use `Cache-Control: private, no-store`.

`GET /api/ai/settings` returns:

```json
{
  "enabled": false,
  "configured": false,
  "available": false,
  "provider": "openai",
  "model": "gpt-6.2-sol",
  "configuration_revision": 0,
  "allowed_models": ["gpt-6.2-sol", "gpt-6.2-astra"]
}
```

- `enabled`: saved per-user preference.
- `configured`: a non-empty server key exists (not a live validation result).
- `available`: the deployment capability is enabled and a key is configured.
- An actual review requires all three. Deterministic actions do not.

`PATCH /api/ai/settings` accepts `enabled` (boolean) and/or `model` (one allowed model). Every successful mutation increments `configuration_revision`, including a disable/re-enable cycle. It does not contact OpenAI.

`POST /api/ai/review` accepts:

```json
{
  "scene": { "levels": [], "rules": {} },
  "level_id": "RDC",
  "question": "Quels points dois-je vérifier avant de poursuivre ?",
  "share_summary": true,
  "configuration_revision": 1
}
```

The scene above is a shape illustration; a real request needs an existing level with architecture and devices. Questions are bounded to 3,000 characters. The endpoint returns provider/model/revision metadata, token usage when supplied by OpenAI, and a `review` object:

```json
{
  "summary": "…",
  "findings": [
    { "priority": "review", "lot": "VDI", "observation": "…", "recommended_check": "…" }
  ],
  "questions": ["…"],
  "limitations": ["…"]
}
```

The accepted finding priorities are `info`, `review` and `important`. Lot is `GENERAL` or one of the nine CFA lots. No patch, command, executable content or certification field is accepted. Render text as text, never unsanitized HTML.

Errors have `{ "error": { "code": "AI_DISABLED", "message": "…" } }`. Config missing/disabled, invalid user input, authentication, rate limit, provider authentication, inaccessible model, budget/quota, timeout, refusal, incomplete output and schema failure are distinguishable. Provider exception text is never forwarded. There are no automatic paid retries.

## Disabling and project changes

The server rereads the user's configuration after the provider returns and discards output if the feature was disabled, changed model, or had its revision changed. The UI must abort its fetch and invalidate pending results when the toggle is off, the active project/level changes, the scene is edited or a newer request starts. A generation counter prevents a late response from repainting a disabled panel.

Cancellation does not guarantee that already transmitted data is withdrawn or that an already started provider request will not incur usage. It ensures CFA Studio does not display or apply stale output.

The server allows four reviews per user per minute using an atomic D1 upsert. Preferences and counters contain no API keys, architectural geometry, source files or model conversation content.

## Code and tests

- `lib/ai/core.mjs`: allowlisted summary, provider adapter, output schema and error mapping. Provider fetch is injectable for tests; importing the module performs no I/O.
- `lib/ai/store.ts`: D1 preferences, revision and request limit.
- `lib/ai/http.ts`: identity, same-origin checks, bounded JSON, private responses.
- `app/api/ai/*`: hosted API routes.
- `tests/ai-provider.test.mjs`: ten mocked-provider tests covering off-by-default, no provider traffic when off, summary privacy, unchanged scene, request shape, stale output, refusal/error handling and cancellation.

Run `node --test tests/ai-provider.test.mjs`. The initial release's AI connection lives in the Sites/Worker application; the Python engineering backend does not need an OpenAI key for geometry/import/export. Deployment of a separate Python provider adapter is an independent integration, not an implicit connection from the preview to a local computer.

## Official implementation references

Verified 29 November 2026:

- Responses API: https://developers.openai.com/api/reference/resources/responses/methods/create
- Structured Outputs: https://developers.openai.com/api/docs/guides/structured-outputs
- GPT-6.2 Sol: https://developers.openai.com/api/docs/models/gpt-6.2-sol
- API data controls: https://developers.openai.com/api/docs/guides/your-data
- Provider error codes: https://developers.openai.com/api/docs/guides/error-codes
- Server key guidance: https://developers.openai.com/api/docs/guides/production-best-practices

The default model supports Responses and Structured Outputs. No temperature or model-specific reasoning-effort parameter is sent, so switching between the allowed models does not inject unsupported tuning values.
