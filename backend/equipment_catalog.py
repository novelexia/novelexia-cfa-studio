"""Curated product identities and optional supplier offers for Burkina Faso."""
from datetime import date, datetime, timezone, timedelta
from functools import cache
import json
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from threading import Lock

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, HttpUrl, TypeAdapter, ValidationError

from . import auth, storage
from .engine import CATALOG

router = APIRouter(prefix="/api/equipment", tags=["Catalogue matériel"])
_lock = Lock()
_MAX_BYTES = 1_000_000


@cache
def book():
    return json.loads((Path(__file__).parent / "equipment/catalog.json").read_text(encoding="utf-8"))


class Offer(BaseModel):
    symbol: str = Field(max_length=48)
    manufacturer: str = Field(min_length=1, max_length=100)
    reference: str = Field(min_length=1, max_length=100)
    label: str = Field(min_length=1, max_length=160)
    url: HttpUrl
    unit_ht_xof: int = Field(strict=True, ge=0, le=1_000_000_000)
    price_date: date


def cached():
    try:
        return json.loads((storage.data_dir() / "equipment-catalog.json").read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return {"products": book()["products"], "updated_at": None, "messages": []}


def fetch(client, url):
    with client.stream("GET", url) as response:
        response.raise_for_status()
        content = bytearray()
        for part in response.iter_bytes(32768):
            content.extend(part)
            if len(content) > _MAX_BYTES:
                raise ValueError("Fichier fournisseur trop volumineux.")
    return bytes(content)


def refresh_catalog(client):
    previous = cached()
    products = {(p["symbol"], p["manufacturer"], p["reference"]): dict(p) for p in previous["products"]}
    messages, verified = [], 0
    for product in book()["products"]:
        key = (product["symbol"], product["manufacturer"], product["reference"])
        entry = products.setdefault(key, dict(product))
        if page := product.get("device_page"):
            url = "https://raw.githubusercontent.com/Koenkk/zigbee2mqtt.io/master/docs/devices/" + page + ".md"
            try:
                doc = fetch(client, url).decode("utf-8")
                description = re.search(r"^\|\s*Description\s*\|\s*([^|\n]{1,240})\s*\|", doc, re.M | re.I)
                if not description or product["reference"] not in doc[:3000]:
                    raise ValueError("Référence différente.")
                entry.update(technical_description=description.group(1).strip(), verified_at=date.today().isoformat())
                verified += 1
            except (httpx.HTTPError, ValueError):
                messages.append(f"Fiche indisponible · {product['reference']}")
    offers_read = False
    if feed := os.getenv("CFA_SUPPLIER_FEED_URL", "").strip():
        try:
            if not feed.startswith("https://"):
                raise ValueError("HTTPS requis.")
            payload = json.loads(fetch(client, feed))
            if payload["currency"] != "XOF" or payload["market"] != "BF" or len(payload["products"])>500:
                raise ValueError("Devise ou marché invalide.")
            offers = TypeAdapter(list[Offer]).validate_python(payload["products"])
            if any(p.symbol not in CATALOG or p.price_date > date.today() for p in offers):
                raise ValueError("Référence ou date invalide.")
            # A valid supplier feed is a snapshot. Withdrawn offers expire.
            products = {key: {k:v for k,v in p.items() if k not in ("unit_ht_xof","price_date")}
                        for key,p in products.items() if any(key == (base["symbol"],base["manufacturer"],base["reference"]) for base in book()["products"])}
            for p in offers:
                key = (p.symbol,p.manufacturer,p.reference)
                products[key] = {**products.get(key, {}), **p.model_dump(mode="json")}
            offers_read = True
            messages.append(f"{len(offers)} tarifs fournisseur HT en FCFA reçus.")
        except (httpx.HTTPError, ValueError, KeyError, TypeError, ValidationError):
            messages.append("Flux tarifaire indisponible ou invalide. Derniers tarifs conservés.")
    else:
        messages.append("Prix locaux à saisir ou à importer depuis le flux fournisseur de l’installation.")
    if not verified and not offers_read:
        return {**previous, "messages": messages}
    result = {"products": list(products.values()), "updated_at": datetime.now(timezone.utc).isoformat(),
              "messages": [f"{verified} fiches techniques actualisées.", *messages]}
    folder = storage.data_dir()
    folder.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", dir=folder, encoding="utf-8", delete=False) as out:
        json.dump(result, out, ensure_ascii=False)
    Path(out.name).replace(folder / "equipment-catalog.json")
    return result


@router.get("/catalog")
def get_catalog(request: Request):
    auth.require_user(request)
    return cached()


@router.post("/catalog/refresh")
def refresh(request: Request):
    auth.require_mutation(request)
    with _lock:
        current = cached()
        if current["updated_at"] and datetime.now(timezone.utc)-datetime.fromisoformat(current["updated_at"]) < timedelta(minutes=5):
            return current
        with httpx.Client(timeout=6, follow_redirects=False) as client:
            return refresh_catalog(client)
