import csv
import datetime as dt
import hashlib
import io
import json
import os
import re
import threading
import time
import uuid
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, model_validator

from . import db, label, texts, wine
from .settings import load

INGRESS = "172.30.32.2"
STATIC = Path(__file__).parent / "static"
MAX_PHOTO = 5_000_000
PHOTO = re.compile(r"[0-9a-f]{32}\.jpg")
COLUMNS = ("producer", "name", "vintage", "type", "country", "region", "grapes", "drink_from",
           "drink_to", "drink_estimated", "quantity", "note", "photo", "price", "currency", "store",
           "store_ref", "food", "food_why", "framed", "purchased", "value",
           "value_currency")
# Det som provningsguiden bygger på. Ändras något av det gäller guiden inte längre.
IDENTITY = label.KNOWN


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)


class Purchase(Input):
    """Senaste köpet och vad en flaska är värd i dag."""
    price: float | None = Field(None, ge=0, le=10_000_000, allow_inf_nan=False)
    currency: str = Field("", pattern="^([A-Z]{3})?$")
    store: str = Field("", max_length=200)
    store_ref: str = Field("", max_length=100)
    purchased: dt.date | None = None
    value: float | None = Field(None, ge=0, le=10_000_000, allow_inf_nan=False)
    value_currency: str = Field("", pattern="^([A-Z]{3})?$")

    @model_validator(mode="after")
    def check_price(self):
        if self.price is None:
            self.currency = ""
        elif not self.currency:
            raise ValueError("Ange valuta för priset")
        else:
            self.price = round(self.price, 2)
        if self.value is None:
            self.value_currency = ""
        elif not self.value_currency:
            raise ValueError("Ange valuta för marknadsvärdet")
        else:
            self.value = round(self.value, 2)
        return self


class Wine(Purchase):
    producer: str = Field("", max_length=200)
    name: str = Field("", max_length=200)
    vintage: int | None = Field(None, ge=1800, le=2200)
    type: Literal["", *wine.TYPES] = ""
    country: str = Field("", max_length=100)
    region: str = Field("", max_length=200)
    grapes: str = Field("", max_length=300)
    drink_from: int | None = Field(None, ge=1800, le=2200)
    drink_to: int | None = Field(None, ge=1800, le=2200)
    drink_estimated: bool = False
    quantity: int = Field(1, ge=0, le=9999)
    note: str = Field("", max_length=5000)
    food: str = Field("", max_length=500)
    food_why: str = Field("", max_length=2000)
    photo: str | None = Field(None, pattern=rf"^{PHOTO.pattern}$")  # originalet, som AI:n läser
    framed: str | None = Field(None, pattern=rf"^{PHOTO.pattern}$")  # inpassad i fotomallen, visas

    @model_validator(mode="after")
    def check(self):
        if not self.producer and not self.name:
            raise ValueError("Ange producent eller namn")
        if self.drink_from and self.drink_to and self.drink_from > self.drink_to:
            raise ValueError("Drickfönstret slutar innan det börjar")
        if not self.drink_from and not self.drink_to:
            self.drink_estimated = False
        return self


class Add(Purchase):
    count: int = Field(1, ge=1, le=999)


class Tasting(Input):
    date: dt.date | None = None
    rating: int | None = Field(None, ge=1, le=5)
    note: str = Field("", max_length=5000)
    place: str = Field("", max_length=200)


class Note(Tasting):
    photo: str


class Count(Input):
    count: int = Field(ge=1, le=999)


class TextModel(Input):
    model: str = ""
    region: str = ""

    @model_validator(mode="after")
    def check_eu(self):
        texts.check(self.model, self.region)
        return self


class Trial(TextModel):
    wine: int


class PhotoRef(Input):
    photo: str


def index_html() -> str:
    """Startsidan, med innehållets hash i adressen till CSS och JS.

    Då kan webbläsaren aldrig para ihop en ny sida med en gammal cachad fil.
    """
    page = (STATIC / "index.html").read_text(encoding="utf-8")
    for name in ("style.css", "app.js"):
        digest = hashlib.sha256((STATIC / name).read_bytes()).hexdigest()[:12]
        page = page.replace(f'"{name}"', f'"{name}?v={digest}"')
    return page


def create_app(settings, allowed=(INGRESS, "127.0.0.1"), read_label=label.read,
               write_guide=label.guide, write_food=label.pairing):
    photos = settings.data / "photos"
    photos.mkdir(parents=True, exist_ok=True)
    db_path = settings.data / "vin.db"
    db.init(db_path)

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def only_ingress(request: Request, call_next):
        if allowed and (request.client is None or request.client.host not in allowed):
            return PlainTextResponse("Endast via Home Assistant", 403)
        response = await call_next(request)
        response.headers.setdefault("Cache-Control", "no-cache")
        return response

    @contextmanager
    def transaction():
        con = db.connect(db_path)
        try:
            with con:
                con.execute("BEGIN IMMEDIATE")
                yield con
        finally:
            con.close()

    def photo_path(name) -> Path:
        path = photos / (name or "")
        if not PHOTO.fullmatch(name or "") or not path.is_file():
            raise HTTPException(404, "Bilden finns inte")
        return path

    def find(con, table, rid):
        row = con.execute(f"SELECT * FROM {table} WHERE id=?", (rid,)).fetchone()
        if not row:
            raise HTTPException(404, "Finns inte längre")
        return row

    def public(row):
        return dict(row) | {
            "drink_estimated": bool(row["drink_estimated"]),
            "guide": json.loads(row["guide"]) if row["guide"] else None,
            "status": wine.status(row["drink_from"], row["drink_to"], dt.date.today().year)}

    def used_photos():
        with transaction() as con:
            return {r[0] for r in con.execute(
                "SELECT photo FROM wines UNION SELECT framed FROM wines UNION SELECT photo FROM queue "
                "UNION SELECT out_photo FROM tastings")}

    def remove_unused_photos():
        """Bilder från formulär som aldrig sparades."""
        used = used_photos()
        for path in photos.iterdir():
            if path.name not in used and path.stat().st_mtime < time.time() - 86400:
                path.unlink()

    remove_unused_photos()

    def check_photos(body: Wine):
        for name in filter(None, (body.photo, body.framed)):
            photo_path(name)

    def unlink(names):
        for name in set(filter(None, names)) - used_photos():
            (photos / name).unlink(missing_ok=True)

    # Kön läses av högst en tråd i taget, som avslutas när inget väntar
    reader = threading.Lock()
    reading = False

    def read_next() -> bool:
        nonlocal reading
        with reader, transaction() as con:
            row = con.execute("SELECT * FROM queue WHERE status='väntar' ORDER BY id LIMIT 1").fetchone()
            if not row:
                reading = False
                return False
            con.execute("UPDATE queue SET status='läser' WHERE id=?", (row["id"],))
        found, error = None, ""
        try:
            found = json.dumps(read_label((photos / row["photo"]).read_bytes(), settings))
        except label.LabelError as err:
            error = str(err)
        except Exception as err:  # en trasig bild får inte stoppa resten av kön
            print(f"Kön: {type(err).__name__}: {err}", flush=True)
            error = "Etiketten gick inte att läsa. Försök igen."
        with transaction() as con:
            con.execute("UPDATE queue SET status=?,found=?,error=? WHERE id=?",
                        ("fel" if error else "klar", found, error, row["id"]))
        return True

    def read_all():
        nonlocal reading
        try:
            while read_next():
                pass
        except Exception as err:
            print(f"Kön stannade: {type(err).__name__}: {err}", flush=True)
            with reader:
                reading = False

    def start_reading():
        nonlocal reading
        with reader:
            if reading or not settings.api_key:
                return
            reading = True
        threading.Thread(target=read_all, daemon=True).start()

    with transaction() as con:  # avbrutna av en omstart
        con.execute("UPDATE queue SET status='väntar' WHERE status='läser'")
    start_reading()

    def columns(body: Wine) -> dict:
        return body.model_dump(include=set(COLUMNS)) | {
            "purchased": body.purchased.isoformat() if body.purchased else None}

    def set_valued(con, wid, old=None):
        """Kommer ihåg vilken dag marknadsvärdet skrevs in. Ett oförändrat värde behåller sin dag."""
        new = find(con, "wines", wid)
        if new["value"] is None:
            con.execute("UPDATE wines SET valued=NULL WHERE id=?", (wid,))
        elif not old or any(old[c] != new[c] for c in ("value", "value_currency")):
            con.execute("UPDATE wines SET valued=? WHERE id=?", (dt.date.today().isoformat(), wid))

    def leave_queue(con, qid, wid):
        """Bilden är hanterad. Är den redan borta har någon annan sparat den."""
        if qid is not None:
            q = find(con, "queue", qid)
            if q["out"]:  # det som dracks ute blir historik på vinet
                con.execute("INSERT INTO tastings(wine_id,date,rating,note,place,out,out_photo) "
                            "VALUES(?,?,?,?,?,1,?)",
                            (wid, q["date"], q["rating"], q["note"], q["place"], q["photo"]))
            con.execute("DELETE FROM queue WHERE id=?", (qid,))

    @app.get("/api/wines")
    def wines():
        with transaction() as con:
            return [public(r) for r in con.execute("SELECT * FROM wines ORDER BY id DESC")]

    @app.post("/api/wines", status_code=201)
    def create(body: Wine, force: bool = False, queue: int | None = None):
        check_photos(body)
        with transaction() as con:
            if not force:
                wanted = wine.key(body.producer, body.name, body.vintage)
                for r in con.execute("SELECT * FROM wines"):
                    if wine.key(r["producer"], r["name"], r["vintage"]) == wanted:
                        return JSONResponse({"detail": "Vinet finns redan", "match": public(r)}, 409)
            values = columns(body)
            cur = con.execute(f"INSERT INTO wines({','.join(COLUMNS)}) "
                              f"VALUES({','.join('?' * len(COLUMNS))})", [values[c] for c in COLUMNS])
            set_valued(con, cur.lastrowid)
            leave_queue(con, queue, cur.lastrowid)
            return public(find(con, "wines", cur.lastrowid))

    @app.get("/api/wines/{wid}")
    def one(wid: int):
        with transaction() as con:
            return public(find(con, "wines", wid)) | {"tastings": [dict(r) for r in con.execute(
                "SELECT * FROM tastings WHERE wine_id=? ORDER BY date DESC, id DESC", (wid,))]}

    @app.put("/api/wines/{wid}")
    def update(wid: int, body: Wine):
        check_photos(body)
        with transaction() as con:
            old = find(con, "wines", wid)
            values = columns(body)
            con.execute(f"UPDATE wines SET {','.join(c + '=?' for c in COLUMNS)} WHERE id=?",
                        [*(values[c] for c in COLUMNS), wid])
            set_valued(con, wid, old)
            if any(old[c] != values[c] for c in IDENTITY):
                con.execute("UPDATE wines SET guide=NULL WHERE id=?", (wid,))
            result = public(find(con, "wines", wid))
        unlink({old["photo"], old["framed"]} - {body.photo, body.framed})
        return result

    @app.delete("/api/wines/{wid}", status_code=204)
    def delete(wid: int):
        with transaction() as con:
            old = find(con, "wines", wid)
            taken = [r[0] for r in con.execute("SELECT out_photo FROM tastings WHERE wine_id=?", (wid,))]
            con.execute("DELETE FROM wines WHERE id=?", (wid,))
        unlink([old["photo"], old["framed"], *taken])

    @app.post("/api/wines/{wid}/add")
    def add(wid: int, body: Add, queue: int | None = None):
        with transaction() as con:
            find(con, "wines", wid)
            leave_queue(con, queue, wid)  # bilden städas bort vid nästa start
            con.execute("UPDATE wines SET quantity=quantity+? WHERE id=?", (body.count, wid))
            if body.price is not None:
                con.execute("UPDATE wines SET price=?,currency=? WHERE id=?",
                            (body.price, body.currency, wid))
            if body.store:
                # Ett gammalt artikelnummer gäller inte i en annan butik
                con.execute("UPDATE wines SET store_ref=CASE WHEN store=? THEN store_ref ELSE '' END, "
                            "store=? WHERE id=?", (body.store, body.store, wid))
            if body.store_ref:
                con.execute("UPDATE wines SET store_ref=? WHERE id=?", (body.store_ref, wid))
            if body.purchased:
                con.execute("UPDATE wines SET purchased=? WHERE id=?", (body.purchased.isoformat(), wid))
            if body.value is not None:
                con.execute("UPDATE wines SET value=?,value_currency=?,valued=? WHERE id=?",
                            (body.value, body.value_currency, dt.date.today().isoformat(), wid))
            return public(find(con, "wines", wid))

    def rewrite_one(wid: int):
        """Nya texter på ett vin. Har det ändrats eller försvunnit under tiden lämnas det som det är."""
        keep = (*IDENTITY, "food", "food_why", "guide")
        with transaction() as con:
            row = con.execute("SELECT * FROM wines WHERE id=?", (wid,)).fetchone()
        if not row:
            return
        known = {c: row[c] for c in IDENTITY}
        new = write_food(known, settings)
        guide = json.dumps(write_guide(known, settings), ensure_ascii=False) if row["guide"] else None
        with transaction() as con:
            now = con.execute("SELECT * FROM wines WHERE id=?", (wid,)).fetchone()
            if now and all(now[c] == row[c] for c in keep):
                con.execute("UPDATE wines SET food=?,food_why=?,guide=? WHERE id=?",
                            (new["food"], new["food_why"], guide, wid))

    writing = texts.Texts(settings, rewrite_one)
    writing.start()  # avbruten av en omstart

    @app.get("/api/text-model")
    def text_model():
        return {"model": settings.text_model or settings.model, "region": settings.text_region,
                "options": [{"id": i, "name": n} for i, n in texts.OPTIONS if i != settings.model]
                + [{"id": settings.model, "name": "Samma som läser etiketterna"}],
                "rewrite": writing.progress()}

    @app.put("/api/text-model")
    def choose_text_model(body: TextModel):
        writing.choose(body.model, body.region)
        return text_model()

    @app.post("/api/text-model/try")
    def try_text_model(body: Trial):
        with transaction() as con:
            row = find(con, "wines", body.wine)
        try:
            return write_food({c: row[c] for c in IDENTITY},
                              replace(settings, text_model=body.model, text_region=body.region))
        except label.LabelError as err:
            raise HTTPException(502, str(err)) from err

    @app.post("/api/rewrite", status_code=202)
    def rewrite():
        with transaction() as con:
            ids = [r[0] for r in con.execute("SELECT id FROM wines WHERE quantity>0 ORDER BY drink_to IS NULL,drink_to,id")]
        writing.rewrite(ids)
        return writing.progress()

    @app.delete("/api/rewrite", status_code=204)
    def stop_rewrite():
        writing.stop()

    @app.post("/api/wines/{wid}/guide")
    def guide(wid: int):
        with transaction() as con:
            row = find(con, "wines", wid)
        about = {c: row[c] for c in IDENTITY}
        try:
            text = json.dumps(write_guide(about, settings), ensure_ascii=False)
        except label.LabelError as err:
            raise HTTPException(502, str(err)) from err
        with transaction() as con:
            row = find(con, "wines", wid)
            if about != {c: row[c] for c in IDENTITY}:
                raise HTTPException(409, "Vinet ändrades under tiden. Försök igen.")
            con.execute("UPDATE wines SET guide=? WHERE id=?", (text, wid))
            return public(find(con, "wines", wid))

    @app.post("/api/wines/{wid}/drink", status_code=201)
    def drink(wid: int, body: Tasting):
        with transaction() as con:
            find(con, "wines", wid)
            if not con.execute("UPDATE wines SET quantity=quantity-1 WHERE id=? AND quantity>0",
                               (wid,)).rowcount:
                raise HTTPException(409, "Det finns inga flaskor kvar")
            cur = con.execute("INSERT INTO tastings(wine_id,date,rating,note) VALUES(?,?,?,?)", (
                wid, (body.date or dt.date.today()).isoformat(), body.rating, body.note))
            return dict(find(con, "tastings", cur.lastrowid))

    @app.get("/api/tastings")
    def tastings():
        with transaction() as con:
            return [dict(r) for r in con.execute(
                "SELECT t.*, w.producer, w.name, w.vintage, w.type, w.photo, w.framed FROM tastings t "
                "JOIN wines w ON w.id=t.wine_id ORDER BY t.date DESC, t.id DESC")]

    @app.put("/api/tastings/{tid}")
    def update_tasting(tid: int, body: Tasting):
        with transaction() as con:
            day = body.date.isoformat() if body.date else find(con, "tastings", tid)["date"]
            con.execute("UPDATE tastings SET date=?,rating=?,note=?,place=? WHERE id=?",
                        (day, body.rating, body.note, body.place, tid))
            return dict(find(con, "tastings", tid))

    @app.delete("/api/tastings/{tid}", status_code=204)
    def undo(tid: int):
        """Ångrar: anteckningen tas bort och flaskan läggs tillbaka, om den kom hemifrån."""
        with transaction() as con:
            row = find(con, "tastings", tid)
            con.execute("DELETE FROM tastings WHERE id=?", (tid,))
            if not row["out"]:
                con.execute("UPDATE wines SET quantity=quantity+1 WHERE id=?", (row["wine_id"],))
        unlink([row["out_photo"]])

    async def store(request: Request, name: str = "") -> str:
        data = bytearray()
        async for chunk in request.stream():
            data += chunk
            if len(data) > MAX_PHOTO:
                raise HTTPException(413, "Bilden är för stor")
        if not data.startswith(b"\xff\xd8\xff"):
            raise HTTPException(415, "Bilden måste vara en JPEG")
        name = name or f"{uuid.uuid4().hex}.jpg"
        # Telefonen slänger sin kopia när svaret kommer, så bilden ska vara helt skriven innan dess
        part = photos / f"{uuid.uuid4().hex}.part"
        with part.open("wb") as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        part.replace(photos / name)
        return name

    @app.post("/api/photo", status_code=201)
    async def upload(request: Request, key: str | None = Query(None, pattern="^[0-9a-f]{32}$")):
        return {"photo": await store(request, f"{key}.jpg" if key else "")}

    def queued(row):
        return dict(row) | {"found": json.loads(row["found"]) if row["found"] else None}

    @app.get("/api/queue")
    def queue_list():
        with transaction() as con:
            return [queued(r) for r in con.execute("SELECT * FROM queue ORDER BY id")]

    @app.post("/api/queue", status_code=201)
    async def enqueue(request: Request, key: str | None = Query(None, pattern="^[0-9a-f]{32}$"),
                      count: int = Query(1, ge=1, le=999)):
        """Med key kan telefonen skicka samma bild igen utan att den hamnar dubbelt."""
        name = await store(request, f"{key}.jpg" if key else "")
        with transaction() as con:
            row = con.execute("SELECT * FROM queue WHERE photo=?", (name,)).fetchone()
            if row:
                con.execute("UPDATE queue SET count=? WHERE id=?", (count, row["id"]))
                return queued(find(con, "queue", row["id"]))
            if con.execute("SELECT 1 FROM wines WHERE photo=?", (name,)).fetchone():
                return {"photo": name}  # redan granskad och sparad som vin
            cur = con.execute("INSERT INTO queue(photo,status,count) VALUES(?,?,?)",
                              (name, "väntar" if settings.api_key else "klar", count))
            row = queued(find(con, "queue", cur.lastrowid))
        start_reading()
        return row

    @app.put("/api/queue/{qid}")
    def set_count(qid: int, body: Count):
        with transaction() as con:
            find(con, "queue", qid)
            con.execute("UPDATE queue SET count=? WHERE id=?", (body.count, qid))
            return queued(find(con, "queue", qid))

    @app.post("/api/notes", status_code=201)
    def create_note(body: Note):
        """Något gott som dracks ute. Etiketten läses i kön, men vinet läggs in först när det är köpt."""
        photo_path(body.photo)
        with transaction() as con:
            # Telefonen skickar igen om svaret försvann på vägen, det ska inte bli en anteckning till
            row = con.execute("SELECT id FROM queue WHERE photo=? AND out=1", (body.photo,)).fetchone()
            if row:
                con.execute("UPDATE queue SET date=coalesce(?,date),rating=?,note=?,place=? WHERE id=?",
                            (body.date and body.date.isoformat(), body.rating, body.note, body.place, row["id"]))
                return queued(find(con, "queue", row["id"]))
            if con.execute("SELECT 1 FROM tastings WHERE out_photo=?", (body.photo,)).fetchone():
                return {"photo": body.photo}  # redan inlagt på riktigt
            cur = con.execute(
                "INSERT INTO queue(photo,status,out,note,place,date,rating) VALUES(?,?,1,?,?,?,?)",
                (body.photo, "väntar" if settings.api_key else "klar", body.note, body.place,
                 (body.date or dt.date.today()).isoformat(), body.rating))
            row = queued(find(con, "queue", cur.lastrowid))
        start_reading()
        return row

    @app.put("/api/notes/{qid}")
    def update_note(qid: int, body: Tasting):
        with transaction() as con:
            old = find(con, "queue", qid)
            day = body.date.isoformat() if body.date else old["date"]
            con.execute("UPDATE queue SET date=?,rating=?,note=?,place=? WHERE id=? AND out=1",
                        (day, body.rating, body.note, body.place, qid))
            return queued(find(con, "queue", qid))

    @app.post("/api/queue/{qid}/retry")
    def retry(qid: int):
        with transaction() as con:
            find(con, "queue", qid)
            if settings.api_key:
                con.execute("UPDATE queue SET status='väntar',error='' WHERE id=? AND status='fel'", (qid,))
            row = queued(find(con, "queue", qid))
        start_reading()
        return row

    @app.delete("/api/queue/{qid}", status_code=204)
    def dequeue(qid: int):
        with transaction() as con:
            old = find(con, "queue", qid)
            con.execute("DELETE FROM queue WHERE id=?", (qid,))
        unlink([old["photo"]])

    @app.get("/api/photo/{name}")
    def photo(name: str):
        return FileResponse(photo_path(name), media_type="image/jpeg",
                            headers={"Cache-Control": "private, max-age=31536000, immutable"})

    @app.post("/api/label")
    def suggest(body: PhotoRef):
        try:
            return read_label(photo_path(body.photo).read_bytes(), settings)
        except label.LabelError as err:
            raise HTTPException(502, str(err)) from err

    @app.get("/api/config")
    def config():
        return {"ai": bool(settings.api_key)}

    def spreadsheet(filename, head, rows):
        out = io.StringIO()
        writer = csv.writer(out, delimiter=";")  # Excel på svenska väntar sig semikolon
        writer.writerow(head)
        writer.writerows(rows)
        return Response(out.getvalue().encode("utf-8-sig"), media_type="text/csv",
                        headers={"Content-Disposition": f'attachment; filename="{filename}"'})

    @app.get("/api/export/viner.csv")
    def export_wines():
        with transaction() as con:
            return spreadsheet(
                "viner.csv",
                ["Producent", "Namn", "Årgång", "Typ", "Land", "Region", "Druvor", "Drick från",
                 "Drick till", "Antal", "Pris", "Valuta", "Köpt hos", "Artikelnummer", "Passar till", "Varför",
                 "Anteckning", "Inköpsdatum", "Marknadsvärde", "Marknadsvärde valuta", "Värderat"],
                con.execute("SELECT producer,name,vintage,type,country,region,grapes,drink_from,"
                            "drink_to,quantity,replace(price,'.',','),currency,store,store_ref,food,food_why,"
                            "note,purchased,replace(value,'.',','),value_currency,valued FROM wines ORDER BY producer,name,vintage").fetchall())

    @app.get("/api/export/druckit.csv")
    def export_tastings():
        with transaction() as con:
            return spreadsheet(
                "druckit.csv", ["Datum", "Producent", "Namn", "Årgång", "Betyg", "Anteckning", "Ute", "Plats"],
                con.execute("SELECT t.date,w.producer,w.name,w.vintage,t.rating,t.note,"
                            "CASE t.out WHEN 1 THEN 'ja' ELSE '' END,t.place FROM tastings t "
                            "JOIN wines w ON w.id=t.wine_id ORDER BY t.date,t.id").fetchall())

    page = index_html()

    @app.get("/")
    @app.get("/index.html")
    def index():
        return HTMLResponse(page, headers={"Cache-Control": "no-store"})

    app.mount("/", StaticFiles(directory=STATIC))
    return app


def main():
    import uvicorn
    uvicorn.run(create_app(load()), host="0.0.0.0", port=8099,
                proxy_headers=False, access_log=False)


if __name__ == "__main__":
    main()
