"""Select repository-owned design guidance for one operation and one floor."""
from collections.abc import Iterable
from functools import cache
import json
from pathlib import Path
import re
import unicodedata


ROOT = Path(__file__).resolve().parent / "skills"


@cache
def catalog() -> tuple[dict, ...]:
    return tuple(json.loads((ROOT / "catalog.json").read_text(encoding="utf-8")))


@cache
def drawing_profiles() -> frozenset[str]:
    return frozenset(s["id"] for s in catalog() if s["kind"] == "drawing")


def drawing_profile(level: dict) -> str:
    profile = level.get("ai_profile", "auto")
    if profile != "auto":
        return profile
    name = (level.get("source") or {}).get("name") or level.get("reference_name") or ""
    normalized = unicodedata.normalize("NFKD", name.casefold())
    words = set(re.findall(r"[a-z0-9]+", "".join(c for c in normalized if not unicodedata.combining(c))))
    matches = [s["id"] for s in catalog() if s["kind"] == "drawing" and words.intersection(s["filename_words"])]
    return matches[0] if len(matches) == 1 else "general"


@cache
def _guidance(kind: str, skill_id: str) -> str:
    return (ROOT / kind / skill_id / "SKILL.md").read_text(encoding="utf-8").strip()


def select_skills(mode: str, level: dict, lots: Iterable[str] = ()) -> tuple[str, list[str]]:
    profile = drawing_profile(level)
    selected_lots = set(lots)
    selected = [s for s in catalog() if mode in s.get("modes", ())
                or (s["kind"] == "drawing" and s["id"] == profile)
                or (mode in ("plan", "review", "study-review") and s.get("lot") in selected_lots)]
    # Only IDs from the installed catalog can reach the filesystem.
    guidance = "\n\n".join(_guidance(s["kind"], s["id"]) for s in selected)
    return guidance, [s["id"] for s in selected]
