"""Novelexia native geometry API. Run locally or behind an authenticated proxy."""
from __future__ import annotations

import os
from pathlib import Path
import secrets
from typing import Any

import ezdxf
import fitz
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from .engine import CATALOG, DEFAULT_RULES, LOTS, add, demo, detect_rooms, generate, getlevel, route
from .exports import engineering_package
from .ingestion import MAX_UPLOAD_BYTES, import_plan
from .schema import Scene

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("CFA_DATA_DIR") or ROOT / ".data").resolve()
MAX_BODY = 28 * 1024 * 1024


class RequestBoundary:
    """Bound request bytes, prevent cross-origin writes, and verify service auth.

    The optional token is intended for a server-to-server Sites proxy. A browser
    must never receive this token. With no token, bind to loopback only.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = {k.decode("latin1").lower(): v.decode("latin1") for k, v in scope.get("headers", [])}
        path = scope.get("path", "")
        token = os.environ.get("CFA_BACKEND_TOKEN", "")
        if path.startswith("/api/") and scope["method"] != "OPTIONS" and token:
            actual = headers.get("authorization", "")
            if not secrets.compare_digest(actual.encode(), ("Bearer " + token).encode()):
                return await JSONResponse({"detail": "Accès au service non autorisé."}, status_code=401)(scope, receive, send)
        if scope["method"] in ("POST", "PUT", "PATCH", "DELETE"):
            origin = headers.get("origin")
            allowed = set(filter(None, os.environ.get("CFA_ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000").split(",")))
            if origin and origin not in allowed:
                return await JSONResponse({"detail": "Origine non autorisée."}, status_code=403)(scope, receive, send)
            if headers.get("content-encoding", "identity") != "identity":
                return await JSONResponse({"detail": "Compression de requête non prise en charge."}, status_code=415)(scope, receive, send)
            try:
                declared = int(headers.get("content-length", "0"))
            except ValueError:
                declared = MAX_BODY + 1
            if declared > MAX_BODY:
                return await JSONResponse({"detail": "Requête trop volumineuse."}, status_code=413)(scope, receive, send)
            chunks, count = [], 0
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                chunk = message.get("body", b"")
                count += len(chunk)
                if count > MAX_BODY:
                    return await JSONResponse({"detail": "Requête trop volumineuse."}, status_code=413)(scope, receive, send)
                chunks.append(chunk)
                if not message.get("more_body", False):
                    break
            body, delivered = b"".join(chunks), False

            async def bounded_receive():
                nonlocal delivered
                if not delivered:
                    delivered = True
                    return {"type": "http.request", "body": body, "more_body": False}
                return await receive()

            return await self.app(scope, bounded_receive, send)
        return await self.app(scope, receive, send)


app = FastAPI(title="Novelexia CFA Studio — Native Engine", version="0.2.0")
app.add_middleware(CORSMiddleware,
                   allow_origins=list(filter(None, os.environ.get("CFA_ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(","))),
                   allow_credentials=False, allow_methods=["GET", "POST"],
                   allow_headers=["Content-Type", "Authorization"], max_age=600)
app.add_middleware(RequestBoundary)


class Job(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False, extra="forbid")
    scene: Scene
    level_id: str = Field(default="RDC", min_length=1, max_length=96)
    lots: list[str] = Field(default_factory=list, max_length=9)
    symbol: str | None = Field(default=None, max_length=48)
    x: float = Field(default=0, ge=-1_000_000, le=1_000_000)
    y: float = Field(default=0, ge=-1_000_000, le=1_000_000)
    rotation: float = Field(default=0, ge=-36000, le=36000)


def operation(job: Job, function):
    scene = job.scene.model_dump(mode="json")
    try:
        return function(scene)
    except (ValueError, KeyError, TypeError, IndexError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.get("/health")
def health():
    return {"status": "ok", "service": "novelexia-cfa-engine", "version": "0.2.0"}


@app.get("/api/bootstrap")
def bootstrap():
    return {"catalog": CATALOG, "lots": LOTS, "scene": demo(), "rules": DEFAULT_RULES,
            "capabilities": {"pdf_import": True, "dxf_import": True,
                             "dwg_import": bool(os.environ.get("ODA_CONVERTER")),
                             "dwg_export": False, "native_exports": True}}


@app.post("/api/generate")
def api_generate(job: Job):
    return operation(job, lambda scene: generate(scene, job.level_id, job.lots))


@app.post("/api/route")
def api_route(job: Job):
    return operation(job, lambda scene: route(scene, job.level_id))


@app.post("/api/rooms")
def api_rooms(job: Job):
    return operation(job, lambda scene: detect_rooms(getlevel(scene, job.level_id)))


@app.post("/api/add")
def api_add(job: Job):
    return operation(job, lambda scene: add(getlevel(scene, job.level_id), job.symbol, job.x, job.y, job.rotation))


@app.post("/api/import")
async def api_import(file: UploadFile = File(...), page: int = Form(1), layers: str = Form("")):
    raw = await file.read(MAX_UPLOAD_BYTES + 1)
    await file.close()
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Limite de 25 Mo par plan.")
    if not 1 <= page <= 1000 or len(layers) > 4000:
        raise HTTPException(422, "Options d’import invalides.")
    try:
        return await run_in_threadpool(import_plan, raw, file.filename or "", DATA, page, layers)
    except (ValueError, TypeError, ezdxf.DXFError, fitz.FileDataError, RuntimeError, OSError) as error:
        message = str(error) if isinstance(error, ValueError) else "Plan invalide ou conversion impossible."
        raise HTTPException(422, message) from error


@app.post("/api/export")
def api_export(job: Job):
    content = operation(job, lambda scene: engineering_package(scene, DATA))
    return Response(content, media_type="application/zip", headers={
        "Content-Disposition": 'attachment; filename="CFA-engineering-package.zip"',
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    })
