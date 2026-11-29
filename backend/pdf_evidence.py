"""Associate PDF text with floor geometry in the same coordinates as the rendered page."""
from bisect import bisect_left, bisect_right
import math
import re
from statistics import median
from typing import NamedTuple
import unicodedata

import pymupdf as fitz
from shapely.geometry import Point

from .engine import p3, poly

ROOM_LABELS = {
    "OFFICE": "Bureau", "MEETING": "Salle de réunion", "HALL": "Accueil", "WC": "WC",
    "GUARD": "Guérite", "WORKSHOP": "Atelier", "TECH": "Local technique", "CORRIDOR": "Circulation",
    "BEDROOM": "Chambre", "KITCHEN": "Cuisine", "LIVING": "Séjour", "OTHER": "Local",
    "BALCONY": "Balcon", "TERRACE": "Terrasse", "BATHROOM": "Salle de bains", "LAUNDRY": "Buanderie",
    "STORAGE": "Cellier", "GARAGE": "Garage", "STAIRS": "Escalier",
}
PATTERNS = {
    "GUARD": r"guerite|poste de garde", "TECH": r"local (?:technique|tehnique|tech\.)|salle serveur",
    "WC": r"w\.?\s*c\.?|toil(?:ette)?s?|sanitaires?",
    "BATHROOM": r"s\.?\s*d\.?\s*[be]\.?|salle (?:d.eau|de bains?)|douche",
    "WORKSHOP": r"atelier", "MEETING": r"(?:salle de )?(?:reunion|crise)", "OFFICE": r"bureaux?|br\s+dg|open space",
    "HALL": r"acc(?:ueil|euil)|hall", "CORRIDOR": r"deg(?:agement)?|couloir|circulation|ciruculation|sas",
    "BEDROOM": r"chambre", "KITCHEN": r"cuisine|cuisisne", "LIVING": r"salon|sejour|salle a mang(?:er|e)",
    "BALCONY": r"balcons?|loggia", "TERRACE": r"terrasses?|veranda", "LAUNDRY": r"buanderie|laverie",
    "STORAGE": r"cellier|reserve|rangement|rgmt|debarras|dressing", "GARAGE": r"garage|parking",
    "STAIRS": r"esc(?:alier)?s?\.?|cage d.escalier",
}
AREA = re.compile(r"(?:A\s*:\s*)?(\d+(?:[.,]\d+)?)\s*m\s*[²2]", re.I)
SCALE = re.compile(r"\b(?:éch(?:elle)?|ech(?:elle)?|scale)\.?\s*:?\s*1\s*[:/]\s*(\d{1,4})\b", re.I)


class Label(NamedTuple):
    position: Point
    name: str
    kind: str
    area_m2: float | None


def room_usage(label):
    normalized = "".join(c for c in unicodedata.normalize("NFKD", label.casefold()) if not unicodedata.combining(c))
    for usage, pattern in PATTERNS.items():
        if re.fullmatch(r"(?:" + pattern + r")(?:\s+[\w .-]{1,32})?\.?", normalized.replace("_", " ").strip()):
            return usage
    return None


def pdf_evidence(page, level):
    image, z = level["base_image"], level["elevation_z"]
    # Keep individual line positions. CAD plotters frequently group text from different rooms into one block.
    data = page.get_text("dict", flags=fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES)
    lines = []
    for block in data["blocks"]:
        for line in block.get("lines", []):
            text = " ".join(" ".join(s["text"] for s in line["spans"]).split())
            if text:
                lines.append((fitz.Rect(line["bbox"]), text))
            if len(lines) >= 12000:
                break
        if len(lines) >= 12000:
            break
    lines.sort(key=lambda line: line[0].y0)
    yy = [rect.y0 for rect, _ in lines]
    labels, scales = [], set()
    # A recognized bottom title block often repeats the architect and project names.
    footer = min((rect.y0 for rect, text in lines if rect.y0 > page.cropbox.height*.85
                  and re.search(r"signature ma[iî]tre|ma[iî]tre d.ouvrage|\bMOA\s*:", text, re.I)), default=math.inf)
    for rect, text in lines:
        scales.update(int(n) for n in SCALE.findall(text) if 5 <= int(n) <= 2000)
        if len(labels) >= 500 or rect.y0 >= footer-3:
            continue
        height = max(1, rect.height)
        near = lines[bisect_left(yy, rect.y0-1.4*height):bisect_right(yy, rect.y1+2.7*height)]
        name = AREA.sub("", text).strip()
        if name.casefold() in {"salle de", "local"}:
            continue
        if name.casefold() in {"réunion", "reunion", "technique"}:
            prefix = next((s for r,s in near if s.casefold() in {"salle de", "local"}
                           and abs(r.x0-rect.x0)<height and 0<rect.y0-r.y0<1.6*height), None)
            if prefix:
                name = prefix+" "+name
        usage = room_usage(name)
        if not usage:
            continue
        # An aligned separate number belongs to the room name, e.g. Chambre / 03.
        number = next((s for r,s in near if re.fullmatch(r"\d{1,3}", s)
                       and abs(r.x0-rect.x0)<height*.65 and 0<r.y0-rect.y0<1.8*height), "")
        if number:
            name += " "+number
        areas = [m for r,s in near if r.y0>=rect.y0 and r.x0<rect.x1+height
                 and r.x1>rect.x0-height and (m:=AREA.search(s))]
        pos = fitz.Point((rect.x0+rect.x1)/2, (rect.y0+rect.y1)/2) * page.rotation_matrix
        x = image["x"] + pos.x / page.rect.width * image["width"]
        y = image["y"] + pos.y / page.rect.height * image["height"]
        area = float(areas[0][1].replace(",",".")) if len(areas)==1 else None
        labels.append(Label(Point(x,y),name[:100],usage,area))
    hint = None
    if len(scales) == 1:
        denominator = scales.pop()
        hint = {"start": p3(image["x"], image["y"], z), "end": p3(image["x"]+image["width"], image["y"], z),
                "metres": round(page.rect.width * .0254 / 72 * denominator, 5),
                "label": f"Échelle imprimée 1/{denominator}"}
    if hint and hint['metres']>10000:
        hint = None
    return labels, hint


def label_in_polygon(polygon, labels):
    matches = [item for item in labels if polygon.contains(item.position)]
    return matches[0] if len(matches)==1 else None


def surface_scale(level, labels):
    ratios = []
    for room in level["architecture"]["rooms"]:
        outline = poly(room)
        match = label_in_polygon(outline, labels)
        if match and match.area_m2 and outline.area>0:
            ratios.append(math.sqrt(match.area_m2/outline.area))
    if len(ratios)<2:
        return None
    scale = median(ratios)
    consistent = [n for n in ratios if abs(n-scale)<=scale*.12]
    if len(consistent)<max(2,len(ratios)*.7):
        return None
    img,z=level["base_image"],level["elevation_z"]
    metres = round(img["width"]*median(consistent),4)
    if not 0 < metres <= 10000:
        return None
    return {"start":p3(img["x"],img["y"],z),"end":p3(img["x"]+img["width"],img["y"],z),
            "metres":metres,
            "label":f"Échelle estimée à partir de {len(consistent)} surfaces imprimées"}


def label_imported_rooms(level, labels):
    for room in level["architecture"]["rooms"]:
        match = label_in_polygon(poly(room), labels)
        if match:
            room["name"], room["type"] = match.name, match.kind
    if not level.get("scale_hint"):
        level["scale_hint"] = surface_scale(level, labels)
