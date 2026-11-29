"""Password authentication, revocable cookie sessions and mutation protection."""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import time
from urllib.parse import urlsplit

from fastapi import HTTPException, Request
from starlette.responses import Response

from . import storage

COOKIE_NAME = "novelexia_session"
SESSION_SECONDS = 8 * 60 * 60
EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def normalize_email(value: str) -> str:
    email = value.strip().lower()
    if len(email) > 254 or not EMAIL.fullmatch(email) or any(ord(c) < 32 for c in email):
        raise ValueError("Adresse e-mail invalide.")
    return email


def validate_password(password: str) -> None:
    if not isinstance(password, str) or not 12 <= len(password) <= 256:
        raise ValueError("Le mot de passe doit contenir entre 12 et 256 caractères.")


def hash_password(password: str) -> str:
    validate_password(password)
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=32768, r=8, p=1, maxmem=64 * 1024 * 1024, dklen=32)
    return "scrypt$32768$8$1$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(digest).decode()


def verify_password(password: str, encoded: str | None) -> bool:
    if not isinstance(password, str) or len(password) > 256 or not encoded:
        return False
    try:
        algorithm, n, r, p, salt, expected = encoded.split("$")
        if algorithm != "scrypt" or (n, r, p) != ("32768", "8", "1"):
            return False
        actual = hashlib.scrypt(password.encode("utf-8"), salt=base64.b64decode(salt, validate=True), n=int(n), r=int(r), p=int(p), maxmem=64 * 1024 * 1024, dklen=32)
        return hmac.compare_digest(actual, base64.b64decode(expected, validate=True))
    except (ValueError, TypeError):
        return False


# Unknown accounts receive equivalent password work without storing a real account credential.
_DUMMY_HASH = "scrypt$32768$8$1$" + base64.b64encode(bytes(16)).decode() + "$" + base64.b64encode(bytes(32)).decode()


def opaque_hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def public_origin() -> str:
    value = os.environ.get("CFA_PUBLIC_ORIGIN", "https://cfa-studio.novelexia.com").rstrip("/")
    url = urlsplit(value)
    if url.scheme not in ("http", "https") or not url.netloc or url.username or url.password or url.path or url.query or url.fragment:
        raise RuntimeError("CFA_PUBLIC_ORIGIN must be an origin without path, credentials or query.")
    return value


def allowed_origins() -> set[str]:
    origins = {public_origin()}
    for value in os.environ.get("CFA_ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000").split(","):
        if value.strip():
            origins.add(value.strip().rstrip("/"))
    return origins


def require_origin(request: Request) -> None:
    origin = request.headers.get("origin", "").rstrip("/")
    if not origin or origin not in allowed_origins():
        raise HTTPException(403, "Origine non autorisée.")


def session_for(request: Request) -> tuple[dict, dict] | None:
    token = request.cookies.get(COOKIE_NAME, "")
    if len(token) < 32 or len(token) > 128:
        return None
    with storage.connect() as db:
        row = db.execute("""SELECT s.token_hash,s.csrf_token,s.expires_at,u.* FROM sessions s
          JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1 AND u.password_hash IS NOT NULL""",
                         (opaque_hash(token), int(time.time()))).fetchone()
    if row is None:
        return None
    value = dict(row)
    session = {key: value.pop(key) for key in ("token_hash", "csrf_token", "expires_at")}
    return value, session


def require_user(request: Request) -> dict:
    result = session_for(request)
    if result is None:
        raise HTTPException(401, "Connexion requise.")
    user, session = result
    request.state.user = user
    request.state.session = session
    return user


def require_admin(request: Request) -> dict:
    user = require_user(request)
    if user["role"] != "admin":
        raise HTTPException(403, "Accès réservé à l’administration.")
    return user


def require_mutation(request: Request, admin: bool = False) -> dict:
    user = require_admin(request) if admin else require_user(request)
    require_origin(request)
    actual = request.headers.get("x-csrf-token", "")
    expected = request.state.session["csrf_token"]
    if not hmac.compare_digest(actual.encode(), expected.encode()):
        raise HTTPException(403, "Jeton de session invalide. Rechargez la page.")
    return user


def cookie_secure() -> bool:
    return os.environ.get("CFA_COOKIE_SECURE", "true").lower() not in ("0", "false", "no")


def start_session(response: Response, user_id: str) -> str:
    token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    current = int(time.time())
    with storage.connect() as db:
        db.execute("DELETE FROM sessions WHERE expires_at<?", (current,))
        db.execute("INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
                   (opaque_hash(token), user_id, csrf, current + SESSION_SECONDS, current))
    response.set_cookie(COOKIE_NAME, token, max_age=SESSION_SECONDS, httponly=True,
                        secure=cookie_secure(), samesite="lax", path="/")
    return csrf


def end_session(request: Request, response: Response) -> None:
    token = request.cookies.get(COOKIE_NAME, "")
    with storage.connect() as db:
        db.execute("DELETE FROM sessions WHERE token_hash=?", (opaque_hash(token),))
    response.delete_cookie(COOKIE_NAME, path="/", secure=cookie_secure(), httponly=True, samesite="lax")


def bootstrap_admin(email: str, password: str, display_name: str = "Administration Novelexia") -> dict | None:
    """Create the first usable administrator, or return None on subsequent runs."""
    with storage.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM users WHERE role='admin' AND active=1 AND password_hash IS NOT NULL").fetchone():
            return None
        if not email or not password:
            raise ValueError("Renseignez CFA_ADMIN_EMAIL et CFA_ADMIN_PASSWORD pour créer le premier administrateur.")
        email = normalize_email(email)
        name = display_name.strip()
        if not name or len(name) > 100:
            raise ValueError("Nom invalide.")
        if db.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
            raise ValueError("Cette adresse existe déjà ; aucune réinitialisation implicite n’est autorisée.")
        encoded = hash_password(password)
        identifier = secrets.token_hex(16)
        now = storage.now_iso()
        db.execute("INSERT INTO users(id,email,display_name,role,password_hash,active,created_at,updated_at) VALUES(?,?,?,'admin',?,1,?,?)",
                   (identifier, email, name, encoded, now, now))
        storage.audit(db, identifier, "admin.bootstrap", identifier)
        row = db.execute("SELECT * FROM users WHERE id=?", (identifier,)).fetchone()
    return storage.user_public(row)
