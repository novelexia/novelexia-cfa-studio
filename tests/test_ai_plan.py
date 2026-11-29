"""Geometry, privacy, immutable input and measurable proposal quality tests."""
import copy
import json

import pytest

from backend.ai_plan import (AIError, apply_model_edits, finish_plan, measure, prepare_plan,
                             review_context, select_candidate, validate_model_output)
from backend.engine import add, demo, getlevel
from backend.schema import validate_scene


def output(moves=None, additions=None):
    return {"summary": "Ajustement de la pré-étude à contrôler.", "moves": moves or [], "additions": additions or [], "checks": []}


@pytest.fixture
def prepared():
    return prepare_plan(demo(), "RDC", ["VDI", "SSI", "CCTV", "CTRL_ACCES"], "cabling")


def device_ref(prepared, code):
    level = getlevel(prepared.baseline, prepared.level_id)
    device = next(d for d in level["devices"] if d["symbol_code"] == code)
    ref = next(key for key, value in prepared.devices.items() if value == device["id"])
    return ref, device


def test_review_excludes_coordinates_names_files_and_source_ids():
    scene = validate_scene(demo())
    scene["name"] = "PRIVATE_CUSTOMER_NAME"
    scene["project_id"] = "SECRET_PROJECT_ID"
    level = scene["levels"][0]
    level["architecture"]["rooms"][0]["name"] = "CONFIDENTIAL_ROOM"
    level["source"] = {"id": "a" * 32, "name": "PRIVATE_ARCHITECT_FILE.pdf", "ext": ".pdf", "page": 1}
    level["base_image"] = {"data": "data:image/png;base64,cHJpdmF0ZQ==", "width": 3, "height": 3}
    context = review_context(scene, "RDC", "Quels points vérifier ?")
    serialized = json.dumps(context)
    for private in ("PRIVATE_CUSTOMER_NAME", "SECRET_PROJECT_ID", "CONFIDENTIAL_ROOM", "PRIVATE_ARCHITECT_FILE", "a" * 32,
                    "data:image", '"position"', '"polygon"', '"cable_trays"', '"wall_id"'):
        assert private not in serialized
    assert context["summary"]["device_counts_by_lot"]["SSI"] > 0


def test_plan_sends_geometry_only_for_active_level_with_anonymous_references():
    scene = demo()
    scene["name"] = "PRIVATE_PROJECT"
    scene["levels"][0]["architecture"]["rooms"][0]["name"] = "PRIVATE_ROOM"
    scene["levels"][0]["source"] = {"id": "a" * 32, "ext": ".pdf", "name": "PRIVATE_SOURCE", "page": 1}
    before = copy.deepcopy(scene)
    prepared = prepare_plan(scene, "RDC", ["CCTV"], "coverage")
    serialized = json.dumps(prepared.context)
    for private in ("PRIVATE_PROJECT", "PRIVATE_ROOM", "PRIVATE_SOURCE", "a" * 32, '"project_id"', '"name"'):
        assert private not in serialized
    assert prepared.context["rooms"][0]["ref"] == "room_1"
    assert prepared.context["walls"][0]["p1"] == before["levels"][0]["architecture"]["walls"][0]["p1"]
    assert scene == before


def test_outside_duplicate_and_fixed_device_moves_are_rejected(prepared):
    ref, device = device_ref(prepared, "DOME")
    door_ref, door_device = device_ref(prepared, "DM")
    move = {"device_ref": ref, "x": -999.0, "y": -999.0, "rotation_deg": 10.0, "reason": "x"}
    fixed = {"device_ref": door_ref, "x": 1.0, "y": 1.0, "rotation_deg": 10.0, "reason": "x"}
    candidate, accepted, rejected = apply_model_edits(prepared, output([move, move, fixed]))
    assert not accepted and len(rejected) == 3
    assert "hors du local" in rejected[0]["reason"]
    assert "dupliquée" in rejected[1]["reason"]
    assert "verrouillée" in rejected[2]["reason"]
    resulting = next(d for d in candidate["levels"][0]["devices"] if d["id"] == device["id"])
    assert resulting["position"] == device["position"]


def test_manual_placements_survive_generation_and_cannot_be_moved_by_model():
    scene = demo()
    manual = add(scene["levels"][0], "DOME", 5, 4, 45, False, "r1")
    prepared = prepare_plan(scene, "RDC", ["CCTV"], "coverage")
    ref = next(key for key, value in prepared.devices.items() if value == manual["id"])
    candidate, accepted, rejected = apply_model_edits(prepared, output([
        {"device_ref": ref, "x": 4.0, "y": 4.0, "rotation_deg": 90.0, "reason": "Move manual device"}
    ]))
    assert not accepted and len(rejected) == 1
    current = next(d for d in candidate["levels"][0]["devices"] if d["id"] == manual["id"])
    for key in ("position", "rotation_deg", "mounting_height", "symbol_code", "generated"):
        assert current[key] == manual[key]


def test_valid_rotation_updates_cone_coverage_and_does_not_mutate_baseline(prepared):
    ref, device = device_ref(prepared, "DOME")
    original = copy.deepcopy(prepared.baseline)
    p = device["position"]
    candidate, accepted, rejected = apply_model_edits(prepared, output([
        {"device_ref": ref, "x": p["x"], "y": p["y"], "rotation_deg": (device["rotation_deg"] + 180) % 360,
         "reason": "Test de comparaison"}
    ]))
    assert len(accepted) == 1 and rejected == []
    metrics = measure(candidate, "RDC", prepared.lots)
    assert metrics["coverage_by_lot"]["CCTV"] < prepared.baseline_metrics["coverage_by_lot"]["CCTV"]
    assert prepared.baseline == original
    selected, reason = select_candidate(prepared.baseline_metrics, metrics, "coverage")
    assert selected is False and "couverture" in reason


def test_bad_rotation_is_measured_and_returns_honest_baseline(prepared):
    ref, device = device_ref(prepared, "DOME")
    p = device["position"]
    result = finish_plan(prepared, output([
        {"device_ref": ref, "x": p["x"], "y": p["y"], "rotation_deg": (device["rotation_deg"] + 180) % 360,
         "reason": "Orientation proposée"}
    ]), 17)
    assert result["client_revision"] == 17 and len(result["base_scene_hash"]) == 64
    assert result["requires_review"] is True
    assert result["selection"] == "deterministic_baseline"
    assert result["accepted_ai_changes"] == 0
    assert result["metrics"]["proposed"] == result["metrics"]["baseline"]
    assert result["evaluated_model_metrics"]["coverage_by_lot"]["CCTV"] < result["metrics"]["proposed"]["coverage_by_lot"]["CCTV"]


def test_useful_wall_socket_move_reduces_measured_cable_and_is_selected(prepared):
    candidates = [d for d in prepared.context["devices"] if d["symbol_code"] == "RJ45" and d["room_ref"] == "room_1"]
    # The first top-wall outlet can move to the bottom wall near the corridor.
    device = next(d for d in candidates if d["position"]["y"] < 1)
    result = finish_plan(prepared, output([{"device_ref": device["ref"], "x": 4.8, "y": 5.8,
        "rotation_deg": 0.0, "reason": "Rapprocher la prise du chemin de câbles en circulation."}]), 2)
    assert result["selection"] == "model_refinement"
    assert result["accepted_ai_changes"] == 1
    assert result["metrics"]["proposed"]["cable_length_m"] < result["metrics"]["baseline"]["cable_length_m"]
    assert result["metrics"]["proposed"]["coverage_by_lot"] == result["metrics"]["baseline"]["coverage_by_lot"]
    assert any(item["source"] == "model" and item["action"] == "move" for item in result["changes"])


def test_additions_must_match_selected_lot_room_and_spacing(prepared):
    result, accepted, rejected = apply_model_edits(prepared, output(additions=[
        {"symbol_code": "SPEAKER", "room_ref": "room_1", "x": 5.0, "y": 4.0, "rotation_deg": 0.0, "reason": "Wrong lot"},
        {"symbol_code": "DOME", "room_ref": "room_1", "x": 5.0, "y": 4.0, "rotation_deg": 0.0, "reason": "Wrong room"},
        {"symbol_code": "AP", "room_ref": "room_1", "x": 5.0, "y": 3.0, "rotation_deg": 0.0, "reason": "Collision"},
    ]))
    assert not accepted and len(rejected) == 3


@pytest.mark.parametrize("bad", [{"summary": "x", "moves": [], "additions": [], "checks": [], "execute": "command"},
    {"summary": "x", "moves": [{"device_ref": "device_1", "x": float("nan"), "y": 0.0, "rotation_deg": 0.0, "reason": "x"}], "additions": [], "checks": []},
    {"summary": "x", "moves": [], "additions": [], "checks": ["x" * 801]}])
def test_untrusted_output_is_bounded_and_extra_fields_rejected(bad):
    with pytest.raises(AIError) as error:
        validate_model_output("plan", bad)
    assert error.value.code == "AI_OUTPUT_SCHEMA"


def test_all_nine_lots_can_generate_without_ai_claiming_compliance():
    scene = demo()
    prepared = prepare_plan(scene, "RDC", ["VDI", "SSI", "CCTV", "CTRL_ACCES", "INTRUSION", "SONO", "GTB", "AV", "INTERPHONIE"], "balanced")
    result = finish_plan(prepared, output(), 0)
    assert {d["lot"] for d in result["candidate_scene"]["levels"][0]["devices"]} == set(prepared.lots)
    assert result["requires_review"] is True and result["selection"] == "deterministic_baseline"
    assert "aucune conformité" in result["limitations"][0]
