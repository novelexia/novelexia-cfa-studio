# v0.2 validation record

Verified 29 November 2026.

| Check | Result |
| --- | --- |
| TypeScript `tsc --noEmit` | Passed |
| Browser domain tests | 28 passed |
| Mocked OpenAI provider tests | 10 passed; no live provider calls |
| Python engineering tests | 18 passed |
| Browser review DXF reopened/audited by ezdxf | Zero errors and zero repair actions |
| Native engineering ZIP reopened | DXF attributes/layers, XLSX schedules and PDF verified |
| Python report visual review | Overview and CCTV sheets inspected |
| Production Vinext Worker build | Passed |
| Sites deployment | Succeeded, private workspace |
| Desktop visual verification | Sites-generated published capture visually inspected; authenticated interaction QA pending |

The local managed preview relay was unavailable in this session. The Sites-generated desktop capture showed the rendered editor, original logo, floor plan, overlays and controls. The interactive browser required a separate ChatGPT sign-in; access was preserved instead of changing the Site's audience. Automated test success and build success do not substitute for full authenticated browser QA on representative floor plans.

No OpenAI API key was supplied and no paid model request was performed. Provider tests inject deterministic HTTP responses, cover request/output validation and prove the disabled path makes no provider calls.

The ODA binary was not installed. Real DWG conversion, company CAD blocks and DWG export have not been validated or claimed as complete.
