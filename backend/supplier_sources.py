"""Supplier feed validation and storage for the shared Burkina Faso catalogue."""
from datetime import date
import ipaddress
import json
import socket
from uuid import uuid4

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, TypeAdapter, field_validator

from . import storage
from .engine import CATALOG


class PublicTransport(httpx.HTTPTransport):
    """Connect directly to a validated public address, retaining the feed's TLS identity."""
    def handle_request(self, request):
        host = request.url.raw_host.decode("ascii")
        addresses = socket.getaddrinfo(host, request.url.port or 443, type=socket.SOCK_STREAM)
        ips = [ipaddress.ip_address(item[4][0]) for item in addresses]
        if request.url.scheme != "https" or request.url.userinfo or not ips or any(not ip.is_global or ip.is_multicast for ip in ips):
            raise ValueError("Adresse HTTPS publique requise.")
        pinned = httpx.Request("GET", request.url.copy_with(host=str(ips[0])), headers=request.headers,
                               extensions={**request.extensions, "sni_hostname": host})
        return super().handle_request(pinned)


def https_url(value):
    if value is None:
        return None
    if value.scheme != "https" or value.username or value.password or value.fragment or len(str(value)) > 500:
        raise ValueError("Une URL HTTPS publique de 500 caractères maximum est requise.")
    host=(value.host or "").strip("[]").lower().rstrip(".")
    try:
        address=ipaddress.ip_address(host)
    except ValueError:
        if "." not in host or host.endswith((".localhost",".local")):
            raise ValueError("Un nom de domaine public est requis.")
    else:
        if not address.is_global or address.is_multicast:
            raise ValueError("L’adresse doit être publique.")
    return value


class Source(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=100)
    url: HttpUrl
    enabled: bool = True
    _valid_url = field_validator("url")(https_url)


class Product(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    symbol: str = Field(max_length=48)
    manufacturer: str = Field(min_length=1, max_length=95)
    reference: str = Field(min_length=1, max_length=95)
    label: str = Field(min_length=1, max_length=160)
    url: HttpUrl | None = None
    unit_ht_xof: int = Field(strict=True, ge=0, le=1_000_000_000)
    price_date: date
    _valid_url = field_validator("url")(https_url)

    @field_validator("symbol")
    @classmethod
    def known_type(cls, value):
        if value not in CATALOG and value != "ACCESSORY":
            raise ValueError("Famille de matériel inconnue.")
        return value

    @field_validator("price_date")
    @classmethod
    def actual_date(cls, value):
        if value > date.today():
            raise ValueError("La date du tarif doit être passée ou actuelle.")
        return value


class Offer(Product):
    url: HttpUrl


def parse_offers(data):
    payload = json.loads(data)
    if not isinstance(payload, dict) or payload.get("market") != "BF" or payload.get("currency") != "XOF":
        raise ValueError("Le flux doit fournir les tarifs HT du Burkina Faso en XOF.")
    rows = payload.get("products")
    if not isinstance(rows, list) or len(rows) > 500:
        raise ValueError("Le flux accepte jusqu’à 500 articles.")
    offers = TypeAdapter(list[Offer]).validate_python(rows)
    keys = {(p.symbol, p.manufacturer, p.reference) for p in offers}
    if len(keys) != len(offers):
        raise ValueError("Référence en double dans le flux.")
    return [p.model_dump(mode="json") for p in offers]


def save_source(value, source_id=None):
    url = str(value.url)
    with storage.connect() as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM supplier_sources WHERE url=? AND id!=?", (url, source_id or "")).fetchone():
            raise HTTPException(409, "Ce flux figure déjà dans les sources.")
        if source_id:
            result = db.execute("""UPDATE supplier_sources SET name=?, enabled=?, offers=CASE WHEN url=? THEN offers ELSE '[]' END,
                updated_at=CASE WHEN url=? THEN updated_at END, last_error=NULL, url=? WHERE id=?""",
                (value.name, value.enabled, url, url, url, source_id))
            if not result.rowcount:
                raise HTTPException(404, "Source introuvable.")
        else:
            if db.execute("SELECT count(*) FROM supplier_sources").fetchone()[0] >= 12:
                raise HTTPException(422, "La liste accepte douze flux fournisseur.")
            db.execute("INSERT INTO supplier_sources(id,name,url,enabled) VALUES(?,?,?,?)",
                       (uuid4().hex, value.name, url, value.enabled))


def managed_catalog():
    with storage.connect() as db:
        sources, products = [], []
        for row in db.execute("SELECT * FROM supplier_sources ORDER BY name,id"):
            source = {k: row[k] for k in ("id", "name", "url", "updated_at", "last_error")}
            source["enabled"] = bool(row["enabled"])
            sources.append(source)
            if source["enabled"]:
                products.extend({**p, "source_id": row["id"], "source_name": row["name"], "basis": "supplier"}
                                for p in json.loads(row["offers"]))
        for row in db.execute("SELECT product FROM manual_products ORDER BY manufacturer,reference"):
            products.append({**json.loads(row[0]), "source_id": "manual", "source_name": "Catalogue atelier", "basis": "manual"})
        return sources, products


def refresh_sources(client, fetch):
    with storage.connect() as db:
        sources = list(db.execute("SELECT id,name,url FROM supplier_sources WHERE enabled=1"))
    messages = []
    for source in sources:
        try:
            offers = parse_offers(fetch(client, source["url"]))
        except (ValueError, OSError, httpx.HTTPError):
            message = "Flux indisponible ou invalide. Derniers tarifs conservés."
            with storage.connect() as db:
                db.execute("UPDATE supplier_sources SET last_error=? WHERE id=? AND url=? AND enabled=1",
                           (message, source["id"], source["url"]))
        else:
            message = f"{len(offers)} tarifs HT en FCFA."
            with storage.connect() as db:
                db.execute("UPDATE supplier_sources SET offers=?,updated_at=?,last_error=NULL WHERE id=? AND url=? AND enabled=1",
                           (json.dumps(offers), storage.now_iso(), source["id"], source["url"]))
        messages.append(f"{source['name']} · {message}")
    return messages
