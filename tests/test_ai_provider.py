"""Provider contract tests; all transports are injected, with no paid API calls."""
import asyncio
import copy
import json

import pytest

from backend.ai_plan import REVIEW_SCHEMA
from backend.ai_provider import AIError, PROVIDERS, public_provider, request_json


def policy(provider="openai"):
    return {"id": provider, "enabled": True, "revision": 2,
            "default_model": PROVIDERS[provider]["default_model"], "models": PROVIDERS[provider]["models"]}


def preferences(provider="openai"):
    return {"enabled": True, "provider": provider, "model": PROVIDERS[provider]["default_model"], "revision": 4}


VALUE = {"summary": "Pré-étude à vérifier.", "findings": [], "questions": [], "limitations": []}


def response(provider="openai", value=None):
    text = json.dumps(VALUE if value is None else value)
    if provider == "openai":
        return {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": text}]}],
                "usage": {"input_tokens": 41, "output_tokens": 23, "total_tokens": 64}}
    return {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": text}}],
            "usage": {"prompt_tokens": 41, "completion_tokens": 23, "total_tokens": 64}}


def invoke(monkeypatch, provider="openai", *, body=None, status=200, prefs=None, config=None, image=None):
    monkeypatch.setenv(PROVIDERS[provider]["key_env"], "test-key-never-used-outside-mock")
    calls = []

    async def transport(url, headers, payload):
        calls.append((url, headers, payload))
        return status, response(provider) if body is None else body

    result = asyncio.run(request_json(prefs or preferences(provider), config or policy(provider),
                                     instructions="French technical review", context={"counts": {"CCTV": 3}},
                                     schema=REVIEW_SCHEMA, schema_name="test_review", image=image, transport=transport))
    return result, calls


@pytest.mark.parametrize("provider", ["openai", "openrouter"])
def test_fixed_endpoint_key_stays_in_header_and_schema_is_strict(monkeypatch, provider):
    result, calls = invoke(monkeypatch, provider)
    assert len(calls) == 1 and result.data == VALUE
    url, headers, payload = calls[0]
    assert url == PROVIDERS[provider]["endpoint"]
    assert headers["Authorization"].startswith("Bearer test-")
    assert "test-key" not in json.dumps(payload)
    assert "tools" not in payload and "temperature" not in payload and "reasoning" not in payload
    if provider == "openai":
        assert payload["store"] is False
        assert payload["text"]["format"]["strict"] is True
        assert payload["text"]["format"]["schema"] == REVIEW_SCHEMA
    else:
        assert payload["provider"] == {"require_parameters": True}
        assert payload["response_format"]["json_schema"]["strict"] is True
        assert payload["response_format"]["json_schema"]["schema"] == REVIEW_SCHEMA
    assert result.usage == {"input_tokens": 41, "output_tokens": 23, "total_tokens": 64}


@pytest.mark.parametrize("provider", ["openai", "openrouter"])
def test_visual_trace_attaches_one_rendered_image(monkeypatch, provider):
    image = "data:image/png;base64,aW1hZ2U="
    _, calls = invoke(monkeypatch, provider, image=image)
    payload = calls[0][2]
    if provider == "openai":
        text, picture = payload["input"][0]["content"]
        assert text["type"] == "input_text"
        assert picture == {"type": "input_image", "image_url": image, "detail": "high"}
    else:
        text, picture = payload["messages"][1]["content"]
        assert text["type"] == "text"
        assert picture == {"type": "image_url", "image_url": {"url": image}}


@pytest.mark.parametrize("failure", ["user_off", "admin_off", "no_key", "invalid_model"])
def test_disabled_or_invalid_configuration_never_contacts_provider(monkeypatch, failure):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    prefs, config, calls = preferences(), policy(), []
    if failure == "user_off":
        prefs["enabled"] = False
    elif failure == "admin_off":
        config["enabled"] = False
    elif failure == "no_key":
        monkeypatch.delenv("OPENAI_API_KEY")
    else:
        prefs["model"] = "https://attacker.invalid/steal"

    async def never(*args):
        calls.append(args)
        return 200, response()

    with pytest.raises(AIError):
        asyncio.run(request_json(prefs, config, instructions="", context={}, schema=REVIEW_SCHEMA,
                                 schema_name="review", transport=never))
    assert calls == []


@pytest.mark.parametrize("status,code,expected", [(401, "", "AI_PROVIDER_AUTH"), (403, "", "AI_PROVIDER_AUTH"),
    (402, "", "AI_QUOTA"), (429, "insufficient_quota", "AI_QUOTA"), (429, "rate_limit", "AI_PROVIDER_RATE"),
    (400, "model_unknown", "AI_MODEL_UNAVAILABLE"), (500, "", "AI_PROVIDER_ERROR")])
def test_provider_errors_are_sanitized(monkeypatch, status, code, expected):
    with pytest.raises(AIError) as error:
        invoke(monkeypatch, status=status, body={"error": {"code": code, "message": "PRIVATE_KEY_OR_PROMPT"}})
    assert error.value.code == expected
    assert "PRIVATE" not in str(error.value)


@pytest.mark.parametrize("provider", ["openai", "openrouter"])
def test_refusal_and_truncation_are_not_accepted(monkeypatch, provider):
    body = response(provider)
    if provider == "openai":
        body["output"][0]["content"] = [{"type": "refusal", "refusal": "refused"}]
    else:
        body["choices"][0]["message"]["refusal"] = "refused"
    with pytest.raises(AIError, match="proposition") as error:
        invoke(monkeypatch, provider, body=body)
    assert error.value.code == "AI_REFUSAL"
    body = response(provider)
    if provider == "openai":
        body["status"] = "incomplete"
    else:
        body["choices"][0]["finish_reason"] = "length"
    with pytest.raises(AIError) as error:
        invoke(monkeypatch, provider, body=body)
    assert error.value.code == "AI_INCOMPLETE"


def test_public_configuration_has_no_secrets(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "private-test-value")
    value = public_provider(policy("openrouter"))
    assert value["configured"] is True
    assert "private-test-value" not in json.dumps(value)
    assert set(value) == {"id", "label", "enabled", "configured", "default_model", "models", "revision"}


@pytest.mark.parametrize("bad", ["not JSON", '{"x":NaN}', '{"x":Infinity}', '[]', '{"x":1,"x":2}'])
def test_invalid_or_nonfinite_json_is_rejected(monkeypatch, bad):
    body = response()
    body["output"][0]["content"][0]["text"] = bad
    with pytest.raises(AIError) as error:
        invoke(monkeypatch, body=body)
    assert error.value.code == "AI_OUTPUT_SCHEMA"


@pytest.mark.parametrize("body", [{"status": "completed", "output": None},
    {"status": "completed", "output": [{"type": "message", "content": None}]}])
def test_malformed_provider_envelope_is_a_sanitized_error(monkeypatch, body):
    with pytest.raises(AIError) as error:
        invoke(monkeypatch, body=body)
    assert error.value.code == "AI_OUTPUT"
