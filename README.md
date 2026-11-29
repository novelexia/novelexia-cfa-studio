<p align="left"><img src="public/brand/novelexia-primary-horizontal.svg" width="300" alt="Novelexia" /></p>

# CFA Studio

**De la spécification au plan.** Novelexia's 2D engineering workspace for low-voltage pre-studies: architectural plans, nine CFA lots, equipment placement, coverage, cable takeoff and reviewable AI planning.

Version **0.3.0** adds accounts, an administrator console, private saved projects and optional OpenAI/OpenRouter plan proposals. The application is built for **[cfa-studio.novelexia.com](https://cfa-studio.novelexia.com)**; the company's website is **[novelexia.com](https://novelexia.com)**. These are deployment targets. This repository does not provision a server, DNS records or TLS certificates.

Source: [novelexia/novelexia-cfa-studio](https://github.com/novelexia/novelexia-cfa-studio).

## Capabilities

| Area | Implemented behavior |
| --- | --- |
| Engineering workspace | Pan/zoom, grid snap, equipment selection/dragging, rotation, wall/room/door/tray tools, calibration, undo/redo and a keyboard-accessible equipment schedule |
| Nine CFA lots | VDI, SSI, CCTV, access control, intrusion, PA/VA, GTB, AV and intercom |
| Geometry | Metric XYZ coordinates, levels, mounting/ceiling heights and scene validation; the current viewport is 2D |
| Coverage and cable routing | Wall-clipped camera/PIR cones; indicative coverage circles; elevation-aware tray paths, vertical drops, service loop and unresolved-route flags |
| Architectural input | JSON projects, PDF/DXF import and a separately installed ODA adapter for DWG input |
| Engineering export | Layered native-block DXF, XLSX equipment/cable schedules, vector PDF, scene JSON and available original source files in a ZIP |
| User workspace | Password sign-in, profile/password management, private project list, optimistic save revisions and a browser draft |
| Administration | Provision users, copy one-time activation links, change roles/availability, inspect service status and manage provider/model policies |
| Optional AI | OpenAI or OpenRouter; technical review and scored plan proposals with explicit comparison and application |

Automatic placement is a **pre-study aid**. The rule defaults and provisional symbols require project-specific engineering review; no output is a certificate of fire-safety, radio, acoustic or installation compliance. The exact engineering limitations are documented in [backend/README.md](backend/README.md).

## Identity

The approved vectors in `public/brand/` are preserved, including the intentional gap at the X crossing. Navy `#07152E`, orange `#FE6C02`, white and quiet grey grids define the interface. Square Chakra Petch headings and Manrope body text are bundled locally. See [brand requirements](docs/BRAND.md).

## Local development

Use Node.js 22.13+ and Python 3.12. From the repository root:

```sh
npm ci
python -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
```

The native Python process reads exported environment variables; it does not automatically load a dotenv file. For a local session, set these in the terminal that starts the backend:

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

Bootstrap refuses to run when an active administrator already exists. There is no default password, anonymous registration or browser endpoint that grants administrator access.

Start the backend, then start Vite in a second terminal:

```sh
backend/.venv/bin/python -m backend.server
```

```sh
npm run dev
```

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

**Proposer une implantation** builds bounded engineering candidates, evaluates available geometry/coverage/routing metrics and uses the selected model to produce a structured recommendation. The user inspects the proposal, compares it with the current scene and chooses whether to apply it. The model does not execute arbitrary geometry instructions. Technical review remains available as a separate action. Manual devices are preserved; stale proposals are rejected after edits or configuration changes.

The data sent differs by action: technical review sends an allowlisted summary; planning sends the sanitized metric geometry and candidate metrics needed for that proposal. Source drawings, embedded images and filenames are omitted. A selected provider still processes submitted data under its own policies. No provider is called automatically when the editor loads. See [AI data flow and configuration](docs/AI.md).

## Verification

```sh
npm run typecheck
CFA_TEST_PYTHON=backend/.venv/bin/python npm test
backend/.venv/bin/python -m pytest backend/tests tests -q
npm run build
```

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
