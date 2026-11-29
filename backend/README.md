# Novelexia CFA application server

Python 3.12/FastAPI serves the built interface, authenticates users, stores private studies and runs the native engineering and optional AI adapters. Shapely, NetworkX, ezdxf, PyMuPDF, OpenPyXL and ReportLab provide the geometry/file pipeline. Deterministic engineering operations work with AI disabled.

## Startup and configuration

From the repository root:

```sh
python -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
```

For local HTTP development, set `CFA_PUBLIC_ORIGIN=http://localhost:5173` and `CFA_COOKIE_SECURE=false`, create the first administrator with `python -m backend.server --bootstrap-admin`, then start `python -m backend.server` using the virtual environment's Python. First creation requires `CFA_ADMIN_EMAIL` and `CFA_ADMIN_PASSWORD`. Once an active administrator exists, bootstrap exits successfully even if those variables have been removed. The [root README](../README.md) includes password prompts and full Docker instructions.

The CLI and the ASGI application read exported variables first, then fill missing values from `backend/.env` and finally from the repository-root `.env`. An empty assignment counts as a value. The backend finds these files relative to the installation. Restart it to reload a changed file. The example files list the supported variables.

| Variable | Meaning |
| --- | --- |
| `CFA_PUBLIC_ORIGIN` | Exact public origin, default `https://cfa-studio.novelexia.com`; also used in activation links |
| `CFA_COOKIE_SECURE` | Defaults to true; false is for loopback HTTP development only |
| `CFA_ALLOWED_ORIGINS` | Additional explicit mutation origins; the compose service uses an empty list |
| `CFA_DATA_DIR` | Durable data directory; default `backend/.data`, container `/var/lib/novelexia-cfa` |
| `CFA_DATABASE_PATH` | Optional SQLite filename; default `CFA_DATA_DIR/studio.sqlite3` |
| `CFA_FRONTEND_DIST` | Build output directory; defaults to repository-root `dist` |
| `CFA_ADMIN_EMAIL`, `CFA_ADMIN_PASSWORD`, `CFA_ADMIN_NAME` | Explicit bootstrap command input only; remove password after creation |
| `AI_ENABLED` | Initial administrator provider-policy value on a new database, default false |
| `OPENAI_API_KEY`, `OPENROUTER_API_KEY` | Server-only optional provider credentials |
| `OPENAI_MODEL`, `OPENROUTER_MODEL` | Initial default model IDs; existing policies are edited in the administrator UI |
| `ODA_CONVERTER` | Path to a separately installed ODA executable for DWG input |
| `FORWARDED_ALLOW_IPS` | Uvicorn's trusted reverse-proxy peers; restrict to the actual deployment |

The default listener is `127.0.0.1:8000`. A non-loopback launch requires an HTTPS public origin and secure cookies. TLS termination is supplied by the trusted reverse proxy. `/health` is public; `/docs` exposes the API schema, not account records. The root image includes the frontend. `backend/Dockerfile` builds an API-only image from repository-root context and requires a same-origin frontend proxy or mounted `dist` for the interface.

## Identity and persistence

Passwords use salted scrypt. Eight-hour session tokens are stored as hashes in SQLite and sent in host-only, HttpOnly, SameSite=Lax cookies. Account disablement, role changes, logout and password changes revoke the relevant server-side sessions; a password change rotates the current session and invalidates all older sessions.

Login and invitation activation require an allowed Origin. Every authenticated mutation requires both an allowed Origin and `X-CSRF-Token` from the current session. Profile data, role checks and owned-project checks are applied on the server. There is no browser registration or administrator bootstrap endpoint.

Administrators provision accounts with a one-time 48-hour activation URL. Tokens are hashed at rest; renewing an invitation revokes its predecessor. Activating it sets the account password once. No email service is called. An administrator cannot disable or demote their own account through the UI/API.

SQLite runs with foreign keys, WAL and transactional updates. Project IDs are scoped by user; saves use an expected revision and reject conflicts with HTTP 409. Uploaded originals live below `uploads/{user_id}`. Their opaque source IDs and extensions are checked against ownership records before saved projects, geometry operations or exports can reference them. Administrator role does not implicitly grant access to other users' drawings.

The backend stores basic account/admin audit events without passwords, activation tokens, AI prompts or model responses. Operators must provide backups, retention, host access control and monitoring. SQLite is the supported persistence backend in this version; it is not a PostgreSQL adapter.

## Account and administration endpoints

| Endpoint | Body / behavior |
| --- | --- |
| `GET /api/account/me` | `{user, csrf_token}`; anonymous is `{user:null, csrf_token:null}` |
| `POST /api/account/login` | `{email,password}`; issues a session cookie |
| `POST /api/account/logout` | Revokes current session |
| `PATCH /api/account/me` | `{display_name}` |
| `POST /api/account/password` | `{current_password,new_password}`; rotates session and CSRF token |
| `POST /api/account/activate` | `{token,password}`; consumes an invitation |
| `GET /api/projects` | Current user's saved project summaries |
| `GET /api/projects?id=…` | `{scene,revision}` for an owned project |
| `POST /api/projects` | `{scene,expected_revision}`; returns next revision |
| `GET /api/admin/overview` | Account/project/provider counts |
| `GET /api/admin/users` | Sanitized account list |
| `POST /api/admin/users` | `{email,display_name,role}`; returns an activation URL once |
| `PATCH /api/admin/users/{id}` | `{role?,active?}` |
| `POST /api/admin/users/{id}/invitation` | Renews an unused account's activation URL |
| `GET /api/admin/providers` | Provider enabled/configured/model-policy status, never keys |
| `PATCH /api/admin/providers/{id}` | `{enabled?,default_model?,models?}` |

## Engineering endpoints

JSON operations accept a complete validated `scene` and an optional `level_id` (default `RDC`). See [examples/demo-scene.json](examples/demo-scene.json) for a full scene; `{levels:[]}` alone is not a valid project.

| Endpoint | Additional body / return |
| --- | --- |
| `GET /api/runtime` | Authenticated runtime status and public origin |
| `GET /api/bootstrap` | `{catalog,lots,scene,rules,capabilities}` |
| `POST /api/engine/generate` | `lots: string[]`; returns generated scene |
| `POST /api/engine/route` | Returns scene with cable paths, lengths and review flags |
| `POST /api/engine/rooms` | Returns closed room candidates, initially `UNASSIGNED` |
| `POST /api/engine/add` | `symbol,x,y,rotation?`; returns one device |
| `POST /api/engine/import` | Multipart `file,page,layers`; returns `{level,notes,layers}` |
| `POST /api/engine/export` | Returns the engineering ZIP |

The same operations remain available at `/api/generate`, `/api/route`, `/api/rooms`, `/api/add`, `/api/import` and `/api/export`. Both paths use identical authentication/ownership protection. JSON and multipart request bodies are capped at 28 MiB; uploaded plans at 25 MiB and serialized saved scenes at 12 MiB.

All geometric arrays are XYZ; device positions are `{x,y,z}`. Units are metres, X increases rightward, Y downward and Z upward. CAD export negates Y and rotation, preserving Z. Scene validation rejects invalid polygons, non-finite coordinates, inconsistent mounting Z, duplicate identifiers and excessive scene sizes.

## Engineering behavior and limits

- Equipment generation replaces automatic equipment in the selected lots and preserves manual placements. Generation and explicit wiring requests calculate lengths on calibrated levels.
- Room-aware office outlets, indicative AP/detector grids, cameras and PIR, controlled-door equipment, speakers, GTB and AV devices. Room ceiling heights are respected.
- Shapely polygonization and sampled wall-clipped camera/PIR visibility. Complex partitions and equipment performance require review.
- NetworkX routes over drawn or proposed trays at connected XYZ intersections. Device-to-rack runs include vertical drops and the service loop. A per-device override stores the target and intermediate XYZ points. Optional wired lighting runs use a switch or dimmer in the same room. Disconnected paths and wall crossings are reported.
- PDF pages retain a raster background. Simple vector pages also yield candidate line, rectangle and quadrilateral segments. Dense drawings and scans can be traced manually or with the opt-in visual floor trace. Calibration and geometry review precede equipment generation.
- DXF `$INSUNITS` conversion, selected layers and flattened LINE/POLYLINE/LWPOLYLINE/ARC/CIRCLE candidates. Unknown units require calibration. Native INSERT expansion and semantic door/window recognition remain future work.
- Optional DWG input via a locally installed ODA converter, bounded by a 90-second conversion timeout. The executable and its system dependencies are not bundled. No real DWG conversion was verified during this iteration.

Destination racks represent provisional routing endpoints, not validated SSI loops, audio electrical circuits or access-control topology. Coverage annotations are geometry, not radio propagation or acoustic simulation.

## Export package

The ZIP contains one metric native DXF per floor, standardized CFA layers, a locked grey reconstructed architectural layer, provisional native blocks with `TAG`/`LOT`/`CABLE_ID` attributes and a legend. Horizontal cable sections use LWPOLYLINE, vertical sections use LINE, and tray elevations are retained.

It also includes an XLSX workbook (`Nomenclature DPGF`, `Carnet de câbles`, `Hypothèses`), a vector PDF overview with populated-lot sheets, scene JSON and available original files under generated names. Spreadsheet values are written as literal text rather than interpreted formulas.

Company CAD blocks, DWG export and architectural XREF attachment are not implemented. The background is reconstructed from reviewed geometry; original files are separate package attachments. These limits apply equally to deterministic and AI-assisted proposals.

## AI and validation

The authenticated `/api/ai/settings`, `/api/ai/floor-trace`, `/api/ai/review` and `/api/ai/plan` endpoints use the same session/CSRF controls. Keys remain on the server; provider/model policies and per-user enablement are separate. Request consent, rate limits, schema checks and stale-response checks precede display/application. See [AI documentation](../docs/AI.md).

```sh
backend/.venv/bin/python -m pytest backend/tests tests -q
```

Tests cover geometry/export integrity, sessions and authorization, source isolation, revisions, admin boundaries, provider adapters and plan proposals. Provider responses are mocked; no paid model call occurs. Runtime dependencies have their own licensing terms; review PyMuPDF/ODA and CAD assets for the intended distribution.
