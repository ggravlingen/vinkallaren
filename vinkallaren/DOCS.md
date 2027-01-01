# Vinkällaren

## Kom igång med etikettläsningen
Appen fungerar utan AI, men då fyller du i uppgifterna för hand.

1. Kontrollera i AWS att ditt konto får använda modellen i din region:
   `aws bedrock list-inference-profiles --region eu-north-1`
2. Skapa en API-nyckel för Amazon Bedrock i AWS-konsolen.
3. Klistra in nyckeln i appens inställningar och starta om appen.

Varje foto ger ett anrop till Bedrock, som AWS debiterar. Antalet tokens syns i appens logg.
Sätt gärna en budgetvarning i AWS.

## Modell
`eu.anthropic.claude-sonnet-5-5` är förvald. Prefixet `eu.` gör att anropet behandlas inom EU.
Har ditt konto inte den modellen, byt till en annan i inställningarna:

| Modell | Id |
|---|---|
| Sonnet 5.5 (förvald) | `eu.anthropic.claude-sonnet-5-5` |
| Haiku 5.5 (billigare, kan läsa sämre) | `eu.anthropic.claude-haiku-5-5` |
| Opus 5.5 (dyrare) | `eu.anthropic.claude-opus-5-5` |

Modeller med version 4.6 eller lägre fungerar inte med appen.

## Drickfönster
| Visas | Betyder |
|---|---|
| Vänta | Första året har inte kommit än |
| Drick nu | Vinet är inne i sitt fönster |
| Drick snart | Det här är sista året |
| Passerat | Sista året har varit |

Åren från AI är en uppskattning och märks så tills du ändrar dem eller bockar ur rutan.

## Din data
Allt ligger i appens egen mapp och följer med i Home Assistants säkerhetskopior. Appen stoppas
en kort stund medan kopian tas. Avinstallerar du appen försvinner vinlistan, så ta en kopia först.
Bara etikettfotot skickas till Bedrock.

Under **Druckit** kan du spara listorna som CSV. Händer inget när du trycker i mobilappen,
öppna Home Assistant i en webbläsare.

## Felsökning
- **Bedrock nekade åtkomst:** nyckeln är fel eller har gått ut, eller så saknar kontot tillgång till modellen.
- **Bedrock godtog inte anropet:** modellen finns troligen inte i den valda regionen.
- Loggen visar Bedrocks exakta svar.
