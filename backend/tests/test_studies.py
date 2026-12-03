import base64
import io
import zipfile

import fitz

from backend import studies, storage
from backend.ai_provider import ProviderResult
from backend.engine import demo
from backend.tests.test_accounts import admin, database, member


def setup_draft(admin):
    scene = demo()
    scene["project_id"] = "test-etudes"
    project = admin.post("/api/projects",json={"scene":scene,"expected_revision":0})
    assert project.status_code == 200
    project_id = scene["project_id"]
    chapter = dict(id="VDI", lot="VDI", title="Réseaux", text="Conception du réseau interne.", tables=[], questions=[])
    study = dict(id="dossier-exemple",title="Étude",author="Bureau",created="2026-11-01",template=1,
                 scope=dict(lots=["VDI"],floors=["RDC"],phase="APD",extras=[],design=False,lightingAllowance=False,plans=True,overlay=False),
                 facts=dict(projectId=project_id,project=scene["name"],projectRevision=1,chapters=[chapter],sheets=[
                     dict(id="RDC",calibrated=True,reviewed=True,source="Géométrie",walls=[],rooms=[],devices=[],image=None)],
                     deviceCount=0,roomCount=0,cableMetres=0,missingRoutes=0,subtotal=0,tax=0,total=0,counts={"VDI":0}),
                 edits={},headings={},answers={},order=["VDI"],custom=[])
    base=f'/api/projects/{project_id}/studies'
    url=base+'/'+study["id"]
    assert admin.put(url,json={"study":study,"expected_revision":0}).status_code==200
    return base,url,study,scene


def test_draft_conflicts_freeze_issue_and_enforce_ownership(admin,member):
    base,url,s,scene=setup_draft(admin)
    assert admin.get(base).json()["studies"][0]["id"]==s["id"]
    other,_=member
    assert other.get(base).status_code==404 and other.get(url).status_code==404
    assert other.put(url,json={"expected_revision":1,"study":s}).status_code==404
    assert admin.put(url,json={"expected_revision":0,"study":s}).status_code==409
    with fitz.open() as pdf:
        pdf.new_page().insert_text((72,72),"Revision test")
        original=pdf.tobytes()
    issue={"expected_revision":1,"pdf":base64.b64encode(original).decode()}
    assert admin.post(url+"/issues",json=issue).json()["issues"][0]["number"]==1
    assert len(admin.post(url+"/issues",json=issue).json()["issues"])==1
    assert other.get(url+"/issues/1.pdf").status_code==404
    assert other.get(url+"/issues/1/snapshot").status_code==404
    issued=admin.get(url+"/issues/1/engineering.zip")
    assert issued.status_code==200
    with zipfile.ZipFile(io.BytesIO(issued.content)) as z:
        assert z.read("Etude-technique-R1.pdf")==original
    s["edits"]["VDI"]="Nouveau texte"
    assert admin.put(url,json={"expected_revision":1,"study":s}).json()["revision"]==2
    assert admin.post(url+"/issues",json=issue).status_code==409
    assert admin.get(url+"/issues/1/snapshot").json()["study"]["edits"]=={}
    assert admin.get(url+"/issues/1.pdf").content==original
    assert admin.post("/api/projects",json={"scene":scene,"expected_revision":1}).status_code==200
    assert admin.get(url+"/issues/1/engineering.zip").status_code==409
    assert admin.put(url,json={"expected_revision":2,"study":s}).status_code==200


def test_study_ai_consent_revision_and_minimal_payload(admin,monkeypatch):
    _,url,s,_=setup_draft(admin)
    request={"section":"__all__","expected_revision":1,"configuration_revision":0,"consent":False}
    assert admin.post(url+"/review",json=request).status_code>=400
    monkeypatch.setenv("OPENAI_API_KEY","synthetic-test-key")
    storage.update_provider_policy("openai",{"enabled":True})
    owner=admin.get("/api/account/me").json()["user"]["id"]
    prefs=storage.update_ai_preferences(owner,{"enabled":True})
    request.update(configuration_revision=prefs["revision"],consent=True)
    seen=[]
    async def provider(*args,**kwargs):
        seen.append(kwargs["context"])
        return ProviderResult({"suggestions":[{"section":"VDI","wording":"Proposition.","reason":"Clarté.","evidence":"Chapitre."}]},{},"openai","synthetic")
    monkeypatch.setattr(studies,"request_json",provider)
    response=admin.post(url+"/review",json=request)
    assert response.status_code==200,response.text
    assert response.json()["suggestions"][0]["section"]=="VDI"
    assert set(seen[0])=={"sections","lots","equipment_counts"}
    assert seen[0]["sections"]==[{"id":"VDI","text":s["facts"]["chapters"][0]["text"]}]
    assert admin.get(url).json()["study"]["edits"]=={}
    request["expected_revision"]=0
    assert admin.post(url+"/review",json=request).status_code>=400


def test_study_shape_rejects_out_of_scope_equipment(admin):
    _,url,s,_=setup_draft(admin)
    s["facts"]["sheets"][0]["devices"]=[{"lot":"CCTV","x":1,"y":2,"target":""}]
    assert admin.put(url,json={"expected_revision":1,"study":s}).status_code==422


def test_plan_snapshot_retains_source_detail_and_accepts_legacy_sheets(admin):
    # setup_draft saves an old sheet with no new source-detail fields.
    _, url, study, _ = setup_draft(admin)
    sheet = study["facts"]["sheets"][0]
    sheet.update(
        walls=[[[0, 0, 0], [10, 0, 0]]],
        wallThickness=[.36],
        rooms=[dict(id="room-1", type="OFFICE", name="Bureau", polygon=[[0, 0, 0], [10, 0, 0], [10, 6, 0], [0, 6, 0]])],
        doors=[dict(id="door-1", position=[3, 0, 0], width=.9, rotation_deg=45, swing_side="right")],
        windows=[dict(id="window-1", position=[6, 0, 0], width=1.8, rotation_deg=0)],
        furniture=[dict(id="desk-1", label="Bureau", kind="desk", position=[2, 3, 0], width=1.4, depth=.8, rotation_deg=90)],
        trays=[dict(id="tray-1", points=[[0, 3, 2.75], [10, 3, 2.75]], width_mm=300)],
        scaleReference=dict(start=[0, -1, 0], end=[10, -1, 0], metres=10, label="Relevé"),
        metresPerUnit=1,
        devices=[dict(id="RJ45-01", code="RJ45", lot="VDI", x=2, y=1, target="RACK-01",
                      label="Prise double RJ45", reference="Modèle choisi",
                      room="Bureau", cable="Cat6A", length=12, routeStatus="manual",
                      rotationDeg=90, coverageType="NONE", manualRoute=True,
                      route=[[2, 1, .3], [2, 3, 2.75], [8, 3, 2.75]])],
    )
    study["facts"].update(deviceCount=1, roomCount=1, counts={"VDI": 1})
    saved = admin.put(url, json={"expected_revision": 1, "study": study})
    assert saved.status_code == 200, saved.text
    restored = admin.get(url).json()["study"]["facts"]["sheets"][0]
    for field in ["wallThickness", "rooms", "scaleReference", "metresPerUnit"]:
        assert restored[field] == sheet[field]
    assert restored["devices"][0]["route"] == sheet["devices"][0]["route"]
    assert restored["devices"][0]["rotationDeg"] == 90
    assert restored["devices"][0]["manualRoute"] is True
    assert restored["devices"][0]["reference"] == "Modèle choisi"
    assert restored["doors"][0]["swing_side"] == "right"
    sheet["wallThickness"] = [.36, .18]
    assert admin.put(url, json={"expected_revision": 2, "study": study}).status_code == 422
    sheet["wallThickness"] = [.36]
    sheet["devices"][0]["rotationDeg"] = float("inf")
    # Invalid non-finite geometry cannot enter a saved snapshot.
    try:
        studies.Study.model_validate(study)
    except ValueError:
        pass
    else:
        assert False, "non-finite source rotation accepted"


def test_markdown_review_uses_only_the_selected_saved_passage_and_freezes_source(admin, monkeypatch):
    _, url, s, _ = setup_draft(admin)
    s["markdown"] = "# Proposition\n\nCeci est la sélection.\n\nPartie privée hors sélection."
    png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZVQAAAAASUVORK5CYII="
    s["illustrations"] = {"RACK": {"png": png, "label": "Armoire"}}
    assert admin.put(url, json={"expected_revision": 1, "study": s}).status_code == 200
    monkeypatch.setenv("OPENAI_API_KEY", "synthetic-test-key")
    storage.update_provider_policy("openai", {"enabled": True})
    owner = admin.get("/api/account/me").json()["user"]["id"]
    prefs = storage.update_ai_preferences(owner, {"enabled": True})
    query = dict(expected_revision=2, configuration_revision=prefs["revision"], section="__markdown__", excerpt="Ceci est la sélection.", consent=False)
    called = []

    async def provider(*args, **kwargs):
        called.append(kwargs["context"])
        return ProviderResult({"suggestions": []}, {}, "openai", "synthetic")

    monkeypatch.setattr(studies, "request_json", provider)
    assert admin.post(url + "/review", json=query).status_code >= 400
    query["consent"] = True
    assert admin.post(url + "/review", json={**query, "section": "__all__"}).status_code == 422
    assert admin.post(url + "/review", json={**query, "excerpt": "passage inconnu"}).status_code == 422
    assert admin.post(url + "/review", json=query).status_code == 200
    assert called == [dict(sections=[dict(id="__markdown__", text="Ceci est la sélection.")], lots=["VDI"], equipment_counts={"VDI": 0})]
    with fitz.open() as pdf:
        pdf.new_page()
        assert admin.post(url + "/issues", json={"expected_revision": 2, "pdf": base64.b64encode(pdf.tobytes()).decode()}).status_code == 200
    s["markdown"] = ""
    assert admin.put(url, json={"expected_revision": 2, "study": s}).status_code == 200
    assert admin.get(url).json()["study"]["markdown"] == ""
    frozen = admin.get(url + "/issues/1/snapshot").json()["study"]
    assert "Partie privée" in frozen["markdown"] and frozen["illustrations"]["RACK"]["png"] == png
    s["images"] = {"images/essai.png": "data:text/html;base64," + "x" * 70}
    assert admin.put(url, json={"expected_revision": 3, "study": s}).status_code == 422
