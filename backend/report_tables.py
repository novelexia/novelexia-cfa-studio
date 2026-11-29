"""Paginated estimate and equipment schedule sheets, shared by PDF downloads and ZIP."""
from collections import Counter
from functools import cache
import io
from pathlib import Path

import fitz
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from .engine import CATALOG, LOTS
from .estimate import project_estimate

PAGE = (1190, 842)


@cache
def wordmark():
    path = Path(__file__).resolve().parent.parent / "public/brand/novelexia-horizontal-dark.svg"
    with fitz.open(path) as doc:
        return ImageReader(io.BytesIO(doc[0].get_pixmap(matrix=fitz.Matrix(.6,.6), alpha=True).tobytes("png")))


def header(pdf, title, subtitle):
    pdf.setFillColor(HexColor("#07152E"))
    pdf.rect(0, 776, PAGE[0], 66, stroke=0, fill=1)
    pdf.drawImage(wordmark(), 34, 796, 155, 24.5, preserveAspectRatio=True, mask="auto")
    pdf.setFillColor(HexColor("#FFFFFF"))
    pdf.setFont("Helvetica-Bold", 17)
    pdf.drawString(218, 806, str(title)[:95])
    pdf.setFont("Helvetica", 10)
    pdf.drawString(218, 787, str(subtitle)[:150])


def _table(pdf, scene, title, columns, rows):
    positions = [35]
    for _, width in columns:
        positions.append(positions[-1]+width)
    def start():
        header(pdf,title,scene["name"])
        pdf.setFillColor(HexColor("#E7EDF3"));pdf.rect(30,730,1130,24,fill=1,stroke=0)
        pdf.setFillColor(HexColor("#07152E"));pdf.setFont("Helvetica-Bold",10)
        for x,(label,_) in zip(positions,columns):
            pdf.drawString(x,738,label)
        pdf.setFont("Helvetica",10)
        return 715
    y=start()
    for row in rows:
        if y < 55:
            pdf.showPage()
            y=start()
        for x,(_,width),value in zip(positions,columns,row):
            value=str(value).replace("\n"," ")
            if pdf.stringWidth(value,"Helvetica",10)>width-8:
                while value and pdf.stringWidth(value+"…","Helvetica",10)>width-8:
                    value=value[:-1]
                value+="…"
            pdf.drawString(x,y,value)
        y-=19
    pdf.showPage()


def schedule_pages(pdf, scene):
    estimate = project_estimate(scene)
    refs = {r["code"]:r["reference"] for r in estimate["rows"]}
    rows=[]
    for level in scene["levels"]:
        for code,qty in sorted(Counter(d["symbol_code"] for d in level["devices"]).items()):
            item=CATALOG[code]
            rows.append([level["level_id"],LOTS[item["lot"]][0],code,item["label"],refs[code] or "À spécifier",qty])
    _table(pdf,scene,"Nomenclature des équipements",
           [("Niveau",100),("Lot",180),("Code",90),("Désignation",280),("Référence prévue",360),("Quantité",100)],rows)


def money(n):
    return f"{n:,}".replace(","," ")


def quote_pages(pdf, scene):
    estimate=project_estimate(scene)
    settings=estimate["settings"]
    basis={"allowance":"Budget indicatif","manual":"Prix saisi","supplier":"Fournisseur"}
    rows=[[r["label"],r["reference"] or "À spécifier",r["qty"],money(r["unit_xof"]),money(r["material"]),
           money(r["labour"])," · ".join(filter(None, [basis[r["basis"]], r.get("source_name"), r["price_date"]]))] for r in estimate["rows"]+estimate["extras"]]
    rows.extend([
        ["Fournitures équipements","","","",money(estimate["supplies"]),"",""],
        [f"Câbles CFA · {estimate['cableMetres']:.1f} m","Longueurs calculées","",money(settings["cable_xof_m"]),money(estimate["routedCable"]),"",""],
        [f"Câble éclairage · {estimate['lightingMetres']:g} m",f"Commandes calculées + {settings['lighting_cable_m']:g} m saisis","",money(settings["lighting_cable_xof_m"]),money(estimate["lightingCable"]),"",""],
        ["Pose équipements",f"{money(settings['labour_xof_hour'])} FCFA / h","","","",money(estimate["labour"]),""],
        ["Étude et plans d’installation",f"{settings['design_hours']} h × {money(settings['design_xof_hour'])} FCFA / h","","","",money(estimate["design"]),""],
        ["Total HT","","","",money(estimate["subtotal"]),"","FCFA"],
        [f"TVA · {settings['tax_percent']:g} %","","","",money(estimate["tax"]),"","FCFA"],
        ["TOTAL TTC","","","",money(estimate["total"]),"","FCFA"],
        ["Hypothèses de pré-étude","Prix budgétaires à confirmer auprès des fournisseurs du Burkina Faso.","","","","",""],
        ["Liaisons sans métrés",str(estimate["unrouted"])+" · longueurs à compléter","","","","",""],
    ])
    _table(pdf,scene,"Devis estimatif · Burkina Faso · FCFA (XOF)",
           [("Équipement / prestation",215),("Référence / hypothèse",315),("Qté",45),("PU HT",95),("Matériel HT",110),("Pose / étude HT",135),("Origine du prix",210)],rows)


def standalone(scene, pages):
    out=io.BytesIO()
    pdf=canvas.Canvas(out,pagesize=PAGE)
    pages(pdf,scene)
    pdf.save()
    return out.getvalue()
