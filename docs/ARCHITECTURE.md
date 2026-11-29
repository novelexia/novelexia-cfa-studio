# CFA Studio architecture

## Runtime

The production application is a React 19/TypeScript SPA built with Vite and a Python 3.12/FastAPI server at the same origin. FastAPI serves `dist`, protected application APIs and the geometry/file engine. A trusted HTTPS reverse proxy exposes `cfa-studio.novelexia.com`; links to the company use `https://novelexia.com`.

```mermaid
flowchart TD
    UI["React workspace and account/admin views"] --> API["FastAPI · sessions, CSRF, ownership"]
    API --> DB["SQLite · accounts, projects, policies"]
    API --> CAD["Geometry and CAD/PDF/XLSX engine"]
    CAD --> DATA["Private original-file storage"]
    API --> AI["Optional OpenAI/OpenRouter adapters"]
```

The API-only container is available for a separately served same-origin frontend. The default compose service contains both parts, publishes only a loopback port and mounts one durable data volume. It runs as UID/GID `10001` with a read-only application filesystem and temporary storage under `/tmp`. The operator provisions DNS, TLS, hosting, backups and monitoring.

## Frontend

`src/main.tsx` selects the studio, project dashboard, account, administrator and activation views. The account gate resolves the current session before protected screens appear. API requests use same-origin credentials; mutations attach the in-memory CSRF token returned by account endpoints. Password/activation forms clear credentials after use. Activation removes the one-time token from browser history after success.

The editor renders a code-native SVG scene with metric geometry, device symbols, overlays and screen-space pan/zoom. Canvas state, undo history, imported JSON and proposal drafts are validated. The equipment schedule provides a keyboard-accessible way to inspect/select devices. The document scrolls through the panels. On desktop the drawing stays in view. Ctrl or Command with the wheel zooms the drawing. Fonts and identity assets are bundled locally.

A user's working browser draft is distinct from an explicitly saved server snapshot. Draft storage is scoped to the user ID; local storage is not encrypted and is not a backup. Account/project switches discard pending AI results. The optional `VITE_VISUAL_PREVIEW=1` build is isolated interface demonstration mode; normal builds require real account APIs.

## Authentication and authorization

There is no public sign-up or automatic first-admin route. A host-side CLI creates the initial administrator once. Later accounts are provisioned by an administrator and activated through a single-use 48-hour token. Tokens are random and hashed at rest; the administrator copies the link to share it separately.

Passwords use salted scrypt. Eight-hour session tokens are random, hashed at rest and stored in HttpOnly, host-only, SameSite=Lax cookies with Secure enabled in production. Login/activation require an allowed Origin. Authenticated changes require Origin plus a CSRF token. Password changes revoke previous sessions and rotate the current one; account disablement and role changes revoke sessions immediately.

Administrative actions require a server-verified admin role. UI visibility is not an authorization boundary. A member cannot alter provider policy, provision accounts or promote themselves. Administrator access does not grant cross-account project or upload access. Login and activation attempts are rate-limited; basic account/admin changes create audit records without secrets.

## Persistence

`storage.py` initializes SQLite with foreign keys, WAL, bounded lock waits and transactional writes. Tables hold users, sessions, invitations, projects, original upload ownership, per-user AI preferences, administrator provider policies, rate counts and basic audit events.

Projects use `(user_id,project_id)` as the primary key. Saves compare `expected_revision` inside a write transaction; stale saves return 409. Revisions provide optimistic concurrency, not an immutable history of every previous version. Saved scene JSON is capped at 12 MiB. Original architectural files are stored under a server-generated user directory and addressed by opaque source ID/extension. All referring projects, geometry operations and exports check ownership.

`CFA_DATA_DIR` must be durable. The default container volume stores both SQLite and original uploads. Copy a consistent database backup plus corresponding files; do not copy only an active main SQLite file while ignoring its WAL. Retention, recovery tools, larger-scale database/object storage and background jobs are future operational work. This release does not use PostgreSQL/PostGIS or Celery/Redis.

## Geometry contract

`schema_version: "0.1"` stores metres, X right/Y down, Z up. Levels carry absolute elevation. Wall endpoints, room polygons, doors and trays store XYZ; devices store absolute position and relative mounting/ceiling heights. DXF export flips Y and plan orientation while preserving Z. This contract can support a future 3D renderer; no 3D viewport is included now.

Generation requires calibrated, reviewed geometry and qualified rooms. Regeneration preserves manual devices and replaces only generated devices in requested lots. Changes invalidate cable calculations. The tray graph supports same-height intersections and explicit risers; projected crossings at different elevations are disconnected. Cable metrics include physical XYZ path length and service loop, with unresolved routes and penetrations surfaced for review.

Coverage and placement rules are preliminary. The system does not establish normative SSI compliance, model actual radio/acoustic propagation or validate every circuit/controller topology. Manufacturer data, room use, applicable standards and installation constraints require competent engineering review.

## AI proposal flow

AI lives in the Python service and is independent of deterministic operation. OpenAI uses the Responses API; OpenRouter uses its chat-completions endpoint. Fixed HTTPS adapters accept administrator-approved model IDs and server-only keys, never a browser-supplied endpoint or secret.

A request requires an enabled provider policy, a configured credential, enabled user preferences, an allowed model, explicit per-request consent and an available rate-limit slot. Preference/policy revisions and the session are rechecked before and after provider work. Disabling prevents new calls and suppresses stale results; it cannot withdraw data already transmitted or guarantee cancellation of provider billing.

Review sends a bounded technical summary. Planning builds and scores bounded candidates, sends sanitized metric geometry and candidate information, validates structured model output, and returns a comparison-ready scene. These two actions exclude source images and filenames. Floor tracing separately requests consent to send the rendered page of an owned PDF, including its visible text. It returns reviewable walls and room polygons for the active level. Provider/model choice and returned usage are visible; no provider request is made on page load. The user reviews and explicitly applies a plan. The application does not claim a globally optimal or automatically compliant design.

See [AI.md](AI.md) for exact request contracts, limits, failure behavior and provider references.

## Evolution

Async imports/exports, external durable object storage and a PostgreSQL/PostGIS migration should follow measured plan sizes and deployment load. Real CAD block mapping, DWG round-trips, richer room recognition and project-approved engineering rules precede execution-plan claims. A later 3D viewport can reuse the current scene without changing its coordinate semantics.
