"""Session, activation, consent, rate and stale-response gates without model I/O."""
import copy
import json
from http.cookies import SimpleCookie

import fitz
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.responses import Response

from backend import ai_api, auth, storage
from backend.ai_provider import ProviderResult
from backend.engine import demo


@pytest.fixture
def session(tmp_path, monkeypatch):
    monkeypatch.setenv("CFA_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("CFA_DATABASE_PATH", str(tmp_path / "test.sqlite3"))
    monkeypatch.setenv("CFA_PUBLIC_ORIGIN", "https://cfa-studio.novelexia.com")
    monkeypatch.setenv("AI_ENABLED", "false")
    monkeypatch.setenv("OPENAI_API_KEY", "unit-test-key-not-a-real-credential")
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    storage.init_db()
    with storage.connect() as db:
        now = storage.now_iso()
        db.execute("INSERT INTO users(id,email,display_name,role,password_hash,active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)",
                   ("test-user", "user@example.test", "Test", "member", "test-session-only", now, now))
    response = Response()
    csrf = auth.start_session(response, "test-user")
    cookie = SimpleCookie(response.headers["set-cookie"])[auth.COOKIE_NAME].value
    app = FastAPI()
    app.include_router(ai_api.router)
    with TestClient(app, base_url="https://cfa-studio.novelexia.com") as client:
        client.cookies.set(auth.COOKIE_NAME, cookie)
        yield client, {"Origin": "https://cfa-studio.novelexia.com", "X-CSRF-Token": csrf}


def activate(client, headers):
    storage.update_provider_policy("openai", {"enabled": True})
    response = client.patch("/api/ai/settings", json={"enabled": True}, headers=headers)
    assert response.status_code == 200
    return response.json()


def review_job(revision=0, **changes):
    return {"scene": demo(), "level_id": "RDC", "question": "Quels points vérifier ?",
            "configuration_revision": revision, "consent": True, **changes}


def test_settings_are_private_and_off_by_default(session, monkeypatch):
    client, headers = session
    calls = []

    async def never(*args, **kwargs):
        calls.append(args)

    monkeypatch.setattr(ai_api, "request_json", never)
    response = client.get("/api/ai/settings")
    settings = response.json()
    assert settings["enabled"] is False and settings["ready"] is False
    assert settings["revision"] == 0
    assert "no-store" in response.headers["cache-control"]
    response = client.post("/api/ai/review", json=review_job(), headers=headers)
    assert response.status_code == 403 and response.json()["error"]["code"] == "AI_DISABLED"
    assert calls == []


def test_user_enable_alone_does_not_override_admin_or_missing_key(session, monkeypatch):
    client, headers = session
    updated = client.patch("/api/ai/settings", json={"enabled": True}, headers=headers).json()
    assert updated["enabled"] is True and updated["ready"] is False
    response = client.post("/api/ai/review", json=review_job(updated["revision"]), headers=headers)
    assert response.status_code == 403 and response.json()["error"]["code"] == "AI_PROVIDER_DISABLED"
    storage.update_provider_policy("openai", {"enabled": True})
    monkeypatch.delenv("OPENAI_API_KEY")
    response = client.post("/api/ai/review", json=review_job(updated["revision"]), headers=headers)
    assert response.status_code == 503 and response.json()["error"]["code"] == "AI_NOT_CONFIGURED"


def test_csrf_and_explicit_consent_required(session, monkeypatch):
    client, headers = session
    settings = activate(client, headers)
    response = client.patch("/api/ai/settings", json={"enabled": False}, headers={"Origin": headers["Origin"]})
    assert response.status_code == 403
    calls = []

    async def never(*args, **kwargs):
        calls.append(args)

    monkeypatch.setattr(ai_api, "request_json", never)
    response = client.post("/api/ai/review", json=review_job(settings["revision"], consent=False), headers=headers)
    assert response.status_code == 403 and response.json()["error"]["code"] == "AI_CONSENT"
    response = client.post("/api/ai/review", json=review_job(settings["revision"]), headers={**headers, "Origin": "https://unrelated.invalid"})
    assert response.status_code == 403
    assert calls == []


@pytest.mark.parametrize("change", ["user", "provider", "logout"])
def test_inflight_result_is_discarded_after_configuration_or_session_change(session, monkeypatch, change):
    client, headers = session
    settings = activate(client, headers)

    async def fake(*args, **kwargs):
        if change == "user":
            storage.update_ai_preferences("test-user", {"enabled": False})
        elif change == "provider":
            storage.update_provider_policy("openai", {"enabled": False})
        else:
            with storage.connect() as db:
                db.execute("DELETE FROM sessions")
        return ProviderResult({"summary": "Should never be displayed", "findings": [], "questions": [], "limitations": []}, {}, "openai", settings["model"])

    monkeypatch.setattr(ai_api, "request_json", fake)
    response = client.post("/api/ai/review", json=review_job(settings["revision"]), headers=headers)
    assert response.status_code == (401 if change == "logout" else 409)
    assert "Should never be displayed" not in response.text


def test_review_sends_summary_only_and_rate_limit_is_shared(session, monkeypatch):
    client, headers = session
    settings = activate(client, headers)
    contexts = []

    async def fake(*args, **kwargs):
        contexts.append(kwargs["context"])
        return ProviderResult({"summary": "Vérifiez les cheminements.", "findings": [], "questions": [], "limitations": []}, {}, "openai", settings["model"])

    monkeypatch.setattr(ai_api, "request_json", fake)
    job = review_job(settings["revision"])
    job["scene"]["name"] = "CONFIDENTIAL_CLIENT"
    for _ in range(4):
        response = client.post("/api/ai/review", json=job, headers=headers)
        assert response.status_code == 200
        assert response.json()["review"]["limitations"]
    response = client.post("/api/ai/review", json=job, headers=headers)
    assert response.status_code == 429 and response.headers["Retry-After"] == "60"
    assert len(contexts) == 4
    assert "CONFIDENTIAL_CLIENT" not in json.dumps(contexts)
    assert '"position"' not in json.dumps(contexts)


def test_foreign_source_is_rejected_before_provider_call(session, monkeypatch):
    client, headers = session
    settings = activate(client, headers)
    job = review_job(settings["revision"])
    job["scene"]["levels"][0]["source"] = {"id": "a" * 32, "ext": ".pdf", "name": "other.pdf", "page": 1}
    response = client.post("/api/ai/review", json=job, headers=headers)
    assert response.status_code == 403 and response.json()["error"]["code"] == "AI_SOURCE_ACCESS"


def test_plan_returns_geometry_proposal_without_saving_or_applying(session, monkeypatch):
    client, headers = session
    settings = activate(client, headers)
    scene = demo()
    original = copy.deepcopy(scene)

    async def fake(*args, **kwargs):
        context = kwargs["context"]
        device = next(d for d in context["devices"] if d["symbol_code"] == "RJ45" and d["room_ref"] == "room_1" and d["position"]["y"] < 1)
        assert context["rooms"] and context["walls"] and context["cable_trays"]
        data = {"summary": "Rapprochement du chemin de câbles.", "moves": [{"device_ref": device["ref"], "x": 4.8, "y": 5.8,
                "rotation_deg": 0.0, "reason": "Réduire la longueur de câble."}], "additions": [], "checks": []}
        return ProviderResult(data, {"total_tokens": 100}, "openai", settings["model"])

    monkeypatch.setattr(ai_api, "request_json", fake)
    job = {"scene": scene, "level_id": "RDC", "lots": ["VDI", "CCTV", "SSI"], "objective": "cabling",
           "instructions": "Réduire les longueurs.", "client_revision": 12,
           "configuration_revision": settings["revision"], "consent": True}
    response = client.post("/api/ai/plan", json=job, headers=headers)
    assert response.status_code == 200, response.text
    proposal = response.json()
    assert proposal["requires_review"] is True and proposal["client_revision"] == 12
    assert proposal["skills_used"] == ["evidence", "equipment-layout", "vdi", "ssi", "cctv"]
    assert proposal["selection"] == "model_refinement" and proposal["accepted_ai_changes"] == 1
    assert proposal["provider"] == "openai" and proposal["usage"]["total_tokens"] == 100
    assert scene == original
    with storage.connect() as db:
        assert db.execute("SELECT COUNT(*) FROM projects").fetchone()[0] == 0


def test_settings_switch_to_openrouter_uses_admin_default_without_api_call(session):
    client, headers = session
    storage.update_provider_policy("openrouter", {"models": ["vendor/model-json"], "default_model": "vendor/model-json"})
    response = client.patch("/api/ai/settings", json={"provider": "openrouter"}, headers=headers)
    assert response.status_code == 200
    assert response.json()["model"] == "vendor/model-json"
    assert response.json()["enabled"] is False and response.json()["ready"] is False
    assert response.json()["revision"] == 1


@pytest.fixture
def pdf_floor(session):
    from backend.ingestion import import_plan
    with fitz.open() as document:
        document.new_page(width=100, height=100)
        page = document.new_page(width=120, height=100)
        page.insert_text((20, 30), "Second floor")
        raw = document.tobytes()
    level = import_plan(raw, "private-title.pdf", storage.upload_directory("test-user"), 2)["level"]
    with storage.connect() as db:
        db.execute("INSERT INTO uploads VALUES(?,?,?,?)", (level["source"]["id"], "test-user", ".pdf", storage.now_iso()))
    level.update(level_id="R+2", elevation_z=6, default_ceiling_height=3)
    level["base_image"].update(x=10, y=-4, width=24, height=20)
    scene = demo()
    scene["levels"].append(level)
    return {"scene": scene, "level_id": "R+2", "configuration_revision": 0,
            "client_revision": 7, "consent_to_send_page": True}


TRACE = {"rooms": [{"type": "OFFICE", "polygon": [{"x": 100, "y": 100}, {"x": 500, "y": 100},
                                                 {"x": 500, "y": 500}, {"x": 100, "y": 500}]}],
         "walls": [{"start": {"x": 100, "y": 100}, "end": {"x": 500, "y": 100}}]}


def test_floor_trace_maps_owned_page_to_one_level(session, pdf_floor, monkeypatch):
    client, headers = session
    settings = activate(client, headers)
    pdf_floor["configuration_revision"] = settings["revision"]
    level = pdf_floor["scene"]["levels"][1]
    expected = level["base_image"]["data"]
    level["base_image"]["data"] = "data:image/png;base64,AAAA"
    from backend.schema import validate_scene
    original = validate_scene(pdf_floor["scene"])

    async def fake(*args, **kwargs):
        assert kwargs["image"] == expected  # Generated from page 2 of the stored PDF.
        assert kwargs["context"] == {"task": "trace_floor"}
        return ProviderResult(TRACE, {}, "openai", settings["model"])

    monkeypatch.setattr(ai_api, "request_json", fake)
    response = client.post("/api/ai/floor-trace", json=pdf_floor, headers=headers)
    assert response.status_code == 200, response.text[:200]
    proposal = response.json()
    assert proposal["client_revision"] == 7 and proposal["requires_review"]
    assert proposal["skills_used"] == ["evidence", "floor-geometry"]
    assert proposal["added_rooms"] == proposal["added_walls"] == 1
    lower, upper = proposal["candidate_scene"]["levels"]
    assert lower == original["levels"][0]
    assert upper["source"] == original["levels"][1]["source"]
    assert not upper["calibrated"] and not upper["reviewed"]
    room = upper["architecture"]["rooms"][0]
    assert room["polygon"][0] == [12.4, -2, 6] and room["ceiling_height"] == 3
    assert upper["architecture"]["walls"][0]["p2"] == [22, -2, 6]
    with storage.connect() as db:
        assert db.execute("SELECT count(*) FROM projects").fetchone()[0] == 0


def test_only_active_floor_note_and_curated_profile_reach_provider(session, pdf_floor, monkeypatch):
    client, headers = session
    settings = activate(client, headers)
    pdf_floor["configuration_revision"] = settings["revision"]
    lower, upper = pdf_floor["scene"]["levels"]
    lower.update(ai_profile="outlet-overlay", ai_note="PRIVATE_OTHER_FLOOR")
    upper["source"]["name"] = "PRIVATE_CLIENT_APD_Bureaux.pdf"
    upper["ai_note"] = "USER_SUPPLIED_NOTE"
    calls = []

    async def fake(*args, **kwargs):
        calls.append(kwargs)
        assert kwargs["context"]["floor_note"] == "USER_SUPPLIED_NOTE"
        assert "USER_SUPPLIED_NOTE" not in kwargs["instructions"]
        assert "# Plan APD de bureaux" in kwargs["instructions"]
        assert "# Plan de prises sur fond architectural" not in kwargs["instructions"]
        assert "PRIVATE_" not in json.dumps([kwargs["instructions"], kwargs["context"]])
        if kwargs["schema_name"] == "novelexia_floor_trace":
            assert kwargs["image"] and "# Tracé et échelle" in kwargs["instructions"]
            return ProviderResult(TRACE, {}, "openai", settings["model"])
        assert kwargs["image"] is None and "# Revue de pré-étude" in kwargs["instructions"]
        return ProviderResult({"summary": "Revue.", "findings": [], "questions": [], "limitations": []},
                              {}, "openai", settings["model"])

    monkeypatch.setattr(ai_api, "request_json", fake)
    trace = client.post("/api/ai/floor-trace", json=pdf_floor, headers=headers)
    assert trace.status_code == 200 and trace.json()["skills_used"] == ["evidence", "floor-geometry", "office-apd"]
    review = client.post("/api/ai/review", headers=headers, json=review_job(
        settings["revision"], scene=pdf_floor["scene"], level_id=upper["level_id"]))
    assert review.status_code == 200 and review.json()["skills_used"] == ["evidence", "technical-review", "office-apd"]
    assert len(calls) == 2


@pytest.mark.parametrize(("case", "error"), [
    ("consent", "AI_CONSENT"), ("foreign", "AI_SOURCE_ACCESS"), ("disabled", "AI_DISABLED"),
    ("missing_file", "AI_TRACE_SOURCE"), ("stale", "AI_STALE_SETTINGS"),
])
def test_floor_trace_gates_image_before_provider(session, pdf_floor, monkeypatch, case, error):
    client, headers = session
    if case != "disabled":
        pdf_floor["configuration_revision"] = activate(client, headers)["revision"]
    level = pdf_floor["scene"]["levels"][1]
    if case == "consent":
        del pdf_floor["consent_to_send_page"]
    elif case == "foreign":
        level["source"]["id"] = "f" * 32
    elif case == "missing_file":
        (storage.upload_directory("test-user") / (level["source"]["id"] + ".pdf")).unlink()
    elif case == "stale":
        pdf_floor["configuration_revision"] += 1

    async def never(*args, **kwargs):
        pytest.fail("A gated floor trace contacted the model")

    monkeypatch.setattr(ai_api, "request_json", never)
    response = client.post("/api/ai/floor-trace", json=pdf_floor, headers=headers)
    assert response.status_code != 200 and response.json()["error"]["code"] == error


def test_trace_rejects_out_of_page_coordinates_and_preserves_existing_geometry(pdf_floor):
    from backend.ai_provider import AIError
    from backend.floor_trace import add_trace
    scene = pdf_floor["scene"]
    level = scene["levels"][1]
    invalid = copy.deepcopy(TRACE)
    invalid["rooms"][0]["polygon"][0]["x"] = 1001
    with pytest.raises(AIError) as rejected:
        add_trace(scene, level, invalid)
    assert rejected.value.code == "AI_OUTPUT_SCHEMA"
    assert not level["architecture"]["rooms"]
    add_trace(scene, level, TRACE)
    level["architecture"]["rooms"][0].update(type="UNASSIGNED", name="Local dessiné")
    old = copy.deepcopy(level["architecture"])
    result = add_trace(scene, level, TRACE)
    assert result["added_rooms"] == result["added_walls"] == 0 and result["qualified_rooms"] == 1
    old["rooms"][0]["type"] = "OFFICE"
    assert level["architecture"] == old
    with pytest.raises(AIError) as duplicate:
        add_trace(scene, level, TRACE)
    assert duplicate.value.code == "AI_TRACE_EMPTY"
