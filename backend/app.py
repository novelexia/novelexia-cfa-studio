"""Novelexia CFA Studio: authenticated application and native engineering API."""
from __future__ import annotations

from contextlib import asynccontextmanager
import os
from pathlib import Path

import ezdxf
import fitz
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from . import auth, storage
from .account_routes import router as account_router
from .config import load_environment
from .equipment_catalog import router as equipment_router
from .engine import CATALOG, DEFAULT_RULES, LOTS, add, demo, detect_rooms, generate, getlevel, route
from .exports import engineering_package, export_pdf, export_xlsx
from .report_tables import standalone, quote_pages, schedule_pages
from .ingestion import MAX_UPLOAD_BYTES, import_plan
from .schema import Scene
from .studies import router as studies_router

ROOT = Path(__file__).resolve().parent
MAX_BODY = 28 * 1024 * 1024


class RequestBoundary:
    """Bound request bytes and add private-response/security headers."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = {k.decode("latin1").lower(): v.decode("latin1") for k, v in scope.get("headers", [])}
        path = scope.get("path", "")

        async def secure_send(message):
            if message["type"] == "http.response.start":
                output = list(message.get("headers", []))
                output.extend([(b"x-content-type-options", b"nosniff"), (b"referrer-policy", b"no-referrer")])
                if path.startswith("/api/"):
                    output = [(key, value) for key, value in output if key.lower() != b"cache-control"]
                    output.append((b"cache-control", b"private, no-store"))
                message = {**message, "headers": output}
            await send(message)

        if scope["method"] in ("POST", "PUT", "PATCH", "DELETE"):
            if headers.get("content-encoding", "identity") != "identity":
                return await JSONResponse({"detail": "Compression de requête non prise en charge."}, status_code=415)(scope, receive, secure_send)
            try:
                declared = int(headers.get("content-length", "0"))
            except ValueError:
                declared = MAX_BODY + 1
            if declared > MAX_BODY or declared < 0:
                return await JSONResponse({"detail": "Requête trop volumineuse."}, status_code=413)(scope, receive, secure_send)
            chunks, count = [], 0
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                chunk = message.get("body", b"")
                count += len(chunk)
                if count > MAX_BODY:
                    return await JSONResponse({"detail": "Requête trop volumineuse."}, status_code=413)(scope, receive, secure_send)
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

            return await self.app(scope, bounded_receive, secure_send)
        return await self.app(scope, receive, secure_send)


@asynccontextmanager
async def lifespan(_app):
    load_environment()
    storage.init_db()
    yield


app = FastAPI(title="Novelexia CFA Studio", version="0.3.0", lifespan=lifespan)
app.add_middleware(RequestBoundary)
app.include_router(account_router)
app.include_router(equipment_router)
app.include_router(studies_router)


class Job(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False, extra="forbid")
    scene: Scene
    level_id: str = Field(default="RDC", min_length=1, max_length=96)
    lots: list[str] = Field(default_factory=list, max_length=len(LOTS))
    symbol: str | None = Field(default=None, max_length=48)
    x: float = Field(default=0, ge=-1_000_000, le=1_000_000)
    y: float = Field(default=0, ge=-1_000_000, le=1_000_000)
    rotation: float = Field(default=0, ge=-36000, le=36000)
    overlay: bool = True


def operation(job: Job, request: Request, function):
    user = auth.require_mutation(request)
    scene = job.scene.model_dump(mode="json")
    if not storage.sources_owned(scene, user["id"]):
        raise HTTPException(403, "Un plan source de ce projet n’appartient pas à votre compte.")
    try:
        return function(scene, user)
    except (ValueError, KeyError, TypeError, IndexError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.get("/health")
def health():
    return {"status": "ok", "service": "novelexia-cfa-studio", "version": "0.3.0"}


@app.get("/api/runtime")
def runtime(request: Request):
    auth.require_user(request)
    return {"cad_backend_configured": True, "mode": "connected", "version": "0.3.0",
            "auth": True, "public_origin": auth.public_origin()}


@app.get("/api/bootstrap")
def bootstrap(request: Request):
    auth.require_user(request)
    return {"catalog": CATALOG, "lots": LOTS, "scene": demo(), "rules": DEFAULT_RULES,
            "capabilities": {"pdf_import": True, "dxf_import": True,
                             "dwg_import": bool(os.environ.get("ODA_CONVERTER")),
                             "dwg_export": False, "native_exports": True}}


@app.post("/api/engine/generate", include_in_schema=False)
@app.post("/api/generate")
def api_generate(job: Job, request: Request):
    def generate_and_wire(scene, _):
        generate(scene, job.level_id, job.lots)
        return route(scene, job.level_id, propose=True)
    return operation(job, request, generate_and_wire)


@app.post("/api/engine/route", include_in_schema=False)
@app.post("/api/route")
def api_route(job: Job, request: Request):
    return operation(job, request, lambda scene, _: route(scene, job.level_id, propose=True))


@app.post("/api/engine/rooms", include_in_schema=False)
@app.post("/api/rooms")
def api_rooms(job: Job, request: Request):
    return operation(job, request, lambda scene, _: detect_rooms(getlevel(scene, job.level_id)))


@app.post("/api/engine/add", include_in_schema=False)
@app.post("/api/add")
def api_add(job: Job, request: Request):
    return operation(job, request, lambda scene, _: add(getlevel(scene, job.level_id), job.symbol, job.x, job.y, job.rotation))


@app.post("/api/engine/import", include_in_schema=False)
@app.post("/api/import")
async def api_import(request: Request, file: UploadFile = File(...), page: int = Form(1), layers: str = Form("")):
    user = auth.require_mutation(request)
    raw = await file.read(MAX_UPLOAD_BYTES + 1)
    await file.close()
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Limite de 25 Mo par plan.")
    if not 1 <= page <= 1000 or len(layers) > 4000:
        raise HTTPException(422, "Options d’import invalides.")
    try:
        result = await run_in_threadpool(import_plan, raw, file.filename or "", storage.upload_directory(user["id"]), page, layers)
        source = result["level"]["source"]
        with storage.connect() as db:
            db.execute("INSERT INTO uploads(source_id,user_id,extension,created_at) VALUES(?,?,?,?)",
                       (source["id"], user["id"], source["ext"], storage.now_iso()))
        return result
    except (ValueError, TypeError, ezdxf.DXFError, fitz.FileDataError, RuntimeError, OSError) as error:
        message = str(error) if isinstance(error, ValueError) else "Plan invalide ou conversion impossible."
        raise HTTPException(422, message) from error


@app.post("/api/engine/export", include_in_schema=False)
@app.post("/api/export")
def api_export(job: Job, request: Request):
    content = operation(job, request, lambda scene, user: engineering_package(scene, storage.upload_directory(user["id"]), job.overlay))
    return Response(content, media_type="application/zip", headers={
        "Content-Disposition": 'attachment; filename="CFA-engineering-package.zip"', "Cache-Control": "no-store",
    })


@app.post("/api/engine/export/{format}")
def download_document(format: str, job: Job, request: Request):
    formats = {
        "pdf": ("CFA-plans.pdf","application/pdf",lambda s: export_pdf(s,job.overlay)),
        "schedule": ("CFA-nomenclature.pdf","application/pdf",lambda s: standalone(s,schedule_pages)),
        "xlsx": ("CFA-nomenclature.xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",export_xlsx),
        "quote": ("CFA-devis-XOF.pdf","application/pdf",lambda s: standalone(s,quote_pages)),
    }
    if format not in formats:
        raise HTTPException(404, "Format inconnu.")
    name, media, render = formats[format]
    data = operation(job,request,lambda s,_: render(s))
    return Response(data,media_type=media,headers={"Content-Disposition": f'attachment; filename="{name}"'})


# Added by the provider module; imported before the static catch-all.
from .ai_api import router as ai_router  # noqa: E402
app.include_router(ai_router)


@app.get("/{full_path:path}", include_in_schema=False)
def frontend(full_path: str):
    if full_path == "api" or full_path.startswith("api/") or any(part.startswith(".") for part in full_path.split("/")):
        raise HTTPException(404, "Ressource introuvable.")
    directory = Path(os.environ.get("CFA_FRONTEND_DIST") or ROOT.parent / "dist").resolve()
    target = (directory / full_path).resolve()
    if target != directory and directory not in target.parents:
        raise HTTPException(404, "Ressource introuvable.")
    if target.is_file():
        return FileResponse(target)
    # Real asset misses must stay 404 instead of returning HTML to a script request.
    if Path(full_path).suffix:
        raise HTTPException(404, "Ressource introuvable.")
    index = directory / "index.html"
    if index.is_file():
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
    return JSONResponse({"detail": "L’interface n’est pas construite. Exécutez npm run build."}, status_code=503)
