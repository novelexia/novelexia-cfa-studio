"""Exercise the real writing endpoint without loading CAD/database dependencies.

Provider calls are recorded; these tests never use a live credential or model.
Full HTTP ownership/session tests remain in test_studies.py / test_accounts.py.
"""
import ast
import copy
import json
from contextlib import nullcontext
from pathlib import Path
import re
from types import SimpleNamespace
from typing import Literal
import unittest

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from backend.ai_provider import AIError, ProviderResult, object_schema


path = Path(__file__).parents[1] / "studies.py"
units = {"Input", "WritingRequest", "_writing_text", "_writing_source", "_writing_context", "match", "assist_writing"}
module = ast.Module(body=[node for node in ast.parse(path.read_text()).body if getattr(node, "name", None) in units], type_ignores=[])
namespace = dict(globals(), router=APIRouter())
exec(compile(module, str(path), "exec"), namespace)
WritingRequest = namespace["WritingRequest"]


def paragraph(text):
    return {"type": "paragraph", "content": [{"type": "text", "text": text}]}


class WritingEndpoint(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.study = {
            "title": "Étude du réseau", "scope": {"lots": ["VDI"], "floors": ["RDC"], "phase": "APD"},
            "facts": {"project": "Bureau", "projectRevision": 4, "counts": {"VDI": 32, "CCTV": 5}},
            "document": {"content": {"type": "doc", "content": [
                paragraph("Le réseau comprend 32 prises RJ45."), paragraph("Partie privée hors sélection."),
                {"type": "image", "attrs": {"src": "images/test.png", "alt": "Pièce jointe privée"}},
                {"type": "reportBlock", "attrs": {"kind": "cfa-schema", "body": "Tracé privé"}},
            ]}},
            "images": {"images/test.png": "data:image/png;base64,sample"},
        }
        self.original = copy.deepcopy(self.study)
        self.row = {"revision": 3, "body": json.dumps(self.study)}
        self.calls, self.checked_keys = [], []
        self.request = object()
        self.prefs = {"provider": "openai", "model": "configured-model", "revision": 7, "enabled": True}
        self.policy = {"enabled": True}

        def draft(_db, key):
            self.checked_keys.append(key)
            if key != ("owner", "project", "study"):
                raise HTTPException(404, "Étude introuvable.")
            return self.row

        def start(user, revision, consent):
            self.assertEqual(user, {"id": "owner"})
            if not consent:
                raise AIError("AI_CONSENT", "Confirmez la demande.", 403)
            if revision != self.prefs["revision"]:
                raise AIError("AI_STALE_SETTINGS", "Configuration modifiée.", 409)
            return self.prefs, self.policy

        def current(request, user, preferences, policy):
            self.assertIs(request, self.request)
            self.assertEqual(user["id"], "owner")
            self.assertEqual(preferences, self.prefs)
            self.assertEqual(policy, self.policy)

        async def provider(*args, **kwargs):
            self.calls.append((args, kwargs))
            return ProviderResult({"text": " Le réseau comporte 32 prises RJ45. "}, {}, "openai", "configured-model")

        namespace.update(
            auth=SimpleNamespace(require_mutation=lambda request: {"id": "owner"}),
            storage=SimpleNamespace(connect=lambda: nullcontext(None)), draft=draft, _start=start,
            _still_current=current, request_json=provider, select_skills=lambda *args: ("Consignes CFA", []),
            PRIVATE_HEADERS={"Cache-Control": "private, no-store"},
            failure=lambda error: JSONResponse({"error": {"code": error.code, "message": error.message}}, status_code=error.status),
        )

    def payload(self, **updates):
        values = dict(action="rewrite", instruction="Rendre le texte plus clair.", excerpt="Le réseau comprend 32 prises RJ45.",
                      expected_revision=3, configuration_revision=7, consent=True)
        return WritingRequest(**{**values, **updates})

    async def call(self, payload=None, project="project"):
        return await namespace["assist_writing"](project, "study", payload or self.payload(), self.request)

    async def test_only_selected_context_and_scoped_facts_are_sent_without_saving(self):
        response = await self.call()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.body), dict(text="Le réseau comporte 32 prises RJ45.", provider="openai", model="configured-model", demo=False))
        self.assertEqual(response.headers["cache-control"], "private, no-store")
        self.assertEqual(len(self.calls), 1)
        args, sent = self.calls[0]
        self.assertEqual(args, (self.prefs, self.policy))
        self.assertEqual(sent["context"]["study"]["equipment_counts"], {"VDI": 32})
        self.assertEqual(sent["context"]["excerpt"], self.payload().excerpt)
        self.assertEqual(sent["context"]["context"], "")
        self.assertIsNone(sent["image"])
        self.assertNotIn("Partie privée", json.dumps(sent))
        self.assertNotIn("Pièce jointe privée", json.dumps(sent))
        self.assertNotIn("Tracé privé", json.dumps(sent))
        self.assertNotIn("images/test.png", json.dumps(sent))
        self.assertEqual(self.study, self.original)
        self.assertEqual(self.row["revision"], 3)
        self.assertEqual(self.checked_keys, [("owner", "project", "study")] * 2)

    async def test_explicit_consent_settings_and_saved_revision_are_required(self):
        self.assertEqual((await self.call(self.payload(consent=False))).status_code, 403)
        self.assertEqual((await self.call(self.payload(configuration_revision=6))).status_code, 409)
        with self.assertRaises(HTTPException) as stale:
            await self.call(self.payload(expected_revision=2))
        self.assertEqual(stale.exception.status_code, 409)
        self.assertEqual(self.calls, [])

    async def test_owner_key_and_saved_excerpt_context_are_verified_before_provider(self):
        with self.assertRaises(HTTPException) as wrong_owner:
            await self.call(project="another-project")
        self.assertEqual(wrong_owner.exception.status_code, 404)
        for changes in [{"excerpt": "Un passage absent."}, {"context": "Contexte absent."}, {"excerpt": "Tracé privé"}]:
            with self.subTest(changes=changes), self.assertRaises(HTTPException) as error:
                await self.call(self.payload(**changes))
            self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(self.calls, [])
        # Tiptap may separate text blocks with two newlines. Those spaces do not alter membership.
        await self.call(self.payload(context="Le réseau comprend 32 prises RJ45.\n\nPartie privée hors sélection."))
        self.assertEqual(len(self.calls), 1)

    async def test_changed_document_during_generation_discards_result(self):
        async def provider(*args, **kwargs):
            self.row["revision"] = 4
            return ProviderResult({"text": "Proposition"}, {}, "openai", "configured-model")
        namespace["request_json"] = provider
        with self.assertRaises(HTTPException) as error:
            await self.call()
        self.assertEqual(error.exception.status_code, 409)

    async def test_malformed_model_output_is_not_success(self):
        for text in [None, [], " ", "x" * 24001]:
            async def provider(*args, value=text, **kwargs):
                return ProviderResult({"text": value}, {}, "openai", "configured-model")
            namespace["request_json"] = provider
            with self.subTest(text=type(text).__name__):
                response = await self.call()
                self.assertEqual(response.status_code, 502)
                self.assertEqual(json.loads(response.body)["error"]["code"], "AI_OUTPUT")

    def test_bounded_request_rejects_empty_wrong_type_and_embedded_data(self):
        for values in [dict(action="draft", instruction=" "), dict(excerpt=" "), dict(action="invalid"),
                       dict(instruction="x" * 3001), dict(excerpt="x" * 12001), dict(context="x" * 12001),
                       dict(excerpt="data:image/png;base64,AAAA"), dict(consent="true"), dict(expected_revision=True)]:
            with self.subTest(values=list(values)), self.assertRaises(ValueError):
                self.payload(**values)
        self.assertEqual(self.payload(action="draft", excerpt="", instruction="Une introduction.").action, "draft")


if __name__ == "__main__":
    unittest.main()
