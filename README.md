# vinkallaren

App för Home Assistant OS som håller koll på vinet hemma: vad som finns, när det ska drickas
och vad du tyckte. Nya viner läggs in genom att fota etiketten.

## Installera
1. Öppna Inställningar > Appar > appbutiken i Home Assistant.
2. Välj **Förråd** (Repositories) i menyn uppe till höger och lägg till
   `https://github.com/ggravlingen/vinkallaren`
3. Installera **Vinkällaren**.

Inställningar och felsökning: se [DOCS.md](vinkallaren/DOCS.md).

## Utveckling
Kräver Python 3.13.

```sh
cd vinkallaren
python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest
```

Höj `version` i `vinkallaren/config.yaml` vid varje ändring, annars erbjuder Home
Assistant ingen uppdatering.
