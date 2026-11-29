<p align="left"><img src="public/brand/novelexia-primary-horizontal.svg" width="300" alt="Novelexia" /></p>

# CFA Studio

**De la spécification au plan.** A Novelexia workspace for 2D low-voltage engineering pre-studies, with metric XYZ data, nine CFA lots and an optional OpenAI technical-review assistant.

Version **0.2.0** introduces the branded React workspace and Sites iteration environment alongside the native Python engineering service. This is an engineering pre-study foundation; execution plans require competent engineering review.

## Visual workspace

The dedicated Sites address is [novelexia-cfa-studio.ingenovatech.chatgpt.site](https://novelexia-cfa-studio.ingenovatech.chatgpt.site). Access follows the Site's private sharing settings. Its identity is retained in `.openai/hosting.json`; subsequent iterations update this Site and retain version history.

Source repository: [novelexia/novelexia-cfa-studio](https://github.com/novelexia/novelexia-cfa-studio). The GitHub repository and the private Sites workspace have separate access controls; API credentials and runtime data are never committed.

## What is implemented

| Area | Sites workspace | Native Python service |
| --- | --- | --- |
| Scene | Metric XYZ, levels, mounting/ceiling heights, JSON round-trip | Validated Pydantic scene, compatible schema |
| Editing | Pan/zoom, grid snap, draggable devices, rotation, room/wall/door/tray tools, undo/redo, two-point calibration | Geometry validation and room candidates |
| CFA lots | VDI, SSI, CCTV, access control, intrusion, PA, GTB, AV, intercom | All nine deterministic generators |
| Coverage | Live wall-clipped CCTV/PIR cones; indicative radio/detector/speaker overlays | Shapely clipping and report overlays |
| Cabling | Elevation-aware tray graph, shortest routes, vertical drops, reserve, unresolved paths | NetworkX routing and penetration flags |
| Import | JSON and bounded ASCII DXF straight geometry | PDF/DXF; optional unverified ODA DWG adapter |
| Exports | Project JSON, Excel-compatible CSV, layered review DXF | Native-block DXF, XLSX schedules, vector PDF and original attachments in ZIP |
| Saved projects | Private ChatGPT-identity-scoped D1 records, optimistic revision checks, local draft | Original architectural uploads on configured storage |
| AI | Real server-side OpenAI adapter, explicit consent, two activation gates, off by default | Independent of AI |

The Sites editor opens a seven-room tertiary-building demonstrator. Select a lot to inspect its coverage; select an equipment symbol to edit its placement, rotation, height and cable type. Use **Nomenclature** for a keyboard-accessible equipment list. A new drawing must be calibrated, room-tagged and explicitly reviewed before automatic placement.

PDF and DWG options and the full engineering ZIP are clearly gated when the Python service is absent. Review mode is functional without that service. A Sites JavaScript Worker does not run Shapely, ODA or the Python process itself.

## Brand identity

The approved source SVGs are preserved in `public/brand/`, without tracing, path changes or replacement letters. In particular, retain the intentional gap in the X crossing. Navy `#07152E`, orange `#FE6C02`, white and quiet grey grids define the interface. Chakra Petch supplies the square technical headings; Manrope handles reading text. Both font families are bundled locally by the build. Lot-specific colors identify systems rather than replace the brand palette.

See [brand requirements](docs/BRAND.md) before editing any identity asset.

## Run the workspace

Use Node.js 22.13+ and Python 3.12 for native engineering operations.

```sh
npm ci
npm run dev
```

The project uses React 19, TypeScript and the Vinext App Router-compatible Worker build supplied by Sites. The 2D editor is a code-native SVG scene, with screen-space pan/zoom and metric geometry. It can be replaced by Konva/Pixi later without changing the JSON contract. It does not yet include a 3D viewport.

For server-side features, supply environment bindings through the Sites runtime (production) or the framework's local `.dev.vars` mechanism. `.env.example` documents names only; it contains no credentials. ChatGPT identity and D1 are required for hosted project saves and AI preferences. An ordinary local session still supports drawing, local drafts and review exports.

```sh
npm run typecheck
npm test
npm run build
```

Database schema is in `db/schema.ts`; committed migrations are in `drizzle/`. After schema changes:

```sh
npm run db:generate
```

Sites applies committed D1 migrations during publication. Do not run seed content or upload architectural drawings inside migrations.

## Connect the Python engineering service

```sh
python -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
backend/.venv/bin/python -m backend.server
```

Configure an externally hosted HTTPS service and a shared server secret when connecting it to Sites:

```dotenv
CFA_BACKEND_URL=https://your-private-engine.example
CFA_BACKEND_TOKEN=your-generated-server-secret
```

Set the same `CFA_BACKEND_TOKEN` in the Python host. It must contain at least 32 characters for the provided non-loopback launcher. The browser calls the authenticated same-origin `/api/engine/*` proxy; it never receives the service secret or chooses an upstream URL. No Python host is provisioned automatically by the Sites deployment.

[Backend setup, API, Docker and capabilities](backend/README.md).

## Enable or disable OpenAI

The feature is **off by default**. There are two independent controls:

1. The administrator configures `OPENAI_API_KEY` as a server secret and sets `AI_ENABLED=true`.
2. A signed-in user enables **Assistant IA** in the right panel and explicitly requests a review after consenting to share a technical summary.

`OPENAI_MODEL` defaults to `gpt-6.2-sol`; the initial allowlist also includes `gpt-6.2-astra`. Provider access and billing depend on the OpenAI project. A key is never accepted in a project file, client-side preference or browser UI.

Only the explicit review action contacts the provider. The server sends an allowlisted aggregate summary and the question, without original drawings, images, filenames, room names or exact coordinate arrays. Results are structured observations and checks. AI cannot edit the scene or certify compliance. Disabling cancels/suppresses pending UI results and prevents new provider calls; it cannot undo an already started provider request.

No API key is bundled and no paid request is made by tests. [Complete AI configuration and data-flow documentation](docs/AI.md).

## Repository structure

```text
app/                 App Router pages and authenticated API routes
components/          Branded editor, inspector, canvas, optional AI panel
lib/                 Scene, review geometry, validation, exports, AI adapter
backend/             FastAPI, Shapely, NetworkX, CAD/PDF/XLSX processing
backend/examples/    Full demonstration JSON and symbol catalog
public/brand/        Original approved Novelexia vector assets
db/ and drizzle/     D1 schema and migrations
scripts/             Sites framework and publication support
tests/               Deterministic domain and mocked AI-provider tests
docs/                Brand, architecture and operating guidance
```

## Validation

```sh
npm run typecheck
npm test
backend/.venv/bin/python -m pytest backend/tests -q
```

Checks cover deterministic generation, manual-device retention, all nine lots, wall occlusion, analytical cable lengths, disconnected and different-height trays, unit conversion, malformed scenes, output integrity and the disabled-AI boundary. Native exports are reopened with ezdxf/OpenPyXL/PyMuPDF. Tests inject a provider fetch implementation instead of contacting OpenAI.

## Next engineering milestones

- Validate actual CAD-team blocks and DWG exchange on representative customer drawings; DWG output and XREF-based export are not implemented.
- Replace indicative rules with traceable project-approved rules and versioned manufacturer data; detector spacing values do not certify SSI compliance.
- Add job queues, durable original-file storage, per-project native-service authorization, retention and audit records before a multi-tenant production deployment.
- Expand manual geometry editing to arbitrary polygons, native block expansion, semantic door/window detection and richer layer selection.
- Add Konva/Pixi if representative large plans justify it, then a Three.js view over the same XYZ scene.

Reference floor-planner repositories supplied in the brief are design research, not dependencies copied into this codebase. Third-party runtime dependencies retain their own licenses. Check PyMuPDF/ODA commercial and distribution terms before redistribution.
