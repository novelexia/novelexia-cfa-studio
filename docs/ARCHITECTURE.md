# CFA Studio architecture

## Runtime boundaries

The Sites application hosts React and the server-side Worker routes. Its default review engine executes deterministic TypeScript geometry in the browser. D1 stores project snapshots and user AI preferences, keyed by the authenticated stable ChatGPT user ID. Project writes compare the previously read revision atomically; conflicts are surfaced for reopening, never silently overwritten.

The optional Python process owns Shapely, NetworkX, ezdxf, PyMuPDF, OpenPyXL and ReportLab. The server-configured `CFA_BACKEND_URL` activates same-origin proxy operations. This process needs its own HTTPS host, secret and persistent upload volume. ODA is an optional separately installed executable, not part of the Worker bundle.

OpenAI is a third independent integration. It runs only in the Worker. The deterministic engine has no AI dependency. The `provider` adapter, input summary and output schema are separated from UI state so another provider can be added deliberately with equivalent validation. No configurable arbitrary external URL is accepted from browser users.

## Geometry contract

`schema_version: "0.1"` stores metres, X right/Y down, Z up. Levels carry absolute floor elevation. Walls, room vertices, doors and cable trays contain XYZ arrays. Devices carry absolute XYZ, relative mounting height and ceiling height. DXF export flips Y and plan orientation while preserving Z.

Generation requires calibrated and reviewed geometry and qualified rooms. Regeneration replaces auto-generated devices only in selected lots; manual symbols survive. Editing invalidates cable results. Different-elevation tray crossings are not graph connections without a real connecting riser.

The current generators are preliminary. Destination racks represent routing endpoints, not validated SSI loop controllers, audio electrical circuits or industrial protocols. Coverage circles are geometric annotations, not radio/acoustic/photometric simulations. Complex concave spaces, door swings and installation constraints require manual engineering review.

## Persistence and privacy

The browser retains a working draft in local storage. It is tied to that browser, not a cloud backup; export JSON or explicitly save the project. D1 cloud records are authenticated and user-scoped. A project JSON may contain a raster background; the save endpoint has a 1.5 MB cap and offers local export when exceeded.

AI preferences contain only enabled/model/revision metadata. Rate-limit rows count requests, not conversations. Provider request construction removes drawing sources, images, filenames, names and exact coordinates. No model content is persisted by the application. `store:false` is used with OpenAI; provider account data controls still apply.

## Sites iterations

Keep `.openai/hosting.json` bound to this CFA Studio Site. The marketing website is a separate project. Build and publish the same committed source state, then verify the returned deployment status. GitHub and Sites source remotes are independent: do not claim that pushing Sites automatically creates or updates the user's GitHub repository.

The build uses bundled fonts and code-native vector drawings, so no externally loaded illustrative image is required for the editor. Respect reduced motion and preserve keyboard access through the equipment table and property fields.
