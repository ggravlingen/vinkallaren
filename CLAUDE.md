# Vinkällaren

- Varje ändring görs på en egen branch och i en pull request. Pusha aldrig direkt till `main`.
  CI ska vara grön innan en PR lämnas över.
- Höj `version` i `vinkallaren/config.yaml` och skriv i `vinkallaren/CHANGELOG.md` när appen ändras,
  annars erbjuder Home Assistant ingen uppdatering.
- Sidan visas i en ram i Home Assistants iOS-app. Använd inte `position: sticky` eller `dvh` på
  själva sidan, och behåll `repaint()` i `app.js`: annars kan sidan bli tom på iPhone.
