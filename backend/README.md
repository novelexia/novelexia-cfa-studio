# Native CFA engineering service

This Python service retains the deterministic engineering functions of the CFA
Studio prototype. It is independent of the optional OpenAI assistant and works
with AI disabled. The React/Sites application owns the UI, identity and AI
provider settings; this service owns native geometry, architectural import and
engineering-file generation.

## Local operation

Run from the repository root with Python 3.12:

```sh
python -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
backend/.venv/bin/python -m backend.server
```

Windows users can substitute `backend\.venv\Scripts\python.exe`. The default
listener is `127.0.0.1:8000`. `/health` provides a minimal health response and
`/docs` describes the API. This is a geometry API, not a standalone UI server.

Set environment variables in the process that starts the service; the
`.env.example` file is documentation and is not automatically loaded.

## Connect the Sites server

The Sites proxy uses fixed server configuration, never a destination supplied
by the browser:

- Python environment: `CFA_BACKEND_TOKEN`.
- Sites environment: `CFA_BACKEND_URL` and the same `CFA_BACKEND_TOKEN`.
- A backend exposed on a network must use TLS through its hosting provider or
  trusted reverse proxy. Never put the service token in frontend source, browser
  local storage or project JSON.

The provided entry point refuses a non-loopback bind unless the token contains
at least 32 characters. All `/api/*` operations compare bearer credentials in
constant time when the token is configured. `/health` remains public. An
unauthenticated local listener must stay on loopback. The API additionally
bounds request bodies and rejects cross-origin browser writes unless explicitly
allowed by `CFA_ALLOWED_ORIGINS`. Server-to-server requests do not require an
Origin header.

`backend/Dockerfile` builds from repository-root context:

```sh
docker build -f backend/Dockerfile -t novelexia-cfa-engine .
```

Configure the token through the host's secret manager before running the
container. Mount durable private storage at `/srv/cfa/uploads` when original
drawings must survive deployments. There is no automatic upload deletion yet;
operators must define and enforce retention. No deployment of this Python
service is performed by Sites, which hosts a JavaScript Worker environment.

## API contract

The JSON operations use a shared body:

```json
{"scene": {"schema_version": "0.1", "levels": []}, "level_id": "RDC"}
```

The abbreviated scene above is illustrative; use
`examples/demo-scene.json` for a complete validated project.

| Endpoint | Additional body / return |
| --- | --- |
| `GET /api/bootstrap` | `{catalog, lots, scene, rules, capabilities}` |
| `POST /api/generate` | `lots: string[]`; returns updated scene |
| `POST /api/route` | Returns scene with cable routes, lengths and review status |
| `POST /api/rooms` | Returns closed room candidates, initially `UNASSIGNED` |
| `POST /api/add` | `symbol`, `x`, `y`, optional `rotation`; returns one device |
| `POST /api/import` | Multipart `file`, `page` (one-based), `layers` (comma-separated); returns `{level, notes, layers}` |
| `POST /api/export` | Returns an engineering ZIP |

All geometric arrays are XYZ; device positions are `{x,y,z}`. Units are metres.
X increases rightward and Y downward in the editor. Export negates Y and
rotation for CAD; Z remains absolute elevation. Wall thickness, room ceiling
height, device mounting height and tray width are carried explicitly. The
schema rejects invalid polygons, non-finite values, inconsistent device Z,
duplicate identifiers and out-of-range scene sizes before geometry runs.

## Implemented engineering behavior

- Nine CFA lot generators and 29 provisional equipment symbols. Existing manual
  devices survive regeneration; only automatically generated devices in selected
  lots are replaced. Generating or moving devices invalidates cable estimates.
- Room-aware office outlets, indicative AP and detector grids, corner cameras
  and PIR, explicit controlled-door equipment, speakers, GTB and AV devices.
  Room-specific ceiling heights are respected at generation.
- Shapely polygonization of closed candidate walls and sampled wall-clipped
  camera/PIR visibility. Polygon holes, complex partitions and detector
  performance still require engineering review.
- NetworkX cable routing over explicitly drawn trays, including noded
  intersections. Trays crossing at different elevations remain disconnected.
  Physical path length includes both device/rack vertical drops and the selected
  service loop. Unconnected devices stay unrouted; wall-centreline penetrations
  are flagged. Destination racks are provisional generic endpoints, not
  validated SSI loops, audio circuits or access-control topology.
- PDF line, rectangle and quadrilateral candidates plus a raster background for
  manual tracing. Metric calibration and human geometry review are mandatory.
- DXF metre conversion via `$INSUNITS`, layer filtering, LINE and flattened
  POLYLINE/LWPOLYLINE/ARC/CIRCLE geometry. Unknown units require calibration.
  INSERT/block expansion, door/window recognition and automatic layer semantics
  are not implemented. PDF vector curves are reported as uninterpreted.
- Optional DWG-input adapter for a locally installed ODA File Converter through
  `ODA_CONVERTER`; conversion is bounded by a timeout. The binary is not included,
  and the adapter has not been verified against a real DWG in this iteration.

## Exports

Each engineering package contains:

- One metric native DXF per level, standardized CFA layers, a locked grey
  reconstructed architectural layer, provisional native block definitions,
  `TAG`/`LOT`/`CABLE_ID` attributes and a legend. Horizontal cable sections are
  LWPOLYLINEs, vertical sections are LINEs; non-planar trays preserve XYZ.
- Excel `Nomenclature DPGF`, `Carnet de câbles` and `Hypothèses` sheets. Untrusted
  values are written as literal text, never spreadsheet formulas.
- A vector PDF with a clean overall plan and separate populated-lot sheets.
- The project scene and available original source files under generated safe
  names. Source paths are never accepted directly from a request.

No DWG export, company-specific block library or architect-plan XREF attachment
is implemented. Original files are packaged separately; the exported background
is reconstructed from reviewed geometry. Report generation has a geometry
complexity budget to avoid unbounded ray-casting work.

## Validation and scope

```sh
backend/.venv/bin/python -m pytest backend/tests -q
```

Tests cover all nine lots, idempotent regeneration, manual retention, unit
conversion, calibration/review guards, schema rejection, room ceiling heights,
occlusion, an analytical cable length, multi-elevation network connectivity,
missing trays, PDF/DXF import, locked native DXF layers and block attributes,
literal spreadsheet cells, PDF reopening, service-token enforcement and request
boundaries. OpenAPI development endpoints should be restricted at the reverse
proxy in a production service.

**Pre-study only.** Rule defaults originate from the supplied brief and are not
a certified implementation of any standard. Automatic placement does not prove
fire-safety compliance, radio propagation, acoustic coverage or cable
installability. A competent engineer must validate each output. Full production
work additionally requires job queues, per-project authorization, durable
PostGIS/object storage, audit trails, retention and real CAD-block validation.

Dependencies have their own licenses. Review PyMuPDF and ODA distribution and
commercial terms before redistributing a production product. No third-party
floor-planner repository code is included.
