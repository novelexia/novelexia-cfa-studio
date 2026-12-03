"""Durable account, project and AI policy storage for Novelexia CFA Studio."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import time
from typing import Any, Iterator

_SCHEMA_LOCK = threading.Lock()
_INITIALIZED: set[str] = set()
PROVIDERS = {
    "openai": {"label": "OpenAI", "models": ["gpt-6.2-sol", "gpt-6.2-astra"], "default_model": "gpt-6.2-sol"},
    "openrouter": {"label": "OpenRouter", "models": ["openai/gpt-5.2"], "default_model": "openai/gpt-5.2"},
}
MODEL_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,159}$")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def data_dir() -> Path:
    return Path(os.environ.get("CFA_DATA_DIR") or Path(__file__).resolve().parent / ".data").resolve()


def upload_directory(user_id: str) -> Path:
    # The server generates account IDs; request JSON can never choose a storage path.
    return data_dir() / "uploads" / user_id


def database_path() -> Path:
    return Path(os.environ.get("CFA_DATABASE_PATH") or data_dir() / "studio.sqlite3").resolve()


def _open() -> sqlite3.Connection:
    path = database_path()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA busy_timeout=10000")
    path.chmod(0o600)
    return db


def init_db() -> None:
    key = str(database_path())
    if key in _INITIALIZED and database_path().exists():
        return
    with _SCHEMA_LOCK:
        if key in _INITIALIZED and database_path().exists():
            return
        db = _open()
        try:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
                display_name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','member')),
                password_hash TEXT, active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                csrf_token TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
            CREATE TABLE IF NOT EXISTS invitations (
                token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS projects (
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                project_id TEXT NOT NULL, name TEXT NOT NULL, scene TEXT NOT NULL,
                revision INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL,
                PRIMARY KEY(user_id, project_id)
            );
            CREATE TABLE IF NOT EXISTS studies (
                user_id TEXT NOT NULL, project_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL,
                project_revision INTEGER NOT NULL, revision INTEGER NOT NULL, updated TEXT NOT NULL, body TEXT NOT NULL,
                PRIMARY KEY(user_id,project_id,id), FOREIGN KEY(user_id,project_id) REFERENCES projects(user_id,project_id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS study_issues (
                user_id TEXT NOT NULL, project_id TEXT NOT NULL, study_id TEXT NOT NULL, number INTEGER NOT NULL,
                draft_revision INTEGER NOT NULL, date TEXT NOT NULL, author TEXT NOT NULL, project_revision INTEGER NOT NULL,
                body TEXT NOT NULL, pdf BLOB NOT NULL, PRIMARY KEY(user_id,project_id,study_id,number),
                UNIQUE(user_id,project_id,study_id,draft_revision),
                FOREIGN KEY(user_id,project_id,study_id) REFERENCES studies(user_id,project_id,id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS uploads (
                source_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                extension TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS ai_preferences (
                user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                enabled INTEGER NOT NULL DEFAULT 0, provider TEXT NOT NULL DEFAULT 'openai',
                model TEXT NOT NULL DEFAULT 'gpt-6.2-sol', revision INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS provider_policies (
                id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0,
                default_model TEXT NOT NULL, models_json TEXT NOT NULL,
                revision INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS request_limits (
                rate_key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS supplier_sources (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 1,
                offers TEXT NOT NULL DEFAULT '[]', updated_at TEXT, last_error TEXT
            );
            CREATE TABLE IF NOT EXISTS manual_products (
                symbol TEXT NOT NULL, manufacturer TEXT NOT NULL, reference TEXT NOT NULL, product TEXT NOT NULL,
                PRIMARY KEY(symbol,manufacturer,reference)
            );
            CREATE TABLE IF NOT EXISTS audit_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT, event TEXT NOT NULL,
                target_id TEXT, created_at TEXT NOT NULL
            );
            """)
            enabled = int(os.environ.get("AI_ENABLED", "false").lower() in ("1", "true", "yes"))
            for provider, defaults in PROVIDERS.items():
                model = os.environ.get("OPENAI_MODEL" if provider == "openai" else "OPENROUTER_MODEL", defaults["default_model"])
                if not MODEL_ID.fullmatch(model):
                    model = defaults["default_model"]
                models = list(dict.fromkeys([model, *defaults["models"]]))
                db.execute("INSERT OR IGNORE INTO provider_policies(id,enabled,default_model,models_json,revision,updated_at) VALUES(?,?,?,?,0,?)",
                           (provider, enabled, model, json.dumps(models), now_iso()))
            db.commit()
            _INITIALIZED.add(key)
        finally:
            db.close()


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    init_db()
    db = _open()
    try:
        with db:
            yield db
    finally:
        db.close()


def user_public(row: dict[str, Any] | sqlite3.Row) -> dict[str, Any]:
    value = dict(row)
    active = bool(value["active"])
    return {"id": value["id"], "email": value["email"], "display_name": value["display_name"],
            "role": value["role"], "active": active,
            "status": "disabled" if not active else "active" if value.get("password_hash") else "invited",
            "created_at": value["created_at"]}


def audit(db: sqlite3.Connection, actor: str | None, event: str, target: str | None = None) -> None:
    db.execute("INSERT INTO audit_events(actor_id,event,target_id,created_at) VALUES(?,?,?,?)", (actor, event, target, now_iso()))


def claim_limit(key: str, limit: int, seconds: int) -> bool:
    current = int(time.time())
    window = current - current % seconds
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("""INSERT INTO request_limits(rate_key,window_start,count) VALUES(?,?,1)
          ON CONFLICT(rate_key) DO UPDATE SET
          count=CASE WHEN request_limits.window_start=excluded.window_start THEN request_limits.count+1 ELSE 1 END,
          window_start=excluded.window_start RETURNING count""", (key, window)).fetchone()
        # Expiration is a small bounded maintenance pass, not a source of permanent unbounded rows.
        if current % 31 == 0:
            db.execute("DELETE FROM sessions WHERE expires_at < ?", (current,))
            db.execute("DELETE FROM invitations WHERE expires_at < ?", (current,))
            db.execute("DELETE FROM request_limits WHERE window_start < ?", (current - 86400,))
        return bool(row and row["count"] <= limit)


def claim_ai_request(user_id: str, limit: int = 4) -> bool:
    return claim_limit("ai:" + user_id, limit, 60)


def get_provider_policy(provider: str) -> dict[str, Any]:
    if provider not in PROVIDERS:
        raise ValueError("Fournisseur inconnu.")
    with connect() as db:
        row = db.execute("SELECT * FROM provider_policies WHERE id=?", (provider,)).fetchone()
    assert row is not None
    return {"id": row["id"], "label": PROVIDERS[provider]["label"], "enabled": bool(row["enabled"]),
            "default_model": row["default_model"], "models": json.loads(row["models_json"]), "revision": row["revision"]}


def get_provider_policies() -> list[dict[str, Any]]:
    return [get_provider_policy(provider) for provider in PROVIDERS]


def update_provider_policy(provider: str, patch: dict[str, Any]) -> dict[str, Any]:
    if provider not in PROVIDERS or not patch or set(patch) - {"enabled", "default_model", "models"}:
        raise ValueError("Réglage de fournisseur invalide.")
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM provider_policies WHERE id=?", (provider,)).fetchone()
        assert row is not None
        enabled = patch.get("enabled", bool(row["enabled"]))
        models = patch.get("models", json.loads(row["models_json"]))
        model = patch.get("default_model", row["default_model"])
        if not isinstance(enabled, bool) or not isinstance(models, list) or not 1 <= len(models) <= 30:
            raise ValueError("Liste de modèles ou activation invalide.")
        if any(not isinstance(m, str) or not MODEL_ID.fullmatch(m) for m in models) or len(set(models)) != len(models):
            raise ValueError("Identifiant de modèle invalide ou dupliqué.")
        if model not in models:
            raise ValueError("Le modèle par défaut doit appartenir à la liste autorisée.")
        db.execute("UPDATE provider_policies SET enabled=?,default_model=?,models_json=?,revision=revision+1,updated_at=? WHERE id=?",
                   (int(enabled), model, json.dumps(models), now_iso(), provider))
    return get_provider_policy(provider)


def get_ai_preferences(user_id: str) -> dict[str, Any]:
    policy = get_provider_policy("openai")
    with connect() as db:
        db.execute("INSERT OR IGNORE INTO ai_preferences(user_id,enabled,provider,model,revision) VALUES(?,0,'openai',?,0)", (user_id, policy["default_model"]))
        row = db.execute("SELECT * FROM ai_preferences WHERE user_id=?", (user_id,)).fetchone()
    assert row is not None
    return {"enabled": bool(row["enabled"]), "provider": row["provider"], "model": row["model"], "revision": row["revision"]}


def update_ai_preferences(user_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    if not patch or set(patch) - {"enabled", "provider", "model"}:
        raise ValueError("Réglage IA invalide.")
    get_ai_preferences(user_id)
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        prior = db.execute("SELECT * FROM ai_preferences WHERE user_id=?", (user_id,)).fetchone()
        assert prior is not None
        provider = patch.get("provider", prior["provider"])
        if provider not in PROVIDERS:
            raise ValueError("Fournisseur inconnu.")
        policy = db.execute("SELECT * FROM provider_policies WHERE id=?", (provider,)).fetchone()
        assert policy is not None
        enabled = patch.get("enabled", bool(prior["enabled"]))
        model = patch.get("model", policy["default_model"] if provider != prior["provider"] else prior["model"])
        if not isinstance(enabled, bool) or model not in json.loads(policy["models_json"]):
            raise ValueError("Activation ou modèle IA invalide.")
        db.execute("UPDATE ai_preferences SET enabled=?,provider=?,model=?,revision=revision+1 WHERE user_id=?",
                   (int(enabled), provider, model, user_id))
    return get_ai_preferences(user_id)


def sources_owned(scene: dict[str, Any], user_id: str) -> bool:
    sources = [level.get("source") for level in scene.get("levels", []) if level.get("source")]
    if not sources:
        return True
    with connect() as db:
        for source in sources:
            row = db.execute("SELECT user_id,extension FROM uploads WHERE source_id=?", (source.get("id"),)).fetchone()
            if row is None or row["user_id"] != user_id or row["extension"] != source.get("ext"):
                return False
    return True
