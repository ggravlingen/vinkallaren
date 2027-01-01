import json
import os
import sqlite3
import time

import anthropic
import httpx2
import pytest
from fastapi.testclient import TestClient

from app import db, label, main, settings, wine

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


def test_export(api):
    w = add(api, note="a;b")
    api.post(f"/api/wines/{w['id']}/drink", json={"date": "2026-12-24", "rating": 5})
    r = api.get("/api/export/viner.csv")
    assert r.content.startswith(b"\xef\xbb\xbf") and '"a;b"' in r.text and "Barolo Albe;2019" in r.text
    assert "2026-12-24;G.D. Vajra;Barolo Albe;2019;5;" in api.get("/api/export/druckit.csv").text


# --- databas ---

def test_migration_keeps_data(tmp_path):
    path = tmp_path / "vin.db"
    db.init(path)
    con = sqlite3.connect(path)
    con.execute("INSERT INTO wines(producer,name,type,country,region,grapes,quantity,note) "
                "VALUES('A','B','','','','',1,'')")
    con.commit()
    db.init(path)
    db.init(path, [*db.MIGRATIONS, "ALTER TABLE wines ADD COLUMN place TEXT"])
    assert con.execute("SELECT producer,place FROM wines").fetchall() == [("A", None)]
    broken = [*db.MIGRATIONS, "SELECT 1", "CREATE TABLE x(a); SELECT * FROM saknas"]
    with pytest.raises(sqlite3.OperationalError):
        db.init(path, broken)
    assert con.execute("PRAGMA user_version").fetchone()[0] == 2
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


# --- etikett, med riktig SDK men simulerat nätverk ---

ANSWER = {"is_wine": True, "producer": "G.D. Vajra", "name": "Barolo Albe", "vintage": 2019,
          "type": "rött", "country": "Italien", "region": "Piemonte", "grapes": ["Nebbiolo"],
          "drink_from": 2024, "drink_to": 2034}


def fake(conf, status=200, answer=ANSWER, stop="end_turn", raises=None):
    seen = []

    def handle(request):
        seen.append(request)
        if raises:
            raise raises
        if status != 200:
            return httpx2.Response(status, json={"message": "nej"})
        text = answer if isinstance(answer, str) else json.dumps(answer)
        return httpx2.Response(200, json={
            "id": "m", "type": "message", "role": "assistant", "model": "x", "stop_reason": stop,
            "stop_sequence": None, "content": [{"type": "text", "text": text}] if text else [],
            "usage": {"input_tokens": 9, "output_tokens": 9}})
    client = anthropic.AnthropicBedrock(
        api_key=conf.api_key, aws_region=conf.region, max_retries=0,
        http_client=httpx2.Client(transport=httpx2.MockTransport(handle)))
    return client, seen


def test_label(conf):
    client, seen = fake(conf)
    got = label.read(JPEG, conf, client)
    assert got == {"producer": "G.D. Vajra", "name": "Barolo Albe", "vintage": 2019, "type": "rött",
                   "country": "Italien", "region": "Piemonte", "grapes": "Nebbiolo",
                   "drink_from": 2024, "drink_to": 2034, "drink_estimated": True}
    main.Wine(**got)
    request, body = seen[0], json.loads(seen[0].content)
    assert request.url.host == "bedrock-runtime.eu-north-1.amazonaws.com"
    assert "eu.anthropic.claude-sonnet-5-5" in str(request.url)
    assert request.headers["authorization"] == "Bearer hemlig-nyckel"
    assert body["output_config"]["effort"] == "low"
    assert body["output_config"]["format"]["type"] == "json_schema"


def test_label_bad_years(conf):
    client, _ = fake(conf, answer=ANSWER | {"vintage": 0, "drink_from": 2040, "type": None})
    got = label.read(JPEG, conf, client)
    assert (got["vintage"], got["drink_from"], got["drink_estimated"], got["type"]) == (None, None, False, "")


@pytest.mark.parametrize("case,text", [
    ({"status": 403}, "nekade åtkomst"), ({"status": 401}, "nekade åtkomst"),
    ({"status": 400}, "finns i eu-north-1"), ({"status": 404}, "finns i eu-north-1"),
    ({"status": 429}, "Vänta"), ({"status": 503}, "tillfälligt"),
    ({"raises": httpx2.ConnectError("x")}, "ingen kontakt"),
    ({"answer": '{"is_wine": tr'}, "tolka"), ({"answer": "", "stop": "refusal"}, "ny bild"),
    ({"answer": ANSWER | {"is_wine": False}}, "inget vin"),
])
def test_label_errors(conf, capsys, case, text):
    client, _ = fake(conf, **case)
    with pytest.raises(label.LabelError, match=text):
        label.read(JPEG, conf, client)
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
