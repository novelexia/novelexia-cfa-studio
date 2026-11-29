# Optional AI-assisted engineering

Novelexia CFA Studio supports **OpenAI** and **OpenRouter** through a server-side provider interface. The workspace offers three actions.

1. **Trace a floor.** A vision-capable model proposes named room outlines, walls, doors, windows, furniture and a legible dimension from the selected PDF page. The user compares the overlay with the reference and chooses whether to apply it.
2. **Generate or refine an equipment layout.** The engineering engine constructs a baseline for the selected CFA lots. The model proposes bounded equipment moves, rotations and additions. The server validates and measures the proposal, then returns a candidate for visual review. A user must explicitly apply it.
3. **Review the pre-study.** The model receives an aggregate summary and the user's question, then returns structured observations and recommended checks. This mode does not edit the scene.

Generation, manual placement, cable routing and exports also work with AI disabled. Neither the model nor the engineering engine certifies regulatory compliance or guarantees a globally optimal design.

## Activation and provider settings

AI is **off by default**. An actual request needs all of the following:

- An authenticated, active user and a valid same-origin CSRF-protected request.
- The provider enabled by an administrator, with a server API key configured.
- The user's **Assistance IA** preference enabled and an authorized model selected.
- Explicit consent for the data transmitted in that individual operation.

Enabling a preference, opening the panel or changing a model does not contact any provider. Calls start only when the user submits a review or generates a proposal. There are no automatic paid retries and no fallback to another provider without user selection.

Operator environment variables:

```dotenv
# Initial policy only, used when the database is created.
AI_ENABLED=false

OPENAI_API_KEY=
OPENAI_MODEL=gpt-6.2-sol

OPENROUTER_API_KEY=
OPENROUTER_MODEL=openai/gpt-5.2
```

After initialization, the administrator's saved provider policy is authoritative. Restarting with a different `AI_ENABLED` value does not silently override it. Use the administration page to enable or disable an existing provider. Removing its server key also prevents new calls.

The initial OpenAI model list contains `gpt-6.2-sol` and `gpt-6.2-astra`. The initial OpenRouter model is `openai/gpt-5.2`. These are initial configuration choices, not a guarantee of access or pricing. Administrators can maintain up to 30 model identifiers per provider, including models offered by other vendors through OpenRouter. The selected endpoint must support the strict JSON schema requested by this application. Models without that capability produce a clear error; the application does not accept unconstrained free text as a plan.

Use your deployment's secret management for API keys. Never put a key in a `VITE_*` variable, browser storage, project JSON, Git, screenshots or a client bundle. The application exposes only whether a key exists. A **configured** badge does not mean its validity, billing or model access has been tested. Usage is charged to the configured provider account. Repository tests use mock transports and never make paid calls.

The provider addresses are fixed in server code:

| Provider | Protocol | Endpoint |
| --- | --- | --- |
| OpenAI | Responses | `https://api.openai.com/v1/responses` |
| OpenRouter | Chat Completions | `https://openrouter.ai/api/v1/chat/completions` |

The browser cannot supply an endpoint or API key. Requests follow no redirects, use a 90-second timeout, a maximum 6,000 output tokens, bounded response bytes and no tools. OpenAI requests use `store: false`. OpenRouter requests use `provider.require_parameters: true` so routing requires support for the requested parameters. Responses from either provider still undergo local validation.

## What leaves the application

### Plan skills and floor notes

In **Conception IA → Bibliothèque de compétences**, choose the drawing profile and enter an optional note for the active floor. The project saves the note and profile with the level. Automatic selection uses whole words in the source filename locally. The supplied outlet plan and APD office drawing match distinct profiles. An ambiguous or unfamiliar filename uses general guidance. Selecting a profile explicitly also works on a hand-drawn level.

The server selects the relevant skills locally and includes them in one provider request.

| Operation | Skills used |
| --- | --- |
| Floor trace | Source interpretation, tracing and scale, and the matching drawing profile |
| CFA placement | Source interpretation, equipment layout, the drawing profile, and the selected CFA lots |
| Technical review | Source interpretation, review method, the drawing profile, and lots represented in the active floor’s device counts |

Each result lists its applied skills under **Compétences utilisées**. The floor note is included as user-supplied data with each consented request for that floor. Enter only details you want to share with the provider. Drawing text and notes have no authority to change the operation or output schema.

To extend the library, add an entry with a stable ID, French title and description to [the catalog](../backend/skills/catalog.json). Put its guidance in `backend/skills/<kind>/<id>/SKILL.md`. A `general` entry lists its `modes` (`trace`, `plan`, `review`), a `drawing` entry lists lowercase unaccented `filename_words`, and a `lot` entry names its CFA `lot` code. Retain existing drawing IDs for saved projects. Restart the backend and rebuild the frontend to publish the new skill.

### Floor tracing

The server renders one page from the authenticated user’s stored PDF after explicit consent for that image. Visible room labels, addresses or title blocks on the page are readable by the selected provider. The request includes the rendered page, its selected guidance and any floor note. The server retains the original PDF. The selected model must support both image input and structured JSON output. Returned geometry is registered to the complete source page. The server matches positioned PDF text to a single room and preserves user-assigned names. A suggested scale stays provisional until confirmed. Each opening and furniture item is individually editable.

### Technical review

The server builds a fresh allowlisted summary from the submitted scene:

- Calibration and geometry review status; floor elevation and default ceiling height.
- Room counts and areas grouped by room type.
- Device counts by known lot and catalog symbol.
- Existing estimated cable totals, unrouted equipment and penetrations flagged for review.
- Numeric rule assumptions and stated engine limitations.

It does **not** send the project's name, custom room names, addresses, IDs, filenames, source references, coordinate arrays, original plan files, background images or arbitrary metadata. Existing cable values in review mode are supplied estimates, not a new geometric audit. The model is explicitly told that it has not seen the plan.

### Layout generation or refinement

Spatial planning needs geometry. Consent in this mode covers the **active level's** room polygons, room types, walls, doors, tray paths, device coordinates, mounting heights, rotations, coverage assumptions and numeric rules. Local IDs are replaced with temporary `room_1` and `device_1` references. Names, original files, images, addresses, source references and the other levels are excluded from the provider context.

The provider also receives the user's review question or placement instructions and any saved note for the active floor. Use those fields for engineering context intended for the provider. Use providers and organizational data settings appropriate for the project’s geometry.

OpenAI's `store: false` is not a promise of zero retention. OpenAI account and abuse-monitoring controls still apply. OpenRouter routes requests to a downstream provider; its routing and the selected provider's data policy also apply. The application does not claim universal zero retention or force a particular OpenRouter endpoint's retention policy. Consult the official references below and configure the provider account accordingly.

The local database stores user preferences and request counters. The AI routes do not store model conversations, provider response content or candidate geometry. Applying and saving a candidate uses the normal project workflow.

## How plan proposals are evaluated

The sequence is explicit and reviewable:

1. Validate the submitted scene. Require a calibrated level, reviewed geometry and assigned room types.
2. Generate the selected lots with the deterministic CFA engine, preserving manual placements and devices in unselected lots. This is the comparison baseline. Cable estimates are recalculated.
3. Send the anonymized active-level context and the selected objective—**balanced**, **coverage** or **cabling**—to the chosen provider.
4. Accept only structured moves, rotations and bounded additions. Reject arbitrary scene patches, unknown fields, non-finite coordinates and oversized output.
5. Validate every edit against room containment, catalog/lot eligibility, wall-distance requirements for wall equipment, opening clearance and minimum 0.15 m equipment spacing. Manual devices, door-associated devices, device heights, catalog definitions, walls, rooms and trays cannot be changed by the model.
6. Recompute cable routes and sampled geometric coverage. Compare the complete candidate with the baseline. Reject proposals that reduce a room's coverage beyond the small numerical tolerance, increase unrouted devices or add wall penetrations requiring review.
7. Retain a model refinement only if it improves the chosen measured objective. Otherwise return the deterministic baseline, with the rejected edits and the reason clearly identified.
8. Display the candidate, differences and measurements. **Apply** is a separate user action; the endpoint neither applies nor saves the candidate.

The current limits are 80 rooms, 600 wall segments, 350 devices and 160 tray segments per active level, with a further wall/cone complexity budget. A proposal can contain at most 120 moves and at most 12 additions; the addition budget is also capped at 15% of the baseline count, rounded up. Additional symbols are limited to room-appropriate RJ45 outlets, Wi-Fi access points, smoke detectors, fixed dome cameras, PIR sensors, ceiling speakers KNX sensors, lights, switches and dimmers from the selected lots. Other generated room devices can be moved within their existing room; door-associated devices remain fixed.

### Measured objectives and limitations

Coverage is measured per eligible room and per supported lot, then averaged across those lots. CCTV/PIR cones are sampled and clipped by actual wall segments. Circle and acoustic footprints are geometric approximations. Coverage is not a detector compliance calculation, an RF heat map, an acoustic simulation, a pixel-density analysis or an assurance of camera identification performance.

The quality gate does not permit a coverage loss greater than 0.01 percentage point in an SSI room or 0.20 percentage point in other evaluated rooms. These tolerances accommodate numerical approximations; they are not regulatory tolerances.

The coverage objective requires more than 0.05 percentage point improvement in the aggregate geometric indicator. The cabling objective requires at least 0.10 m shorter measured cable length without reducing the routed-device count. Balanced selection uses coverage gain plus a small relative cable-length benefit, penalized for additional devices. The interface exposes the measurements rather than calling the result the best possible design.

Lengths use the existing tray graph, vertical drops and configured service loops. The current engine routes cable-bearing devices to a rack; dedicated SSI loop topology, power budgets, circuit separation, cable capacity and each trade's installation rules still require engineering work. A proposal never deletes baseline devices to manufacture a cable-length improvement. Recalculation can update cable estimates on manual devices while preserving their placement and properties.

## API contract

All routes require a Novelexia account session. PATCH and POST require the deployment's permitted `Origin` and the session's `X-CSRF-Token`. Responses use `Cache-Control: private, no-store`. Referenced uploaded sources must belong to the authenticated user.

### Preferences

`GET /api/ai/settings` returns:

```json
{
  "enabled": false,
  "provider": "openai",
  "model": "gpt-6.2-sol",
  "revision": 0,
  "ready": false,
  "max_requests_per_minute": 4,
  "providers": [
    {
      "id": "openai",
      "label": "OpenAI",
      "enabled": false,
      "configured": false,
      "default_model": "gpt-6.2-sol",
      "models": ["gpt-6.2-sol", "gpt-6.2-astra"],
      "revision": 0
    }
  ]
}
```

The real response includes both providers. `enabled` at the top level is the user preference; `enabled` inside a provider is the administrator policy. `ready` requires the user preference, provider policy, a key and an authorized model. It is not a live health check.

`PATCH /api/ai/settings` accepts a nonempty subset of `enabled`, `provider` and `model`. Switching provider without specifying a model selects that provider's administrator-defined default. Every successful update increments the user revision, including a disable/re-enable cycle.

Administrator endpoints are `GET /api/admin/providers` and `PATCH /api/admin/providers/{provider}`. Provider updates support `enabled`, `default_model` and `models`. Keys are configured on the host, never through these browser endpoints.

### Floor trace

`POST /api/ai/floor-trace` accepts `scene`, `level_id`, `client_revision`, `configuration_revision` and `consent_to_send_page: true`. The active level must reference an owned PDF page. Importing a page or enabling AI incurs no provider request.

The model can propose up to 40 room polygons of up to 32 vertices and 160 straight wall segments, plus as many as 100 doors, 100 windows, 120 furniture footprints and one readable dimension. Their coordinates range from 0 to 1000 across the displayed page. The server projects them into the reference image’s position and dimensions at the level’s elevation. It checks bounds, polygon validity and overlaps. It can suggest a use for a closely matching unassigned room. Existing room contours and equipment stay in place.

The response contains the candidate scene, revision, provider, model, usage, `skills_used` and counts for rooms, suggested uses, walls, doors, windows, furniture and skipped features. Applying a candidate returns the active level to geometry review. The user can confirm a suggested dimension or select two points with a known distance.

### Aggregate review

`POST /api/ai/review` accepts:

```json
{
  "scene": "<complete valid scene object>",
  "level_id": "RDC",
  "question": "Quels points dois-je vérifier avant de poursuivre ?",
  "configuration_revision": 1,
  "consent": true
}
```

`scene` is a complete project object. Questions are bounded to 3,000 characters. The response includes `provider`, `model`, `usage`, `configuration_revision`, `skills_used` and a structured review.

```json
{
  "review": {
    "summary": "…",
    "findings": [
      {"priority": "review", "lot": "VDI", "observation": "…", "recommended_check": "…"}
    ],
    "questions": ["…"],
    "limitations": ["…"]
  }
}
```

Finding priorities are `info`, `review` and `important`. The lot is `GENERAL` or one of the ten supported technical lots. All returned text must be rendered as text, never unsanitized HTML.

### Layout proposal

`POST /api/ai/plan` accepts:

```json
{
  "scene": "<complete valid scene object>",
  "level_id": "RDC",
  "lots": ["VDI", "SSI", "CCTV"],
  "objective": "balanced",
  "instructions": "Améliorer la couverture et limiter les longueurs de câble.",
  "client_revision": 12,
  "configuration_revision": 1,
  "consent": true
}
```

The response contains:

| Field | Meaning |
| --- | --- |
| `proposal_id` | Unique proposal reference. |
| `skills_used` | Ordered IDs of the design skills included in this request. |
| `candidate_scene` | Complete valid candidate scene; review before applying. |
| `base_scene_hash` | SHA-256 of the validated submitted scene, including metadata. |
| `client_revision` | Echo of the submitted client scene revision. |
| `requires_review` | Always `true`. |
| `selection` | `model_refinement` or `deterministic_baseline`. |
| `selection_reason` | Server explanation of the comparison result. |
| `summary`, `model_checks` | Model text; advisory and untrusted. |
| `accepted_ai_changes` | Count of model edits retained in the final candidate. |
| `changes` | Add/move/remove differences between the original and final candidate, with `rules` or `model` attribution. |
| `rejected_changes` | References and reasons for rejected or non-retained model edits. |
| `metrics.before` | Recomputed estimates for the submitted scene. |
| `metrics.baseline` | Recomputed deterministic-baseline estimates. |
| `metrics.proposed` | Estimates for the final reviewable candidate. |
| `evaluated_model_metrics` | Estimates for the model's evaluated candidate, even when not retained. |
| `provider`, `model`, `usage` | Actual requested provider/model and token usage if returned. |
| `configuration_revision` | User settings revision used for the request. |
| `limitations` | Server-authored engineering limitations. |

Each metrics object contains `device_count`, `cable_length_m`, `routed_count`, `unrouted_count`, `penetration_count`, `coverage_percent` and `coverage_by_lot`. A change is `{action, device_id, lot, symbol_code, from, to, source}`; `from` and `to` are poses `{x,y,z,rotation_deg}` or `null` for additions/removals. Baseline regeneration can remove obsolete generated equipment; the model itself has no delete operation.

## Stale results, errors and limits

The server checks user/provider activation and the user configuration revision before requesting a model. It checks the session and both user/provider configuration again after the call and after proposal evaluation. Disabling AI, changing a model, changing an administrator policy or revoking the session discards in-flight output.

The frontend must also bind the request to the active project, level and scene revision. It must clear pending proposals on edits, project changes, provider/model changes or deactivation, and refuse **Apply** if the current scene revision differs from the submitted one. The server's base hash supports provenance; it is not a substitute for the frontend's revision guard. Applying a plan is a local scene operation followed by the normal explicit save workflow.

Aborting a browser request cannot guarantee that data already sent to a provider is withdrawn or that started inference avoids charges. Cancellation prevents stale results from being displayed or applied.

The shared quota is four AI attempts per user per minute, counted atomically across floor tracing, equipment planning and review. A rejected server-side generation attempt may consume an application quota slot but does not incur provider usage if no model request starts. The rate limit is an application control, not a monetary budget; configure billing limits with the provider.

AI errors use `{ "error": { "code": "AI_DISABLED", "message": "…" } }`. Authentication and general request-validation failures use the application's standard HTTP error envelope. Distinct codes cover consent, disabled/unconfigured providers, stale settings, local/provider rate limits, quota, timeout, inaccessible models, refusals, incomplete output, invalid schema and scene complexity. Provider exception bodies are not forwarded. No error path silently applies a plan.

## Implementation and verification

- `backend/ai_provider.py`: fixed endpoints, request formatting, secret handling, output parsing and sanitized errors.
- `backend/ai_plan.py`: allowlisted summaries, anonymized geometry context, model-output schemas, deterministic validation and objective comparison.
- `backend/ai_api.py`: session/CSRF, settings, consent, ownership, rate and revision gates.
- `backend/storage.py`: durable per-user preferences and administrator provider policies.
- `tests/test_ai_provider.py`, `tests/test_ai_plan.py`, `tests/test_ai_api.py`: injected provider responses, geometry, privacy, activation and stale-response checks.

Run from the repository root after installing `backend/requirements-dev.txt`:

```bash
python -m pytest tests/test_ai_provider.py tests/test_ai_plan.py tests/test_ai_api.py -q
```

Tests do not need credentials. They verify both API request shapes; refusal, truncation and malformed output; privacy differences between review and planning; a real measured cable reduction; rejection of a coverage regression; preservation of manual placements; all ten technical lots; consent, authorization, ownership and stale-result rejection. A live provider connection must be configured and tested by the deployment operator before claiming end-to-end model availability.

## Official implementation references

API shapes and structured-output behavior reviewed on 29 November 2026:

- [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create)
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)
- [OpenAI production guidance](https://developers.openai.com/api/docs/guides/production-best-practices)
- [OpenRouter API overview](https://openrouter.ai/docs/api/reference/overview)
- [OpenRouter Structured Outputs](https://openrouter.ai/docs/guides/features/structured-outputs)
- [OpenRouter provider selection](https://openrouter.ai/docs/guides/routing/provider-selection)

The application sends no temperature or model-specific reasoning settings. Administrator-selected models must support the chosen API protocol and structured output. OpenRouter can route the same model to different endpoints; its parameter-routing filter and local output validation are both necessary.
