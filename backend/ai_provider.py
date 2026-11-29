"""Server-only, bounded adapters for optional model assistance.

Importing this module performs no network I/O. API keys and base URLs are never
accepted from a browser request. All model output remains untrusted input.
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from typing import Any, Awaitable, Callable

import httpx

PROVIDERS = {
    "openai": {
        "label": "OpenAI", "key_env": "OPENAI_API_KEY",
        "endpoint": "https://api.openai.com/v1/responses",
        "default_model": "gpt-6.2-sol",
        "models": ["gpt-6.2-sol", "gpt-6.2-astra"],
    },
    "openrouter": {
        "label": "OpenRouter", "key_env": "OPENROUTER_API_KEY",
        "endpoint": "https://openrouter.ai/api/v1/chat/completions",
        "default_model": "openai/gpt-5.2",
        "models": ["openai/gpt-5.2"],
    },
}
MODEL_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/+@-]{0,159}$")
MAX_RESPONSE_BYTES = 1_000_000


class AIError(Exception):
    def __init__(self, code: str, message: str, status: int = 422):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def object_schema(properties: dict[str, Any]) -> dict[str, Any]:
    return {"type": "object", "properties": properties,
            "required": list(properties), "additionalProperties": False}


def valid_model_id(value: Any) -> bool:
    return isinstance(value, str) and MODEL_ID.fullmatch(value) is not None


def public_provider(policy: dict[str, Any]) -> dict[str, Any]:
    provider = policy.get("id", policy.get("provider"))
    definition = PROVIDERS.get(provider)
    if not definition:
        raise AIError("AI_PROVIDER", "Fournisseur IA inconnu.")
    models = policy.get("models", definition["models"])
    return {
        "id": provider, "label": definition["label"],
        "enabled": bool(policy.get("enabled", False)),
        "configured": bool(os.environ.get(definition["key_env"], "").strip()),
        "default_model": policy.get("default_model", definition["default_model"]),
        "models": list(models), "revision": int(policy.get("revision", 0)),
    }


def ensure_available(preferences: dict[str, Any], policy: dict[str, Any]) -> None:
    public = public_provider(policy)
    if preferences.get("enabled") is not True:
        raise AIError("AI_DISABLED", "Activez l’assistance IA dans vos préférences.", 403)
    if not public["enabled"]:
        raise AIError("AI_PROVIDER_DISABLED", "Ce fournisseur est désactivé par l’administrateur.", 403)
    if not public["configured"]:
        raise AIError("AI_NOT_CONFIGURED", "La clé de ce fournisseur n’est pas configurée sur le serveur.", 503)
    if preferences.get("provider") != public["id"]:
        raise AIError("AI_PROVIDER", "Configuration du fournisseur incohérente.")
    model = preferences.get("model")
    if not valid_model_id(model) or model not in public["models"]:
        raise AIError("AI_MODEL", "Sélectionnez un modèle autorisé par l’administrateur.")


@dataclass(frozen=True)
class ProviderResult:
    data: dict[str, Any]
    usage: dict[str, int]
    provider: str
    model: str


Transport = Callable[[str, dict[str, str], dict[str, Any]], Awaitable[tuple[int, dict[str, Any]]]]


async def _http_transport(url: str, headers: dict[str, str], payload: dict[str, Any]):
    """One request, no retries, no redirects, bounded bytes and timeout."""
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(90, connect=10), follow_redirects=False) as client:
            async with client.stream("POST", url, headers=headers, json=payload) as response:
                chunks, size = [], 0
                async for chunk in response.aiter_bytes():
                    size += len(chunk)
                    if size > MAX_RESPONSE_BYTES:
                        raise AIError("AI_OUTPUT_SIZE", "Réponse du modèle trop volumineuse.", 502)
                    chunks.append(chunk)
                try:
                    body = json.loads(b"".join(chunks))
                except (ValueError, UnicodeError):
                    body = {}
                return response.status_code, body
    except httpx.TimeoutException as error:
        raise AIError("AI_TIMEOUT", "Le fournisseur n’a pas répondu à temps. Réessayez manuellement.", 504) from error
    except httpx.HTTPError as error:
        raise AIError("AI_CONNECTION", "Connexion au fournisseur impossible.", 502) from error


def _raise_status(status: int, body: Any, *, visual: bool = False) -> None:
    # Provider messages can contain prompt content or credentials: never forward them.
    error = body.get("error", {}) if isinstance(body, dict) else {}
    code = str(error.get("code", "")) if isinstance(error, dict) else ""
    if status in (401, 403):
        raise AIError("AI_PROVIDER_AUTH", "La clé ou les droits du fournisseur doivent être vérifiés par l’administrateur.", 502)
    if status == 402 or code in ("insufficient_quota", "billing_hard_limit_reached"):
        raise AIError("AI_QUOTA", "Le budget ou le crédit du fournisseur est épuisé.", 503)
    if status == 429:
        raise AIError("AI_PROVIDER_RATE", "Limite temporaire du fournisseur atteinte. Réessayez plus tard.", 429)
    if status in (400, 404, 422):
        if visual:
            raise AIError("AI_MODEL_UNAVAILABLE", "Vérifiez que le modèle choisi accepte les images et les réponses JSON structurées.", 502)
        raise AIError("AI_MODEL_UNAVAILABLE", "Le modèle est indisponible ou ne prend pas en charge la sortie JSON structurée demandée.", 502)
    if not 200 <= status < 300:
        raise AIError("AI_PROVIDER_ERROR", "Le fournisseur n’a pas pu traiter la demande.", 502)
    if isinstance(body, dict) and body.get("error"):
        raise AIError("AI_PROVIDER_ERROR", "Le fournisseur a interrompu la demande.", 502)


def _openai_text(body: dict[str, Any]) -> str:
    if body.get("status") != "completed":
        raise AIError("AI_INCOMPLETE", "La réponse du modèle est incomplète. Aucun résultat n’a été appliqué.", 502)
    texts = []
    outputs = body.get("output")
    if not isinstance(outputs, list):
        raise AIError("AI_OUTPUT", "Réponse du modèle invalide.", 502)
    for output in outputs:
        if not isinstance(output, dict) or output.get("type") != "message":
            continue
        content = output.get("content")
        if not isinstance(content, list):
            raise AIError("AI_OUTPUT", "Réponse du modèle invalide.", 502)
        for part in content:
            if not isinstance(part, dict):
                continue
            if part.get("type") == "refusal":
                raise AIError("AI_REFUSAL", "Le modèle n’a pas produit de proposition pour cette demande.", 422)
            if part.get("type") == "output_text" and isinstance(part.get("text"), str):
                texts.append(part["text"])
    if len(texts) != 1:
        raise AIError("AI_OUTPUT", "Le modèle n’a pas renvoyé un résultat structuré exploitable.", 502)
    return texts[0]


def _openrouter_text(body: dict[str, Any]) -> str:
    choices = body.get("choices", [])
    if not isinstance(choices, list) or len(choices) != 1 or not isinstance(choices[0], dict):
        raise AIError("AI_OUTPUT", "Le modèle n’a pas renvoyé un résultat structuré exploitable.", 502)
    choice = choices[0]
    message = choice.get("message", {})
    if not isinstance(message, dict):
        raise AIError("AI_OUTPUT", "Réponse du modèle invalide.", 502)
    if message.get("refusal") or choice.get("finish_reason") == "content_filter":
        raise AIError("AI_REFUSAL", "Le modèle n’a pas produit de proposition pour cette demande.", 422)
    if choice.get("finish_reason") != "stop":
        raise AIError("AI_INCOMPLETE", "La réponse du modèle est incomplète. Aucun résultat n’a été appliqué.", 502)
    if message.get("tool_calls") or not isinstance(message.get("content"), str):
        raise AIError("AI_OUTPUT", "Réponse du modèle invalide.", 502)
    return message["content"]


def _safe_usage(body: dict[str, Any]) -> dict[str, int]:
    usage = body.get("usage")
    if not isinstance(usage, dict):
        return {}
    aliases = {"input_tokens": ("input_tokens", "prompt_tokens"),
               "output_tokens": ("output_tokens", "completion_tokens"),
               "total_tokens": ("total_tokens",)}
    result = {}
    for label, keys in aliases.items():
        value = next((usage[key] for key in keys if key in usage), None)
        if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 100_000_000:
            result[label] = value
    return result


def _unique_object(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError("duplicate JSON property")
        value[key] = item
    return value


async def request_json(preferences: dict[str, Any], policy: dict[str, Any], *,
                       instructions: str, context: dict[str, Any], schema: dict[str, Any],
                       schema_name: str, image: str | None = None, transport: Transport | None = None) -> ProviderResult:
    """Invoke one fixed provider endpoint. Caller validates semantic output."""
    ensure_available(preferences, policy)
    provider, model = preferences["provider"], preferences["model"]
    definition = PROVIDERS[provider]
    content = json.dumps(context, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    if len(content.encode("utf-8")) > 350_000:
        raise AIError("AI_CONTEXT_SIZE", "Le niveau est trop détaillé pour cette assistance IA. Réduisez le périmètre.", 413)
    headers = {"Authorization": "Bearer " + os.environ[definition["key_env"]].strip(),
               "Content-Type": "application/json"}
    output_limit = 16000 if schema_name == "novelexia_floor_trace" else 6000
    if provider == "openai":
        parts = [{"type": "input_text", "text": content}]
        if image is not None:
            parts.append({"type": "input_image", "image_url": image, "detail": "high"})
        payload = {
            "model": model, "store": False, "max_output_tokens": output_limit,
            "instructions": instructions,
            "input": [{"role": "user", "content": parts}],
            "text": {"format": {"type": "json_schema", "name": schema_name, "strict": True, "schema": schema}},
        }
    else:
        user_content = content if image is None else [
            {"type": "text", "text": content},
            {"type": "image_url", "image_url": {"url": image}},
        ]
        payload = {
            "model": model, "max_tokens": output_limit,
            "messages": [{"role": "system", "content": instructions}, {"role": "user", "content": user_content}],
            "response_format": {"type": "json_schema", "json_schema": {"name": schema_name, "strict": True, "schema": schema}},
            "provider": {"require_parameters": True},
        }
    status, body = await (transport or _http_transport)(definition["endpoint"], headers, payload)
    _raise_status(status, body, visual=image is not None)
    if not isinstance(body, dict):
        raise AIError("AI_OUTPUT", "Réponse du modèle invalide.", 502)
    raw = _openai_text(body) if provider == "openai" else _openrouter_text(body)
    if len(raw.encode("utf-8")) > 80_000:
        raise AIError("AI_OUTPUT_SIZE", "Réponse du modèle trop volumineuse.", 502)
    try:
        value = json.loads(raw, object_pairs_hook=_unique_object,
                           parse_constant=lambda _: (_ for _ in ()).throw(ValueError("non-finite")))
    except (ValueError, TypeError) as error:
        raise AIError("AI_OUTPUT_SCHEMA", "Le modèle a renvoyé un JSON invalide.", 502) from error
    if not isinstance(value, dict):
        raise AIError("AI_OUTPUT_SCHEMA", "Le modèle a renvoyé un JSON invalide.", 502)
    return ProviderResult(data=value, usage=_safe_usage(body), provider=provider, model=model)
