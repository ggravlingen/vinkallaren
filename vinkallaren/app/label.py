"""Läser en vinetikett med en bildmodell på AWS Bedrock.

Converse-API:et är likadant för alla leverantörers modeller. Modellerna har däremot olika stöd
för strukturerade svar, så JSON begärs i texten och varje fält kontrolleras här.
"""
import base64
import json
import re
from datetime import date
from urllib.parse import quote

import httpx

from .wine import TYPES

PROMPT = """Bilden ska föreställa etiketten på en vinflaska. Svara med enbart ett JSON-objekt, \
utan förklaring, med exakt dessa fält:

{{"is_wine": true, "producer": "", "name": "", "vintage": 2020, "type": "", "country": "", \
"region": "", "grapes": [""], "drink_from": 2024, "drink_to": 2030}}

- is_wine: false om bilden inte visar ett vin.
- producer, name, vintage: det som står på etiketten. Upprepa inte producenten eller årgången i name. \
Har vinet inget eget namn, använd ursprungsbeteckningen eller druvan. vintage är null om årgång inte syns.
- type: ett av {types}.
- country, region, grapes: från etiketten, eller sådant som säkert följer av ursprungsbeteckningen. \
Skriv land på svenska. Ange druvor med sina vanliga namn, den dominerande först.
- drink_from, drink_to: din uppskattning av första och sista år då vinet är bra att dricka, utifrån vintyp, \
ursprung, kvalitetsnivå och årgång. Saknas årgång, räkna från i år ({year}).
- Använd null i ett fält om du inte vet. Gissa inte. Siffrorna ovan är bara exempel."""


class LabelError(Exception):
    """Meddelandet visas för användaren."""


def read(jpeg: bytes, settings, transport=None) -> dict:
    if not settings.api_key:
        raise LabelError("Ingen Bedrock-nyckel är inlagd i appens inställningar.")
    prompt = PROMPT.format(year=date.today().year, types=", ".join(TYPES))
    try:
        with httpx.Client(transport=transport, timeout=60) as client:
            response = client.post(
                f"https://bedrock-runtime.{settings.region}.amazonaws.com"
                f"/model/{quote(settings.model, safe='')}/converse",
                headers={"Authorization": f"Bearer {settings.api_key}"},
                json={
                    "messages": [{"role": "user", "content": [
                        {"image": {"format": "jpeg",
                                   "source": {"bytes": base64.b64encode(jpeg).decode()}}},
                        {"text": prompt}]}],
                    "inferenceConfig": {"maxTokens": 4000}})
    except (httpx.HTTPError, httpx.InvalidURL, UnicodeError) as err:
        print(f"Etikett: ingen kontakt med Bedrock ({type(err).__name__})", flush=True)
        raise LabelError("Fick ingen kontakt med Bedrock. Kontrollera nätverket och regionen.") from err
    if response.status_code != 200:
        print(f"Etikett: Bedrock svarade {response.status_code}: {response.text[:500]}", flush=True)
        raise LabelError(explain(response.status_code, settings))

    try:
        body = response.json()
        # Modeller som resonerar skickar även block utan text
        text = "".join(b.get("text", "") for b in body["output"]["message"]["content"])
        usage, stop = body.get("usage", {}), body.get("stopReason")
    except (ValueError, KeyError, TypeError, AttributeError) as err:
        raise LabelError("Svaret gick inte att tolka. Försök igen.") from err
    print(f"Etikett: {usage.get('inputTokens')} tokens in, {usage.get('outputTokens')} ut "
          f"({settings.model}, {stop})", flush=True)
    if stop in ("content_filtered", "guardrail_intervened"):
        raise LabelError("Modellen ville inte läsa bilden. Försök med en ny bild.")
    return clean(parse(text))


def parse(text: str) -> dict:
    """JSON-objektet i svaret, även om modellen har skrivit något runt det."""
    try:
        found = json.loads(text[text.index("{"):text.rindex("}") + 1])
    except ValueError as err:
        print("Etikett: svaret innehöll ingen giltig JSON", flush=True)
        raise LabelError("Svaret gick inte att tolka. Försök igen.") from err
    return found


def explain(status: int, settings) -> str:
    if status in (401, 403):
        return ("Bedrock nekade åtkomst. Kontrollera att nyckeln gäller och att ditt AWS-konto "
                f"har tillgång till {settings.model}.")
    if status in (400, 404):
        return (f"Bedrock godtog inte anropet. Kontrollera att {settings.model} finns i "
                f"{settings.region} och kan läsa bilder.")
    if status == 429:
        return "För många anrop till Bedrock just nu. Vänta en stund och försök igen."
    return "Bedrock har ett tillfälligt fel. Försök igen."


def clean(found: dict) -> dict:
    """Formulärets fält. Ett fält som modellen fyllt i fel blir tomt, resten behålls."""
    def text(value, limit):
        value = " ".join(value.split()) if isinstance(value, str) else ""
        return "" if value.casefold() in ("null", "none", "okänt", "okänd", "unknown") else value[:limit]

    def year(value):
        found = re.fullmatch(r"\s*(\d{4})\s*", str(value))
        return int(found[1]) if found and 1800 <= int(found[1]) <= 2200 else None

    if found.get("is_wine") is False:
        raise LabelError("Hittade inget vin i bilden. Försök med en ny bild.")
    grapes = found.get("grapes")
    grapes = grapes if isinstance(grapes, list) else [grapes]
    kind = text(found.get("type"), 20).casefold()
    first, last = year(found.get("drink_from")), year(found.get("drink_to"))
    if first and last and first > last:
        first = last = None
    out = {
        "producer": text(found.get("producer"), 200), "name": text(found.get("name"), 200),
        "vintage": year(found.get("vintage")), "type": kind if kind in TYPES else "",
        "country": text(found.get("country"), 100), "region": text(found.get("region"), 200),
        "grapes": ", ".join(filter(None, (text(g, 60) for g in grapes)))[:300],
        "drink_from": first, "drink_to": last, "drink_estimated": bool(first or last)}
    if not out["producer"] and not out["name"]:
        raise LabelError("Etiketten gick inte att läsa. Försök med en ny bild.")
    return out
