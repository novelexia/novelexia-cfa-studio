"""Build the study's vector equipment catalogue with ReportLab. Run from any directory."""
import json
from pathlib import Path
from xml.etree import ElementTree as ET

from reportlab.graphics import renderSVG
from reportlab.graphics.shapes import Circle, Drawing, Ellipse, Line, Polygon, Rect
from reportlab.lib.colors import HexColor

INK, STEEL, WHITE, BLUE, ORANGE = "#193752", "#b6c7d2", "#edf3f6", "#578599", "#fb873d"


def symbol(code):
    drawing = Drawing(64, 48)

    def shape(item, fill=WHITE, edge=INK, weight=1.5):
        if not isinstance(item, Line):
            item.fillColor = HexColor(fill) if fill else None
        item.strokeColor = HexColor(edge) if edge else None
        item.strokeWidth = weight
        drawing.add(item)

    def box(x, y, w, h, fill=WHITE, radius=2):
        shape(Rect(x, y, w, h, rx=radius, ry=radius), fill)

    def line(x, y, xx, yy, color=INK, weight=1.4):
        shape(Line(x, y, xx, yy), None, color, weight)

    def dot(x, y, r, fill=ORANGE):
        shape(Circle(x, y, r), fill)

    def oval(x, y, rx, ry, fill=WHITE):
        shape(Ellipse(x, y, rx, ry), fill)

    def poly(points, fill):
        shape(Polygon(points), fill)

    def lamp_row(x, y, n):
        for i in range(n):
            dot(x + i * 4, y, 1, ORANGE if i == 0 else BLUE)

    if code == "RACK":
        poly([14,8,21,4,52,4,47,8], STEEL)
        poly([47,8,52,4,52,39,47,44], BLUE)
        box(14,8,33,36,INK)
        for y in (12,19,26,33):
            box(17,y,27,5,STEEL,1)
            line(20,y+2.5,31,y+2.5)
            dot(40,y+2.5,1,ORANGE)
    elif code in ("NETWORK_SWITCH","AMPLIFIER","PLAYER","ACTUATOR","CONTROLLER"):
        poly([6,16,14,10,57,10,53,16], STEEL)
        box(6,16,47,17,INK)
        poly([53,16,57,10,57,28,53,33], BLUE)
        if code == "NETWORK_SWITCH":
            for i in range(8):
                box(9+i*5,23,3.8,4,WHITE,0)
            lamp_row(11,19,5)
        elif code == "AMPLIFIER":
            for i in range(5):
                line(11,20+i*2,28,20+i*2,STEEL)
            dot(40,24,5,STEEL)
            line(40,24,42,21,INK)
            dot(49,24,1.5,ORANGE)
        elif code == "PLAYER":
            box(11,20,20,8,BLUE,1)
            poly([39,20,39,28,45,24],ORANGE)
        else:
            for i in range(5):
                box(10+i*8,19,5,7,STEEL,0)
            lamp_row(13,29,5 if code == "ACTUATOR" else 3)
    elif code in ("SMOKE","HEAT","SPEAKER","AP","LIGHT","DOME","PTZ","SOUNDER"):
        if code in ("DOME","PTZ"):
            oval(32,20,21,8,STEEL)
            oval(32,23,15,15,BLUE)
            dot(33,27,7,INK)
            dot(34,26,3,WHITE)
            oval(32,16,22,6,WHITE)
            if code == "PTZ":
                box(27,4,10,8,STEEL)
        else:
            oval(32,25,23,12,STEEL)
            oval(32,21,23,12,WHITE)
            if code == "AP":
                oval(32,21,12,6,BLUE)
                oval(32,21,8,3,WHITE)
            elif code in ("SPEAKER","LIGHT"):
                oval(32,21,18,8,WHITE if code == "SPEAKER" else "#ffdb9b")
                if code == "SPEAKER":
                    for x in range(21,44,4):
                        for y in (19,22,25):
                            dot(x,y,.55,BLUE)
            else:
                for x in range(18,46,5):
                    line(x,21,x+1,25,BLUE,2)
                if code == "HEAT":
                    dot(32,15,3,ORANGE)
                elif code == "SOUNDER":
                    oval(32,16,11,4,ORANGE)
                dot(45,19,1.5,ORANGE)
    elif code in ("SCREEN","MONITOR","FIRE_PANEL"):
        box(6,7,52,30,STEEL)
        box(9,10,39 if code == "FIRE_PANEL" else 46,23,INK)
        if code == "FIRE_PANEL":
            box(12,13,26,8,BLUE,1)
            lamp_row(14,26,5)
            for y in (15,21,27):
                dot(53,y,1.5)
        else:
            poly([12,29,12,13,47,13,29,29],BLUE)
            if code == "SCREEN":
                box(29,37,6,5,STEEL)
                line(21,43,43,43)
    elif code in ("BULLET","MIC","WALLSPK","SIREN"):
        if code == "BULLET":
            box(45,24,7,14,STEEL)
            line(34,25,48,31,INK,4)
            poly([9,15,23,9,47,14,34,23],STEEL)
            poly([9,15,34,23,34,30,9,22],WHITE)
            oval(13,19,4,5,INK)
        elif code == "MIC":
            line(19,39,37,26,INK,6)
            oval(40,20,10,11,STEEL)
            for x in (37,40,43):
                line(x,13,x+2,24,BLUE)
        elif code == "SIREN":
            poly([10,20,27,20,47,9,47,37,27,28,10,28],STEEL)
            oval(47,23,5,14,WHITE)
            box(22,28,7,9,BLUE)
        else:
            box(19,4,26,40,INK)
            dot(32,15,5,WHITE)
            dot(32,31,9,STEEL)
            dot(32,31,4,BLUE)
    elif code in ("DOOR","CONTACT","LOCK"):
        box(10,12,28,25,STEEL)
        box(42,14,10,21,WHITE)
        line(16,18,32,18,BLUE,2)
        if code == "LOCK":
            for y in (22,26,30):
                line(16,y,32,y)
        else:
            dot(19,29,2)
    else:
        box(14,5,36,38,STEEL,4)
        box(17,7,30,32,WHITE,3)
        if code == "RJ45":
            for x in (19,33):
                poly([x,18,x+10,18,x+10,25,x+7,25,x+7,28,x+3,28,x+3,25,x,25],INK)
                lamp_row(x+3,15,2)
        elif code in ("DIMMER","EXIT"):
            dot(32,23,9,BLUE if code == "DIMMER" else ORANGE)
            line(32,23,36,17,WHITE,2)
        elif code in ("KEYPAD","INTERCOM","READER"):
            box(22,11,20,9,BLUE,1)
            if code == "INTERCOM":
                dot(32,15,3,INK)
                dot(32,29,4)
            elif code == "KEYPAD":
                for y in (24,29,34):
                    lamp_row(27,y,3)
            else:
                for y in (25,29,33):
                    line(24,y,39,y,BLUE)
        elif code in ("SWITCH","DM"):
            box(21,12,22,21,ORANGE if code == "DM" else STEEL)
            line(24,24,40,23,INK)
        elif code in ("KNX","THERMO","PIR"):
            if code == "PIR":
                oval(32,22,10,12,STEEL)
                for y in (18,22,26):
                    line(24,y,40,y,WHITE)
            else:
                box(21,12,22,14,BLUE)
                line(25,19,33,19,WHITE,2)
                lamp_row(25,31,4 if code == "KNX" else 2)
        elif code in ("GATEWAY","HUB"):
            oval(32,21,8,5,BLUE)
            lamp_row(25,32,4)
            if code == "GATEWAY":
                line(19,7,19,2,INK,2)
                line(45,7,45,2,INK,2)
        else:
            for x,y in ((23,23),(38,15),(38,32)):
                dot(x,y,3,BLUE)
            line(26,22,35,16)
            line(26,25,35,31)
    root = ET.fromstring(renderSVG.drawToString(drawing))
    group = root.find("{*}g/{*}g")
    for elem in group.iter():
        elem.tag = elem.tag.split("}")[-1]
    return "".join(ET.tostring(el, encoding="unicode").strip() for el in group)


if __name__ == "__main__":
    codes = """GATEWAY LIGHT SWITCH DIMMER RJ45 AP RACK SMOKE HEAT DM SOUNDER DOME BULLET PTZ
    READER LOCK EXIT DOOR CONTROLLER PIR CONTACT KEYPAD SIREN SPEAKER WALLSPK KNX THERMO ACTUATOR
    SCREEN HUB MIC INTERCOM MONITOR NETWORK_SWITCH AMPLIFIER PLAYER FIRE_PANEL INTERFACE""".split()
    target = Path(__file__).resolve().parents[2] / "lib/studies/equipment-art.json"
    target.write_text(json.dumps({code: symbol(code) for code in codes}, indent=2) + "\n")
