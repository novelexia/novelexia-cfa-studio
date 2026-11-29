"""Authenticated AI preferences, aggregate review and reviewable plan proposals."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from . import auth, storage
from .ai_plan import (LIMITATIONS, PLAN_INSTRUCTIONS, PLAN_SCHEMA, REVIEW_INSTRUCTIONS,
                      REVIEW_SCHEMA, finish_plan, prepare_plan, review_context, validate_model_output)
from .ai_provider import AIError, ensure_available, public_provider, request_json
from .schema import Scene

router = APIRouter(prefix="/api/ai", tags=["Optional AI assistance"])
PRIVATE_HEADERS = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)


class SettingsPatch(Input):
    enabled: bool | None = None
    provider: Literal["openai", "openrouter"] | None = None
    model: str | None = Field(default=None, min_length=1, max_length=160)


class ReviewRequest(Input):
    scene: Scene
    level_id: str = Field(default="RDC", min_length=1, max_length=96)
    question: str = Field(min_length=1, max_length=3000)
    configuration_revision: int = Field(ge=0)
    consent: bool = False


class PlanRequest(Input):
    scene: Scene
    level_id: str = Field(min_length=1, max_length=96)
    lots: list[str] = Field(min_length=1, max_length=9)
    objective: Literal["balanced", "coverage", "cabling"] = "balanced"
    instructions: str = Field(default="", max_length=3000)
    client_revision: int = Field(ge=0)
    configuration_revision: int = Field(ge=0)
    consent: bool = False


def settings_for(user_id: str):
    preferences = storage.get_ai_preferences(user_id)
    providers = [public_provider(policy) for policy in storage.get_provider_policies()]
    selected = next(p for p in providers if p["id"] == preferences["provider"])
    ready = (preferences["enabled"] and selected["enabled"] and selected["configured"]
             and preferences["model"] in selected["models"])
    return {**preferences, "providers": providers, "ready": bool(ready), "max_requests_per_minute": 4}


def failure(error: AIError):
    headers = {**PRIVATE_HEADERS}
    if error.status == 429:
        headers["Retry-After"] = "60"
    return JSONResponse({"error": {"code": error.code, "message": error.message}},
                        status_code=error.status, headers=headers)


@router.get("/settings")
def get_settings(request: Request):
    user = auth.require_user(request)
    return JSONResponse(settings_for(user["id"]), headers=PRIVATE_HEADERS)


@router.patch("/settings")
def patch_settings(request: Request, patch: SettingsPatch):
    user = auth.require_mutation(request)
    value = patch.model_dump(exclude_unset=True)
    if not value or any(v is None for v in value.values()):
        return failure(AIError("AI_SETTINGS", "Réglage IA vide ou invalide."))
    try:
        storage.update_ai_preferences(user["id"], value)
        return JSONResponse(settings_for(user["id"]), headers=PRIVATE_HEADERS)
    except ValueError as error:
        return failure(AIError("AI_SETTINGS", str(error)))


def _start(user, configuration_revision: int, consent: bool):
    if consent is not True:
        raise AIError("AI_CONSENT", "Confirmez les données à transmettre au fournisseur pour cette demande.", 403)
    preferences = storage.get_ai_preferences(user["id"])
    if preferences["revision"] != configuration_revision:
        raise AIError("AI_STALE_SETTINGS", "Les préférences IA ont changé. Actualisez-les avant de poursuivre.", 409)
    policy = storage.get_provider_policy(preferences["provider"])
    ensure_available(preferences, policy)
    if not storage.claim_ai_request(user["id"], limit=4):
        raise AIError("AI_RATE_LIMIT", "Quatre demandes IA par minute maximum. Réessayez dans une minute.", 429)
    return preferences, policy


def _still_current(request, user, preferences, policy):
    current_user = auth.require_user(request)
    if current_user["id"] != user["id"]:
        raise AIError("AI_STALE_SESSION", "La session a changé. Résultat ignoré.", 409)
    current = storage.get_ai_preferences(user["id"])
    current_policy = storage.get_provider_policy(preferences["provider"])
    if current != preferences or current_policy != policy:
        raise AIError("AI_STALE_SETTINGS", "Les préférences ou autorisations IA ont changé. Résultat ignoré.", 409)
    ensure_available(current, current_policy)


@router.post("/review")
async def review(request: Request, job: ReviewRequest):
    user = auth.require_mutation(request)
    try:
        scene = job.scene.model_dump(mode="json")
        if not storage.sources_owned(scene, user["id"]):
            raise AIError("AI_SOURCE_ACCESS", "Une source de ce projet n’appartient pas à votre compte.", 403)
        if not job.question.strip():
            raise AIError("AI_INPUT", "Renseignez une question pour la revue technique.")
        preferences, policy = _start(user, job.configuration_revision, job.consent)
        context = review_context(scene, job.level_id, job.question.strip())
        result = await request_json(preferences, policy, instructions=REVIEW_INSTRUCTIONS, context=context,
                                    schema=REVIEW_SCHEMA, schema_name="novelexia_cfa_review")
        _still_current(request, user, preferences, policy)
        output = validate_model_output("review", result.data)
        output["limitations"] = list(dict.fromkeys([*output["limitations"], LIMITATIONS[0], LIMITATIONS[1]]))
        return JSONResponse({"review": output, "provider": result.provider, "model": result.model,
                             "usage": result.usage, "configuration_revision": preferences["revision"]},
                            headers=PRIVATE_HEADERS)
    except AIError as error:
        return failure(error)
    except (ValueError, KeyError) as error:
        return failure(AIError("AI_INPUT", "Niveau ou données de pré-étude invalides."))


@router.post("/plan")
async def plan(request: Request, job: PlanRequest):
    user = auth.require_mutation(request)
    try:
        scene = job.scene.model_dump(mode="json")
        if not storage.sources_owned(scene, user["id"]):
            raise AIError("AI_SOURCE_ACCESS", "Une source de ce projet n’appartient pas à votre compte.", 403)
        preferences, policy = _start(user, job.configuration_revision, job.consent)
        prepared = await run_in_threadpool(prepare_plan, scene, job.level_id,
                                          job.lots, job.objective, job.instructions.strip())
        _still_current(request, user, preferences, policy)
        result = await request_json(preferences, policy, instructions=PLAN_INSTRUCTIONS, context=prepared.context,
                                    schema=PLAN_SCHEMA, schema_name="novelexia_cfa_plan")
        _still_current(request, user, preferences, policy)
        output = validate_model_output("plan", result.data)
        response = await run_in_threadpool(finish_plan, prepared, output, job.client_revision)
        _still_current(request, user, preferences, policy)
        response.update(provider=result.provider, model=result.model, usage=result.usage,
                        configuration_revision=preferences["revision"])
        return JSONResponse(response, headers=PRIVATE_HEADERS)
    except AIError as error:
        return failure(error)
    except (ValueError, KeyError) as error:
        return failure(AIError("AI_INPUT", "Niveau ou données de pré-étude invalides."))
