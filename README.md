<p align="left"><img src="public/brand/novelexia-primary-horizontal.svg" width="300" alt="Novelexia" /></p>

# CFA Studio

**De la spécification au plan.** Novelexia's 2D engineering workspace for low-voltage pre-studies: editable architectural plans, ten technical lots, equipment placement, coverage, cable takeoff and reviewable AI planning.

Version **0.3.0** adds accounts, an administrator console, private saved projects and optional OpenAI/OpenRouter plan proposals. The application is built for **[cfa-studio.novelexia.com](https://cfa-studio.novelexia.com)**; the company's website is **[novelexia.com](https://novelexia.com)**. These are deployment targets. This repository does not provision a server, DNS records or TLS certificates.

Source: [novelexia/novelexia-cfa-studio](https://github.com/novelexia/novelexia-cfa-studio).

## Capabilities

| Area | Implemented behavior |
| --- | --- |
| Engineering workspace | Pan/zoom, grid snap, equipment selection/dragging, rotation, wall, room, opening, furniture and tray tools, calibration, undo/redo and a keyboard-accessible equipment schedule |
| Ten technical lots | VDI, SSI, CCTV, access control, intrusion, PA/VA, GTB, AV, intercom and lighting with on/off or dimming control |
| Geometry | Metric XYZ coordinates, levels, mounting/ceiling heights and scene validation; the current viewport is 2D |
| Coverage and cable routing | Wall-clipped camera/PIR cones; indicative coverage circles; elevation-aware tray paths, vertical drops, service loop and unresolved-route flags |
| Architectural input | JSON projects, PDF/DXF import and a separately installed ODA adapter for DWG input |
| Engineering export | Download plans, the equipment schedule and the quote as separate PDFs. Each floor and trade sheet can show its own source as a faint registered background. The ZIP adds native DXF, Excel, project JSON and available originals. |
| Technical studies | Generate a dossier from a saved project and selected floors/lots, edit its text, tables and figures in one document, review source updates and retain issued PDF revisions. |
| Estimates | Burkina Faso, FCFA (XOF). Project-wide quantities, dated supplier offers or editable allowances, installation time, cable lengths, drawing fees and tax. |
| User workspace | Password sign-in, profile/password management, private project list, optimistic save revisions and a browser draft |
| Administration | Provision users, copy one-time activation links, change roles/availability, inspect service status and manage provider/model policies |
| Optional AI | Reviewable floor traces from PDF pages, CFA equipment proposals and technical review through OpenAI or OpenRouter, with per-floor profiles, notes and a library of design skills |

Automatic placement is a **pre-study aid**. The rule defaults and provisional symbols require project-specific engineering review; no output is a certificate of fire-safety, radio, acoustic or installation compliance. The exact engineering limitations are documented in [backend/README.md](backend/README.md).

## PDF reconstruction and estimates

In **Conception IA → Plan d’étage**, request a trace of the active PDF page, compare it with the source and apply it. The editor supports named rooms, walls, doors with their swing, windows and oriented furniture. Printed labels are matched by position. A dimension or drawing scale gives provisional measurements. When neither is legible, consistent printed room areas can also suggest a scale. Confirm it under **Vérifier l’échelle**, then review the floor before generating equipment.

The room list and PDF tracer recognize balconies, terraces, bathrooms, utility rooms, storage rooms, garages and stairs. In **Calibrer**, select two points with a known distance. The saved **Cote de référence** gives access to that measurement again. **Mesurer** reports other distances in metres.

**Calculer le câblage** routes wired devices on the calibrated floor. Equipment generation also runs it. If infrastructure is missing, the studio proposes a rack and an editable tray, using the technical room and circulation space when available. Select a tray to change its vertices, or select a cable or device and open **Modifier le tracé** to set its destination and XYZ bends. Moving equipment or adjusting the reference recalculates lengths, vertical drops and the configured service allowance. Verify suggested destinations and wall crossings against the installation.

Select **Éclairage et commandes** for lights, switches and dimmers. **Métrer les commandes filaires** connects each light to a control in its room. The quote prices these lengths at the lighting cable rate. Enter supplementary feeders in the quote. Wireless controls and the Wiser gateway can be placed without creating these wired runs.

Open **Devis** to see quantities, references, unit prices, price origins, material, labour and totals in XOF. **Catalogue** lists manufacturer references with their budget allowances, dated supplier offers and workshop prices. Add equipment to the shared catalogue, apply an offer to matching devices on the plan, or add a separate quote line with its own quantity. A saved quote keeps its prices until you deliberately apply an update.

Administrators configure public HTTPS supplier feeds in **Sources de confiance**. Each enabled feed supplies a complete Burkina Faso price list in XOF. **Catalogue → Actualiser depuis Internet** refreshes these offers and the supported technical sheets. A failed feed keeps its last accepted snapshot. Disabling or removing a source withdraws its offers from the catalogue. Installations can also supply a feed using `CFA_SUPPLIER_FEED_URL`. The following example shows the expected format.

```json
{"market":"BF","currency":"XOF","products":[{"symbol":"DIMMER","manufacturer":"Schneider Electric","reference":"CCT5010-0001","label":"Variateur Wiser","url":"https://supplier.example/wiser","unit_ht_xof":41000,"price_date":"2026-11-29"}]}
```

Use an existing symbol code for equipment placed on the drawing or `ACCESSORY` for a separate supply. The starter references and budget allowances are in the [equipment catalogue](backend/equipment/catalog.json).

## Technical studies

In the Studio, choose **Études techniques** in the left sidebar, or use that link on a saved project in the dashboard. **Enregistrer et ouvrir les études** saves pending implantation changes before opening the dossier. Select the floors and lots, review the source revision and generate the report.

The **Document d’étude** is a continuous editor for prose, tables, diagrams and annexes, with font controls and contextual figure tools. Changes to a saved implantation are applied through an explicit document refresh that preserves authored content and presents conflicts for review. **Fichier** exports PDF, Markdown or a ZIP with rich document data; **Révisions** retains the issued PDF and its historical dossier snapshot.

**Assistant IA** can draft or revise a selected passage using the existing server-side provider configuration and explicit consent. Its output remains an editable proposal until accepted. Diagram generation and document assistance do not replace the engineer's technical review. See [study integration, data model and validation](docs/STUDY-INTEGRATION.md).

## Identity

The approved vectors in `public/brand/` are preserved, including the intentional gap at the X crossing. Navy `#07152E`, orange `#FE6C02`, white and quiet grey grids define the interface. Square Chakra Petch headings and Manrope body text are bundled locally. See [brand requirements](docs/BRAND.md).

## Local development

Use Node.js 22.13+ and Python 3.12. From the repository root:

```sh
npm ci
python -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
```

The native backend loads `backend/.env` and the repository-root `.env` at startup, including the bootstrap command. Exported variables have highest priority, followed by `backend/.env` and then the root file. For local HTTP, set the public origin and cookie mode in your shell or dotenv file.

```sh
export CFA_PUBLIC_ORIGIN=http://localhost:5173
export CFA_COOKIE_SECURE=false
```

Create the first administrator explicitly. The following Bash prompts keep the password out of shell history:

```sh
read -r -p "Administrator email: " CFA_ADMIN_EMAIL
read -r -s -p "Administrator password (12+ characters): " CFA_ADMIN_PASSWORD
printf '\n'
export CFA_ADMIN_EMAIL CFA_ADMIN_PASSWORD
backend/.venv/bin/python -m backend.server --bootstrap-admin
unset CFA_ADMIN_PASSWORD CFA_ADMIN_EMAIL
```

Bootstrap exits successfully when an active administrator already exists, even after you remove the bootstrap credentials. Repeated calls preserve the account and password. Additional accounts are managed in the administrator console.

Start the backend, then start Vite in a second terminal:

```sh
backend/.venv/bin/python -m backend.server
```

```sh
npm run dev
```

For a different backend port, set `CFA_DEV_API_ORIGIN` for Vite to the backend’s loopback origin (for example `http://127.0.0.1:8173`).

Open `http://localhost:5173`. Vite forwards `/api` to the loopback backend. Sign in with the account created above. Use `/admin` to create additional accounts, then share each activation link with its intended recipient through an approved channel; the application does not send email.

To run the built interface without Vite, run `npm run build`, change `CFA_PUBLIC_ORIGIN` to `http://localhost:8000`, retain `CFA_COOKIE_SECURE=false` for this local HTTP session, and open `http://localhost:8000` with the backend running.

A separate visual-only build can use `VITE_VISUAL_PREVIEW=1`. That mode demonstrates the interface in isolated browser storage and does not provide real authentication, server storage or model calls. The normal build and Docker image use the connected application.

## Deploy the complete application

The root Dockerfile builds the React interface with Node 22 and serves it from a Python 3.12 application running as UID/GID `10001`. SQLite, sessions, user projects, policies and original uploads live in the persistent `cfa-data` volume. The service port is bound to **host loopback only**.

```sh
cp .env.example .env
chmod 600 .env
docker compose build
```

Set the production origin and any optional server-side provider keys in `.env` or your deployment's secret manager. The default origin is `https://cfa-studio.novelexia.com`; secure cookies are enforced in the supplied compose service.

Create the first administrator in a one-time container using the same persistent volume:

```sh
read -r -p "Administrator email: " CFA_ADMIN_EMAIL
read -r -s -p "Administrator password (12+ characters): " CFA_ADMIN_PASSWORD
printf '\n'
export CFA_ADMIN_EMAIL CFA_ADMIN_PASSWORD
docker compose run --rm --no-deps -e CFA_ADMIN_EMAIL -e CFA_ADMIN_PASSWORD studio python -m backend.server --bootstrap-admin
unset CFA_ADMIN_PASSWORD CFA_ADMIN_EMAIL
docker compose up -d
```

Place a trusted HTTPS reverse proxy on the host in front of `127.0.0.1:8000`. For example, after installing Caddy and pointing the domain to the host, its site configuration can be:

```caddyfile
cfa-studio.novelexia.com {
    reverse_proxy 127.0.0.1:8000
}
```

Provision DNS/TLS on the chosen host, keep the application port off public interfaces, and preserve the original request Origin. If forwarded client IPs are required for per-IP login limits, set `FORWARDED_ALLOW_IPS` to the actual trusted proxy peer address; container networking may change that address. Do not trust arbitrary senders. Avoid access logs containing activation query tokens.

Back up the entire private data volume, including uploads. Use SQLite's backup API or stop the application for a consistent database/filesystem backup; copying a live database file alone can omit WAL transactions. Test restoration before relying on a backup. An existing bind-mounted directory must be writable by UID/GID `10001`. Removing the named volume deletes accounts and projects, so preserve it across rebuilds. Retention and backup schedules belong to the operator.

The provided deployment is one application instance with local durable storage. Horizontal replicas, shared object storage, queueing and PostgreSQL/PostGIS are future architecture changes, not automatic configuration options.

## OpenAI and OpenRouter

AI starts disabled at both the administrator and user levels. There are three requirements before a request:

1. The operator supplies `OPENAI_API_KEY` or `OPENROUTER_API_KEY` on the server.
2. An administrator enables that provider and allows the desired model in `/admin`.
3. A user enables AI, selects the provider/model and explicitly consents to the data sent for the requested action.

Keys are never accepted in the browser or stored in project JSON. `AI_ENABLED` and the model environment variables seed policies only when the database is created; later policy changes use the administrator console. A configured indicator confirms the presence of a credential, not successful billing/model access.

Use **Importer un plan** to choose a PDF page and its destination level. Choose **Ajouter un niveau…** to create a separate floor. Dense drawings and scans open as reference backgrounds.

In **Conception IA → Bibliothèque de compétences**, check the drawing profile and add an optional note for that floor. The Studio selects guidance for the operation, drawing type and relevant CFA lots. Each result shows the skills used.

In **Conception IA → Plan d’étage**, enable assistance, select a vision-capable model and consent to sending the displayed page. **Proposer le tracé du niveau** overlays suggested walls and room contours on the reference. Compare the proposal with **Plan actuel**, then apply it to the selected floor. Calibrate against a known dimension and review the room uses, walls and openings.

In **Lots CFA**, select the trades and request an equipment layout for that floor. This sends the anonymized geometry and compares the model’s edits with the engineering baseline. Technical review sends an aggregate summary. Only the floor-tracing action sends a rendered page, including any visible labels and title block. [AI data flow and configuration](docs/AI.md)

## Verification

```sh
npm run typecheck
CFA_TEST_PYTHON=backend/.venv/bin/python npm test
backend/.venv/bin/python -m pytest backend/tests tests -q
npm run build
```

The Chromium tests exercise independent sidebar scrolling, the footer and the inspector toggle at desktop, tablet and phone sizes, alongside room editing, calibration, wiring, quote workflows and the study document's editing, tables and exports.

```sh
npx playwright install --with-deps --only-shell chromium
npm run test:layout
```

To use an existing Chromium installation, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable path.

CI installs Python dependencies before JavaScript tests so that the browser-DXF round-trip audit runs. Provider tests use injected responses and test credentials; they do not call a paid model. [Validation record](docs/VALIDATION.md).

## Code map

| Path | Responsibility |
| --- | --- |
| `src/`, `components/` | React routes, account/admin views, CAD canvas, inspector and AI panel |
| `lib/` | Typed scene, deterministic browser geometry, local exports, validation and session client |
| `backend/app.py` | Application entry point, protected engineering endpoints and static frontend |
| `backend/auth.py`, `storage.py`, `account_routes.py` | Sessions, accounts, owned projects, invitations and administrator policies |
| `backend/ai_provider.py`, `ai_plan.py`, `ai_api.py` | Provider adapters, candidate evaluation and authenticated AI endpoints |
| `backend/engine.py`, `ingestion.py`, `exports.py` | Native geometry, imports and engineering deliverables |
| `components/studies/`, `lib/studies/`, `backend/studies.py` | Technical dossier editing, source refresh, exports, writing assistance and owned revisions |
| `backend/examples/` | Complete demonstration scene and provisional symbol catalog |
| `public/brand/` | Approved identity assets |
| `docs/` | Architecture, identity, AI behavior and validation |

## Engineering roadmap

- Validate CAD-team block libraries and real DWG exchange; DWG export and architect-plan XREF attachment are not implemented.
- Replace provisional spacing rules with traceable project-approved rules and manufacturer data.
- Add asynchronous jobs for large imports/exports, operational recovery and retention tools, and appropriately scaled database/object storage.
- Extend semantic wall/door/window recognition, arbitrary room editing and import of complex native blocks.
- Add a future 3D viewport over the existing XYZ scene contract.

The floor-planner references in the brief informed design research; their source was not copied into this repository. Runtime dependencies retain their own licenses. Review PyMuPDF, ODA and any CAD library's redistribution terms for the chosen commercial deployment.
