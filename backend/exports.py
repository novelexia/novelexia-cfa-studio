"""Native engineering deliverables; all outputs are marked as pre-study."""
from __future__ import annotations

from collections import Counter
import base64
import io
import json
from math import dist
from pathlib import Path
import re
import zipfile

import ezdxf
from ezdxf import units
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from reportlab.lib.colors import HexColor
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from PIL import Image

from .architectural_lines import architecture_paths, room_dimensions
from .report_tables import header, schedule_pages, quote_pages, standalone
from .estimate import project_estimate

from .engine import CATALOG, LOTS, coverage_points, poly, wall_lines

NOTICE = "PRÉ-ÉTUDE — implantations, couvertures et câbles à valider par un ingénieur."


def _text(value, maximum=200):
    return str(value).replace("\n", " ").replace("\r", " ")[:maximum]


def export_dxf(scene, level):
    document = ezdxf.new("R2013")
    document.units = units.M
    model = document.modelspace()
    document.layers.new("00_ARCHI_FOND", dxfattribs={"color": 8})
    document.layers.get("00_ARCHI_FOND").lock()
    for lot, (_, color) in LOTS.items():
        document.layers.new("CFA_" + lot, dxfattribs={"true_color": int(color[1:], 16)})
    for name, color in [("CFA_CHEMIN_CABLE", 30), ("CFA_CABLES", 4), ("CFA_LEGENDE", 7)]:
        document.layers.new(name, dxfattribs={"color": color})

    def xyz(point):
        return point[0], -point[1], point[2]

    for wall in level["architecture"]["walls"]:
        model.add_line(xyz(wall["p1"]), xyz(wall["p2"]), dxfattribs={"layer": "00_ARCHI_FOND"})
    for layer in ("LOCAUX","PORTES","FENETRES","MOBILIER"):
        document.layers.new("00_ARCHI_"+layer, dxfattribs={"color":8})
    for layer, path in architecture_paths(level):
        model.add_lwpolyline([(p[0],-p[1]) for p in path], dxfattribs={"layer":"00_ARCHI_"+layer,"elevation":level["elevation_z"]})
    for room in level["architecture"]["rooms"]:
        center = poly(room).representative_point()
        model.add_text(_text(room["name"]), dxfattribs={"height": .23, "insert": (center.x, -center.y, level["elevation_z"]), "layer": "00_ARCHI_FOND"})
    for code, definition in CATALOG.items():
        block = document.blocks.new("CFA_" + code)
        block.add_circle((0, 0), .16)
        block.add_text(definition["glyph"], dxfattribs={"height": .09, "insert": (-.08, -.035)})
        for index, key in enumerate(["TAG", "LOT", "CABLE_ID"]):
            block.add_attdef(key, insert=(.23, -.15 * index), height=.1,
                             dxfattribs={"flags": 0 if key == "TAG" else 1})
    for device in level["devices"]:
        position = device["position"]
        reference = model.add_blockref("CFA_" + device["symbol_code"],
                                       (position["x"], -position["y"], position["z"]),
                                       dxfattribs={"rotation": -device["rotation_deg"], "layer": "CFA_" + device["lot"]})
        reference.add_auto_attribs({"TAG": device["id"], "LOT": device["lot"],
                                   "CABLE_ID": "CB-" + device["id"] if device["cable"]["type"] else ""})
        route = device["cable"]["route"]
        # Horizontal cable portions remain LWPOLYLINEs. Vertical changes are
        # separate LINE entities so their actual absolute Z is not discarded.
        for first, second in zip(route, route[1:]):
            if abs(first[2] - second[2]) < 1e-6:
                if first[:2] != second[:2]:
                    model.add_lwpolyline([(first[0], -first[1]), (second[0], -second[1])],
                                         dxfattribs={"layer": "CFA_CABLES", "elevation": first[2]})
            else:
                model.add_line(xyz(first), xyz(second), dxfattribs={"layer": "CFA_CABLES"})
    for tray in level["cable_trays"]:
        points = tray["points"]
        if all(abs(p[2] - points[0][2]) < 1e-6 for p in points):
            model.add_lwpolyline([(p[0], -p[1]) for p in points], dxfattribs={
                "layer": "CFA_CHEMIN_CABLE", "elevation": points[0][2], "const_width": tray["width_mm"] / 1000})
        else:
            model.add_polyline3d([xyz(p) for p in points], dxfattribs={"layer": "CFA_CHEMIN_CABLE"})
    right = max([point[0] for w in level["architecture"]["walls"] for point in [w["p1"], w["p2"]]] + [0]) + 2
    legend = document.blocks.new("CFA_LEGENDE")
    legend.add_text("PRE-ETUDE / A VALIDER", dxfattribs={"height": .35})
    for index, (code, quantity) in enumerate(sorted(Counter(d["symbol_code"] for d in level["devices"]).items())):
        legend.add_blockref("CFA_" + code, (0, -.6 * (index + 1)))
        legend.add_text(f"{code}  x{quantity}", dxfattribs={"height": .2, "insert": (.5, -.6 * (index + 1))})
    model.add_blockref("CFA_LEGENDE", (right, 0, level["elevation_z"]), dxfattribs={"layer": "CFA_LEGENDE"})
    output = io.StringIO()
    document.write(output)
    return output.getvalue().encode("utf-8")


def export_xlsx(scene):
    workbook = Workbook()
    devices = workbook.active
    devices.title = "Nomenclature DPGF"
    devices.append(["Niveau", "Lot", "Code", "Désignation", "Quantité", "Statut", "Référence prévue"])
    cables = workbook.create_sheet("Carnet de câbles")
    cables.append(["Niveau", "Cable ID", "Origine", "Destination provisoire", "Type câble", "Longueur estimée (m)", "Statut"])
    assumptions = workbook.create_sheet("Hypothèses")
    assumptions.append(["Paramètre", "Valeur", "Vérification"])
    assumptions.append(["Statut", "Pré-étude uniquement", "Validation ingénieur requise"])
    for key, value in scene.get("rules", {}).items():
        assumptions.append([key, value, "Valeur de pré-étude, non certification"])
    references = {r["code"]: r["reference"] for r in project_estimate(scene)["rows"]}
    for level in scene["levels"]:
        for code, quantity in sorted(Counter(d["symbol_code"] for d in level["devices"]).items()):
            devices.append([level["level_id"], CATALOG[code]["lot"], code, CATALOG[code]["label"], quantity, "Pré-étude", references[code]])
        for device in level["devices"]:
            cable = device["cable"]
            if cable["type"]:
                cables.append([level["level_id"], "CB-" + device["id"], device["id"], cable.get("target_control") or cable["target_rack"] or "À affecter",
                               cable["type"], cable["calc_length_m"], cable["status"]])
    for sheet in workbook:
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions
        for cell in sheet[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="07152E")
            cell.alignment = Alignment(wrap_text=True)
        sheet.row_dimensions[1].height = 30
        for column in sheet.columns:
            sheet.column_dimensions[column[0].column_letter].width = min(48, max(17, max(len(str(cell.value or "")) for cell in column) + 3))
        for row in sheet.iter_rows(min_row=2):
            for cell in row:
                if isinstance(cell.value, str):
                    # User labels and cable types must remain literal cell text.
                    cell.data_type = "s"
                if row[0].row % 2 == 0:
                    cell.fill = PatternFill("solid", fgColor="F4F7FB")
        if sheet is cables:
            for cell in sheet["F"][1:]:
                cell.number_format = "0.00"
    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


def reference_image(data):
    try:
        raw = base64.b64decode(data.split(",",1)[1], validate=True)
        with Image.open(io.BytesIO(raw)) as image:
            if image.format != "PNG" or image.width*image.height>10_000_000:
                raise ValueError("Fond de plan trop grand ou invalide.")
            image.verify()
        return ImageReader(io.BytesIO(raw))
    except (OSError, ValueError, IndexError, Image.DecompressionBombError) as exc:
        raise ValueError("Fond de plan PNG illisible.") from exc


def export_pdf(scene, overlay=True):
    check_pdf_complexity(scene)
    sources = {}

    output = io.BytesIO()
    pdf = canvas.Canvas(output, pagesize=(1190, 842))
    pdf.setTitle("Novelexia CFA Studio — Pré-étude")
    sheets = []
    for level in scene["levels"]:
        sheets.append((level, None))
        for lot in LOTS:
            if any(d["lot"] == lot for d in level["devices"]):
                sheets.append((level, lot))
    for level, detail_lot in sheets:
        devices = [d for d in level["devices"] if not detail_lot or d["lot"] == detail_lot]
        title = f"{_text(scene['name'], 75)} | {_text(level['level_id'], 30)} | " + (LOTS[detail_lot][0] if detail_lot else "Synthèse")
        header(pdf,"CFA Studio · Plan d’implantation",title)
        pdf.setFillColor(HexColor("#B44D0A"))
        pdf.setFont("Helvetica-Bold", 12)
        pdf.drawString(35, 754, NOTICE)
        points = [point[:2] for w in level["architecture"]["walls"] for point in [w["p1"], w["p2"]]]
        points += [[d["position"]["x"], d["position"]["y"]] for d in level["devices"]]
        points += [v[:2] for r in level["architecture"]["rooms"] for v in r["polygon"]]
        paths=list(architecture_paths(level))
        points.extend(p[:2] for _,path in paths for p in path)
        points.extend(p[:2] for tray in level["cable_trays"] for p in tray["points"])
        image=level.get("base_image")
        if image and overlay:
            points.extend([(image["x"],image["y"]),(image["x"]+image["width"],image["y"]+image["height"])])
        points = points or [[0, 0], [1, 1]]
        x0, y0 = min(p[0] for p in points), min(p[1] for p in points)
        x1, y1 = max(p[0] for p in points), max(p[1] for p in points)
        factor = min(840 / max(1, x1 - x0), 550 / max(1, y1 - y0))
        tx = lambda x: 55 + (x - x0) * factor
        ty = lambda y: 680 - (y - y0) * factor
        walls = wall_lines(level)
        pdf.saveState()
        clipping = pdf.beginPath()
        clipping.rect(35, 85, 875, 630)
        pdf.clipPath(clipping, stroke=0, fill=0)
        if image and overlay:
            if level["level_id"] not in sources:
                sources[level["level_id"]]=reference_image(image["data"])
            pdf.saveState()
            pdf.setFillAlpha(.24)
            pdf.drawImage(sources[level["level_id"]],tx(image["x"]),ty(image["y"]+image["height"]),
                          image["width"]*factor,image["height"]*factor,mask="auto")
            pdf.restoreState()
        for layer,path in paths:
            pdf.setStrokeColor(HexColor("#BAC6D0" if layer in ("LOCAUX","MOBILIER") else "#62758B"))
            pdf.setLineWidth(.8)
            for a,b in zip(path,path[1:]):
                pdf.line(tx(a[0]),ty(a[1]),tx(b[0]),ty(b[1]))
        for device in devices if detail_lot else []:
            x, y = device["position"]["x"], device["position"]["y"]
            coverage = device["coverage"]
            color = HexColor(LOTS[device["lot"]][1])
            pdf.saveState()
            pdf.setStrokeColor(color)
            pdf.setFillColor(color)
            pdf.setStrokeAlpha(.36)
            pdf.setFillAlpha(.035)
            pdf.setLineWidth(.65)
            if coverage["type"] == "CONE":
                polygon = coverage_points(device, walls)
                if polygon:
                    shape = pdf.beginPath()
                    shape.moveTo(tx(polygon[0][0]), ty(polygon[0][1]))
                    for point in polygon[1:]:
                        shape.lineTo(tx(point[0]), ty(point[1]))
                    shape.close()
                    pdf.drawPath(shape, stroke=1, fill=1)
            elif coverage["type"] in ("CIRCLE", "ACOUSTIC"):
                import math
                radius = coverage.get("range_m", 0)
                if coverage["type"] == "ACOUSTIC":
                    radius = max(0, (device["mounting_height"] - 1.2) * math.tan(math.radians(coverage.get("dispersion_deg", 90) / 2)))
                if radius:
                    pdf.circle(tx(x), ty(y), radius * factor, stroke=1, fill=1)
            pdf.restoreState()
        pdf.setStrokeColor(HexColor("#F28B31"))
        pdf.setLineWidth(2)
        for tray in level["cable_trays"]:
            for first, second in zip(tray["points"], tray["points"][1:]):
                pdf.line(tx(first[0]), ty(first[1]), tx(second[0]), ty(second[1]))
        pdf.saveState()
        pdf.setDash(2, 3)
        pdf.setStrokeAlpha(.35)
        pdf.setLineWidth(.45)
        for device in devices if detail_lot else []:
            pdf.setStrokeColor(HexColor(LOTS[device["lot"]][1]))
            for first, second in zip(device["cable"]["route"], device["cable"]["route"][1:]):
                pdf.line(tx(first[0]), ty(first[1]), tx(second[0]), ty(second[1]))
        pdf.restoreState()
        pdf.setStrokeColor(HexColor("#38465B"))
        pdf.setLineWidth(2)
        for wall in level["architecture"]["walls"]:
            pdf.line(tx(wall["p1"][0]), ty(wall["p1"][1]), tx(wall["p2"][0]), ty(wall["p2"][1]))
        scale = 1 if level["calibrated"] else None
        if not scale and (hint := level.get("scale_hint")):
            span = dist(hint["start"][:2],hint["end"][:2])
            scale = hint["metres"]/span if span else None
        for room in level["architecture"]["rooms"]:
            polygon = poly(room)
            center = polygon.representative_point()
            pdf.setFont("Helvetica", 9)
            pdf.setFillColor(HexColor("#627087"))
            pdf.drawCentredString(tx(center.x), ty(center.y) + 13, _text(room["name"], 50))
            if scale:
                w,h = room_dimensions(room,scale)
                pdf.setFont("Helvetica", 7)
                pdf.drawCentredString(tx(center.x), ty(center.y)+4, ("" if level["calibrated"] else "~ ")+f"{w:.1f} × {h:.1f} m")
        for device in devices:
            x, y = tx(device["position"]["x"]), ty(device["position"]["y"])
            pdf.setFillColor(HexColor("#FFFFFF"))
            pdf.setStrokeColor(HexColor(LOTS[device["lot"]][1]))
            pdf.circle(x, y, 7, stroke=1, fill=1)
            pdf.setFillColor(HexColor(LOTS[device["lot"]][1]))
            pdf.setFont("Helvetica-Bold", 5.7)
            pdf.drawCentredString(x, y - 2, CATALOG[device["symbol_code"]]["glyph"])
            if detail_lot:
                pdf.setFont("Helvetica", 7)
                pdf.drawString(x + 9, y + 4, _text(device["id"], 25))
        pdf.restoreState()
        pdf.setFillColor(HexColor("#07152E"))
        pdf.setFont("Helvetica-Bold", 14)
        pdf.drawString(950, 715, "Synthèse par lot")
        quantities = Counter(d["lot"] for d in devices)
        yy = 690
        for lot, (label, color) in LOTS.items():
            pdf.setFillColor(HexColor(color))
            pdf.rect(950, yy - 2, 8, 8, fill=1, stroke=0)
            pdf.setFillColor(HexColor("#07152E"))
            pdf.setFont("Helvetica", 10)
            pdf.drawString(964, yy, label[:30])
            pdf.drawRightString(1155, yy, str(quantities[lot]))
            yy -= 25
        pdf.setFont("Helvetica", 10)
        length = sum(d["cable"]["calc_length_m"] or 0 for d in devices)
        missing = sum(bool(d["cable"]["type"]) and d["cable"]["calc_length_m"] is None for d in devices)
        review = sum(d["cable"]["status"] == "review_penetration" for d in devices)
        pdf.drawString(950, yy - 10, f"Câbles estimés : {length:.1f} m")
        pdf.drawString(950, yy - 30, f"Départs non routés : {missing}")
        pdf.drawString(950, yy - 50, f"Liaisons traversant un mur : {review}")
        if not level["calibrated"] or not level["reviewed"]:
            pdf.drawString(35,55,"Brouillon · géométrie ou échelle à confirmer.")
        pdf.drawString(35, 38, "Couvertures géométriques ; aucun calcul RF, acoustique ou de conformité SSI certifié.")
        pdf.showPage()
    schedule_pages(pdf,scene)
    pdf.save()
    return output.getvalue()


def check_pdf_complexity(scene):
    complexity = sum(sum(d["coverage"]["type"] == "CONE" for d in level["devices"]) * len(level["architecture"]["walls"])
                     for level in scene["levels"])
    if complexity > 30_000:
        raise ValueError("Plan trop complexe pour le PDF local. Réduisez le nombre de segments ou de caméras.")
def engineering_package(scene, source_directory: Path, overlay=True, study_issue=None):
    if any(not level["calibrated"] or not level["reviewed"] for level in scene["levels"]):
        raise ValueError("Tous les niveaux doivent être calibrés et revus avant export.")
    check_pdf_complexity(scene)
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for index, level in enumerate(scene["levels"]):
            archive.writestr(f"CFA-niveau-{index+1}.dxf", export_dxf(scene, level))
            source = level.get("source") or {}
            token, suffix = source.get("id", ""), source.get("ext", "")
            if re.fullmatch(r"[a-f0-9]{32}", token) and suffix in (".pdf", ".dxf", ".dwg"):
                source_path = source_directory / (token + suffix)
                if source_path.is_file():
                    archive.writestr(f"originals/level-{index+1}{suffix}", source_path.read_bytes())
        archive.writestr("CFA-nomenclature-cables.xlsx", export_xlsx(scene))
        archive.writestr("CFA-pre-etude.pdf", export_pdf(scene,overlay))
        archive.writestr("CFA-devis-XOF.pdf",standalone(scene,quote_pages))
        if study_issue is not None:
            number, pdf = study_issue
            archive.writestr(f"Etude-technique-R{number}.pdf", pdf)
        archive.writestr("scene.json", json.dumps(scene, ensure_ascii=False, indent=2))
        archive.writestr("LIRE-MOI.txt", (
            NOTICE + "\n\n"
            "DXF natif métrique avec blocs provisoires ; fond architectural reconstruit verrouillé, sans XREF. "
            "La bibliothèque CAO société et l’export DWG ne sont pas intégrés. "
            "Les fichiers originaux disponibles sont joints séparément.\n"
            "Longueurs indicatives : routage vers baie générique, réserves incluses, traversées de parois signalées. "
            "Les topologies SSI, audio et contrôle d’accès réelles doivent être définies avant exécution.\n"
            "Le PDF présente une synthèse par niveau, une page par lot et la nomenclature. Le devis en FCFA détaille matériel, pose et étude.\n"
        ))
    return output.getvalue()
