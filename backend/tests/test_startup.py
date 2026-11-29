from concurrent.futures import ThreadPoolExecutor
import os
import sys
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import auth, config, server, storage
from backend.app import app


def test_cli_and_asgi_load_dotenv_before_using_configuration(tmp_path, monkeypatch, capsys):
    backend = tmp_path / "install" / "backend"
    backend.mkdir(parents=True)
    monkeypatch.setattr(config, "BACKEND_DIR", backend)
    work = tmp_path / "unrelated"
    work.mkdir()
    monkeypatch.chdir(work)
    (work / ".env").write_text("CFA_ADMIN_EMAIL=decoy@example.test\n")
    (backend.parent / ".env").write_text(
        f"CFA_DATA_DIR={tmp_path / 'data'}\nCFA_ADMIN_EMAIL=first@example.test\n"
        "CFA_ADMIN_PASSWORD='an example password for tests'\nPORT=8170\nAI_ENABLED=false\n")
    (backend / ".env").write_text("PORT=8171\nAI_ENABLED=true\nCFA_ADMIN_NAME=File\nOPENAI_API_KEY=test-placeholder\n")
    with patch.dict(os.environ, {"CFA_ADMIN_NAME": "Host", "OPENAI_API_KEY": ""}, clear=True):
        monkeypatch.setattr(sys, "argv", ["server", "--bootstrap-admin"])
        server.main()
        with storage.connect() as db:
            row = db.execute("SELECT display_name,email FROM users").fetchone()
            assert tuple(row) == ("Host", "first@example.test")
        assert storage.database_path().parent == tmp_path / "data"
        assert os.environ["OPENAI_API_KEY"] == ""
        assert storage.get_provider_policy("openai")["enabled"]
        (backend.parent / ".env").write_text(f"CFA_DATA_DIR={tmp_path / 'data'}\n")
        del os.environ["CFA_ADMIN_EMAIL"], os.environ["CFA_ADMIN_PASSWORD"]
        server.main()
        assert "Bootstrap skipped" in capsys.readouterr().out

        monkeypatch.setattr(sys, "argv", ["server"])
        launches = []
        monkeypatch.setattr(server.uvicorn, "run", lambda app, **kwargs: launches.append(kwargs))
        server.main()
        assert launches[0]["port"] == 8171

    with patch.dict(os.environ, {}, clear=True):
        (backend / ".env").write_text(f"CFA_DATA_DIR={tmp_path / 'asgi'}\nAI_ENABLED=true\n")
        with TestClient(app) as client:
            assert client.get("/health").status_code == 200
            assert (tmp_path / "asgi" / "studio.sqlite3").exists()
            assert storage.get_provider_policy("openai")["enabled"]


def test_simultaneous_first_bootstraps_create_one_admin(tmp_path, monkeypatch):
    monkeypatch.setenv("CFA_DATABASE_PATH", str(tmp_path / "accounts.sqlite3"))
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda email: auth.bootstrap_admin(email, "Test-only-first-password"),
                                ["one@example.test", "two@example.test"]))
    assert sum(result is None for result in results) == 1
    with storage.connect() as db:
        assert db.execute("SELECT count(*) FROM users WHERE role='admin'").fetchone()[0] == 1
