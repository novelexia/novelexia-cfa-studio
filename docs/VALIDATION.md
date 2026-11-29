# v0.3 validation record

Verification date: 29 November 2026.

## Automated verification

| Check | Result / scope |
| --- | --- |
| TypeScript | Passed; strict frontend types |
| Browser-domain tests | 40 passed, no skips; generation, geometry, routing, validation and CAD/CSV exports, including the native DXF audit |
| Python engineering and account tests | 32 passed: deterministic engine, native exports, sessions, CSRF, roles, invitations, source/project isolation and save conflicts |
| AI provider/plan/API tests | 45 passed with injected provider responses, no paid model requests |
| Native export checks | DXF reopened/audited with ezdxf; XLSX reopened with OpenPyXL; PDF reopened with PyMuPDF |
| Production build | Passed; Vite SPA emitted to `dist` |
| CI coverage | Node 22 and Python 3.12; Python dependencies installed before JavaScript tests so the DXF audit does not silently skip |

The complete Python suite passed **77 tests**. Run the checks from repository root:

```sh
npm run typecheck
CFA_TEST_PYTHON=backend/.venv/bin/python npm test
backend/.venv/bin/python -m pytest backend/tests tests -q
npm run build
```

Provider tests verify disabled/no-consent paths make no request, administrator and user gates remain separate, secrets are not returned, provider errors are sanitized, structured outputs are bounded, stale sessions/configuration invalidate results, and plan proposals preserve the source/manual devices until explicit application. Test credentials are placeholders; no live credential was used.

Account tests verify hashed passwords/session/invitation tokens, secure cookie flags, expiry/revocation, Origin and CSRF guards, one-time activation, member/admin boundaries, ownership of private source uploads, CAS save conflicts and JSON 404 responses for missing APIs rather than the SPA.

## Deployment and remaining validation

The container and compose definitions target a single non-root Python application with a built frontend, a durable named volume and a host-loopback port. A Docker runtime was not available in the authoring environment, so image build, startup on the deployment host and volume restoration remain operator acceptance checks. The source-level native server and API tests do not substitute for those host checks.

The domain names are intended deployment addresses. DNS, TLS certificates and a public production server have not been provisioned by this repository update.

No live OpenAI/OpenRouter key, model access or provider billing was exercised. Mocked-provider success does not assert that a chosen model/account is currently available. Real provider validation requires the operator's configured service and an explicitly requested action.

ODA was not installed for this iteration. Real DWG conversion, representative customer drawing import, company block-library mapping and DWG output have not been validated. CAD-team review is required for execution drawings. Browser/accessibility checks, large-plan load testing, backup restoration and deployment-specific hardening should be completed on the intended host and supported browsers.
