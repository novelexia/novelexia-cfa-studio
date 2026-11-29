import pytest
from pydantic import ValidationError

from backend.engine import LOTS, demo
from backend.plan_skills import catalog, drawing_profile, select_skills
from backend.schema import validate_scene


@pytest.mark.parametrize(("filename", "expected"), [
    ("RDC PRISE-Model.pdf", "outlet-overlay"),
    ("002-Studio_APD-Bureaux.pdf", "office-apd"),
    ("Étage_BURÉAUX.PDF", "office-apd"),
    ("Bureau-Prises.pdf", "general"),
    ("surprise.pdf", "general"),
    ("", "general"),
])
def test_automatic_profile_is_local_unambiguous_and_overridable(filename, expected):
    level = {"source": {"name": filename}}
    assert drawing_profile(level) == expected
    assert drawing_profile({"reference_name": filename}) == expected
    assert drawing_profile({**level, "ai_profile": "general"}) == "general"
    assert drawing_profile({**level, "ai_profile": "office-apd"}) == "office-apd"


def test_all_guidance_is_loadable_and_lots_are_scoped():
    entries = catalog()
    assert len({s["id"] for s in entries}) == len(entries)
    trades = {s["lot"]: s["id"] for s in entries if s["kind"] == "lot"}
    assert trades.keys() == LOTS.keys()
    for trade, skill in trades.items():
        for mode in ("plan", "review"):
            guidance, ids = select_skills(mode, {"ai_profile": "office-apd"}, [trade])
            assert ids == ["evidence", "equipment-layout" if mode == "plan" else "technical-review", "office-apd", skill]
            assert next(s["title"] for s in entries if s["id"] == skill) in guidance
    _, ids = select_skills("trace", {"ai_profile": "outlet-overlay"}, trades)
    assert ids == ["evidence", "floor-geometry", "outlet-overlay"]


def test_project_context_round_trip_and_legacy_defaults():
    scene = validate_scene(demo())
    level = scene["levels"][0]
    assert (level["ai_profile"], level["ai_note"]) == ("auto", "")
    level.update(ai_profile="office-apd", ai_note="Local à confirmer\nà l’étage.")
    assert validate_scene(scene)["levels"][0] == level
    for key, value in (("ai_profile", "../privé"), ("ai_profile", "vdi"), ("ai_note", "x" * 1001)):
        with pytest.raises(ValidationError):
            validate_scene({**scene, "levels": [{**level, key: value}]})
