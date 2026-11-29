"""Authenticated account, administration and owned-project HTTP endpoints."""
from __future__ import annotations

import json
import os
import secrets
import sqlite3
import time
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from . import auth, storage
from .schema import Scene

router = APIRouter()


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class LoginInput(Input):
    email: str = Field(max_length=254)
    password: str = Field(min_length=1, max_length=256)


class ProfileInput(Input):
    display_name: str = Field(min_length=1, max_length=100)


class PasswordInput(Input):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=12, max_length=256)


class ActivateInput(Input):
    token: str = Field(min_length=32, max_length=128)
    password: str = Field(min_length=12, max_length=256)


class UserInput(Input):
    email: str = Field(max_length=254)
    display_name: str = Field(min_length=1, max_length=100)
    role: Literal["admin", "member"] = "member"


class UserPatch(Input):
    role: Literal["admin", "member"] | None = None
    active: bool | None = None


class ProviderPatch(Input):
    enabled: bool | None = None
    default_model: str | None = Field(default=None, min_length=1, max_length=160)
    models: list[str] | None = Field(default=None, min_length=1, max_length=30)


class ProjectInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    scene: Scene
    expected_revision: int = Field(ge=0, strict=True)


def account_response(user: dict | sqlite3.Row | None, csrf: str | None = None):
    return {"user": storage.user_public(user) if user else None, "csrf_token": csrf}


def user_by_id(user_id: str) -> dict:
    with storage.connect() as db:
        row = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Compte introuvable.")
    return dict(row)


def display_name(value: str) -> str:
    result = value.strip()
    if not result or len(result) > 100 or any(ord(c) < 32 or ord(c) == 127 for c in result):
        raise HTTPException(422, "Nom invalide.")
    return result


def create_invitation(db: sqlite3.Connection, user_id: str) -> tuple[str, int]:
    token = secrets.token_urlsafe(32)
    expires = int(time.time()) + 48 * 60 * 60
    db.execute("DELETE FROM invitations WHERE user_id=?", (user_id,))
    db.execute("INSERT INTO invitations(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)",
               (auth.opaque_hash(token), user_id, expires, int(time.time())))
    return auth.public_origin() + "/activate?token=" + token, expires


@router.get("/api/account/me")
def current_account(request: Request):
    session = auth.session_for(request)
    if session is None:
        return account_response(None)
    return account_response(session[0], session[1]["csrf_token"])


@router.post("/api/account/login")
def login(body: LoginInput, request: Request, response: Response):
    auth.require_origin(request)
    address = request.client.host if request.client else "unknown"
    email_key = auth.opaque_hash(body.email.strip().lower())
    ip_allowed = storage.claim_limit("login-ip:" + auth.opaque_hash(address), 40, 15 * 60)
    email_allowed = storage.claim_limit("login-email:" + email_key, 10, 15 * 60)
    if not ip_allowed or not email_allowed:
        raise HTTPException(429, "Trop de tentatives de connexion. Réessayez dans quinze minutes.")
    try:
        email = auth.normalize_email(body.email)
    except ValueError:
        email = ""
    with storage.connect() as db:
        row = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    valid = auth.verify_password(body.password, row["password_hash"] if row and row["password_hash"] else auth._DUMMY_HASH)
    if not row or not valid or not row["active"]:
        raise HTTPException(401, "Identifiants invalides ou compte indisponible.")
    # A new login rotates any session currently presented in this browser.
    auth.end_session(request, response)
    csrf = auth.start_session(response, row["id"])
    with storage.connect() as db:
        storage.audit(db, row["id"], "account.login", row["id"])
    return account_response(row, csrf)


@router.post("/api/account/logout")
def logout(request: Request, response: Response):
    user = auth.require_mutation(request)
    auth.end_session(request, response)
    with storage.connect() as db:
        storage.audit(db, user["id"], "account.logout", user["id"])
    return {"ok": True}


@router.patch("/api/account/me")
def update_profile(body: ProfileInput, request: Request):
    user = auth.require_mutation(request)
    with storage.connect() as db:
        db.execute("UPDATE users SET display_name=?,updated_at=? WHERE id=?", (display_name(body.display_name), storage.now_iso(), user["id"]))
        storage.audit(db, user["id"], "account.profile", user["id"])
    return account_response(user_by_id(user["id"]), request.state.session["csrf_token"])


@router.post("/api/account/password")
def update_password(body: PasswordInput, request: Request, response: Response):
    user = auth.require_mutation(request)
    if not storage.claim_limit("password:" + user["id"], 8, 15 * 60):
        raise HTTPException(429, "Trop de tentatives. Réessayez dans quinze minutes.")
    if not auth.verify_password(body.current_password, user["password_hash"]):
        raise HTTPException(422, "Le mot de passe actuel est incorrect.")
    encoded = auth.hash_password(body.new_password)
    with storage.connect() as db:
        db.execute("UPDATE users SET password_hash=?,updated_at=? WHERE id=?", (encoded, storage.now_iso(), user["id"]))
        db.execute("DELETE FROM sessions WHERE user_id=?", (user["id"],))
        storage.audit(db, user["id"], "account.password", user["id"])
    csrf = auth.start_session(response, user["id"])
    return account_response(user_by_id(user["id"]), csrf)


@router.post("/api/account/activate")
def activate(body: ActivateInput, request: Request, response: Response):
    auth.require_origin(request)
    address = request.client.host if request.client else "unknown"
    if not storage.claim_limit("activate:" + auth.opaque_hash(address), 20, 15 * 60):
        raise HTTPException(429, "Trop de tentatives. Réessayez plus tard.")
    # Check validity before expensive hashing, then claim the same token transactionally.
    token_hash = auth.opaque_hash(body.token)
    with storage.connect() as db:
        invitation = db.execute("""SELECT i.user_id FROM invitations i JOIN users u ON u.id=i.user_id
          WHERE i.token_hash=? AND i.expires_at>? AND u.active=1 AND u.password_hash IS NULL""", (token_hash, int(time.time()))).fetchone()
    if invitation is None:
        raise HTTPException(422, "Invitation invalide, expirée ou déjà utilisée.")
    encoded = auth.hash_password(body.password)
    with storage.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        invitation = db.execute("""SELECT i.user_id FROM invitations i JOIN users u ON u.id=i.user_id
          WHERE i.token_hash=? AND i.expires_at>? AND u.active=1 AND u.password_hash IS NULL""", (token_hash, int(time.time()))).fetchone()
        if invitation is None:
            raise HTTPException(422, "Invitation invalide, expirée ou déjà utilisée.")
        user_id = invitation["user_id"]
        db.execute("UPDATE users SET password_hash=?,updated_at=? WHERE id=?", (encoded, storage.now_iso(), user_id))
        db.execute("DELETE FROM invitations WHERE user_id=?", (user_id,))
        storage.audit(db, user_id, "account.activate", user_id)
    auth.end_session(request, response)
    return account_response(user_by_id(user_id), auth.start_session(response, user_id))


@router.get("/api/admin/users")
def admin_users(request: Request):
    auth.require_admin(request)
    with storage.connect() as db:
        rows = db.execute("SELECT * FROM users ORDER BY created_at DESC LIMIT 500").fetchall()
        total = db.execute("SELECT COUNT(*) AS n FROM users").fetchone()["n"]
    return {"users": [storage.user_public(row) for row in rows], "total": total}


@router.post("/api/admin/users", status_code=201)
def admin_create_user(body: UserInput, request: Request):
    administrator = auth.require_mutation(request, admin=True)
    if not storage.claim_limit("provision:" + administrator["id"], 20, 60):
        raise HTTPException(429, "Trop de créations de comptes. Réessayez dans une minute.")
    try:
        email = auth.normalize_email(body.email)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    name = display_name(body.display_name)
    identifier = secrets.token_hex(16)
    now = storage.now_iso()
    try:
        with storage.connect() as db:
            db.execute("INSERT INTO users(id,email,display_name,role,password_hash,active,created_at,updated_at) VALUES(?,?,?,?,NULL,1,?,?)",
                       (identifier, email, name, body.role, now, now))
            link, expires = create_invitation(db, identifier)
            storage.audit(db, administrator["id"], "admin.invite", identifier)
    except sqlite3.IntegrityError as error:
        raise HTTPException(409, "Cette adresse est déjà utilisée.") from error
    return {"user": storage.user_public(user_by_id(identifier)), "activation_url": link, "expires_at": expires}


@router.patch("/api/admin/users/{user_id}")
def admin_update_user(user_id: str, body: UserPatch, request: Request):
    administrator = auth.require_mutation(request, admin=True)
    patch = body.model_dump(exclude_none=True)
    if not patch:
        raise HTTPException(422, "Aucun changement demandé.")
    with storage.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "Compte introuvable.")
        role, active = patch.get("role", row["role"]), patch.get("active", bool(row["active"]))
        loses_admin = row["role"] == "admin" and row["active"] and (role != "admin" or not active)
        if user_id == administrator["id"] and (role != "admin" or not active):
            raise HTTPException(409, "Vous ne pouvez pas retirer votre propre accès administrateur.")
        if loses_admin:
            count = db.execute("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1 AND password_hash IS NOT NULL").fetchone()["n"]
            if count <= 1 and row["password_hash"]:
                raise HTTPException(409, "Au moins un administrateur actif est requis.")
        db.execute("UPDATE users SET role=?,active=?,updated_at=? WHERE id=?", (role, int(active), storage.now_iso(), user_id))
        # Revocation is immediate, including for role changes and disabled accounts.
        if role != row["role"] or active != bool(row["active"]):
            db.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))
        if not active:
            db.execute("DELETE FROM invitations WHERE user_id=?", (user_id,))
        storage.audit(db, administrator["id"], "admin.user.update", user_id)
    return {"user": storage.user_public(user_by_id(user_id))}


@router.post("/api/admin/users/{user_id}/invitation")
def admin_reissue_invitation(user_id: str, request: Request):
    administrator = auth.require_mutation(request, admin=True)
    with storage.connect() as db:
        row = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "Compte introuvable.")
        if row["password_hash"] or not row["active"]:
            raise HTTPException(409, "Ce compte ne peut pas recevoir une invitation d’activation.")
        link, expires = create_invitation(db, user_id)
        storage.audit(db, administrator["id"], "admin.invitation.renew", user_id)
    return {"activation_url": link, "expires_at": expires}


@router.get("/api/admin/providers")
def admin_providers(request: Request):
    auth.require_admin(request)
    from .ai_provider import public_provider
    return {"providers": [public_provider(policy) for policy in storage.get_provider_policies()]}


@router.patch("/api/admin/providers/{provider}")
def admin_update_provider(provider: str, body: ProviderPatch, request: Request):
    administrator = auth.require_mutation(request, admin=True)
    try:
        policy = storage.update_provider_policy(provider, body.model_dump(exclude_none=True))
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    with storage.connect() as db:
        storage.audit(db, administrator["id"], "admin.provider.update", provider)
    from .ai_provider import public_provider
    return {"provider": public_provider(policy)}


@router.get("/api/admin/overview")
def admin_overview(request: Request):
    auth.require_admin(request)
    with storage.connect() as db:
        users = db.execute("SELECT COUNT(*) AS n FROM users").fetchone()["n"]
        active = db.execute("SELECT COUNT(*) AS n FROM users WHERE active=1 AND password_hash IS NOT NULL").fetchone()["n"]
        projects = db.execute("SELECT COUNT(*) AS n FROM projects").fetchone()["n"]
    configured = sum(bool(os.environ.get(key, "").strip()) for key in ("OPENAI_API_KEY", "OPENROUTER_API_KEY"))
    return {"users": users, "active_users": active, "projects": projects, "providers_configured": configured}


@router.get("/api/projects")
def list_projects(request: Request, id: str | None = None):
    user = auth.require_user(request)
    with storage.connect() as db:
        if id is not None:
            row = db.execute("SELECT scene,revision FROM projects WHERE user_id=? AND project_id=?", (user["id"], id)).fetchone()
            if row is None:
                raise HTTPException(404, "Projet introuvable.")
            return {"scene": json.loads(row["scene"]), "revision": row["revision"]}
        rows = db.execute("SELECT project_id,name,revision,updated_at FROM projects WHERE user_id=? ORDER BY updated_at DESC LIMIT 200", (user["id"],)).fetchall()
    return {"projects": [dict(row) for row in rows]}


@router.post("/api/projects")
def save_project(body: ProjectInput, request: Request):
    user = auth.require_mutation(request)
    scene = body.scene.model_dump(mode="json")
    serialized = json.dumps(scene, ensure_ascii=False, separators=(",", ":"))
    if len(serialized.encode()) > 12 * 1024 * 1024:
        raise HTTPException(413, "Le projet dépasse 12 Mo. Exportez une copie locale ou réduisez le fond image.")
    if not storage.sources_owned(scene, user["id"]):
        raise HTTPException(403, "Ce projet référence un plan source qui n’appartient pas à votre compte.")
    now = storage.now_iso()
    with storage.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT revision FROM projects WHERE user_id=? AND project_id=?", (user["id"], scene["project_id"])).fetchone()
        if (row["revision"] if row else 0) != body.expected_revision:
            raise HTTPException(409, "Ce projet a changé. Rouvrez la dernière version avant d’enregistrer.")
        revision = (row["revision"] if row else 0) + 1
        db.execute("""INSERT INTO projects(user_id,project_id,name,scene,revision,updated_at) VALUES(?,?,?,?,?,?)
            ON CONFLICT(user_id,project_id) DO UPDATE SET name=excluded.name,scene=excluded.scene,revision=excluded.revision,updated_at=excluded.updated_at""",
                   (user["id"], scene["project_id"], scene["name"], serialized, revision, now))
    return {"revision": revision, "updated_at": now}
