"""Bounded validation for untrusted scene JSON before geometry or exports."""
from __future__ import annotations

import math
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .engine import CATALOG, DEFAULT_RULES, LOTS, poly
from .plan_skills import drawing_profiles

Coordinate = Annotated[float, Field(ge=-1_000_000, le=1_000_000)]
Height = Annotated[float, Field(ge=.1, le=100)]
Identifier = Annotated[str, Field(min_length=1, max_length=96, pattern=r"^[^\x00-\x1f\x7f]+$")]
XYZ = tuple[Coordinate, Coordinate, Coordinate]


class Model(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False, extra="ignore")


class Position(Model):
    x: Coordinate
    y: Coordinate
    z: Coordinate


class Wall(Model):
    id: Identifier
    p1: XYZ
    p2: XYZ
    thickness: float = Field(default=.18, gt=0, le=10)
    height: Height = 2.8
    source_layer: str | None = Field(default=None, max_length=255)


class Door(Model):
    id: Identifier
    position: XYZ
    width: float = Field(default=.9, gt=0, le=50)
    rotation_deg: float = Field(default=0, ge=-36000, le=36000)
    swing_side: Literal['left','right','unknown'] = 'left'
    is_exit: bool = False
    controlled: bool = False
    exterior: bool = False
    wall_id: Identifier | None = None


RoomType = Literal["UNASSIGNED", "OFFICE", "CORRIDOR", "TECH", "HALL", "MEETING", "WC", "GUARD", "WORKSHOP",
                   "LIVING", "BEDROOM", "KITCHEN", "BALCONY", "TERRACE", "BATHROOM", "LAUNDRY", "STORAGE", "GARAGE", "STAIRS", "OTHER"]
FurnitureType = Literal["desk", "table", "chair", "storage", "bed", "sofa", "sanitary", "other"]


class Window(Model):
    id: Identifier
    position: XYZ
    width: float = Field(gt=0, le=1000)
    rotation_deg: float = Field(default=0, ge=-36000, le=36000)


class Furniture(Window):
    kind: FurnitureType
    label: str = Field(min_length=1, max_length=100)
    depth: float = Field(gt=0, le=1000)


class ScaleHint(Model):
    start: XYZ
    end: XYZ
    metres: float = Field(gt=0, le=10000)
    label: str = Field(min_length=1, max_length=120)


class Room(Model):
    id: Identifier
    name: str = Field(min_length=1, max_length=160)
    type: RoomType
    lighting_control: Literal['switch','dimmer'] | None = None
    polygon: list[XYZ] = Field(min_length=3, max_length=2000)
    ceiling_height: Height = 2.8

    @model_validator(mode="after")
    def valid_polygon(self):
        p = poly(self.model_dump())
        if not p.is_valid or p.area < .001 or p.area > 1_000_000:
            raise ValueError("Contour de local invalide ou hors limites.")
        return self


class Coverage(Model):
    type: Literal["NONE", "CIRCLE", "CONE", "ACOUSTIC"] = "NONE"
    range_m: float = Field(default=0, ge=0, le=1000)
    fov_deg: float = Field(default=90, gt=0, le=360)
    dispersion_deg: float = Field(default=90, gt=0, lt=170)


class CablePath(Model):
    target_id: Identifier
    via: list[XYZ] = Field(default_factory=list, max_length=1998)


class Cable(Model):
    override: CablePath | None = None
    type: str = Field(default="", max_length=160)
    target_rack: Identifier | None = None
    target_control: Identifier | None = None
    calc_length_m: float | None = Field(default=None, ge=0, le=10_000_000)
    route: list[XYZ] = Field(default_factory=list, max_length=2000)
    status: Literal["unrouted", "estimated", "review_penetration", "not_applicable"] = "unrouted"


class Device(Model):
    id: Identifier
    lot: str = Field(max_length=32)
    symbol_code: str = Field(max_length=48)
    position: Position
    rotation_deg: float = Field(default=0, ge=-36000, le=36000)
    mounting_height: float = Field(ge=0, le=100)
    ceiling_height: Height
    room_id: Identifier | None = None
    generated: bool = False
    coverage: Coverage = Field(default_factory=Coverage)
    cable: Cable = Field(default_factory=Cable)

    @model_validator(mode="after")
    def known_symbol(self):
        if self.symbol_code not in CATALOG or CATALOG[self.symbol_code]["lot"] != self.lot:
            raise ValueError("Symbole ou lot inconnu.")
        return self


class Tray(Model):
    generated: bool = False
    id: Identifier
    points: list[XYZ] = Field(min_length=2, max_length=500)
    width_mm: float = Field(default=300, ge=1, le=5000)


class Architecture(Model):
    walls: list[Wall] = Field(default_factory=list, max_length=5000)
    doors: list[Door] = Field(default_factory=list, max_length=1000)
    rooms: list[Room] = Field(default_factory=list, max_length=500)
    windows: list[Window] = Field(default_factory=list, max_length=1000)
    furniture: list[Furniture] = Field(default_factory=list, max_length=1000)


class Source(Model):
    id: str = Field(pattern="^[a-f0-9]{32}$")
    ext: Literal[".dxf", ".pdf", ".dwg"]
    name: str = Field(max_length=255)
    page: int = Field(default=1, ge=1, le=10000)
    insunits: int | None = None


class BaseImage(Model):
    data: str = Field(max_length=10_000_000, pattern=r"^data:image/png;base64,[A-Za-z0-9+/=]+$")
    width: float = Field(gt=0, le=1_000_000)
    height: float = Field(gt=0, le=1_000_000)
    x: Coordinate = 0
    y: Coordinate = 0


class Level(Model):
    level_id: Identifier
    elevation_z: float = Field(ge=-1000, le=10000)
    default_ceiling_height: Height
    architecture: Architecture
    devices: list[Device] = Field(default_factory=list, max_length=4000)
    cable_trays: list[Tray] = Field(default_factory=list, max_length=500)
    wired_lighting: bool = False
    wiring_active: bool = False
    calibration_reference: ScaleHint | None = None
    calibrated: bool = False
    reviewed: bool = False
    source: Source | None = None
    reference_name: str | None = Field(default=None, min_length=1, max_length=255)
    base_image: BaseImage | None = None
    ai_profile: str = Field(default="auto", max_length=64)
    ai_note: str = Field(default="", max_length=1000)
    scale_hint: ScaleHint | None = None
    lighting_control: Literal["switch", "dimmer"] = "switch"

    @field_validator("ai_profile")
    @classmethod
    def known_profile(cls, value: str) -> str:
        if value not in ("auto", "general") and value not in drawing_profiles():
            raise ValueError("Profil de dessin inconnu.")
        return value

    @model_validator(mode="after")
    def consistent_geometry(self):
        for entities in [self.architecture.walls, self.architecture.rooms, self.architecture.doors,
                         self.architecture.windows, self.architecture.furniture, self.devices, self.cable_trays]:
            identifiers = [v.id for v in entities]
            if len(set(identifiers)) != len(identifiers):
                raise ValueError("Identifiants dupliqués dans un niveau.")
        if sum(len(t.points) - 1 for t in self.cable_trays) > 1000:
            raise ValueError("Limite de 1 000 segments de chemin par niveau.")
        if self.calibration_reference:
            ref = self.calibration_reference
            if not self.calibrated or not math.isclose(math.dist(ref.start[:2], ref.end[:2]), ref.metres, rel_tol=1e-5, abs_tol=1e-5):
                raise ValueError("La cote de référence doit correspondre à sa longueur en mètres.")
        racks = {d.id for d in self.devices if d.symbol_code == "RACK"}
        controls = {d.id for d in self.devices if d.symbol_code in ("SWITCH", "DIMMER")}
        for d in self.devices:
            light = self.wired_lighting and d.symbol_code == "LIGHT"
            if d.cable.override and (not d.cable.type or d.symbol_code == "RACK" or d.cable.override.target_id not in (controls if light else racks)):
                raise ValueError("Destination du tracé personnalisé invalide.")
            if d.cable.target_control and (not light or d.cable.target_control not in controls or d.cable.target_rack is not None):
                raise ValueError("Commande d’éclairage de destination invalide.")
            if not self.calibrated and d.cable.calc_length_m is not None:
                self.wiring_active = True
                d.cable.calc_length_m = d.cable.target_rack = d.cable.target_control = None
                d.cable.route = []
                d.cable.status = "unrouted"
            if not math.isclose(d.position.z, self.elevation_z + d.mounting_height, abs_tol=.001):
                raise ValueError(f"Z et hauteur de pose incohérents : {d.id}")
        return self


class QuoteLine(Model):
    source_id: str = Field(default="", max_length=96)
    source_name: str = Field(default="", max_length=100)
    reference: str = Field(default="", max_length=200)
    unit_xof: int = Field(ge=0, le=1_000_000_000)
    minutes: float = Field(ge=0, le=10000)
    basis: Literal["allowance", "manual", "supplier"] = "allowance"
    source: str = Field(default="", max_length=500)
    price_date: str = Field(default="", max_length=10)


class ExtraLine(QuoteLine):
    id: Identifier
    label: str = Field(min_length=1, max_length=160)
    qty: int = Field(ge=1, le=100000)


class Estimate(Model):
    extras: list[ExtraLine] = Field(default_factory=list, max_length=500)

    @field_validator("extras")
    @classmethod
    def unique_lines(cls, extras):
        if len({line.id for line in extras}) != len(extras):
            raise ValueError("Postes supplémentaires dupliqués.")
        return extras

    labour_xof_hour: int = Field(ge=0, le=10_000_000)
    design_xof_hour: int = Field(ge=0, le=10_000_000)
    design_hours: float = Field(ge=0, le=10000)
    cable_xof_m: int = Field(ge=0, le=10_000_000)
    lighting_cable_m: float = Field(default=0, ge=0, le=1_000_000)
    lighting_cable_xof_m: int = Field(default=850, ge=0, le=10_000_000)
    tax_percent: float = Field(ge=0, le=100)
    items: dict[str, QuoteLine] = Field(default_factory=dict, max_length=len(CATALOG))

    @field_validator("items")
    @classmethod
    def known_codes(cls, items):
        if set(items) - CATALOG.keys():
            raise ValueError("Poste de devis inconnu.")
        return items


class Scene(Model):
    schema_version: Literal["0.1"] = "0.1"
    project_id: Identifier
    name: str = Field(min_length=1, max_length=200)
    scale_px_per_meter: float = Field(default=50, gt=0, le=1_000_000)
    coordinate_system: Literal["metres_x_right_y_down_z_up"] = "metres_x_right_y_down_z_up"
    rules: dict[str, float] = Field(default_factory=lambda: DEFAULT_RULES.copy())
    levels: list[Level] = Field(min_length=1, max_length=20)
    estimate: Estimate | None = None

    @model_validator(mode="after")
    def valid_rules(self):
        if len({v.level_id for v in self.levels}) != len(self.levels):
            raise ValueError("Identifiants de niveau dupliqués.")
        if any(k not in DEFAULT_RULES for k in self.rules):
            raise ValueError("Hypothèse inconnue.")
        for key, value in self.rules.items():
            minimum = 0 if key == "service_loop" else .1
            maximum = 169.9 if key == "speaker_dispersion" else 1000
            if not math.isfinite(value) or not minimum <= value <= maximum:
                raise ValueError("Hypothèse invalide : " + key)
        return self


def validate_scene(scene: dict[str, Any]) -> dict[str, Any]:
    return Scene.model_validate(scene).model_dump(mode="json")
