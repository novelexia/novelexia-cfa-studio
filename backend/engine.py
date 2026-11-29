"""Deterministic CFA pre-study geometry, independent of frontend and AI.

Scene convention: metres; X right, Y down, absolute Z up. These heuristics do
not establish compliance with fire, electrical, acoustic or radio standards.
"""
from __future__ import annotations

import copy
import json
from pathlib import Path
import math
import uuid
from typing import Any

import networkx as nx
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union


LOTS = {
    "VDI": ("VDI / Réseaux", "#2474bc"),
    "SSI": ("Sécurité incendie", "#dc4245"),
    "CCTV": ("Vidéosurveillance", "#0c8a80"),
    "CTRL_ACCES": ("Contrôle d’accès", "#8753bb"),
    "INTRUSION": ("Intrusion", "#b56724"),
    "SONO": ("Sonorisation", "#ad4889"),
    "GTB": ("Domotique / GTB", "#467a38"),
    "AV": ("Visioconférence / AV", "#4d64bb"),
    "INTERPHONIE": ("Interphonie", "#64748b"),
    "ECLAIRAGE": ("Éclairage et commandes", "#a56408"),
}
DEFAULT_RULES = {
    "rj45_area": 10.0, "ap_radius": 15.0, "smoke_area": 60.0,
    "smoke_radius": 7.5, "service_loop": 2.0, "speaker_dispersion": 90.0,
}
CATALOG: dict[str, dict[str, Any]] = {}


def _entry(code, lot, label, glyph, height, coverage=None, cable="Cat6A S/FTP"):
    CATALOG[code] = {
        "lot": lot, "label": label, "glyph": glyph,
        "mounting_height": height,
        "coverage": coverage or {"type": "NONE"}, "cable_type": cable,
    }


def _circle(radius):
    return {"type": "CIRCLE", "range_m": radius}


def _cone(radius, fov):
    return {"type": "CONE", "range_m": radius, "fov_deg": fov}


_entry("RJ45", "VDI", "Prise double RJ45", "RJ", .3)
_entry("AP", "VDI", "Point d’accès Wi-Fi", "W", None, _circle(15))
_entry("RACK", "VDI", "Baie de brassage", "B", 0, cable="")
_entry("SMOKE", "SSI", "Détecteur optique", "D", None, _circle(7.5), "SSI CR1 (à valider)")
_entry("HEAT", "SSI", "Détecteur thermique", "T", None, _circle(5), "SSI CR1 (à valider)")
_entry("DM", "SSI", "Déclencheur manuel", "DM", 1.3, cable="SSI CR1 (à valider)")
_entry("SOUNDER", "SSI", "Diffuseur sonore / flash", "DS", 2.2, cable="SSI CR1 (à valider)")
_entry("DOME", "CCTV", "Caméra dôme fixe", "C", 2.7, _cone(12, 90))
_entry("BULLET", "CCTV", "Caméra bullet", "C", 2.7, _cone(20, 60))
_entry("PTZ", "CCTV", "Caméra PTZ", "P", 2.7, _cone(25, 90))
_entry("READER", "CTRL_ACCES", "Lecteur de badge", "L", 1.3)
_entry("LOCK", "CTRL_ACCES", "Ventouse", "V", 2.1, cable="2×1.5 mm² (à valider)")
_entry("EXIT", "CTRL_ACCES", "Bouton de sortie", "BS", 1.3)
_entry("DOOR", "CTRL_ACCES", "Contact de porte", "CP", 2.1)
_entry("CONTROLLER", "CTRL_ACCES", "Contrôleur d’accès", "CA", 1.5)
_entry("PIR", "INTRUSION", "Détecteur PIR", "PIR", 2.2, _cone(10, 90))
_entry("CONTACT", "INTRUSION", "Contact magnétique", "CM", 2.1)
_entry("KEYPAD", "INTRUSION", "Clavier intrusion", "CL", 1.4)
_entry("SIREN", "INTRUSION", "Sirène", "S", 2.2)
_entry("SPEAKER", "SONO", "Haut-parleur plafond", "HP", None,
       {"type": "ACOUSTIC", "dispersion_deg": 90}, "2×1.5 mm² (à valider)")
_entry("WALLSPK", "SONO", "Haut-parleur mural", "HP", 2.2, _cone(6, 90), "2×1.5 mm² (à valider)")
_entry("KNX", "GTB", "Capteur KNX / DALI", "K", None, _circle(4), "Bus KNX (à valider)")
_entry("THERMO", "GTB", "Thermostat", "TH", 1.5, cable="Bus GTB (à valider)")
_entry("ACTUATOR", "GTB", "Actionneur", "A", 1.5, cable="Bus GTB (à valider)")
_entry("SCREEN", "AV", "Écran salle de réunion", "E", 1.5, _cone(5, 60), "AV (à valider)")
_entry("HUB", "AV", "Hub / contrôleur AV", "H", .75)
_entry("MIC", "AV", "Microphone", "M", .75)
_entry("INTERCOM", "INTERPHONIE", "Platine vidéo", "I", 1.4, _cone(5, 90))
_entry("MONITOR", "INTERPHONIE", "Moniteur intérieur", "MI", 1.5)
_entry("GATEWAY", "GTB", "Passerelle domotique / IoT", "GW", 1.5, cable="")
_entry("LIGHT", "ECLAIRAGE", "Point lumineux", "PL", None, cable="")
_entry("SWITCH", "ECLAIRAGE", "Interrupteur marche / arrêt", "I/O", 1.1, cable="")
_entry("DIMMER", "ECLAIRAGE", "Variateur d’intensité", "VAR", 1.1, cable="")


def uid(prefix):
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


def p3(x, y, z=0):
    return [round(float(x), 6), round(float(y), 6), round(float(z), 6)]


def level_blank(name="RDC", z=0):
    return {
        "level_id": name, "elevation_z": z, "default_ceiling_height": 2.8,
        "architecture": {"walls": [], "doors": [], "rooms": [], "windows": [], "furniture": []},
        "devices": [], "cable_trays": [], "calibrated": True,
        "reviewed": False, "source": None, "base_image": None,
    }


def wall(a, b, z=0, wall_id=None):
    return {"id": wall_id or uid("w"), "p1": p3(*a[:2], z), "p2": p3(*b[:2], z),
            "thickness": .18, "height": 2.8}


def room(room_id, name, room_type, x, y, width, height, z=0):
    return {
        "id": room_id, "name": name, "type": room_type,
        "polygon": [p3(x, y, z), p3(x + width, y, z),
                    p3(x + width, y + height, z), p3(x, y + height, z)],
        "ceiling_height": 2.8,
    }


def getlevel(scene, level_id):
    for level in scene["levels"]:
        if level["level_id"] == level_id:
            return level
    raise ValueError("Niveau inconnu.")


def poly(room_value):
    return Polygon([v[:2] for v in room_value["polygon"]])


def wall_lines(level):
    return [LineString([w["p1"][:2], w["p2"][:2]])
            for w in level["architecture"]["walls"] if w["p1"][:2] != w["p2"][:2]]


def invalidate_routes(level):
    for device in level["devices"]:
        device["cable"].pop("target_control", None)
        device["cable"].update(route=[], calc_length_m=None, target_rack=None, status="unrouted")


def add(level, code, x, y, rotation=0, generated=False, room_id=None):
    if code not in CATALOG:
        raise ValueError("Symbole inconnu.")
    if len(level["devices"]) >= 4000:
        raise ValueError("Limite de 4 000 équipements par niveau atteinte.")
    if not all(math.isfinite(v) for v in [x, y, rotation]):
        raise ValueError("Position non finie.")
    definition = CATALOG[code]
    assigned_room = next((r for r in level["architecture"]["rooms"] if r["id"] == room_id), None)
    ceiling = (assigned_room or {}).get("ceiling_height", level["default_ceiling_height"])
    requested = definition["mounting_height"]
    height = max(0, min(ceiling, requested if requested is not None else ceiling - .05))
    occupied_ids = {d["id"] for d in level["devices"]}
    index = 1
    while f"{code}-{index:02}" in occupied_ids:
        index += 1
    result = {
        "id": f"{code}-{index:02}", "lot": definition["lot"], "symbol_code": code,
        "position": {"x": round(x, 6), "y": round(y, 6), "z": round(level["elevation_z"] + height, 6)},
        "rotation_deg": rotation % 360, "mounting_height": height, "ceiling_height": ceiling,
        "room_id": room_id, "generated": generated, "coverage": copy.deepcopy(definition["coverage"]),
        "cable": {"type": definition["cable_type"], "target_rack": None,
                  "calc_length_m": None, "route": [], "status": "unrouted"},
    }
    level["devices"].append(result)
    return result


def grid(polygon, area, radius=None):
    x0, y0, x1, y1 = polygon.bounds
    step = math.sqrt(area)
    if radius:
        step = min(step, radius * math.sqrt(2))
    cols = max(1, math.ceil((x1 - x0) / step))
    rows = max(1, math.ceil((y1 - y0) / step))
    if cols * rows > 3000:
        raise ValueError("Trop d’équipements calculés. Vérifiez l’échelle et les hypothèses.")
    candidates = [(x0 + (i + .5) * (x1 - x0) / cols,
                   y0 + (j + .5) * (y1 - y0) / rows)
                  for i in range(cols) for j in range(rows)]
    inside = [point for point in candidates if polygon.covers(Point(point))]
    return inside or [tuple(polygon.representative_point().coords[0])]


def generate(scene, level_id, requested_lots):
    level = getlevel(scene, level_id)
    if not level["calibrated"] or not level["reviewed"]:
        raise ValueError("Calibrez le plan et validez les murs et locaux avant de générer.")
    rooms = level["architecture"]["rooms"]
    if not rooms or any(r["type"] == "UNASSIGNED" for r in rooms):
        raise ValueError("Ajoutez des locaux et attribuez leur usage.")
    lots = set(requested_lots)
    if not lots or not lots.issubset(LOTS):
        raise ValueError("Sélection de lots invalide.")
    rules = {**DEFAULT_RULES, **scene.get("rules", {})}
    # Work on a copy so errors never leave the caller with half-generated content.
    working = copy.deepcopy(level)
    working["devices"] = [d for d in working["devices"] if not (d["generated"] and d["lot"] in lots)]

    def put(code, x, y, rotation=0, r=None):
        if r and code not in ("RJ45", "SCREEN", "THERMO", "DOME", "PIR", "SWITCH", "DIMMER"):
            boundary = poly(r)
            def clear(a, b):
                return all(math.hypot(a - d["position"]["x"], b - d["position"]["y"]) >= .40
                           for d in working["devices"])
            if not clear(x, y):
                for distance in (.45, .70, 1.0):
                    candidates = [(x + distance * math.cos(math.radians(angle)),
                                   y + distance * math.sin(math.radians(angle)))
                                  for angle in range(0, 360, 45)]
                    candidate = next((q for q in candidates if boundary.contains(Point(q)) and clear(*q)), None)
                    if candidate:
                        x, y = candidate
                        break
        return add(working, code, x, y, rotation, True, r and r["id"])

    for r in rooms:
        polygon = poly(r)
        if not polygon.is_valid or polygon.area < .05:
            raise ValueError(f"Contour de local invalide : {r['name']}")
        x, y = polygon.representative_point().coords[0]
        x0, y0, x1, y1 = polygon.bounds
        kind = r["type"]
        occupied = kind in ("OFFICE", "MEETING", "HALL", "CORRIDOR")
        if "VDI" in lots:
            if kind == "TECH":
                put("RACK", x, y, r=r)
            if kind in ("OFFICE", "MEETING"):
                count = math.ceil(polygon.area / rules["rj45_area"])
                if count > 1000:
                    raise ValueError("Trop de prises. Vérifiez l’échelle.")
                perimeter = polygon.buffer(-.20).boundary
                if perimeter.is_empty:
                    perimeter = polygon.boundary
                for i in range(count):
                    a, b = perimeter.interpolate((i + .5) / count, normalized=True).coords[0]
                    put("RJ45", a, b, r=r)
            if occupied:
                for a, b in grid(polygon, 2 * rules["ap_radius"] ** 2, rules["ap_radius"]):
                    put("AP", a, b, r=r)["coverage"]["range_m"] = rules["ap_radius"]
        if "SSI" in lots and kind not in ("BALCONY", "TERRACE"):
            for a, b in grid(polygon, rules["smoke_area"], rules["smoke_radius"]):
                put("SMOKE", a, b, r=r)["coverage"]["range_m"] = rules["smoke_radius"]
            if kind in ("CORRIDOR", "HALL"):
                put("SOUNDER", x, y, r=r)
        if ("CCTV" in lots and kind in ("HALL", "CORRIDOR", "TECH")) or ("INTRUSION" in lots and kind != "CORRIDOR"):
            corner = Point(x0 + .35, y0 + .35)
            corner = corner if polygon.contains(corner) else polygon.representative_point()
            a, b = corner.coords[0]
            angle = math.degrees(math.atan2(y - b, x - a))
            if "CCTV" in lots and kind in ("HALL", "CORRIDOR", "TECH"):
                put("DOME", a, b, angle, r)
            if "INTRUSION" in lots and kind not in ("CORRIDOR", "BALCONY", "TERRACE"):
                put("PIR", a, b, angle, r)
                if kind == "HALL":
                    put("KEYPAD", x, y, r=r)
                    put("SIREN", x, y, r=r)
        if "SONO" in lots and occupied:
            height = r.get("ceiling_height", working["default_ceiling_height"])
            radius = max(.5, (height - .05 - 1.2) * math.tan(math.radians(rules["speaker_dispersion"] / 2)))
            for a, b in grid(polygon, 2 * radius ** 2, radius):
                put("SPEAKER", a, b, r=r)["coverage"]["dispersion_deg"] = rules["speaker_dispersion"]
        if "ECLAIRAGE" in lots:
            put("LIGHT", x, y, r=r)
            entry = polygon.exterior.interpolate(polygon.exterior.project(Point(x0, y)))
            control = r.get('lighting_control') or level.get('lighting_control')
            code = 'DIMMER' if control == 'dimmer' else 'SWITCH'
            put(code, entry.x, entry.y, r=r)
        if "GTB" in lots and not any(d["symbol_code"] == "GATEWAY" for d in working["devices"]):
            destination = next((item for item in rooms if item["type"] == "TECH"), rooms[0])
            if r["id"] == destination["id"]:
                put("GATEWAY", x, y, r=r)
        if "GTB" in lots and occupied:
            put("KNX", x, y, r=r)
            point_on_wall = polygon.exterior.interpolate(polygon.exterior.project(Point(x0, y)))
            put("THERMO", point_on_wall.x, point_on_wall.y, r=r)
        if "GTB" in lots and kind == "TECH":
            put("ACTUATOR", x, y, r=r)
        if "CTRL_ACCES" in lots and kind == "TECH":
            put("CONTROLLER", x, y, r=r)
        if "AV" in lots and kind == "MEETING":
            screen_point = polygon.exterior.interpolate(polygon.exterior.project(Point(x, y0)))
            put("SCREEN", screen_point.x, screen_point.y, 90, r)
            put("HUB", x, y, r=r)
            put("MIC", x, y, r=r)
    for door in working["architecture"]["doors"]:
        x, y = door["position"][:2]
        angle = math.radians(door.get("rotation_deg", 0))
        u, v = math.cos(angle), math.sin(angle)
        normal_x, normal_y = -v, u
        if "SSI" in lots and door.get("is_exit"):
            put("DM", x + u * .65, y + v * .65)
        if "CTRL_ACCES" in lots and door.get("controlled"):
            for code, sign in (("READER", -1), ("EXIT", 1)):
                put(code, x + u * .65 + normal_x * .22 * sign, y + v * .65 + normal_y * .22 * sign)
            put("DOOR", x, y)
            put("LOCK", x + u * .25, y + v * .25)
        if "INTRUSION" in lots and door.get("exterior"):
            put("CONTACT", x, y)
        if "INTERPHONIE" in lots and door.get("exterior"):
            put("INTERCOM", x + normal_x * .35, y + normal_y * .35, door.get("rotation_deg", 0) + 90)
            put("MONITOR", x - normal_x * .60, y - normal_y * .60)
    invalidate_routes(working)
    level["devices"] = working["devices"]
    return scene


def coverage_points(device, walls, samples=90):
    """Sampled ray visibility clipped by actual wall segments, in world metres."""
    coverage = device["coverage"]
    x, y = device["position"]["x"], device["position"]["y"]
    radius = coverage.get("range_m", 0)
    if coverage["type"] != "CONE" or radius <= 0:
        return []
    points = [[x, y]]
    for index in range(samples + 1):
        angle = math.radians(device["rotation_deg"] - coverage["fov_deg"] / 2 + coverage["fov_deg"] * index / samples)
        ray = LineString([(x, y), (x + radius * math.cos(angle), y + radius * math.sin(angle))])
        reach = radius
        for line in walls:
            intersection = ray.intersection(line)
            if not intersection.is_empty:
                reach = min(reach, intersection.distance(Point(x, y)))
        points.append([x + reach * math.cos(angle), y + reach * math.sin(angle)])
    return points


def _segment_point(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t, 6) for i in range(3))


def _tray_graph(level):
    """Node intersections only where their interpolated elevations coincide."""
    segments = [(tuple(a), tuple(b)) for tray in level["cable_trays"]
                for a, b in zip(tray["points"], tray["points"][1:]) if math.dist(a, b) > 1e-7]
    splits = [{0.0, 1.0} for _ in segments]
    vectors = [tuple(y-x for x, y in zip(a, b)) for a, b in segments]
    def dot(u, v):
        return sum(a*b for a, b in zip(u, v))
    for i, (a, b) in enumerate(segments):
        u = vectors[i]
        for j in range(i+1, len(segments)):
            c, d = segments[j]
            if any(max(a[k], b[k])+1e-6 < min(c[k], d[k]) or max(c[k], d[k])+1e-6 < min(a[k], b[k]) for k in range(3)):
                continue
            v = vectors[j]
            w = tuple(x-y for x,y in zip(a,c))
            uu, vv, uv, uw, vw = dot(u,u), dot(v,v), dot(u,v), dot(u,w), dot(v,w)
            determinant = uu*vv-uv*uv
            pairs = [(0, vw/vv), (1, (vw+uv)/vv), (-uw/uu, 0), ((uv-uw)/uu, 1)]
            if abs(determinant)>1e-12*uu*vv:
                pairs.append(((uv*vw-vv*uw)/determinant, (uu*vw-uv*uw)/determinant))
            for ti,tj in pairs:
                if min(ti,tj)<-1e-7 or max(ti,tj)>1+1e-7:
                    continue
                ti,tj = max(0,min(ti,1)), max(0,min(tj,1))
                if math.dist(_segment_point(a,b,ti), _segment_point(c,d,tj)) < 1e-5:
                    splits[i].add(ti)
                    splits[j].add(tj)
    anchors = {}
    for device in level["devices"]:
        origin = tuple(device["position"][k] for k in ("x","y","z"))
        best_cost = math.inf
        for i, (a, b) in enumerate(segments):
            v = vectors[i]
            direction = v if math.hypot(*v[:2])<1e-7 else v[:2]
            t = max(0, min(1, dot(tuple(x-y for x,y in zip(origin,a)),direction)/dot(direction,direction)))
            p = _segment_point(a,b,t)
            cost = sum(abs(x-y) for x,y in zip(origin,p))
            if cost < best_cost-1e-7:
                index, fraction, anchor, best_cost = i, t, p, cost
        splits[index].add(fraction)
        anchors[device["id"]] = anchor
    graph = nx.Graph()
    for index, (a, b) in enumerate(segments):
        vertices = [_segment_point(a, b, t) for t in sorted(splits[index])]
        graph.add_nodes_from(vertices)
        for first, second in zip(vertices, vertices[1:]):
            if first != second:
                graph.add_edge(first, second, weight=math.dist(first, second))
    return graph, anchors


def _lighting_run(level, device):
    return level.get("wired_lighting") and device["symbol_code"] == "LIGHT"


def _suggest_infrastructure(level):
    endpoints = [d for d in level["devices"] if d["cable"]["type"] and d["symbol_code"] != "RACK" and not _lighting_run(level, d)]
    if not endpoints:
        return
    rooms = level["architecture"]["rooms"]
    corridor = next((r for r in rooms if r["type"] == "CORRIDOR"), None)
    rack = next((d for d in level["devices"] if d["symbol_code"] == "RACK"), None)
    if not rack:
        room = next((r for r in rooms if r["type"] == "TECH"), None) or corridor or next(iter(rooms), None)
        x, y = poly(room).representative_point().coords[0] if room else (endpoints[0]["position"]["x"], endpoints[0]["position"]["y"])
        rack = add(level, "RACK", x, y, generated=True, room_id=room["id"] if room else None)
    if level["cable_trays"]:
        return
    positions = [(d["position"]["x"], d["position"]["y"]) for d in level["devices"]
                 if (d["cable"]["type"] and not _lighting_run(level, d)) or d["symbol_code"] == "RACK"]
    footprint = corridor["polygon"] if corridor else positions
    def span(axis):
        values = [p[axis] for p in footprint]
        return max(values) - min(values)
    axis = 0 if span(0) >= span(1) else 1
    anchor = poly(corridor).representative_point().coords[0] if corridor else (rack["position"]["x"], rack["position"]["y"])
    along = [p[axis] for p in positions]
    start, end = min(along), max(along)
    z = level["elevation_z"] + level["default_ceiling_height"] - .05
    points = [p3(v, anchor[1], z) if axis == 0 else p3(anchor[0], v, z) for v in (start, max(end, start + .25))]
    level["cable_trays"].append(dict(id=uid("ct"), generated=True, width_mm=300, points=points))


def _measure(cable, target, points, walls, reserve):
    compact = [points[0]]
    for p in points[1:]:
        if math.dist(p, compact[-1]) <= 1e-7:
            continue
        if len(compact) >= 2:
            a, b = compact[-2:]
            if abs(math.dist(a, b) + math.dist(b, p) - math.dist(a, p)) < 1e-9:
                compact.pop()
        compact.append(p)
    length = sum(math.dist(a, b) for a, b in zip(compact, compact[1:])) + reserve
    penetration = any(LineString([a[:2], b[:2]]).crosses(wall)
                      for a, b in zip(compact, compact[1:]) if tuple(a[:2]) != tuple(b[:2]) for wall in walls)
    cable.update(target_rack=target["id"] if target["symbol_code"] == "RACK" else None,
                 target_control=target["id"] if target["symbol_code"] in ("SWITCH", "DIMMER") else None, calc_length_m=round(length, 2), route=[p3(*p) for p in compact],
                 status="review_penetration" if penetration else "estimated")


def route(scene, level_id, *, propose=False):
    level = getlevel(scene, level_id)
    if not level["calibrated"]:
        raise ValueError("Calibrez le niveau avec une distance connue avant de calculer le câblage.")
    command_cable = "Commande d’éclairage filaire"
    for d in level["devices"]:
        cable = d["cable"]
        if _lighting_run(level, d):
            cable["type"] = cable["type"] or command_cable
        elif d["symbol_code"] == "LIGHT" and (cable.get("target_control") or cable["type"] == command_cable):
            cable["type"] = ""
            cable.pop("override", None)
    if propose:
        _suggest_infrastructure(level)
    level["wiring_active"] = True
    invalidate_routes(level)
    racks = [d for d in level["devices"] if d["symbol_code"] == "RACK"]
    trays = [t for t in level["cable_trays"] if any(math.dist(a, b) > 1e-7 for a, b in zip(t["points"], t["points"][1:]))]
    walls = wall_lines(level)
    reserve = scene.get("rules", {}).get("service_loop", DEFAULT_RULES["service_loop"])
    controls = [d for d in level["devices"] if d["symbol_code"] in ("SWITCH", "DIMMER")]
    by_id = {d["id"]: d for d in racks + controls}
    rooms = [(r["id"], poly(r)) for r in level["architecture"]["rooms"]] if controls else []
    def room_of(d):
        return d.get("room_id") or next((key for key, shape in rooms if shape.covers(Point(d["position"]["x"], d["position"]["y"]))), None)
    def xyz(d):
        return tuple(d["position"][key] for key in ("x", "y", "z"))
    control_rooms = {d["id"]: room_of(d) for d in controls}
    for d in level["devices"]:
        cable = d["cable"]
        path = cable.get("override")
        if not cable["type"] or d["symbol_code"] == "RACK":
            cable["status"] = "not_applicable"
            cable.pop("override", None)
            continue
        target = by_id.get(path["target_id"]) if path else None
        light = _lighting_run(level, d)
        if target and (target["symbol_code"] in ("SWITCH", "DIMMER") if light else target["symbol_code"] == "RACK"):
            _measure(cable, target, [xyz(d), *path["via"], xyz(target)], walls, reserve)
            continue
        cable.pop("override", None)
        if light:
            room_id = room_of(d)
            candidates = [c for c in controls if room_id and control_rooms[c["id"]] == room_id]
            if candidates:
                a = xyz(d)
                target = min(candidates, key=lambda c: sum(abs(x-y) for x,y in zip(a, xyz(c))))
                b = xyz(target)
                _measure(cable, target, [a, (b[0], a[1], a[2]), (b[0], b[1], a[2]), b], walls, reserve)
    if not racks or not trays:
        return scene
    graph, anchors = _tray_graph(level)
    sink = "rack-destinations"
    destinations = {}
    def drop(origin, anchor):
        return [origin, (origin[0],origin[1],anchor[2]), (anchor[0],origin[1],anchor[2]), anchor]

    for rack in racks:
        anchor = anchors[rack["id"]]
        cost = sum(abs(x-y) for x,y in zip(xyz(rack),anchor))
        if anchor not in destinations or cost < graph[sink][anchor]["weight"]:
            destinations[anchor] = rack
            graph.add_edge(sink,anchor,weight=cost)
    parents, _ = nx.dijkstra_predecessor_and_distance(graph, sink, weight="weight")
    for device in level["devices"]:
        cable = device["cable"]
        if cable["status"] == "not_applicable" or cable.get("override") or _lighting_run(level, device):
            continue
        node = anchors[device["id"]]
        if node not in parents:
            continue
        points = drop(xyz(device),node)
        while parents[node][0] != sink:
            node = parents[node][0]
            points.append(node)
        rack = destinations[node]
        points.extend(reversed(drop(xyz(rack),node)))
        _measure(cable,rack,points,walls,reserve)
    return scene


def detect_rooms(level):
    outlines = list(polygonize(unary_union(wall_lines(level))))
    return [
        {"id": uid("r"), "name": f"Local {index + 1:02}", "type": "UNASSIGNED",
         "polygon": [p3(*point[:2], level["elevation_z"]) for point in list(polygon.exterior.coords)[:-1]],
         "ceiling_height": level["default_ceiling_height"]}
        for index, polygon in enumerate(outlines)
        if .5 < polygon.area <= 1_000_000 and not polygon.interiors
    ]


def demo():
    level = level_blank()
    level["reviewed"] = True
    rooms = [
        room("r1", "Open space", "OFFICE", 0, 0, 10, 6),
        room("r2", "Salle de réunion", "MEETING", 10, 0, 8, 6),
        room("r3", "Local technique", "TECH", 18, 0, 6, 6),
        room("r4", "Circulation", "CORRIDOR", 0, 6, 24, 2.5),
        room("r5", "Bureau 01", "OFFICE", 0, 8.5, 8, 5.5),
        room("r6", "Bureau 02", "OFFICE", 8, 8.5, 8, 5.5),
        room("r7", "Accueil", "HALL", 16, 8.5, 8, 5.5),
    ]
    segments = [((0, 0), (24, 0)), ((0, 0), (0, 6.7)), ((0, 7.9), (0, 14)),
                ((0, 14), (24, 14)), ((24, 0), (24, 10.3)), ((24, 11.5), (24, 14)),
                ((10, 0), (10, 6)), ((18, 0), (18, 6)), ((8, 8.5), (8, 14)), ((16, 8.5), (16, 14))]
    doors = []
    for y, openings in [(6, [4, 13, 21]), (8.5, [3, 11, 19])]:
        start = 0
        for x in openings:
            segments.append(((start, y), (x - .5, y)))
            start = x + .5
            doors.append({"id": f"d-{len(doors)+1}", "position": p3(x, y), "width": 1,
                          "rotation_deg": 0, "is_exit": False, "controlled": x == 21, "exterior": False})
        segments.append(((start, y), (24, y)))
    doors.extend([
        {"id": "d-main", "position": p3(0, 7.3), "width": 1.2, "rotation_deg": 90,
         "is_exit": True, "controlled": True, "exterior": True},
        {"id": "d-exit", "position": p3(24, 10.9), "width": 1.2, "rotation_deg": 90,
         "is_exit": True, "controlled": False, "exterior": True},
    ])
    level["architecture"] = {"walls": [wall(a, b, wall_id=f"w-{i+1}") for i, (a, b) in enumerate(segments)], "doors": doors, "rooms": rooms, "windows": [],
                             "furniture": json.loads((Path(__file__).parent/"examples/demo-furniture.json").read_text(encoding="utf-8"))}
    level["cable_trays"] = [
        {"id": "ct1", "points": [p3(.6, 7.25, 2.75), p3(23.4, 7.25, 2.75)], "width_mm": 300},
        {"id": "ct2", "points": [p3(21, 7.25, 2.75), p3(21, 3, 2.75)], "width_mm": 300},
    ]
    scene = {"schema_version": "0.1", "project_id": "demo-tertiaire",
             "name": "Bâtiment tertiaire — Démonstrateur", "scale_px_per_meter": 50,
             "coordinate_system": "metres_x_right_y_down_z_up", "rules": DEFAULT_RULES.copy(), "levels": [level]}
    generate(scene, "RDC", ["VDI", "SSI", "CCTV", "CTRL_ACCES"])
    route(scene, "RDC")
    return scene
