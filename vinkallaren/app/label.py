"""Läser en vinetikett med Claude på AWS Bedrock."""
import base64
from datetime import date
from typing import Literal

import anthropic
from pydantic import BaseModel, Field, ValidationError

PROMPT = """Bilden ska föreställa etiketten på en vinflaska. Fyll i uppgifterna om vinet.

- producer, name, vintage: det som står på etiketten. Upprepa inte producenten eller årgången i name. \
Har vinet inget eget namn, använd ursprungsbeteckningen eller druvan. vintage är null om årgång inte syns.
- type, country, region, grapes: från etiketten, eller sådant som säkert följer av ursprungsbeteckningen. \
Skriv land på svenska. Ange druvor med sina vanliga namn.
- drink_from, drink_to: din uppskattning av första och sista år då vinet är bra att dricka, utifrån vintyp, \
ursprung, kvalitetsnivå och årgång. Saknas årgång, räkna från i år ({year}).
- Lämna ett fält som null (eller tom lista) om du inte vet. Gissa inte.
- is_wine är false om bilden inte visar ett vin."""


class Label(BaseModel):
    is_wine: bool
    producer: str | None
    name: str | None
    vintage: int | None
    type: Literal["rött", "vitt", "rosé", "mousserande", "sött", "starkvin"] | None
    country: str | None
    region: str | None
    grapes: list[str] = Field(description="Druvsorter, den dominerande först")
    drink_from: int | None
    drink_to: int | None


class LabelError(Exception):
    """Meddelandet visas för användaren."""


def make_client(settings):
    return anthropic.AnthropicBedrock(
        api_key=settings.api_key, aws_region=settings.region, timeout=60, max_retries=1)


def read(jpeg: bytes, settings, client=None) -> dict:
    if not settings.api_key:
        raise LabelError("Ingen Bedrock-nyckel är inlagd i appens inställningar.")
    try:
        response = (client or make_client(settings)).messages.parse(
            model=settings.model,
            max_tokens=16000,
            output_config={"effort": "low"},
            output_format=Label,
            messages=[{"role": "user", "content": [
                {"type": "image", "source": {
                    "type": "base64", "media_type": "image/jpeg",
                    "data": base64.standard_b64encode(jpeg).decode()}},
                {"type": "text", "text": PROMPT.format(year=date.today().year)}]}],
        )
    except (ValidationError, ValueError) as err:
        print(f"Etikett: oläsligt svar ({type(err).__name__})", flush=True)
        raise LabelError("Svaret gick inte att tolka. Försök igen.") from err
    except anthropic.APIStatusError as err:
        print(f"Etikett: Bedrock svarade {err.status_code}: {err.message}", flush=True)
        raise LabelError(explain(err, settings)) from err
    except anthropic.APIConnectionError as err:  # även tidsgräns
        print(f"Etikett: ingen kontakt med Bedrock ({type(err).__name__})", flush=True)
        raise LabelError("Fick ingen kontakt med Bedrock. Kontrollera nätverket och regionen.") from err

    u = response.usage
    print(f"Etikett: {u.input_tokens} tokens in, {u.output_tokens} ut ({settings.model})", flush=True)
    label = response.parsed_output
    if response.stop_reason != "end_turn" or label is None:
        print(f"Etikett: inget svar ({response.stop_reason})", flush=True)
        raise LabelError("Etiketten gick inte att läsa. Försök med en ny bild.")
    if not label.is_wine:
        raise LabelError("Hittade inget vin i bilden. Försök med en ny bild.")
    return clean(label)


def explain(err, settings) -> str:
    if isinstance(err, (anthropic.AuthenticationError, anthropic.PermissionDeniedError)):
        return ("Bedrock nekade åtkomst. Kontrollera att nyckeln gäller och att ditt AWS-konto "
                f"har tillgång till {settings.model}.")
    if isinstance(err, (anthropic.BadRequestError, anthropic.NotFoundError)):
        return f"Bedrock godtog inte anropet. Kontrollera att {settings.model} finns i {settings.region}."
    if isinstance(err, anthropic.RateLimitError):
        return "För många anrop till Bedrock just nu. Vänta en stund och försök igen."
    return "Bedrock har ett tillfälligt fel. Försök igen."


def clean(label: Label) -> dict:
    """Formulärets fält, utan orimliga årtal."""
    def year(value):
        return value if value and 1800 <= value <= 2200 else None
    first, last = year(label.drink_from), year(label.drink_to)
    if first and last and first > last:
        first = last = None
    return {
        "producer": (label.producer or "").strip(), "name": (label.name or "").strip(),
        "vintage": year(label.vintage), "type": label.type or "",
        "country": (label.country or "").strip(), "region": (label.region or "").strip(),
        "grapes": ", ".join(g.strip() for g in label.grapes if g.strip()),
        "drink_from": first, "drink_to": last, "drink_estimated": bool(first or last)}
