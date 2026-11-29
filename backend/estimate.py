"""Equipment, installation and drawing fees for a Burkina Faso project, in whole XOF."""
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP

from .engine import CATALOG
from .equipment_catalog import book


def francs(amount):
    return int(Decimal(str(amount)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def project_estimate(scene):
    catalogue = book()
    settings = {**catalogue['defaults'], 'items': {}, **(scene.get('estimate') or {})}
    devices = [d for level in scene["levels"] for d in level["devices"]]
    rows = []
    for code, qty in sorted(Counter(d["symbol_code"] for d in devices).items()):
        product = next((p for p in catalogue["products"] if p["symbol"] == code), None)
        line = settings["items"].get(code) or {
            **catalogue["allowances"][code], "basis": "allowance",
            "reference": product["manufacturer"]+" · "+product["reference"] if product else "",
            "source": product["url"] if product else "", "price_date": ""}
        rows.append({**line, "code": code, "qty": qty, "label": CATALOG[code]["label"],
                     "material": qty*line["unit_xof"], "labour": francs(qty*line["minutes"]*settings["labour_xof_hour"]/60)})
    metres = lighting_metres = 0
    for level in scene["levels"]:
        if level["calibrated"]:
            for d in level["devices"]:
                length = d["cable"]["calc_length_m"] or 0
                if level.get("wired_lighting") and d["symbol_code"] == "LIGHT":
                    lighting_metres += length
                else:
                    metres += length
    lighting_metres += settings["lighting_cable_m"]
    routed_cable = francs(metres*settings['cable_xof_m'])
    lighting_cable = francs(lighting_metres*settings['lighting_cable_xof_m'])
    cable = routed_cable + lighting_cable
    extras = [{**r, "material": r["qty"]*r["unit_xof"],
               "labour": francs(r["qty"]*r["minutes"]*settings["labour_xof_hour"]/60)} for r in settings.get("extras", [])]
    labour = sum(r["labour"] for r in rows + extras)
    supplies = sum(r["material"] for r in rows + extras)
    design = francs(settings["design_hours"]*settings["design_xof_hour"])
    subtotal = cable+labour+supplies+design
    tax = francs(subtotal*settings["tax_percent"]/100)
    return dict(rows=rows, extras=extras, cable=cable, routedCable=routed_cable, lightingCable=lighting_cable, lightingMetres=lighting_metres, cableMetres=metres, labour=labour, supplies=supplies, design=design,
                subtotal=subtotal, tax=tax, total=subtotal+tax, settings=settings,
                unrouted=sum(bool(d["cable"]["type"]) and (not l["calibrated"] or d["cable"]["calc_length_m"] is None) for l in scene["levels"] for d in l["devices"]))
