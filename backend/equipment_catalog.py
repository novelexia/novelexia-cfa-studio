"""Curated product identities and optional supplier offers for Burkina Faso."""
from datetime import date, datetime, timezone, timedelta
from functools import cache
from hashlib import sha256
import json
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from threading import Lock

import httpx
from fastapi import APIRouter, HTTPException, Request
from urllib.parse import urlsplit

from . import auth, storage
from .supplier_sources import Product, PublicTransport, Source, managed_catalog, parse_offers, refresh_sources, save_source

router = APIRouter(prefix="/api/equipment", tags=["Catalogue matériel"])
_lock = Lock()
_MAX_BYTES = 1_000_000


@cache
def book():
    return json.loads((Path(__file__).parent / "equipment/catalog.json").read_text(encoding="utf-8"))


def base_catalog():
    try:
        data = json.loads((storage.data_dir() / "equipment-catalog.json").read_text(encoding="utf-8"))
        feed = os.getenv("CFA_SUPPLIER_FEED_URL", "").strip()
        current_key = sha256(feed.encode()).hexdigest()
        if not feed or data.get("feed_key", current_key) != current_key:
            entries = {(p["symbol"],p["manufacturer"],p["reference"]):p for p in data["products"]}
            # Keep technical metadata when an installation replaces or removes its price feed.
            data["products"] = [{**p, **{k:v for k,v in entries.get((p["symbol"],p["manufacturer"],p["reference"]),{}).items()
                                       if k in ("technical_description","verified_at")}} for p in book()["products"]]
        return data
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


def refresh_base(client, technical_client, download):
    previous = base_catalog()
    products = {(p["symbol"], p["manufacturer"], p["reference"]): dict(p) for p in previous["products"]}
    messages, verified = [], 0
    for product in book()["products"]:
        key = (product["symbol"], product["manufacturer"], product["reference"])
        entry = products.setdefault(key, dict(product))
        if page := product.get("device_page"):
            url = "https://raw.githubusercontent.com/Koenkk/zigbee2mqtt.io/master/docs/devices/" + page + ".md"
            try:
                doc = fetch(technical_client, url).decode("utf-8")
                description = re.search(r"^\|\s*Description\s*\|\s*([^|\n]{1,240})\s*\|", doc, re.M | re.I)
                if not description or product["reference"] not in doc[:3000]:
                    raise ValueError("Référence différente.")
                entry.update(technical_description=description.group(1).strip(), verified_at=date.today().isoformat())
                verified += 1
            except (httpx.HTTPError, OSError, ValueError):
                messages.append(f"Fiche indisponible · {product['reference']}")
    offers_read = False
    if feed := os.getenv("CFA_SUPPLIER_FEED_URL", "").strip():
        try:
            if not feed.startswith("https://"):
                raise ValueError("HTTPS requis.")
            offers = parse_offers(download(client, feed))
            # A valid supplier feed is a snapshot. Withdrawn offers expire.
            curated = {}
            for original in book()["products"]:
                key = (original["symbol"], original["manufacturer"], original["reference"])
                technical = {k:v for k,v in products[key].items() if k in ("technical_description","verified_at")}
                curated[key] = {**original, **technical}
            products = curated
            for p in offers:
                key = (p["symbol"],p["manufacturer"],p["reference"])
                products[key] = {**products.get(key, {}), **p}
            offers_read = True
            messages.append(f"{len(offers)} tarifs fournisseur HT en FCFA reçus.")
        except (httpx.HTTPError, OSError, ValueError, KeyError, TypeError):
            messages.append("Flux tarifaire indisponible ou invalide. Derniers tarifs conservés.")
    else:
        messages.append("Les fiches fabricant sans tarif utilisent le budget indicatif de leur famille.")
    if not verified and not offers_read:
        return {**previous, "messages": messages}
    result = {"feed_key": sha256((feed or "").encode()).hexdigest(), "products": list(products.values()), "updated_at": datetime.now(timezone.utc).isoformat(),
              "messages": [f"{verified} fiches techniques actualisées.", *messages]}
    folder = storage.data_dir()
    folder.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", dir=folder, encoding="utf-8", delete=False) as out:
        json.dump(result, out, ensure_ascii=False)
    Path(out.name).replace(folder / "equipment-catalog.json")
    return result


def cached(base=None):
    base = base if base is not None else base_catalog()
    sources, managed = managed_catalog()
    identity = lambda p: (p["symbol"], p["manufacturer"], p["reference"])
    priced = {identity(p) for p in managed}
    products = []
    for p in base["products"]:
        if p.get("unit_ht_xof") is not None:
            products.append({**p, "source_id": "environment", "source_name": "Fournisseur de l’installation", "basis": "supplier"})
        elif identity(p) not in priced:
            products.append({**p, "source_id": "manufacturer", "source_name": "Fiche fabricant", "basis": "allowance"})
    if feed := os.getenv("CFA_SUPPLIER_FEED_URL", "").strip():
        sources.append(dict(id="environment", name="Flux de l’installation", url="https://"+(urlsplit(feed).hostname or ""),
                            enabled=True, managed=False, updated_at=base["updated_at"]))
    dates = [s["updated_at"] for s in sources if s.get("updated_at")]
    if base["updated_at"]:
        dates.append(base["updated_at"])
    return {"messages": base["messages"], "products": products + managed, "sources": sources, "updated_at": max(dates, default=None)}


def refresh_catalog(client, technical_client=None):
    technical_client = technical_client or client
    def download(feed_client, url):
        # This public file host can also use the installation's normal HTTPS proxy.
        destination = urlsplit(url)
        if destination.scheme == "https" and destination.netloc == "raw.githubusercontent.com":
            return fetch(technical_client, url)
        return fetch(feed_client, url)
    base = refresh_base(client, technical_client, download)
    messages = refresh_sources(client, download)
    return cached({**base, "messages": base["messages"] + messages})


def view_catalog(user, result=None):
    result = cached() if result is None else result
    if user["role"] != "admin":
        for source in result["sources"]:
            source["url"] = "https://"+(urlsplit(source["url"]).hostname or "")
    return result


@router.get("/catalog")
def get_catalog(request: Request):
    return view_catalog(auth.require_user(request))


@router.post("/catalog/refresh")
def refresh(request: Request):
    user = auth.require_mutation(request)
    with _lock, httpx.Client(timeout=6, follow_redirects=False) as technical_client, httpx.Client(
        timeout=6, transport=PublicTransport(limits=httpx.Limits(max_keepalive_connections=0)), trust_env=False, follow_redirects=False
    ) as client:
        current = cached()
        timestamps = [base_catalog()["updated_at"], *(s["updated_at"] for s in current["sources"] if s["enabled"])]
        cutoff = datetime.now(timezone.utc) - timedelta(minutes=5)
        if all(t and datetime.fromisoformat(t)>cutoff for t in timestamps) and not any(s.get("last_error") for s in current["sources"] if s["enabled"]):
            current["messages"] = ["Les fiches et tarifs ont été actualisés il y a moins de cinq minutes."]
            return view_catalog(user, current)
        return view_catalog(user, refresh_catalog(client, technical_client))


@router.post("/catalog/products", status_code=201)
def add_product(value: Product, request: Request):
    user = auth.require_mutation(request)
    with storage.connect() as db:
        result = db.execute("INSERT OR IGNORE INTO manual_products(symbol,manufacturer,reference,product) VALUES(?,?,?,?)",
                            (value.symbol, value.manufacturer, value.reference, value.model_dump_json()))
        if not result.rowcount:
            raise HTTPException(409, "Cette référence existe déjà. Utilisez « Saisir un prix atelier » pour la mettre à jour.")
    return view_catalog(user)


@router.put("/catalog/products")
def set_product(value: Product, request: Request):
    user = auth.require_mutation(request)
    with storage.connect() as db:
        db.execute("""INSERT INTO manual_products(symbol,manufacturer,reference,product) VALUES(?,?,?,?)
                   ON CONFLICT(symbol,manufacturer,reference) DO UPDATE SET product=excluded.product""",
                   (value.symbol, value.manufacturer, value.reference, value.model_dump_json()))
    return view_catalog(user)


@router.post("/sources", status_code=201)
def add_source(value: Source, request: Request):
    user = auth.require_mutation(request, admin=True)
    save_source(value)
    return view_catalog(user)


@router.put("/sources/{source_id}")
def update_source(source_id: str, value: Source, request: Request):
    user = auth.require_mutation(request, admin=True)
    save_source(value, source_id)
    return view_catalog(user)


@router.delete("/sources/{source_id}")
def remove_source(source_id: str, request: Request):
    user = auth.require_mutation(request, admin=True)
    with storage.connect() as db:
        if not db.execute("DELETE FROM supplier_sources WHERE id=?", (source_id,)).rowcount:
            raise HTTPException(404, "Source introuvable.")
    return view_catalog(user)
