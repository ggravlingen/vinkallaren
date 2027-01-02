import base64
import datetime
import json
import os
import sqlite3
import time
from dataclasses import replace

import httpx
import pytest
from fastapi.testclient import TestClient

from app import db, label, main, settings, texts, wine

JPEG = b"\xff\xd8\xff\xe0 bild"
BAROLO = {"producer": "G.D. Vajra", "name": "Barolo Albe", "vintage": 2019, "type": "rött",
          "drink_from": 2024, "drink_to": 2034, "quantity": 2}


@pytest.fixture
def conf(tmp_path):
    return settings.Settings(data=tmp_path, api_key="hemlig-nyckel")


@pytest.fixture
def api(conf):
    with TestClient(main.create_app(conf, allowed=())) as c:
        yield c


def add(api, **extra):
    r = api.post("/api/wines", json=BAROLO | extra)
    assert r.status_code == 201, r.text
    return r.json()


# --- regler ---

@pytest.mark.parametrize("text,expected", [
    ("CASTELORO PROSECCO", "Casteloro Prosecco"), ("BRUNELLO DI MONTALCINO", "Brunello di Montalcino"),
    ("CHÂTEAU D'YQUEM", "Château d'Yquem"), ("CHÂTEAU D’YQUEM", "Château d’Yquem"),
    ("SAINT-ÉMILION", "Saint-Émilion"), ("CHÂTEAUNEUF-DU-PAPE", "Châteauneuf-du-Pape"),
    ("SAINT-E\u0301MILION", "Saint-Émilion"), ("JACOB'S CREEK", "Jacob's Creek"),
    ("G.D. VAJRA", "G.D. Vajra"), ("DR. LOOSEN", "Dr. Loosen"), ("LBV", "LBV"), ("DRC", "DRC"),
    ("CHIANTI DOCG", "Chianti DOCG"), ("LOUIS XVIII", "Louis XVIII"), ("DI MAJO", "Di Majo"),
    ("VAL DI SUGA", "Val di Suga"), ("BIN 389", "Bin 389"), ("ÉTÉ", "Été"), ("GRÜNER", "Grüner"),
    ("CASTELORO Prosecco DOC", "Casteloro Prosecco DOC"), ("Cuvée ABC", "Cuvée ABC"),
    ("Domaine des Pasquiers", "Domaine des Pasquiers"), ("McLaren Vale", "McLaren Vale"),
    ("dom pérignon", "dom pérignon"), ("", ""), ("1865", "1865"),
])
def test_casing(text, expected):
    assert wine.casing(text) == expected


@pytest.mark.parametrize("first,last,year,expected", [
    (2025, 2030, 2024, "vänta"), (2025, 2030, 2025, "nu"), (2025, 2030, 2029, "nu"),
    (2025, 2030, 2030, "snart"), (2025, 2030, 2031, "passerat"), (2030, 2030, 2030, "snart"),
    (None, None, 2025, "okänt"), (2025, None, 2040, "nu"), (None, 2030, 2020, "nu"),
])
def test_status(first, last, year, expected):
    assert wine.status(first, last, year) == expected


def test_key():
    assert wine.key("Château d'Yquem", "Sauternes", 2001) == wine.key("CHATEAU D’YQUEM", " sauternes", 2001)
    assert wine.key("A", "B", 2001) != wine.key("A", "B", None)


# --- viner ---

def test_create_edit_delete(api):
    w = add(api)
    assert (w["quantity"], w["vintage"], w["photo"]) == (2, 2019, None)
    r = api.put(f"/api/wines/{w['id']}", json=BAROLO | {"quantity": 5, "note": " god "})
    assert (r.json()["quantity"], r.json()["note"]) == (5, "god")
    assert api.delete(f"/api/wines/{w['id']}").status_code == 204
    assert api.get("/api/wines").json() == []
    assert api.get(f"/api/wines/{w['id']}").status_code == 404


@pytest.mark.parametrize("bad", [
    {"producer": " ", "name": ""}, {"drink_from": 2035}, {"quantity": -1}, {"type": "öl"},
    {"vintage": 19}, {"photo": "../vin.db"},
])
def test_invalid(api, bad):
    assert api.post("/api/wines", json=BAROLO | bad).status_code == 422


def test_duplicate(api):
    w = add(api)
    again = BAROLO | {"producer": "GD VAJRA".replace("GD", "G D")}
    r = api.post("/api/wines", json=again)
    assert r.status_code == 409 and r.json()["match"]["id"] == w["id"]
    assert api.post(f"/api/wines/{w['id']}/add", json={"count": 3}).json()["quantity"] == 5
    assert api.post("/api/wines?force=true", json=again).status_code == 201
    assert api.post("/api/wines", json=BAROLO | {"vintage": 2020}).status_code == 201


def test_drink_and_undo(api):
    w = add(api, quantity=1)
    t = api.post(f"/api/wines/{w['id']}/drink", json={"rating": 4, "note": "tjära"}).json()
    assert api.get(f"/api/wines/{w['id']}").json()["quantity"] == 0
    assert api.post(f"/api/wines/{w['id']}/drink", json={}).status_code == 409
    assert len(api.get("/api/tastings").json()) == 1  # det nekade försöket lämnade inget spår
    r = api.put(f"/api/tastings/{t['id']}", json={"rating": 5, "note": "rosor"})
    assert (r.json()["rating"], r.json()["date"]) == (5, t["date"])
    assert api.delete(f"/api/tastings/{t['id']}").status_code == 204
    assert api.delete(f"/api/tastings/{t['id']}").status_code == 404
    found = api.get(f"/api/wines/{w['id']}").json()
    assert (found["quantity"], found["tastings"]) == (1, [])


def test_rating_range(api):
    w = add(api)
    assert api.post(f"/api/wines/{w['id']}/drink", json={"rating": 6}).status_code == 422
    assert api.get(f"/api/wines/{w['id']}").json()["quantity"] == 2


def test_purchase(api):
    w = add(api, price=249.5, currency="SEK", store="Systembolaget",
            store_ref="7428001", food="Oxbringa", food_why="Tanniner")
    assert (w["price"], w["currency"], w["store"], w["food"]) == (249.5, "SEK", "Systembolaget", "Oxbringa")
    url = f"/api/wines/{w['id']}/add"
    w = api.post(url, json={"count": 1}).json()  # utan köpuppgifter rörs de inte
    assert (w["price"], w["currency"], w["store"], w["quantity"]) == (249.5, "SEK", "Systembolaget", 3)
    w = api.post(url, json={"price": 21, "currency": "EUR"}).json()
    assert (w["price"], w["currency"], w["store"]) == (21, "EUR", "Systembolaget")
    assert w["store_ref"] == "7428001"
    assert "4;21,0;EUR;Systembolaget;7428001;Oxbringa;Tanniner;" in api.get("/api/export/viner.csv").text
    assert api.post(url, json={"store": "Systembolaget"}).json()["store_ref"] == "7428001"
    assert api.post(url, json={"store": "Vinbutik"}).json()["store_ref"] == ""
    assert api.post(url, json={"store": "Enoteca", "store_ref": "B7"}).json()["store_ref"] == "B7"
    assert add(api, name="Annat", price=None, currency="SEK")["currency"] == ""


def test_market_value(api, conf):
    w = add(api, price=299, currency="SEK", purchased="2024-05-01", value=450.5, value_currency="SEK")
    today = datetime.date.today().isoformat()
    assert (w["purchased"], w["value"], w["value_currency"], w["valued"]) == ("2024-05-01", 450.5, "SEK", today)
    url = f"/api/wines/{w['id']}"
    con = sqlite3.connect(conf.data / "vin.db")
    con.execute("UPDATE wines SET valued='2025-01-01'")
    con.commit()
    con.close()
    same = BAROLO | {"value": 450.5, "value_currency": "SEK"}
    assert api.put(url, json=same | {"note": "x"}).json()["valued"] == "2025-01-01"
    r = api.post(url + "/add", json={}).json()
    assert (r["value"], r["valued"]) == (450.5, "2025-01-01")
    assert api.put(url, json=same | {"value": 500}).json()["valued"] == today
    r = api.post(url + "/add", json={"purchased": "2026-02-03", "value": 60, "value_currency": "EUR"}).json()
    assert (r["purchased"], r["value"], r["value_currency"]) == ("2026-02-03", 60, "EUR")
    assert f";2026-02-03;60,0;EUR;{today}" in api.get("/api/export/viner.csv").text
    r = api.put(url, json=BAROLO | {"value_currency": "SEK"}).json()
    assert (r["purchased"], r["value"], r["value_currency"], r["valued"]) == (None, None, "", None)
    assert api.put(url, json=BAROLO | {"value": 5}).status_code == 422


@pytest.mark.parametrize("bad", [{"price": 10}, {"price": -1, "currency": "SEK"},
                                 {"price": 10, "currency": "kr"}])
def test_invalid_price(api, bad):
    assert api.post("/api/wines", json=BAROLO | bad).status_code == 422


def test_export(api):
    w = add(api, note="a;b")
    api.post(f"/api/wines/{w['id']}/drink", json={"date": "2026-12-24", "rating": 5})
    r = api.get("/api/export/viner.csv")
    assert r.content.startswith(b"\xef\xbb\xbf") and '"a;b"' in r.text and "Barolo Albe;2019" in r.text
    assert "2026-12-24;G.D. Vajra;Barolo Albe;2019;5;" in api.get("/api/export/druckit.csv").text


# --- databas ---

def test_migration_keeps_data(tmp_path):
    path = tmp_path / "vin.db"
    db.init(path, db.MIGRATIONS[:1])  # som den såg ut i 1.0
    con = sqlite3.connect(path)
    con.execute("INSERT INTO wines(producer,name,type,country,region,grapes,quantity,note) "
                "VALUES('A','B','','','','',1,'')")
    con.commit()
    db.init(path)
    db.init(path)
    assert con.execute("SELECT producer,price,currency,food FROM wines").fetchall() == [("A", None, "", "")]
    broken = [*db.MIGRATIONS, "SELECT 1", "CREATE TABLE x(a); SELECT * FROM saknas"]
    with pytest.raises(sqlite3.OperationalError):
        db.init(path, broken)
    assert con.execute("PRAGMA user_version").fetchone()[0] == len(db.MIGRATIONS) + 1
    assert not con.execute("SELECT 1 FROM sqlite_master WHERE name='x'").fetchall()
    with pytest.raises(RuntimeError):
        db.init(path)  # äldre app, nyare databas
    con.close()


# --- åtkomst och bilder ---

def test_only_ingress(conf):
    assert TestClient(main.create_app(conf)).get("/api/wines").status_code == 403
    ok = TestClient(main.create_app(conf), client=("172.30.32.2", 1))
    assert ok.get("/").status_code == 200


def test_photo(api, conf):
    name = api.post("/api/photo", content=JPEG).json()["photo"]
    assert api.get(f"/api/photo/{name}").content == JPEG
    w = add(api, photo=name)
    other = api.post("/api/photo", content=JPEG).json()["photo"]
    api.put(f"/api/wines/{w['id']}", json=BAROLO | {"photo": other})
    assert api.get(f"/api/photo/{name}").status_code == 404
    api.delete(f"/api/wines/{w['id']}")
    assert list((conf.data / "photos").iterdir()) == []


def test_photo_rejected(api):
    assert api.post("/api/photo", content=b"<svg>").status_code == 415
    assert api.post("/api/photo", content=JPEG + b"x" * main.MAX_PHOTO).status_code == 413
    assert api.get("/api/photo/..%2Fvin.db").status_code == 404
    assert api.post("/api/wines", json=BAROLO | {"photo": "0" * 32 + ".jpg"}).status_code == 404


def test_unused_photos_removed(api, conf):
    kept, new, old = (api.post("/api/photo", content=JPEG).json()["photo"] for _ in range(3))
    add(api, photo=kept)
    for name in (kept, old):
        os.utime(conf.data / "photos" / name, (time.time() - 90000,) * 2)
    main.create_app(conf)
    assert {p.name for p in (conf.data / "photos").iterdir()} == {kept, new}


def test_framed_photo(api, conf):
    """Originalet finns kvar bredvid den inpassade bilden, och båda städas."""
    first, a, b = (api.post("/api/photo", content=JPEG).json()["photo"] for _ in range(3))
    w = add(api, photo=first, framed=a)
    url = f"/api/wines/{w['id']}"
    assert api.put(url, json=BAROLO | {"photo": first, "framed": b}).json()["framed"] == b
    assert {p.name for p in (conf.data / "photos").iterdir()} == {first, b}
    for p in (conf.data / "photos").iterdir():
        os.utime(p, (time.time() - 90000,) * 2)
    main.create_app(conf)
    assert len(list((conf.data / "photos").iterdir())) == 2
    assert api.put(url, json=BAROLO | {"framed": "0" * 32 + ".jpg"}).status_code == 404
    api.delete(url)
    assert list((conf.data / "photos").iterdir()) == []


# --- kön ---

FOUND = {"producer": "G.D. Vajra", "name": "Barolo Albe", "vintage": 2019}


def settle(api):
    for _ in range(200):
        items = api.get("/api/queue").json()
        if all(i["status"] in ("klar", "fel") for i in items):
            return items
        time.sleep(0.01)
    raise AssertionError(items)


def test_queue(conf):
    answers = [FOUND, label.LabelError("nej"), ValueError("trasig"), FOUND, FOUND]

    def read(jpeg, _):
        assert jpeg == JPEG
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    with TestClient(main.create_app(conf, allowed=(), read_label=read)) as api:
        for _ in range(4):
            assert api.post("/api/queue", content=JPEG).status_code == 201
        a, b, c, d = settle(api)
        assert [i["status"] for i in (a, b, c, d)] == ["klar", "fel", "fel", "klar"]
        assert (a["found"], b["found"], b["error"]) == (FOUND, None, "nej")
        api.post(f"/api/queue/{b['id']}/retry")
        assert settle(api)[1]["found"] == FOUND

        # sparas som vin: posten och bilden byter plats, och kan inte sparas två gånger
        url = f"/api/wines?queue={a['id']}"
        w = api.post(url, json=BAROLO | {"photo": a["photo"]}).json()
        assert [i["id"] for i in settle(api)] == [b["id"], c["id"], d["id"]]
        assert api.post(url + "&force=true", json=BAROLO).status_code == 404
        assert len(api.get("/api/wines").json()) == 1

        # finns redan: posten ligger kvar tills flaskan lagts till
        assert api.post(f"/api/wines?queue={b['id']}", json=BAROLO).status_code == 409
        assert len(settle(api)) == 3
        assert api.post(f"/api/wines/{w['id']}/add?queue={b['id']}", json={}).json()["quantity"] == 3
        assert api.post(f"/api/wines/{w['id']}/add?queue={b['id']}", json={}).status_code == 404
        assert api.get(f"/api/wines/{w['id']}").json()["quantity"] == 3

        assert api.delete(f"/api/queue/{c['id']}").status_code == 204
        assert api.get(f"/api/photo/{c['photo']}").status_code == 404
        assert [i["id"] for i in settle(api)] == [d["id"]]
        assert api.post("/api/queue", content=b"x").status_code == 415


def test_queue_same_photo_twice(conf):
    key = "a" * 32
    with TestClient(main.create_app(conf, allowed=(), read_label=lambda *_: FOUND)) as api:
        url = f"/api/queue?key={key}"
        first = api.post(url, content=JPEG).json()
        assert first["photo"] == f"{key}.jpg"
        again = api.post(f"{url}&count=2", content=JPEG).json()
        assert (first["count"], again["id"], again["count"]) == (1, first["id"], 2)
        row = f"/api/queue/{first['id']}"
        assert api.put(row, json={"count": 3}).json()["count"] == 3
        assert api.put(row, json={"count": 0}).status_code == 422
        assert api.put("/api/queue/99", json={"count": 1}).status_code == 404
        assert len(settle(api)) == 1
        api.post(f"/api/wines?queue={first['id']}", json=BAROLO | {"photo": first["photo"]})
        assert api.post(url, content=JPEG).json() == {"photo": first["photo"]}
        assert settle(api) == []
        assert api.post("/api/queue?key=../x", content=JPEG).status_code == 422
        assert [p.name for p in (conf.data / "photos").iterdir()] == [first["photo"]]


def test_notes(conf):
    answers = [FOUND, label.LabelError("nej"), FOUND, FOUND]

    def read(*_):
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    with TestClient(main.create_app(conf, allowed=(), read_label=read)) as api:
        def note(**extra):
            photo = api.post("/api/photo", content=JPEG).json()["photo"]
            r = api.post("/api/notes", json={"photo": photo, "note": "Lamm"} | extra)
            assert r.status_code == 201
            return r.json()

        a = note(rating=5, place="Krogen", date="2026-12-01")
        b = note()
        rows = settle(api)
        assert [(r["status"], r["out"]) for r in rows] == [("klar", 1), ("fel", 1)]
        assert (rows[0]["found"], rows[0]["place"]) == (FOUND, "Krogen")
        assert api.put(f"/api/notes/{b['id']}", json={"note": "Ost"}).json()["date"] == b["date"]
        assert api.post("/api/notes", json={"photo": "x"}).status_code == 404

        # nytt vin: anteckningen blir historik, utan att en flaska dricks
        w = api.post(f"/api/wines?queue={a['id']}", json=BAROLO | {"photo": a["photo"]}).json()
        url = f"/api/wines/{w['id']}"
        assert w["quantity"] == 2
        [t] = api.get(url).json()["tastings"]
        assert (t["out"], t["note"], t["place"], t["date"], t["rating"], t["out_photo"]) == (
            1, "Lamm", "Krogen", "2026-12-01", 5, a["photo"])
        assert "2026-12-01;G.D. Vajra;Barolo Albe;2019;5;Lamm;ja;Krogen" in api.get("/api/export/druckit.csv").text

        # vinet finns redan: samma sak
        assert api.post(f"{url}/add?queue={b['id']}", json={}).json()["quantity"] == 3
        assert settle(api) == []
        other = next(t for t in api.get(url).json()["tastings"] if t["note"] == "Ost")
        assert api.delete(f"/api/tastings/{other['id']}").status_code == 204
        assert api.get(url).json()["quantity"] == 3
        assert api.get(f"/api/photo/{b['photo']}").status_code == 404

        # bilden används av både vinet och historiken
        api.put(url, json=BAROLO)
        assert api.get(f"/api/photo/{a['photo']}").status_code == 200
        api.delete(url)
        assert api.get(f"/api/photo/{a['photo']}").status_code == 404

        c = note()
        settle(api)
        assert api.delete(f"/api/queue/{c['id']}").status_code == 204
        assert api.get(f"/api/photo/{c['photo']}").status_code == 404


def test_note_sent_twice(conf):
    key = "b" * 32
    with TestClient(main.create_app(conf, allowed=(), read_label=lambda *_: FOUND)) as api:
        photo = api.post(f"/api/photo?key={key}", content=JPEG).json()["photo"]
        assert photo == f"{key}.jpg"
        assert api.post("/api/photo?key=x", content=JPEG).status_code == 422
        a = api.post("/api/notes", json={"photo": photo, "note": "Lamm", "date": "2026-12-01"}).json()
        api.post(f"/api/photo?key={key}", content=JPEG)
        b = api.post("/api/notes", json={"photo": photo, "note": "Ost", "rating": 4}).json()
        assert (b["id"], b["note"], b["rating"], b["date"]) == (a["id"], "Ost", 4, "2026-12-01")
        assert len(settle(api)) == 1
        api.post(f"/api/wines?queue={a['id']}", json=BAROLO | {"photo": photo})
        assert api.post("/api/notes", json={"photo": photo, "note": "Ost"}).json() == {"photo": photo}
        assert settle(api) == []


def test_notes_without_key(tmp_path):
    with TestClient(main.create_app(settings.Settings(data=tmp_path, api_key=""), allowed=())) as api:
        photo = api.post("/api/photo", content=JPEG).json()["photo"]
        assert api.post("/api/notes", json={"photo": photo}).json()["status"] == "klar"


def test_migration_from_1_4(tmp_path):
    path = tmp_path / "vin.db"
    db.init(path, db.MIGRATIONS[:4])
    con = sqlite3.connect(path)
    con.executescript("""INSERT INTO wines(producer,name,type,country,region,grapes,quantity,note)
        VALUES('A','B','','','','',1,'');
        INSERT INTO tastings(wine_id,date,rating,note) VALUES(1,'2026-01-01',4,'Gott');
        INSERT INTO queue(photo,status) VALUES('x.jpg','klar');""")
    db.init(path)
    assert con.execute("SELECT date,rating,note,out,place,out_photo FROM tastings").fetchall() == [
        ("2026-01-01", 4, "Gott", 0, "", None)]
    assert con.execute("SELECT purchased,value,value_currency,valued FROM wines").fetchall() == [
        (None, None, "", None)]
    assert con.execute("SELECT photo,out,note,count FROM queue").fetchall() == [("x.jpg", 0, "", 1)]
    con.close()


def test_queue_survives_restart(conf):
    with TestClient(main.create_app(replace(conf, api_key=""), allowed=())) as api:
        item = api.post("/api/queue", content=JPEG).json()
    assert (item["status"], item["found"]) == ("klar", None)  # utan nyckel fyller man i själv
    con = sqlite3.connect(conf.data / "vin.db")
    con.execute("UPDATE queue SET status='läser'")
    con.commit()
    con.close()
    os.utime(conf.data / "photos" / item["photo"], (time.time() - 90000,) * 2)
    with TestClient(main.create_app(conf, allowed=(), read_label=lambda *_: FOUND)) as api:
        assert settle(api)[0]["found"] == FOUND
        assert api.get(f"/api/photo/{item['photo']}").status_code == 200


# --- etikett, med simulerat nätverk ---

ANSWER = {"is_wine": True, "producer": "G.D. Vajra", "name": "Barolo Albe", "vintage": 2019,
          "type": "rött", "country": "Italien", "region": "Piemonte", "grapes": ["Nebbiolo"],
          "drink_from": 2024, "drink_to": 2034, "food": ["Oxbringa", "Tryffelrisotto"],
          "food_why": "Tanninerna möter fettet."}


def fake(status=200, answer=ANSWER, stop="end_turn", raises=None, body=None):
    seen = []

    def handle(request):
        seen.append(request)
        if raises:
            raise raises
        if status != 200:
            return httpx.Response(status, json={"message": "nej"})
        text = answer if isinstance(answer, str) else json.dumps(answer)
        return httpx.Response(200, json=body or {
            "output": {"message": {"role": "assistant", "content": [
                {"reasoningContent": {"reasoningText": {"text": "{hm}"}}}, {"text": text}]}},
            "stopReason": stop, "usage": {"inputTokens": 9, "outputTokens": 9}})
    return httpx.MockTransport(handle), seen


def test_label(conf):
    transport, seen = fake()
    got = label.read(JPEG, conf, transport)
    assert got == {"producer": "G.D. Vajra", "name": "Barolo Albe", "vintage": 2019, "type": "rött",
                   "country": "Italien", "region": "Piemonte", "grapes": "Nebbiolo",
                   "food": "Oxbringa, Tryffelrisotto", "food_why": "Tanninerna möter fettet.",
                   "drink_from": 2024, "drink_to": 2034, "drink_estimated": True}
    main.Wine(**got)
    request, block = seen[0], json.loads(seen[0].content)["messages"][0]["content"][0]
    assert str(request.url) == ("https://bedrock-runtime.eu-north-1.amazonaws.com"
                                "/model/eu.amazon.nova-2-lite-v1%3A0/converse")
    assert request.headers["authorization"] == "Bearer hemlig-nyckel"
    assert base64.b64decode(block["image"]["source"]["bytes"]) == JPEG
    assert json.loads(request.content)["additionalModelRequestFields"] == {
        "reasoningConfig": {"type": "enabled", "maxReasoningEffort": "medium"}}


def test_reasoning_only_for_nova_2(conf):
    """Andra modeller nekar anrop med fält som de inte känner till."""
    transport, seen = fake()
    label.read(JPEG, replace(conf, model="eu.mistral.pixtral-large-2502-v1:0"), transport)
    assert "additionalModelRequestFields" not in json.loads(seen[0].content)


@pytest.mark.parametrize("key", ["message", "Message"])
def test_aws_reason_without_account(conf, key):
    def handle(request):
        return httpx.Response(403, json={
            key: "User: arn:aws:iam::123456789012:user/vin is not authorized in account 123456789012"})
    with pytest.raises(label.LabelError) as err:
        label.read(JPEG, conf, httpx.MockTransport(handle))
    assert str(err.value).endswith("AWS svarade: User: [arn] is not authorized in account [konto]")


TEXTS = {"about": "Ett vin.", "look": "Tegelröd kant.", "smell": "Rosor och  tjära.", "taste": "Strävt.",
         "serve": "18 grader.", "try": "Smaka med ost."}


def test_guide_text(conf):
    transport, seen = fake(answer=TEXTS | {"look": None, "betyg": "98"})
    got = label.guide({"producer": "{Vajra}", "vintage": None}, conf, transport)
    assert got == TEXTS | {"look": "", "smell": "Rosor och tjära."}
    content = json.loads(seen[0].content)["messages"][0]["content"]
    assert len(content) == 1 and '{"producer": "{Vajra}"}' in content[0]["text"]
    for bad in ({"about": "x"}, {"smell": "x"}, {}):
        with pytest.raises(label.LabelError, match="tolka"):
            label.guide({}, conf, fake(answer=bad)[0])


def test_guide(conf):
    calls = []

    def write(about, _):
        calls.append(about)
        if len(calls) == 2:
            raise label.LabelError("nej")
        return TEXTS

    with TestClient(main.create_app(conf, allowed=(), write_guide=write)) as api:
        w = add(api)
        url = f"/api/wines/{w['id']}"
        assert w["guide"] is None
        assert api.post(url + "/guide").json()["guide"] == TEXTS
        assert calls[0]["producer"] == "G.D. Vajra" and "note" not in calls[0]
        assert api.post(url + "/guide").status_code == 502
        assert api.get(url).json()["guide"] == TEXTS  # ett fel tar inte bort den gamla
        assert api.put(url, json=BAROLO | {"note": "Gott"}).json()["guide"] == TEXTS
        assert api.put(url, json=BAROLO | {"grapes": "Barbera"}).json()["guide"] is None
        assert api.post("/api/wines/99/guide").status_code == 404


def test_label_in_capitals(conf):
    loud = ANSWER | {"producer": "CASTELORO", "name": "PROSECCO", "country": "ITALIEN",
                     "region": "VENETO", "grapes": ["GLERA", "PINOT NERO"],
                     "food": ["räksallad", "grillade grönsaker"]}
    got = label.read(JPEG, conf, fake(answer=loud)[0])
    assert [got[k] for k in ("producer", "name", "country", "region", "grapes", "food")] == [
        "Casteloro", "Prosecco", "Italien", "Veneto", "Glera, Pinot Nero",
        "Räksallad, grillade grönsaker"]


def test_label_sloppy_answer(conf):
    """Mindre modeller följer inte alltid formatet. Användbara fält ska ändå komma med."""
    sloppy = ANSWER | {"vintage": "2019", "type": "Rött", "grapes": "Nebbiolo", "region": None,
                       "country": "null", "drink_from": 2040, "producer": ["x"],
                       "food": ["x" * 290, "y" * 290, "Ost"], "food_why": None}
    transport, _ = fake(answer=f"Här är svaret:\n```json\n{json.dumps(sloppy)}\n```\nSkål!")
    got = label.read(JPEG, conf, transport)
    assert got == {"producer": "", "name": "Barolo Albe", "vintage": 2019, "type": "rött",
                   "country": "", "region": "", "grapes": "Nebbiolo",
                   "food": "X" + "x" * 289 + ", Ost", "food_why": "",
                   "drink_from": None, "drink_to": None, "drink_estimated": False}
    main.Wine(**got)


@pytest.mark.parametrize("case,text", [
    ({"status": 403}, "nekade åtkomst"), ({"status": 401}, "nekade åtkomst"),
    ({"status": 400}, "kan läsa bilder"), ({"status": 404}, "finns i eu-north-1"),
    ({"status": 429}, "Vänta"), ({"status": 503}, "tillfälligt"),
    ({"raises": httpx.ConnectError("x")}, "ingen kontakt"),
    ({"raises": httpx.ReadTimeout("x")}, "i tid"),
    ({"answer": '{"is_wine": tr', "stop": "max_tokens"}, "klipptes av"), ({"answer": "Nej."}, "tolka"),
    ({"body": {"output": {}}}, "tolka"), ({"answer": "", "stop": "content_filtered"}, "ville inte"),
    ({"answer": ANSWER | {"is_wine": False}}, "inget vin"),
    ({"answer": {"is_wine": True}}, "ny bild"),
])
def test_label_errors(conf, capsys, case, text):
    with pytest.raises(label.LabelError, match=text):
        label.read(JPEG, conf, fake(**case)[0])
    assert conf.api_key not in capsys.readouterr().out


def test_label_endpoint(conf):
    conf.api_key = ""
    c = TestClient(main.create_app(conf, allowed=()))
    name = c.post("/api/photo", content=JPEG).json()["photo"]
    r = c.post("/api/label", json={"photo": name})
    assert r.status_code == 502 and "Bedrock-nyckel" in r.json()["detail"]
    assert c.get(f"/api/photo/{name}").status_code == 200  # bilden är kvar till formuläret
    assert c.get("/api/config").json() == {"ai": False}


def test_settings(tmp_path):
    f = tmp_path / "options.json"
    f.write_text('{"bedrock_api_key": " k ", "model": ""}')
    s = settings.load(f, tmp_path)
    assert (s.api_key, s.region, s.model) == ("k", settings.REGION, settings.MODEL)
    assert " k " not in repr(s) and "api_key" not in repr(s)


PAIRS = {"food": [{"dish": "Oxbringa, i gryta.", "why": "Syran möter  fettet."}, {"dish": "tryffelrisotto", "why": "Jordigt."},
                  {"dish": "Oxbringa i gryta", "why": "Igen."}, {"dish": ""}, "skräp"]}
GOOD = {"food": "Oxbringa i gryta, tryffelrisotto", "food_why": "Oxbringa i gryta: Syran möter fettet.\nTryffelrisotto: Jordigt."}


def test_pairing(conf):
    conf = replace(conf, text_model="deepseek.v3.2", text_region="eu-west-1")
    transport, seen = fake(answer="<think>{kanske} ost</think>\n```json\n" + json.dumps(PAIRS) + "\n```")
    assert label.pairing({"producer": "Vajra", "vintage": None}, conf, transport) == GOOD
    assert str(seen[0].url) == "https://bedrock-runtime.eu-west-1.amazonaws.com/model/deepseek.v3.2/converse"
    content = json.loads(seen[0].content)["messages"][0]["content"]
    assert len(content) == 1 and '{"producer": "Vajra"}' in content[0]["text"]
    for bad in ({"food": []}, {"food": ["Oxbringa"]}, {}):
        with pytest.raises(label.LabelError, match="tolka"):
            label.pairing({}, conf, fake(answer=bad)[0])
    label.guide({}, conf, (sent := fake(answer=TEXTS))[0])
    assert "deepseek" in str(sent[1][0].url)
    with pytest.raises(label.LabelError) as err:
        label.pairing({}, conf, fake(status=429)[0])
    assert err.value.temporary
    with pytest.raises(label.LabelError) as err:
        label.pairing({}, conf, fake(status=400)[0])
    assert not err.value.temporary and "bilder" not in str(err.value)


@pytest.mark.parametrize("works", [True, False])
def test_label_with_text_model(conf, works):
    """Bilden går till den ena modellen och texten till den andra, som får svara fel."""
    urls = []

    def handle(request):
        urls.append(str(request.url))
        if "deepseek" in urls[-1] and not works:
            return httpx.Response(403, json={"message": "nej"})
        answer = PAIRS if "deepseek" in urls[-1] else ANSWER
        return httpx.Response(200, json={"output": {"message": {"content": [{"text": json.dumps(answer)}]}}, "stopReason": "end_turn"})

    got = label.read(JPEG, replace(conf, text_model="deepseek.v3.2"), httpx.MockTransport(handle))
    assert "nova" in urls[0] and "deepseek" in urls[1] and len(urls) == 2
    assert got["producer"] == "G.D. Vajra"
    assert got["food"] == (GOOD["food"] if works else "Oxbringa, Tryffelrisotto")


def test_label_with_reasons(conf):
    got = label.read(JPEG, conf, fake(answer=ANSWER | PAIRS)[0])
    assert {k: got[k] for k in GOOD} == GOOD


def test_choose_text_model(conf):
    seen = []

    def write(about, used):
        seen.append((about, used.text_model, used.text_region))
        if used.text_model == "nej":
            raise label.LabelError("nej")
        return GOOD

    with TestClient(main.create_app(conf, allowed=(), write_food=write)) as api:
        url = "/api/text-model"
        assert api.get(url).json()["model"] == conf.model
        for bad in ({"model": "global.zai.glm-5.4"}, {"model": "us.amazon.x"}, {"model": "a b"}, {"model": "x/../y"},
                    {"model": "deepseek.v3.2", "region": "us-east-1"}, {"model": "deepseek.v3.2", "region": "eu-west-2"}):
            assert api.put(url, json=bad).status_code == 422, bad
        w = add(api, note="Hemligt", price=100, currency="SEK", store="Butik")
        got = api.post(url + "/try", json={"wine": w["id"], "model": "deepseek.v3.2", "region": "eu-west-1"})
        assert got.json() == GOOD
        assert seen[0][1:] == ("deepseek.v3.2", "eu-west-1") and set(seen[0][0]) == set(main.IDENTITY)
        assert conf.text_model == "" and api.get(f"/api/wines/{w['id']}").json()["food"] == w["food"]  # inget sparas
        assert api.post(url + "/try", json={"wine": w["id"], "model": "nej"}).status_code == 502
        assert api.post(url + "/try", json={"wine": 99, "model": "nej"}).status_code == 404
        assert api.put(url, json={"model": "deepseek.v3.2"}).json()["model"] == "deepseek.v3.2"
    with TestClient(main.create_app(again := settings.Settings(data=conf.data, api_key="x"), allowed=())) as api:
        assert again.text_model == "deepseek.v3.2"
        api.put(url, json={"model": conf.model})
        assert again.text_model == ""
    (conf.data / "text.json").write_text("{trasig")
    main.create_app(again, allowed=())


def rewritten(api):
    for _ in range(300):
        state = api.get("/api/text-model").json()["rewrite"]
        if not state["left"]:
            return state
        time.sleep(.01)
    raise AssertionError(state)


def test_rewrite(conf, monkeypatch):
    monkeypatch.setattr(texts, "WAIT", 0)
    tries = []

    def food(about, _):
        tries.append(about["name"])
        if about["name"] == "Upptagen" and tries.count("Upptagen") == 1:
            err = label.LabelError("vänta")
            err.temporary = True
            raise err
        if about["name"] in ("Fel", "Trasig"):
            raise label.LabelError("nekad") if about["name"] == "Fel" else ValueError("x")
        if about["name"] == "Ändras":
            api.put(f"/api/wines/{ids['Ändras']}", json=BAROLO | {"name": "Ändras", "food": "Min egen"})
        return GOOD

    with TestClient(main.create_app(conf, allowed=(), write_food=food, write_guide=lambda *_: TEXTS)) as api:
        ids = {n: add(api, name=n, food="Gammal")["id"] for n in ("Ett", "Upptagen", "Fel", "Ändras", "Trasig")}
        empty = add(api, name="Slut", food="Gammal", quantity=0)["id"]
        api.post(f"/api/wines/{ids['Ett']}/guide")
        assert api.post("/api/rewrite").status_code == 202
        state = rewritten(api)
        assert (state["total"], state["failed"]) == (5, 2)
        got = {n: api.get(f"/api/wines/{i}").json() for n, i in ids.items()}
        assert {n: w["food"] for n, w in got.items()} == {
            "Ett": GOOD["food"], "Upptagen": GOOD["food"], "Fel": "Gammal", "Ändras": "Min egen", "Trasig": "Gammal"}
        assert got["Ett"]["guide"] == TEXTS and got["Upptagen"]["guide"] is None
        assert got["Ett"]["food_why"] == GOOD["food_why"] and got["Ett"]["quantity"] == BAROLO["quantity"]
        assert api.get(f"/api/wines/{empty}").json()["food"] == "Gammal"
        api.delete("/api/rewrite")
        assert api.get("/api/text-model").json()["rewrite"]["total"] == 0


def test_rewrite_stops_when_denied_and_resumes(conf):
    def deny(about, _):
        raise label.LabelError("nekad")

    with TestClient(main.create_app(conf, allowed=(), write_food=deny)) as api:
        ids = [add(api, name=f"Vin {i}")["id"] for i in range(6)]
        api.post("/api/rewrite")
        assert rewritten(api) == {"left": 0, "total": 6, "failed": 6, "error": "nekad"}
    state = json.loads((conf.data / "text.json").read_text())
    (conf.data / "text.json").write_text(json.dumps(state | {"todo": ids[4:], "total": 6, "failed": 0, "error": ""}))
    done = []
    with TestClient(main.create_app(conf, allowed=(), write_food=lambda a, _: done.append(a["name"]) or GOOD)) as api:
        assert rewritten(api)["failed"] == 0
    assert done == ["Vin 4", "Vin 5"]
