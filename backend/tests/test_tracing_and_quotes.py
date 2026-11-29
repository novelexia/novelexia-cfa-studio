"""Regression cases shared by import, tracing, estimates and exports."""
import io
from collections import Counter
from datetime import date

import httpx
import pymupdf
import pytest
from PIL import Image
from shapely.geometry import Point

from backend.architectural_lines import architecture_paths
from backend.engine import add, demo, generate, level_blank, room, route
from backend.equipment_catalog import book, cached, refresh_catalog
from backend.estimate import project_estimate
from backend.exports import export_pdf, reference_image
from backend.floor_trace import add_trace
from backend.pdf_evidence import Label, pdf_evidence, room_usage, surface_scale
from backend.schema import validate_scene


def image_level():
    image = Image.new("RGB", (90, 50), "#8c9aaa")
    data = io.BytesIO()
    image.save(data, "PNG")
    import base64
    level = level_blank()
    level.update(calibrated=False, base_image=dict(data="data:image/png;base64,"+base64.b64encode(data.getvalue()).decode(),
                                                 x=2,y=4,width=20,height=10))
    return level


def test_text_layer_recovers_split_room_names_and_rotation():
    level = image_level()
    with pymupdf.open() as doc:
        page = doc.new_page(width=400,height=280)
        page.insert_text((40,55),"Chambre",fontsize=10)
        page.insert_text((40,69),"03",fontsize=9)
        page.insert_text((40,82),"16,50 m²",fontsize=9)
        page.insert_text((200,55),"Salle de",fontsize=10)
        page.insert_text((200,67),"réunion",fontsize=10)
        page.insert_text((240,249),"Ech : 1 : 50",fontsize=9)
        page.set_rotation(90)
        labels, hint = pdf_evidence(page, level)
        assert [(l.name,l.kind) for l in labels] == [("Chambre 03","BEDROOM"),("Salle de réunion","MEETING")]
        assert labels[0].area_m2 == 16.5
        assert labels[0].position.y < labels[1].position.y
        assert hint["metres"] == pytest.approx(280*.0254/72*50,abs=.00001)


def test_trace_keeps_registered_openings_furniture_and_printed_labels():
    scene=demo()
    level=image_level()
    scene["levels"]=[level]
    p=lambda x,y:dict(x=x,y=y)
    trace=dict(rooms=[dict(type="OTHER",name="",polygon=[p(100,100),p(900,100),p(900,900),p(100,900)])],
               walls=[],doors=[dict(start=p(150,100),end=p(250,100),swing_side="right")],
               windows=[dict(start=p(900,250),end=p(900,450))],
               furniture=[dict(kind="desk",label="Bureau double",a=p(250,300),b=p(350,300),c=p(350,450))],
               dimension=dict(start=p(100,100),end=p(900,100),metres=8.0,label="8,00 m"))
    candidate=add_trace(scene,level,trace,[Label(Point(10,8),"Guérite 01","GUARD",None)])
    assert [candidate["added_"+k] for k in ("rooms","doors","windows","furniture")]==[1,1,1,1]
    l=candidate["candidate_scene"]["levels"][0];a=l["architecture"]
    assert (a["rooms"][0]["name"],a["rooms"][0]["type"])==("Guérite 01","GUARD")
    assert (a["windows"][0]["width"],a["windows"][0]["rotation_deg"])==(2,90)
    assert a["furniture"][0]["position"] == [8,7.75,0]
    assert a["furniture"][0]["depth"] == 1.5
    assert a["doors"][0]["swing_side"] == "right"
    assert l["scale_hint"]["metres"]==8 and not l["reviewed"] and not l["calibrated"]
    assert {layer for layer,_ in architecture_paths(l)}=={"LOCAUX","FENETRES","PORTES","MOBILIER"}


def test_area_scale_requires_consistent_printed_areas():
    level=image_level()
    level["architecture"]["rooms"]=[room("a","A","OFFICE",0,0,2,2),room("b","B","WC",2,0,1,2)]
    labels=[Label(Point(1,1),"A","OFFICE",16),Label(Point(2.5,1),"B","WC",8)]
    assert surface_scale(level,labels)["metres"]==40
    assert surface_scale(level,labels[:1]) is None
    assert surface_scale(level,[labels[0],labels[1]._replace(area_m2=100)]) is None


def test_lighting_regeneration_keeps_room_choices_and_manual_gateway():
    scene=demo();lv=scene["levels"][0];lv["lighting_control"]="dimmer"
    lv["architecture"]["rooms"][0]["lighting_control"]="switch"
    manual=add(lv,"GATEWAY",3,3)
    for _ in range(2):generate(scene,"RDC",["GTB","ECLAIRAGE"])
    counts=Counter(d["symbol_code"] for d in lv["devices"]);n=len(lv["architecture"]["rooms"])
    assert (counts["LIGHT"], counts["SWITCH"], counts["DIMMER"], counts["GATEWAY"])==(n,1,n-1,1)
    assert manual in lv["devices"] and all(not d["cable"]["type"] for d in lv["devices"] if d["lot"]=="ECLAIRAGE")
    assert set(book()["allowances"]) >= {d["symbol_code"] for d in lv["devices"]}


def test_quote_whole_francs_and_fees_per_project():
    scene=demo();scene["levels"]=[level_blank("RDC"),level_blank("R+1",3)]
    for l in scene["levels"]:add(l,"DIMMER",1,2)
    scene["estimate"]={**book()["defaults"],"design_hours":3,"items":{"DIMMER":{"reference":"Wiser test","basis":"manual","source":"","price_date":"","unit_xof":41000,"minutes":30}}}
    estimate=project_estimate(validate_scene(scene))
    assert (estimate["supplies"],estimate["labour"],estimate["design"])==(82000,5000,22500)
    assert estimate["subtotal"]==109500 and estimate["total"]==129210
    scene['estimate'].update(lighting_cable_m=12.5,lighting_cable_xof_m=800)
    updated=project_estimate(validate_scene(scene))
    assert updated['lightingCable']==10000 and updated['total']==141010


@pytest.mark.parametrize(("label", "usage"), [("Balcon 02","BALCONY"), ("Terrasse couverte","TERRACE"),
    ("Salle de bains","BATHROOM"), ("Escalier","STAIRS"), ("Buanderie","LAUNDRY"), ("Réserve","STORAGE"), ("Garage","GARAGE")])
def test_room_types_on_pdf_and_in_saved_scene(label, usage):
    assert room_usage(label) == usage
    scene = demo()
    scene["levels"][0]["architecture"]["rooms"][0].update(name=label, type=usage)
    assert validate_scene(scene)["levels"][0]["architecture"]["rooms"][0]["type"] == usage


def test_editable_wiring_from_empty_infrastructure():
    scene = demo()
    level = level_blank()
    scene["levels"] = [level]
    a, b = add(level, "RJ45", 0, 0), add(level, "RJ45", 8, 0)
    route(scene, "RDC", propose=True)
    rack = next(d for d in level["devices"] if d["symbol_code"]=="RACK")
    assert level["cable_trays"][0]["generated"]
    assert a["cable"]["target_rack"] == b["cable"]["target_rack"] == rack["id"]
    b["cable"]["override"] = dict(target_id=rack["id"], via=[[8,2,.3],[0,2,.3]])
    route(scene, "RDC", propose=True)
    assert b["cable"]["calc_length_m"] == 14.02
    assert len(level["devices"])==3 and len(level["cable_trays"])==1
    assert validate_scene(scene)["levels"][0]["devices"][1]["cable"]["override"] == b["cable"]["override"]
    level["calibrated"] = False
    with pytest.raises(ValueError, match="Calibrez"):
        route(scene, "RDC", propose=True)
    assert project_estimate(scene)["cableMetres"]==0


def test_spatial_intersection_and_legacy_uncalibrated_takeoff():
    scene=demo()
    level=level_blank()
    scene["levels"]=[level]
    outlet=add(level,"RJ45",0,0)
    rack=add(level,"RACK",10,0)
    outlet["position"]["z"]=outlet["mounting_height"]=2
    rack["position"]["z"]=rack["mounting_height"]=3
    level["cable_trays"]=[dict(id="slope",width_mm=300,points=[[0,0,2],[10,0,4]]),
                          dict(id="flat",width_mm=300,points=[[0,0,3],[10,0,3]])]
    route(scene,"RDC")
    assert outlet["cable"]["calc_length_m"]==12.1
    assert [5,0,3] in outlet["cable"]["route"]
    level["calibrated"]=False
    assert validate_scene(scene)["levels"][0]["devices"][0]["cable"]["calc_length_m"] is None


def test_lighting_cable_to_control_is_priced_separately():
    scene=demo()
    level=level_blank()
    scene["levels"]=[level]
    level["architecture"]["rooms"]=[room("b", "Balcon", "BALCONY", 0, 0, 8, 4)]
    switch=add(level,"SWITCH",2,0,room_id="b")
    light=add(level,"LIGHT",6,3,room_id="b")
    level["wired_lighting"]=True
    route(scene,"RDC",propose=True)
    assert light["cable"]["target_control"]==switch["id"] and light["cable"]["target_rack"] is None
    assert not level["cable_trays"] and len(level["devices"])==2
    amounts=project_estimate(validate_scene(scene))
    assert amounts["cableMetres"]==0 and amounts["lightingMetres"]==10.65


def test_supplier_refresh_validates_market_and_preserves_offline_prices(monkeypatch,tmp_path):
    monkeypatch.setenv("CFA_DATA_DIR",str(tmp_path));monkeypatch.setenv("CFA_SUPPLIER_FEED_URL","https://supplier.example/catalog")
    offers=[dict(symbol="DIMMER",manufacturer="Schneider Electric",reference="CCT5010-0001",label="Variateur",
                 url="https://supplier.example/dimmer",unit_ht_xof=41000,price_date=date.today().isoformat())]
    payload=dict(currency="XOF",market="BF",products=offers)
    def response(request):
        if request.url.host=="supplier.example":return httpx.Response(200,json=payload)
        return httpx.Response(404)
    with httpx.Client(transport=httpx.MockTransport(response)) as client:
        first=refresh_catalog(client)
        find=lambda data:next(p for p in data["products"] if p["reference"]=="CCT5010-0001")
        assert find(first)["unit_ht_xof"]==41000
        payload["currency"]="EUR"
        assert find(refresh_catalog(client))["unit_ht_xof"]==41000
        payload.update(currency="XOF",products=[])
        assert "unit_ht_xof" not in find(refresh_catalog(client))
        assert "unit_ht_xof" not in find(cached())


def test_source_underlay_and_schedule_in_direct_plan_pdf():
    scene=demo();level=image_level();scene["levels"]=[level];add(level,"DIMMER",5,8)
    with pymupdf.open(stream=export_pdf(scene,True),filetype="pdf") as yes, pymupdf.open(stream=export_pdf(scene,False),filetype="pdf") as no:
        assert len(yes)==len(no)==3 and "Nomenclature" in yes[-1].get_text()
        for page in (0,1):
            assert any(i[2:4]==(90,50) for i in yes[page].get_images())
            assert all(i[2:4]!=(90,50) for i in no[page].get_images())
            assert yes[page].get_pixmap().samples!=no[page].get_pixmap().samples
    with pytest.raises(ValueError):
        reference_image("data:image/png;base64,QQ==")
