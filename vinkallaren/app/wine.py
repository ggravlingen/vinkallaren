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


SMALL = set("di de des du del dell della delle dei degli da das do dos et och und von van der "
            "den vom zu and of y e".split())
SHORT = {"ST", "STE", "DR", "MR", "MT"}  # skrivs St, Dr och så vidare trots att de saknar vokal
KEEP = set("AOC AOP DOC DOCG DOP IGP IGT VDP DO LBV GSM NV BIO CVNE USA UK".split())
ROMAN = re.compile(r"X{0,3}(IX|IV|V?I{0,3})")


def casing(text: str) -> str:
    """Etiketter är ofta skrivna i versaler. Ger vanlig stor och liten bokstav.

    Bara ord som är helt i versaler ändras. Har texten även små bokstäver lämnas korta ord,
    eftersom de då oftast är förkortningar.
    """
    text = unicodedata.normalize("NFC", text)
    shouting = text == text.upper()

    def fix(match):
        word, start, end = match[0], match.start(), match.end()
        before, after = text[start - 1:start], text[end:end + 1]
        if not word.isupper() or not (shouting or len(word) >= 4):
            return word
        if len(word) == 1:  # d'Yquem och Jacob's, men G.D. Vajra
            return word.lower() if start and (after in "'’" and after or before in "'’") else word
        if start and word.lower() in SMALL:
            return word.lower()
        plain = unicodedata.normalize("NFKD", word)
        if word not in SHORT and (word in KEEP or ROMAN.fullmatch(word) or not re.search("[AEIOUYÆØŒ]", plain)):
            return word
        return word[0] + word[1:].lower()

    return re.sub(r"[^\W\d_]+", fix, text)
