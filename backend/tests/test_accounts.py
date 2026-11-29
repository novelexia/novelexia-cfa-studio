"""Authentication, tenant boundaries and administration regression tests."""
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient
import fitz
import httpx
import pytest

from backend import auth, storage
from backend.app import app
from backend.engine import demo

ORIGIN = "http://testserver"
EMAIL = "admin@example.test"
PASSWORD = "Test-only-account-secret-2026"


@pytest.fixture
def database(monkeypatch, tmp_path):
    monkeypatch.setenv("CFA_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("CFA_DATABASE_PATH", raising=False)
    monkeypatch.setenv("CFA_PUBLIC_ORIGIN", ORIGIN)
    monkeypatch.setenv("CFA_COOKIE_SECURE", "false")
    monkeypatch.setenv("CFA_ALLOWED_ORIGINS", "")
    monkeypatch.setenv("AI_ENABLED", "false")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    return auth.bootstrap_admin(EMAIL, PASSWORD, "Administration")


def sign_in(browser, email=EMAIL, password=PASSWORD):
    response = browser.post("/api/account/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    browser.headers["X-CSRF-Token"] = response.json()["csrf_token"]
    return response


@pytest.fixture
def admin(database):
    with TestClient(app, headers={"Origin": ORIGIN}) as browser:
        sign_in(browser)
        yield browser


def invitation(admin, email="engineer@example.test", role="member"):
    response = admin.post("/api/admin/users", json={"email": email, "display_name": "Équipe R&D", "role": role})
    assert response.status_code == 201, response.text
    value = response.json()
    token = parse_qs(urlsplit(value["activation_url"]).query)["token"][0]
    return value, token


@pytest.fixture
def member(admin):
    value, token = invitation(admin)
    with TestClient(app, headers={"Origin": ORIGIN}) as browser:
        response = browser.post("/api/account/activate", json={"token": token, "password": PASSWORD})
        assert response.status_code == 200, response.text
        browser.headers["X-CSRF-Token"] = response.json()["csrf_token"]
        yield browser, value["user"]


def test_catalog_prices_sources_and_project_snapshots(admin, member, monkeypatch):
    from backend.equipment_catalog import book, refresh_catalog
    from backend.estimate import project_estimate
    from backend.report_tables import quote_pages, standalone
    from backend.schema import validate_scene

    engineer, _ = member
    monkeypatch.delenv("CFA_SUPPLIER_FEED_URL", raising=False)
    path = "/api/equipment"
    local = dict(manufacturer="Atelier", reference="ACC-1", label="Boîte de dérivation", symbol="ACCESSORY",
                 price_date="2026-01-15", unit_ht_xof=3500)
    assert engineer.post(path+"/catalog/products", json=local).status_code == 201
    assert engineer.post(path+"/catalog/products", json=local).status_code == 409
    src = {"name":"Fournisseur A", "url":"https://fournisseur-a.example/tarifs", "enabled": True}
    assert engineer.post(path+"/sources", json=src).status_code==403
    assert admin.post(path+"/sources",json={**src,"url":"http://fournisseur.example"}).status_code==422
    created = admin.post(path+"/sources",json=src)
    assert created.status_code==201
    first = created.json()["sources"][0]["id"]
    assert admin.post(path+"/sources",json=src).status_code==409
    second = {**src,"name":"Fournisseur B","url":"https://fournisseur-b.example/tarifs"}
    assert admin.post(path+"/sources",json=second).status_code==201
    prices = {"fournisseur-a.example":4100, "fournisseur-b.example":4200}
    def feed(request):
        supplier = request.url.host
        if supplier not in prices or prices[supplier] is None:
            return httpx.Response(503)
        offers = [dict(local, unit_ht_xof=prices[supplier],url="https://"+supplier+"/fiche")] if prices[supplier] else []
        return httpx.Response(200,json={"market":"BF","currency":"XOF","products":offers})
    def offered(data):
        return sorted(p["unit_ht_xof"] for p in data["products"] if p["reference"]=="ACC-1")
    with httpx.Client(transport=httpx.MockTransport(feed)) as client:
        assert offered(refresh_catalog(client))==[3500,4100,4200]
        prices["fournisseur-b.example"]=None
        prices["fournisseur-a.example"]=0
        actual=refresh_catalog(client)
        assert offered(actual)==[3500,4200]
        assert any(s.get("last_error") for s in actual["sources"])
    scene=demo()
    scene["estimate"]={**book()["defaults"],"items":{},"extras":[dict(id="a",label=local["label"],reference="Atelier · ACC-1",
        qty=3,unit_xof=3500,minutes=0,basis="manual",source="",source_id="manual",source_name="Catalogue atelier",price_date=local["price_date"])]}
    saved=validate_scene(scene)
    assert engineer.put(path+"/catalog/products",json={**local,"unit_ht_xof":3900}).status_code==200
    assert project_estimate(saved)["extras"][0]["material"]==10500
    with fitz.open(stream=standalone(saved,quote_pages),filetype="pdf") as pdf:
        assert "Boîte de dérivation" in "".join(page.get_text() for page in pdf)
    disabled=admin.put(path+"/sources/"+first,json={**src,"enabled":False})
    assert disabled.status_code==200 and not next(s for s in disabled.json()["sources"] if s["id"]==first)["enabled"]
    assert admin.delete(path+"/sources/"+first).status_code==200
    assert admin.delete(path+"/sources/"+first).status_code==404


def test_anonymous_has_no_access_and_cannot_bootstrap(database):
    with TestClient(app, headers={"Origin": ORIGIN}) as browser:
        assert browser.get("/health").status_code == 200
        assert browser.get("/api/account/me").json() == {"user": None, "csrf_token": None}
        for path in ("/api/runtime", "/api/bootstrap", "/api/projects", "/api/admin/users", "/api/ai/settings"):
            assert browser.get(path).status_code == 401
        assert browser.post("/api/engine/route", json={"scene": demo()}).status_code == 401
        assert browser.post("/api/account/bootstrap", json={"email": EMAIL, "password": PASSWORD}).status_code in (404, 405)
        assert browser.post("/api/account/login", json={"email": EMAIL, "password": "wrong"}).status_code == 401
        assert browser.post("/api/account/login", json={"email": "missing@example.test", "password": PASSWORD}).status_code == 401


def test_bootstrap_keeps_existing_account_and_skips_credential_checks(database, monkeypatch):
    with storage.connect() as db:
        before = dict(db.execute("SELECT * FROM users").fetchone())

    def unexpected_hash(_):
        pytest.fail("A skipped bootstrap must not hash a password")

    monkeypatch.setattr(auth, "hash_password", unexpected_hash)
    assert auth.bootstrap_admin("", "", "") is None
    assert auth.bootstrap_admin("someone@example.test", PASSWORD) is None
    with storage.connect() as db:
        assert [dict(row) for row in db.execute("SELECT * FROM users")] == [before]
        assert db.execute("SELECT COUNT(*) FROM audit_events WHERE event='admin.bootstrap'").fetchone()[0] == 1


def test_cookie_hashing_and_session_revocation(admin):
    result = admin.get("/api/account/me")
    assert result.json()["user"]["role"] == "admin"
    assert "password_hash" not in result.text
    assert result.headers["cache-control"] == "private, no-store"
    token = admin.cookies.get(auth.COOKIE_NAME)
    with storage.connect() as db:
        session = db.execute("SELECT * FROM sessions").fetchone()
        user = db.execute("SELECT * FROM users").fetchone()
        assert session["token_hash"] == auth.opaque_hash(token)
        assert token not in str(dict(session))
        assert user["password_hash"].startswith("scrypt$")
        assert PASSWORD not in user["password_hash"]
    assert admin.post("/api/account/logout").status_code == 200
    assert admin.get("/api/account/me").json()["user"] is None
    admin.cookies.set(auth.COOKIE_NAME, token)
    assert admin.get("/api/projects").status_code == 401


def test_secure_cookie_flag_and_session_expiry(database, monkeypatch):
    monkeypatch.setenv("CFA_COOKIE_SECURE", "true")
    monkeypatch.setenv("CFA_PUBLIC_ORIGIN", "https://testserver")
    with TestClient(app, base_url="https://testserver", headers={"Origin": "https://testserver"}) as browser:
        response = sign_in(browser)
        cookies = response.headers.get_list("set-cookie")
        assert any("HttpOnly" in value and "Secure" in value and "SameSite=lax" in value for value in cookies)
        assert all("Domain=" not in value for value in cookies)
        assert browser.get("/api/projects").status_code == 200
        with storage.connect() as db:
            db.execute("UPDATE sessions SET expires_at=0")
        assert browser.get("/api/projects").status_code == 401


def test_mutations_require_matching_csrf_and_origin(admin):
    body = {"display_name": "Updated name"}
    assert admin.patch("/api/account/me", json=body, headers={"X-CSRF-Token": ""}).status_code == 403
    assert admin.patch("/api/account/me", json=body, headers={"Origin": "https://evil.example"}).status_code == 403
    assert admin.patch("/api/account/me", json=body, headers={"Origin": ""}).status_code == 403
    assert admin.patch("/api/account/me", json=body).json()["user"]["display_name"] == "Updated name"
    with TestClient(app) as browser:
        assert browser.post("/api/account/login", json={"email": EMAIL, "password": PASSWORD}).status_code == 403


def test_invitation_is_one_time_and_stored_hashed(admin):
    value, token = invitation(admin)
    assert value["user"]["status"] == "invited"
    assert value["activation_url"].startswith(ORIGIN + "/activate?token=")
    assert isinstance(value["expires_at"], int)
    with storage.connect() as db:
        row = db.execute("SELECT * FROM invitations").fetchone()
        assert row["token_hash"] == auth.opaque_hash(token)
        assert token not in str(dict(row))
    with TestClient(app, headers={"Origin": ORIGIN}) as browser:
        response = browser.post("/api/account/activate", json={"token": token, "password": PASSWORD})
        assert response.status_code == 200
        assert response.json()["user"]["status"] == "active"
        assert browser.post("/api/account/activate", json={"token": token, "password": PASSWORD}).status_code == 422
    assert admin.post(f'/api/admin/users/{value["user"]["id"]}/invitation').status_code == 409


def test_reissued_invitation_invalidates_previous_and_disabled_pending_account(admin):
    value, old_token = invitation(admin)
    user_id = value["user"]["id"]
    response = admin.post(f"/api/admin/users/{user_id}/invitation")
    token = parse_qs(urlsplit(response.json()["activation_url"]).query)["token"][0]
    with TestClient(app, headers={"Origin": ORIGIN}) as browser:
        assert browser.post("/api/account/activate", json={"token": old_token, "password": PASSWORD}).status_code == 422
        assert admin.patch(f"/api/admin/users/{user_id}", json={"active": False}).status_code == 200
        assert browser.post("/api/account/activate", json={"token": token, "password": PASSWORD}).status_code == 422


def test_members_cannot_admin_and_disabling_revokes_existing_session(admin, member):
    browser, user = member
    assert browser.get("/api/admin/users").status_code == 403
    assert browser.get("/api/admin/providers").status_code == 403
    assert browser.patch(f'/api/admin/users/{user["id"]}', json={"role": "admin"}).status_code == 403
    assert browser.post("/api/admin/users", json={"email": "attacker@example.test", "display_name": "Test", "role": "admin"}).status_code == 403
    assert admin.patch(f'/api/admin/users/{user["id"]}', json={"active": False}).status_code == 200
    assert browser.get("/api/projects").status_code == 401
    assert browser.post("/api/account/login", json={"email": user["email"], "password": PASSWORD}).status_code == 401


def test_admin_cannot_remove_own_access_and_role_changes_revoke_sessions(admin, member):
    own_id = admin.get("/api/account/me").json()["user"]["id"]
    assert admin.patch(f"/api/admin/users/{own_id}", json={"role": "member"}).status_code == 409
    assert admin.patch(f"/api/admin/users/{own_id}", json={"active": False}).status_code == 409
    browser, user = member
    assert admin.patch(f'/api/admin/users/{user["id"]}', json={"role": "admin"}).status_code == 200
    assert browser.get("/api/projects").status_code == 401
    sign_in(browser, user["email"])
    assert browser.get("/api/admin/users").status_code == 200


def test_password_change_revokes_all_previous_sessions(admin):
    with TestClient(app, headers={"Origin": ORIGIN}) as old_browser:
        sign_in(old_browser)
        old_token = admin.cookies.get(auth.COOKIE_NAME)
        response = admin.post("/api/account/password", json={"current_password": PASSWORD, "new_password": "New-test-password-2026"})
        assert response.status_code == 200
        assert admin.cookies.get(auth.COOKIE_NAME) != old_token
        assert old_browser.get("/api/projects").status_code == 401
        assert admin.get("/api/projects").status_code == 200
        admin.headers["X-CSRF-Token"] = response.json()["csrf_token"]
        assert admin.patch("/api/account/me", json={"display_name": "Still connected"}).status_code == 200
        assert old_browser.post("/api/account/login", json={"email": EMAIL, "password": PASSWORD}).status_code == 401
        sign_in(old_browser, password="New-test-password-2026")


def test_projects_are_isolated_and_save_uses_revision_compare_and_swap(admin, member):
    browser, _ = member
    scene = demo()
    project_id = scene["project_id"]
    response = admin.post("/api/projects", json={"scene": scene, "expected_revision": 0})
    assert response.status_code == 200
    assert response.json()["revision"] == 1
    assert browser.get("/api/projects").json()["projects"] == []
    assert browser.get("/api/projects", params={"id": project_id}).status_code == 404
    assert admin.post("/api/projects", json={"scene": scene, "expected_revision": 0}).status_code == 409
    scene["name"] = "Version 2"
    assert admin.post("/api/projects", json={"scene": scene, "expected_revision": 1}).json()["revision"] == 2
    assert admin.get("/api/projects", params={"id": project_id}).json()["scene"]["name"] == "Version 2"
    # The same externally supplied scene ID is scoped to its owner, never a cross-tenant overwrite.
    scene["name"] = "Member copy"
    assert browser.post("/api/projects", json={"scene": scene, "expected_revision": 0}).status_code == 200
    assert admin.get("/api/projects", params={"id": project_id}).json()["scene"]["name"] == "Version 2"


def test_source_uploads_cannot_be_reused_across_accounts(admin, member):
    browser, _ = member
    document = fitz.open()
    page = document.new_page(width=200, height=200)
    page.draw_rect(fitz.Rect(10, 10, 100, 100))
    imported = admin.post("/api/engine/import", files={"file": ("private-plan.pdf", document.tobytes())})
    assert imported.status_code == 200
    level = imported.json()["level"]
    scene = demo()
    scene["levels"] = [level]
    assert admin.post("/api/projects", json={"scene": scene, "expected_revision": 0}).status_code == 200
    assert browser.post("/api/projects", json={"scene": scene, "expected_revision": 0}).status_code == 403
    for operation in ("route", "export", "generate"):
        assert browser.post("/api/engine/" + operation, json={"scene": scene, "lots": ["SSI"]}).status_code == 403
    with storage.connect() as db:
        source = db.execute("SELECT * FROM uploads").fetchone()
        assert (storage.data_dir() / "uploads" / source["user_id"] / (source["source_id"] + ".pdf")).exists()


def test_provider_admin_policy_rejects_secret_fields_and_invalid_models(admin, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "server-only-test-secret")
    response = admin.get("/api/admin/providers")
    assert response.status_code == 200
    assert "server-only-test-secret" not in response.text
    openai = next(p for p in response.json()["providers"] if p["id"] == "openai")
    assert openai["configured"] and not openai["enabled"]
    response = admin.patch("/api/admin/providers/openrouter", json={"models": ["anthropic/example-model"], "default_model": "anthropic/example-model", "enabled": True})
    assert response.status_code == 200
    assert response.json()["provider"]["revision"] == 1
    assert admin.patch("/api/admin/providers/openrouter", json={"models": ["some-other-model"]}).status_code == 422
    assert admin.patch("/api/admin/providers/openrouter", json={"models": ["bad\nmodel"]}).status_code == 422
    assert admin.patch("/api/admin/providers/openai", json={"api_key": "must-not-store"}).status_code == 422
    assert admin.get("/api/admin/overview").json()["providers_configured"] == 1


def test_ai_preferences_and_rate_limits_are_user_scoped(admin, member):
    _, user = member
    administrator = admin.get("/api/account/me").json()["user"]
    assert not storage.get_ai_preferences(administrator["id"])["enabled"]
    updated = storage.update_ai_preferences(administrator["id"], {"enabled": True})
    assert updated["enabled"] and updated["revision"] == 1
    assert not storage.get_ai_preferences(user["id"])["enabled"]
    assert [storage.claim_ai_request(administrator["id"]) for _ in range(5)] == [True, True, True, True, False]
    assert storage.claim_ai_request(user["id"])


def test_spa_serving_keeps_api_and_missing_assets_out_of_html(database, monkeypatch, tmp_path):
    frontend = tmp_path / "dist"
    frontend.mkdir()
    (frontend / "index.html").write_text("<!doctype html><title>Novelexia</title>")
    monkeypatch.setenv("CFA_FRONTEND_DIST", str(frontend))
    with TestClient(app) as browser:
        assert browser.get("/dashboard").status_code == 200
        assert browser.get("/admin").headers["content-type"].startswith("text/html")
        assert browser.get("/api/not-found").status_code == 404
        assert browser.get("/api/not-found").headers["content-type"] == "application/json"
        assert browser.get("/missing.js").status_code == 404
        assert browser.get("/.env").status_code == 404
        assert browser.get("/%2e%2e/backend/auth.py").status_code == 404
