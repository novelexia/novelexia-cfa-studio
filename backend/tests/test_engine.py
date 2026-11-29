import copy
import io
import json
from pathlib import Path
import zipfile

import ezdxf
import fitz
from fastapi.testclient import TestClient
from openpyxl import load_workbook
import pytest
from shapely.geometry import LineString

from backend.app import app
from backend.engine import (
    CATALOG, DEFAULT_RULES, LOTS, add, coverage_points, demo, generate,
    level_blank, p3, poly, room, route,
)
from backend.ingestion import import_plan
from backend.schema import validate_scene


@pytest.fixture
def scene():
    return demo()


@pytest.fixture
def client(monkeypatch, tmp_path):
    from backend.auth import bootstrap_admin
    monkeypatch.setenv("CFA_DATA_DIR", str(tmp_path))
    monkeypatch.delenv("CFA_DATABASE_PATH", raising=False)
    monkeypatch.setenv("CFA_COOKIE_SECURE", "false")
    monkeypatch.setenv("CFA_PUBLIC_ORIGIN", "http://testserver")
    bootstrap_admin("engine@example.test", "unit-test-password-2026", "Engine tests")
    with TestClient(app, headers={"Origin": "http://testserver"}) as browser:
        response = browser.post("/api/account/login", json={"email": "engine@example.test", "password": "unit-test-password-2026"})
        assert response.status_code == 200
        browser.headers["X-CSRF-Token"] = response.json()["csrf_token"]
        yield browser


def test_demo_xyz_and_schema(scene):
    validated = validate_scene(scene)
    level = validated["levels"][0]
    assert len(level["architecture"]["rooms"]) == 7
    assert all(len(w["p1"]) == len(w["p2"]) == 3 for w in level["architecture"]["walls"])
    assert all(d["position"]["z"] == pytest.approx(level["elevation_z"] + d["mounting_height"]) for d in level["devices"])


def test_all_lots_idempotence_and_manual_retention(scene):
    generate(scene, "RDC", list(LOTS))
    level = scene["levels"][0]
    assert {d["lot"] for d in level["devices"]} == set(LOTS)
    count = len(level["devices"])
    generate(scene, "RDC", list(LOTS))
    assert len(level["devices"]) == count
    manual = add(level, "RJ45", 2, 2)
    generate(scene, "RDC", ["VDI"])
    assert manual in level["devices"]
    assert all(d["cable"]["calc_length_m"] is None for d in level["devices"])


def test_generation_requires_calibration_and_room_review(scene, client):
    scene["levels"][0]["calibrated"] = False
    assert client.post("/api/generate", json={"scene": scene, "lots": ["SSI"]}).status_code == 422
    scene["levels"][0]["calibrated"] = True
    scene["levels"][0]["reviewed"] = False
    assert client.post("/api/generate", json={"scene": scene, "lots": ["SSI"]}).status_code == 422
    scene["levels"][0]["reviewed"] = True
    scene["levels"][0]["architecture"]["rooms"][0]["type"] = "UNASSIGNED"
    assert client.post("/api/generate", json={"scene": scene, "lots": ["SSI"]}).status_code == 422


def test_generation_respects_room_height(scene):
    level = scene["levels"][0]
    level["architecture"]["rooms"][0]["ceiling_height"] = 4.1
    generate(scene, "RDC", ["SSI"])
    smoke = next(d for d in level["devices"] if d["symbol_code"] == "SMOKE" and d["room_id"] == "r1")
    assert smoke["mounting_height"] == pytest.approx(4.05)
    assert smoke["ceiling_height"] == 4.1


def test_ray_casting_stops_at_wall():
    level = level_blank()
    camera = add(level, "DOME", 0, 0)
    camera["coverage"].update(range_m=10, fov_deg=90)
    points = coverage_points(camera, [LineString([(2, -100), (2, 100)])])
    assert all(x <= 2.000001 for x, y in points)
    assert points[46][0] == pytest.approx(2)


def test_known_route_includes_two_vertical_drops_and_service_loop():
    level = level_blank()
    scene = {"levels": [level], "rules": DEFAULT_RULES}
    outlet = add(level, "RJ45", 0, 0)
    add(level, "RACK", 10, 0)
    level["cable_trays"] = [{"id": "ct1", "points": [[0, 1, 2.75], [10, 1, 2.75]], "width_mm": 300}]
    route(scene, "RDC")
    assert outlet["cable"]["calc_length_m"] == pytest.approx(12 + 2.45 + 2.75 + 2)
    assert outlet["cable"]["route"][0] == [0, 0, .3]
    assert outlet["cable"]["route"][-1] == [10, 0, 0]


def test_crossing_trays_connect_only_at_same_elevation():
    level = level_blank()
    scene = {"levels": [level], "rules": DEFAULT_RULES}
    outlet = add(level, "RJ45", 0, .2)
    add(level, "RACK", 5, 5)
    level["cable_trays"] = [
        {"id": "a", "points": [[0, 0, 2.75], [10, 0, 2.75]], "width_mm": 300},
        {"id": "b", "points": [[5, -5, 4], [5, 5, 4]], "width_mm": 300},
    ]
    route(scene, "RDC")
    assert outlet["cable"]["calc_length_m"] is None
    for point in level["cable_trays"][1]["points"]:
        point[2] = 2.75
    route(scene, "RDC")
    assert outlet["cable"]["calc_length_m"] is not None


def test_missing_trays_clear_stale_routes(scene):
    level = scene["levels"][0]
    assert any(d["cable"]["calc_length_m"] is not None for d in level["devices"])
    level["cable_trays"] = []
    route(scene, "RDC")
    assert all(d["cable"]["calc_length_m"] is None for d in level["devices"])


def test_schema_rejects_invalid_lot_duplicate_and_broken_z(scene, client):
    bad = copy.deepcopy(scene)
    bad["levels"][0]["devices"][0]["lot"] = "TYPO"
    assert client.post("/api/route", json={"scene": bad}).status_code == 422
    bad = copy.deepcopy(scene)
    bad["levels"][0]["devices"].append(copy.deepcopy(bad["levels"][0]["devices"][0]))
    assert client.post("/api/route", json={"scene": bad}).status_code == 422
    bad = copy.deepcopy(scene)
    bad["levels"][0]["devices"][0]["position"]["z"] += 100
    assert client.post("/api/export", json={"scene": bad}).status_code == 422


def test_schema_rejects_invalid_polygon_and_rule(scene, client):
    bad = copy.deepcopy(scene)
    bad["levels"][0]["architecture"]["rooms"][0]["polygon"] = [[0, 0, 0], [1, 1, 0], [1, 0, 0], [0, 1, 0]]
    assert client.post("/api/generate", json={"scene": bad, "lots": ["SSI"]}).status_code == 422
    scene["rules"]["speaker_dispersion"] = 180
    assert client.post("/api/generate", json={"scene": scene, "lots": ["SONO"]}).status_code == 422


def test_dxf_millimetres_and_closed_room(tmp_path):
    document = ezdxf.new()
    document.units = 4
    document.modelspace().add_lwpolyline([(0, 0), (4000, 0), (4000, 3000), (0, 3000)], close=True)
    buffer = io.StringIO()
    document.write(buffer)
    result = import_plan(buffer.getvalue().encode(), "example.dxf", tmp_path)
    level = result["level"]
    assert level["calibrated"]
    assert not level["reviewed"]
    assert poly(level["architecture"]["rooms"][0]).area == pytest.approx(12)
    assert len(list(tmp_path.iterdir())) == 1


def test_dxf_layer_filter_rejects_unknown(tmp_path):
    document = ezdxf.new()
    document.modelspace().add_line((0, 0), (4, 3))
    buffer = io.StringIO()
    document.write(buffer)
    with pytest.raises(ValueError, match="calque"):
        import_plan(buffer.getvalue().encode(), "example.dxf", tmp_path, layers="nonexistent")
    assert not list(tmp_path.iterdir())


def test_vector_pdf_and_raster_fallback(client):
    document = fitz.open()
    page = document.new_page(width=200, height=200)
    page.draw_rect(fitz.Rect(10, 10, 100, 100))
    result = client.post("/api/import", files={"file": ("plan.pdf", document.tobytes())})
    assert result.status_code == 200
    level = result.json()["level"]
    assert not level["calibrated"]
    assert len(level["architecture"]["walls"]) == 4
    assert level["base_image"]["data"].startswith("data:image/png;base64,")
    blank = fitz.open()
    blank.new_page(width=200, height=200)
    result = client.post("/api/import", files={"file": ("scan.pdf", blank.tobytes())})
    assert result.status_code == 200
    assert result.json()["level"]["architecture"]["walls"] == []
    assert "manuellement" in result.json()["notes"][-1]


@pytest.mark.parametrize("one_path", [True, False])
def test_dense_pdf_keeps_whole_page_without_partial_geometry(one_path, tmp_path, monkeypatch):
    from backend import ingestion
    monkeypatch.setattr(ingestion, "MAX_SEGMENTS", 4)
    with fitz.open() as document:
        document.new_page()
        page = document.new_page(width=200, height=100)
        shape = page.new_shape()
        for y in range(10, 90, 10):
            shape.draw_line((10, y), (90, y))
            if not one_path:
                shape.finish()
        shape.finish()
        shape.commit()
        raw = document.tobytes()
    result = import_plan(raw, "floors.pdf", tmp_path, 2)
    level = result["level"]
    assert level["source"]["page"] == 2
    assert (tmp_path / (level["source"]["id"] + ".pdf")).read_bytes() == raw
    assert level["base_image"]["width"] == 10 and level["base_image"]["height"] == 5
    assert level["base_image"]["data"].startswith("data:image/png;base64,")
    assert level["architecture"] == {"walls": [], "doors": [], "rooms": [], "windows": [], "furniture": []}
    assert level["calibrated"] is False and level["reviewed"] is False
    assert "fond de plan" in result["notes"][0]


def test_pdf_with_too_many_candidate_rooms_still_imports(tmp_path):
    with fitz.open() as document:
        page = document.new_page(width=600, height=600)
        shape = page.new_shape()
        for index in range(501):
            x, y = index % 25 * 22, index // 25 * 22
            shape.draw_rect(fitz.Rect(x, y, x + 18, y + 18))
        shape.finish()
        shape.commit()
        result = import_plan(document.tobytes(), "details.pdf", tmp_path)
    assert result["level"]["base_image"]["data"].startswith("data:image/png;base64,")
    assert result["level"]["architecture"] == {"rooms": [], "walls": [], "doors": [], "windows": [], "furniture": []}


def test_unsupported_dwg_and_invalid_signature(client, monkeypatch):
    monkeypatch.delenv("ODA_CONVERTER", raising=False)
    result = client.post("/api/import", files={"file": ("plan.dwg", b"AC1032\0test")})
    assert result.status_code == 422
    assert "ODA" in result.json()["detail"]
    result = client.post("/api/import", files={"file": ("plan.pdf", b"not a pdf")})
    assert result.status_code == 422


def test_session_guard_and_public_health(client, scene):
    assert client.get("/health").status_code == 200
    assert client.get("/api/bootstrap").status_code == 200
    client.cookies.clear()
    assert client.get("/api/bootstrap").status_code == 401
    assert client.get("/api/bootstrap", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.post("/api/generate", json={"scene": scene, "lots": ["SSI"]}).status_code == 401


def test_origin_and_content_length_boundary(client, scene):
    response = client.post("/api/generate", json={"scene": scene, "lots": ["SSI"]}, headers={"Origin": "https://untrusted.example"})
    assert response.status_code == 403
    response = client.post("/api/generate", content=b"{}", headers={"Content-Type": "application/json", "Content-Length": str(29 * 1024 * 1024)})
    assert response.status_code == 413


def test_export_native_files_and_literal_cell_text(client, scene):
    scene["levels"][0]["devices"][0]["cable"]["type"] = '=HYPERLINK("https://example.invalid")'
    response = client.post("/api/export", json={"scene": scene})
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    archive = zipfile.ZipFile(io.BytesIO(response.content))
    assert archive.testzip() is None
    document = ezdxf.read(io.StringIO(archive.read("CFA-niveau-1.dxf").decode()))
    assert not document.audit().errors
    assert document.units == 6
    assert document.layers.get("00_ARCHI_FOND").is_locked()
    inserts = list(document.modelspace().query("INSERT"))
    assert len(inserts) == len(scene["levels"][0]["devices"]) + 1
    assert all(ref.has_attrib("TAG") and ref.has_attrib("LOT") and ref.has_attrib("CABLE_ID") for ref in inserts if ref.dxf.name != "CFA_LEGENDE")
    workbook = load_workbook(io.BytesIO(archive.read("CFA-nomenclature-cables.xlsx")))
    assert workbook.sheetnames == ["Nomenclature DPGF", "Carnet de câbles", "Hypothèses"]
    assert workbook["Carnet de câbles"]["E2"].data_type == "s"
    assert workbook["Carnet de câbles"]["E2"].value.startswith("=HYPERLINK")
    report = fitz.open(stream=archive.read("CFA-pre-etude.pdf"), filetype="pdf")
    assert len(report) == 6
    assert "Nomenclature" in report[-1].get_text()
    assert "CFA-devis-XOF.pdf" in archive.namelist()
    assert len(report[0].get_drawings()) > 20
    assert json.loads(archive.read("scene.json"))["name"] == scene["name"]


def test_export_requires_review(client, scene):
    scene["levels"][0]["reviewed"] = False
    assert client.post("/api/export", json={"scene": scene}).status_code == 422
