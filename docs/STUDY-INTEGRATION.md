# Technical studies in CFA Studio

Technical studies extend the existing project workflow at `/etudes`. The engineer keeps editing implantation plans in the Studio, then generates and edits a technical dossier from a saved project revision. The dossier has its own draft and issued revisions; editing it does not change the implantation.

## Project-to-study workflow

1. Select the relevant CFA lots in the Studio and choose **Études techniques**. When the project has unsaved changes, the action is **Enregistrer et ouvrir les études** and saves through `/api/projects` before navigating. A failed save prevents navigation.
2. The study page loads the owned project's saved `Scene` and revision. The engineer selects the lots, floors and study phase and sees the source's calibration and geometry-review state.
3. Generation captures quantities, rooms, plan geometry, routes, selected references and source revision in `Study.facts`, then creates an editable document.
4. Reopening from the Studio resumes a matching linked dossier when one exists. A `study` query parameter selects that exact dossier; `new=1` explicitly starts another. Existing documents remain accessible from the study list.
5. A changed project is brought into the dossier through **Actualiser le document**. The engineer reviews source changes and resolves conflicts before applying them.
6. **Fichier** exports the current document or imports a separate dossier. **Révisions** preserves a saved dossier snapshot with its issued PDF.

The dashboard also provides an **Études techniques** link for each saved project. A floor's `calibrated` and `reviewed` flags describe metric calibration and geometry review. They do not represent technical approval of the dossier. Incomplete geometry can be documented in a draft; unresolved measurements and assumptions remain visible.

## Canonical document and compatibility

`Study.document` is the canonical rich document when present. Its versioned structure is defined in `lib/studies/rich-document.ts`:

| Field | Role |
| --- | --- |
| `version` | Rich-document schema version, currently `1`. Unsupported versions are rejected. |
| `content` | The engineer's current document, including text, headings, tables, figures, page breaks and formatting. |
| `baseline` | The generated document used for comparison during the next explicit source refresh. |
| `origin` | `linked` for a generated dossier or `imported` for free/imported content. |
| `conflicts` | Source blocks whose changed generated content needs an explicit choice. |

`Study.facts` remains the source snapshot. It is not rewritten when an engineer edits a quantity or a label in the document. The legacy fields `edits`, `headings`, `answers`, `custom`, `order`, `records`, `markdown`, `images` and `illustrations` are retained for generation, attachments and compatibility with existing dossiers.

`ensureRichDocument()` opens old structured dossiers or complete Markdown documents in the same rich editor. It does not change their identity or discard the original fields. The first authored update saves the rich representation. Once `document` exists, the editor, PDF and archive projections use its current content rather than reconstructing an older chapter editor's state.

Generated blocks carry stable source identities separate from their displayed text. Refresh compares the previous baseline, the engineer's content and the newly generated content. Unmodified blocks update automatically; manual insertions, movement and deletions are preserved. Compatible presentation changes survive source updates. Conflicting customized blocks remain available until the engineer keeps the local version or chooses the source version. Table conflicts are resolved at block/table level, not by guessing a correspondence between manually rearranged cells.

Plain Markdown remains an import/export format. It preserves portable text and structure but does not retain every font choice, merged cell or figure setting. ZIP dossiers include `document.json` for the richer representation, together with `source.md`, table CSVs and referenced figures/images. Imports and free copies create separate dossier IDs; they do not overwrite the source dossier. Refreshing a legacy free document from a project is an explicit new linked copy.

## Editing, tables and figures

**Document d’étude** is one continuous Tiptap editing surface. The shared toolbar formats the current selection, inserts content at the caret and provides undo/redo. The outline navigates headings in that same document.

- Tables support direct cell editing, row/column operations, merged cells and column resizing. Long labels and references wrap inside cells; a deliberately wide table scrolls within its wrapper. Newly resized columns have an 80 px minimum.
- Font families are Manrope, Chakra Petch, Arial, Times New Roman and Courier New. Sizes range from 8 to 36 pt in half-point increments. Body text defaults to 12 pt; table text to 10.5 pt and bold headers to 12 pt. Explicit text formatting takes precedence. The table toolbar can apply the chosen typography to every cell without changing its content.
- Images support replacement, captions, width, alignment and centered raster cropping. Figure editing stays within the dossier.
- Generated and inserted technical diagrams use the same visual editor. Engineers can add, remove, rename and position equipment and links, including isolated equipment. Diagram metadata preserves that geometry for SVG, PDF and archive export.

Study styles are scoped to the study interface. In particular, they reset the Studio's compact table-header sizing and non-wrapping table text without changing native schedules or quotes. Mobile navigation and its backdrop cover the editor when open. The writing assistant stacks above the document on narrower screens.

PDF layout measures the chosen font and size, wraps long tokens and paginates tall or merged cells with continuation padding. Saved column proportions are retained when they can contain the text; extremely narrow columns receive enough width for a character and its padding. An impossible combination of column count and font size produces an export error instead of overlapping text. The two brand fonts are embedded with regular and bold variants; standard PDF faces represent Arial, Times New Roman and Courier New.

## Diagrams and plan annexes

`wiringFor()` derives lot diagrams from source equipment, destinations, cable types and route status. `functionalDiagrams()` adds diagrams from the functional-link register. These are starting points for the engineer's document: capacity selection, compatibility, cause-and-effect logic and project-specific technical decisions still need review.

Screen annexes and PDF/ZIP exports share `planSVG()`. The snapshot retains architecture, room types, Studio device glyphs and IDs, rotations, routes and trays. Annexes include a synthesis, per-lot plans, grouped nomenclatures with selected descriptions/references, and per-device connection tables. Budget report tables omit price-provenance columns while keeping the stored pricing evidence and technical registers intact.

Legacy snapshots are enriched only from the same project and exact source revision. A kept plan whose floor or lot leaves the refreshed scope is preserved as a separate attachment, avoiding collisions with renumbered plan paths. Editing or replacing an annex never implicitly writes back into the Studio plan.

## Persistence and revision boundaries

The connected application uses `onlineRepository()` and `/api/projects/{project_id}/studies`. The existing account session and same-origin CSRF handling apply. The browser demonstration uses `localRepository()` in its isolated account/project namespace; it makes no provider calls and does not provide server persistence.

`backend/storage.py` creates the additive `studies` and `study_issues` tables at database initialization. Study rows are keyed by user, project and study ID, with a foreign key to the owned project. Issued rows are keyed by that same ownership scope and revision number.

| Operation | Contract |
| --- | --- |
| Load/list a dossier | Resolve it only within the authenticated user's project scope. |
| Save a draft | Match the route IDs and `facts.projectId`; compare `expected_revision` with the stored draft revision. A stale write returns `409`. |
| Create or change the source snapshot | Match `facts.projectRevision` with the project's currently saved revision. An existing draft can keep its older source revision while the engineer reviews a later implantation. |
| Issue a revision | Match the saved draft revision, validate the supplied PDF, and store its bytes alongside the saved study snapshot. Reissuing the same draft revision is idempotent. |
| Download an issued PDF/snapshot | Read the historical bytes/content within the same ownership scope, regardless of later draft edits. |
| Download the server engineering ZIP | Require the current full project to still match the issued source revision; otherwise return `409` rather than mix revisions. |

The dossier ZIP can be reconstructed from an issued snapshot, but its archive bytes are not guaranteed to be identical across exports. Include the study tables and stored PDFs in the application's existing private-data backup procedure.

## Writing assistance and review

**Assistant IA** offers drafting, rewriting, correction, summarization and expansion of the selected passage/current paragraph. It returns an editable proposal. Inserting a result or replacing a passage remains an explicit engineer action; an older proposal cannot overwrite a document that has changed since its selection was captured.

`POST /api/projects/{project_id}/studies/{study_id}/assist` uses the existing provider/model settings and policy checks. Before calling the provider, the backend verifies ownership, saved draft revision, configuration revision and explicit consent. Selected text and surrounding context must match the saved document. Context is bounded and textual: it includes the instruction, excerpt, nearby text and project/scope/equipment summaries, not embedded images or diagram bodies. Provider keys remain server-side.

The existing section/document review flow uses the same account configuration and returns proposals without applying them. Guidance for `study-review` combines general dossier instructions with the selected lot guidance. Generation consent and model access do not imply engineering approval. The browser demonstration labels its local writing/review suggestions as demonstrations.

## Source map

| Path | Responsibility |
| --- | --- |
| `src/main.tsx`, `components/Studio.tsx`, `components/DashboardView.tsx` | Study route and project entry points, including save-before-navigation. |
| `components/studies/StudiesPage.tsx`, `lib/studies/entry.ts` | Project identity, dossier resumption and initial scope/readiness. |
| `components/studies/StudyWorkspace.tsx`, `useDraft.ts` | Draft persistence, refresh, imports/exports and issued revisions. |
| `components/studies/RichDocumentEditor.tsx` | Continuous document, toolbar, table and figure editing. |
| `lib/studies/rich-document.ts`, `rich-document-assets.ts` | Legacy hydration, source comparison/conflicts and detached figure preservation. |
| `lib/studies/model.ts`, `document.ts`, `figures.ts` | Source facts, generated content, diagrams and plan annexes. |
| `lib/studies/rich-serialize.ts`, `pdf.ts`, `package.ts` | Rich projections, PDF rendering, portable archive and import validation. |
| `lib/studies/writing.ts`, `writing-selection.ts` | Writing requests, bounded selection context and safe proposal application. |
| `backend/studies.py`, `backend/storage.py` | Authenticated study API, validation, revisions and durable ownership scope. |

## Validation

After the dependency setup in the [repository README](../README.md#local-development), run from the repository root:

```sh
npm run typecheck
CFA_TEST_PYTHON=backend/.venv/bin/python npm test
backend/.venv/bin/python -m pytest backend/tests tests -q
npm run build
npx playwright install --with-deps --only-shell chromium
npm run test:layout
```

The CI workflow runs these checks with Node 22 and Python 3.12. Study regression tests cover source-entry identity, draft migration and refresh, conflicts, rich archive round trips, plan preservation, diagram editing, typography, table pagination, writing selection and authenticated API boundaries. Provider tests use injected responses; they do not verify live provider credentials or billing.

For an end-to-end review, exercise the Studio-to-study action with both saved and unsaved projects; edit a generated table and figure; save and reopen the same dossier; refresh after a source change; inspect exported tables and annexes; issue a revision and verify that later edits leave the issued PDF intact. Check the sidebar action and table wrapping on desktop and narrow screens, including with the writing assistant open. Browser checks complement the Node/Python suites and must be run independently; a successful build alone does not establish visual acceptance.
