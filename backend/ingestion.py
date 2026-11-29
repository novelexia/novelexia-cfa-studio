"""Bounded local CAD/PDF ingestion; imports are candidates for human review."""
from __future__ import annotations

import base64
import os
from pathlib import Path
import subprocess
import tempfile
import uuid

import ezdxf
from ezdxf import units
from ezdxf.path import make_path
import fitz
from pydantic import ValidationError
from shapely.errors import GEOSException

from .engine import detect_rooms, level_blank, wall
from .schema import Architecture
from .pdf_evidence import pdf_evidence, label_imported_rooms

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_SEGMENTS = 5000
MAX_PDF_PAGES = 1000


def pdf_page(document, number):
    if document.needs_pass:
        raise ValueError("Le PDF est protégé par mot de passe.")
    if len(document) > MAX_PDF_PAGES or not 1 <= number <= len(document):
        raise ValueError(f"Page PDF hors limites ({len(document)} pages).")
    page = document[number - 1]
    if page.rect.is_empty or max(page.rect.width, page.rect.height) > 100_000:
        raise ValueError("Dimensions de page invalides.")
    return page


def render_reference(page):
    scale = min(2, 1800 / max(page.rect.width, page.rect.height))
    while True:
        pixels = page.get_pixmap(matrix=fitz.Matrix(scale, scale), colorspace=fitz.csRGB, alpha=False)
        data = pixels.tobytes("png")
        if len(data) <= 7_000_000:
            return "data:image/png;base64," + base64.b64encode(data).decode("ascii")
        scale *= .75


def pdf_walls(page, factor):
    # Plotted sheets can have hundreds of thousands of paths for hatching and symbols.
    # Check lightweight drawing bounds before expanding paths into editable objects.
    if len(page.get_bboxlog()) > MAX_SEGMENTS:
        return None
    walls, curves = [], 0
    rotation = page.rotation_matrix
    for drawing in page.get_drawings():
        for kind, *args in drawing["items"]:
            if kind == "l":
                points = args[:2]
            elif kind == "re":
                rect = args[0]
                points = [rect.tl, rect.tr, rect.br, rect.bl, rect.tl]
            elif kind == "qu":
                quad = args[0]
                points = [quad.ul, quad.ur, quad.lr, quad.ll, quad.ul]
            else:
                curves += 1
                continue
            projected = [point * rotation * factor for point in points]
            for a, b in zip(projected, projected[1:]):
                if a != b:
                    if len(walls) >= MAX_SEGMENTS:
                        return None
                    walls.append(wall(a, b))
    return walls, curves


def import_plan(raw: bytes, filename: str, directory: Path, page_number=1, layers=""):
    suffix = Path(filename).suffix.lower()
    if suffix not in (".pdf", ".dxf", ".dwg"):
        raise ValueError("Formats acceptés : PDF, DXF ou DWG.")
    if len(raw) > MAX_UPLOAD_BYTES or not raw:
        raise ValueError("Fichier vide ou supérieur à 25 Mo.")
    if len(filename) > 255:
        raise ValueError("Nom de fichier trop long.")
    token = uuid.uuid4().hex
    level = level_blank()
    level["calibrated"] = False
    level["source"] = {"id": token, "ext": suffix, "name": Path(filename).name, "page": page_number}
    notes, layer_names = [], []

    def segment(a, b, source_layer=None):
        if a == b:
            return
        if len(level["architecture"]["walls"]) >= MAX_SEGMENTS:
            raise ValueError("Trop de segments. Sélectionnez des calques ou simplifiez le plan (5 000 maximum).")
        value = wall(a, b)
        if source_layer is not None:
            value["source_layer"] = source_layer
        level["architecture"]["walls"].append(value)

    if suffix == ".pdf":
        if not raw.lstrip().startswith(b"%PDF-"):
            raise ValueError("Signature PDF invalide.")
        with fitz.open(stream=raw, filetype="pdf") as document:
            page = pdf_page(document, page_number)
            factor = .05  # Two-point metric calibration is mandatory.
            level["base_image"] = {
                "data": render_reference(page),
                "width": page.rect.width * factor, "height": page.rect.height * factor, "x": 0, "y": 0,
            }
            labels, level["scale_hint"] = pdf_evidence(page, level)
            vectors = pdf_walls(page, factor)
            if vectors is None:
                notes.append("Page très détaillée importée comme fond de plan. Tracez les locaux manuellement ou avec l’assistance IA.")
            else:
                walls, curves = vectors
                level["architecture"]["walls"] = walls
                if walls:
                    notes.append(f"{len(walls)} segments candidats. Calibrez le plan et vérifiez les murs et les ouvertures.")
                if curves:
                    notes.append(f"{curves} tracés courbes figurent uniquement sur le fond de plan.")
                if not walls:
                    notes.append("Fond de plan importé. Tracez les murs et locaux manuellement ou avec l’assistance IA.")
    else:
        with tempfile.TemporaryDirectory(prefix="cfa-cad-") as temp:
            input_dir, output_dir = Path(temp) / "in", Path(temp) / "out"
            input_dir.mkdir()
            output_dir.mkdir()
            source = input_dir / ("plan" + suffix)
            source.write_bytes(raw)
            if suffix == ".dwg":
                if not raw.startswith(b"AC10"):
                    raise ValueError("Signature DWG invalide.")
                executable = os.environ.get("ODA_CONVERTER", "")
                if not executable or not Path(executable).is_file():
                    raise ValueError("DWG : ODA File Converter n’est pas configuré. Importez un DXF.")
                try:
                    subprocess.run([executable, str(input_dir), str(output_dir), "ACAD2018", "DXF", "0", "1", "*.dwg"],
                                   check=True, timeout=90, capture_output=True)
                except (subprocess.SubprocessError, OSError) as error:
                    raise ValueError("Échec du convertisseur DWG local.") from error
                source = output_dir / "plan.dxf"
                if not source.is_file() or source.stat().st_size > MAX_UPLOAD_BYTES * 4:
                    raise ValueError("Le convertisseur n’a pas produit de DXF exploitable.")
            document = ezdxf.readfile(source)
            unit = document.header.get("$INSUNITS", 0)
            try:
                factor = units.conversion_factor(unit, units.M) if unit else 1
            except (ValueError, TypeError) as error:
                raise ValueError("Unités DXF non reconnues.") from error
            level["calibrated"] = bool(unit)
            level["source"]["insunits"] = int(unit)
            entities = list(document.modelspace())
            if len(entities) > 60_000:
                raise ValueError("Trop d’entités CAO ; simplifiez le dessin source.")
            layer_names = sorted({entity.dxf.layer for entity in entities})
            selected = {v.strip() for v in layers.split(",") if v.strip()}
            if selected and not selected.issubset(layer_names):
                raise ValueError("Un calque demandé est absent du dessin.")
            skipped = set()

            def pt(point):
                return float(point[0]) * factor, -float(point[1]) * factor

            for entity in entities:
                if selected and entity.dxf.layer not in selected:
                    continue
                kind = entity.dxftype()
                if kind == "LINE":
                    segment(pt(entity.dxf.start), pt(entity.dxf.end), entity.dxf.layer)
                elif kind in ("LWPOLYLINE", "POLYLINE", "ARC", "CIRCLE"):
                    try:
                        path = make_path(entity)
                    except (TypeError, ValueError):
                        skipped.add(kind)
                        continue
                    last = None
                    for vertex in path.flattening(max(.005 / factor, .0001), segments=8):
                        if last is not None:
                            segment(pt(last), pt(vertex), entity.dxf.layer)
                        last = vertex
                elif kind not in ("TEXT", "MTEXT", "POINT"):
                    skipped.add(kind)
            notes.append(f"DXF : INSUNITS={unit}. Lignes et polylignes candidates ; les unités CAO sont converties en mètres.")
            if skipped:
                notes.append("Entités non interprétées : " + ", ".join(sorted(skipped)) + ". Vérifiez les blocs, portes et fenêtres.")
            if not unit:
                notes.append("Dessin sans unités : calibrage métrique obligatoire.")
    if suffix == ".pdf" and level["architecture"]["walls"]:
        architecture = level["architecture"]
        try:
            architecture["rooms"] = detect_rooms(level)
            label_imported_rooms(level, labels)
            Architecture.model_validate(architecture)
        except (GEOSException, ValidationError):
            architecture.update(walls=[], rooms=[])
            notes = ["Contours trop complexes pour l’édition. La page complète est disponible comme fond de plan."]
    elif level["architecture"]["walls"]:
        level["architecture"]["rooms"] = detect_rooms(level)
    level["reviewed"] = False
    directory.mkdir(parents=True, exist_ok=True)
    (directory / (token + suffix)).write_bytes(raw)
    return {"level": level, "notes": notes, "layers": layer_names}
