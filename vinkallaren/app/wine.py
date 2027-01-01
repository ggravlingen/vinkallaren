"""Regler för viner, utan databas eller nätverk."""
import re
import unicodedata

TYPES = ("rött", "vitt", "rosé", "mousserande", "sött", "starkvin")


def status(drink_from, drink_to, year: int) -> str:
    if drink_from is None and drink_to is None:
        return "okänt"
    if drink_from is not None and year < drink_from:
        return "vänta"
    if drink_to is None or year < drink_to:
        return "nu"
    return "snart" if year == drink_to else "passerat"


def key(producer: str, name: str, vintage) -> tuple:
    """Samma nyckel betyder samma vin, oavsett accenter, skiljetecken och versaler."""
    text = unicodedata.normalize("NFKD", f"{producer} {name}".casefold())
    text = "".join(c for c in text if not unicodedata.combining(c))
    return " ".join(re.findall(r"\w+", text)), vintage
