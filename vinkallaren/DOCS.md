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
Appen använder Bedrocks Converse-API, så alla modeller där som kan läsa bilder går att prova.
Byt modell i inställningarna och starta om appen.

| Modell | Id | Region |
|---|---|---|
| Amazon Nova 2 Lite (förvald) | `eu.amazon.nova-2-lite-v1:0` | eu-north-1 |
| Amazon Nova Lite | `eu.amazon.nova-lite-v1:0` | eu-north-1 |
| Mistral Pixtral Large | `eu.mistral.pixtral-large-2502-v1:0` | eu-north-1 |
| Qwen3 VL 235B | `qwen.qwen3-vl-235b-a22b` | eu-west-1 |

Läser modellen fel ofta, prova en annan. Kontrollera alltid årgång och drickfönster innan du sparar.

## Drickfönster
| Visas | Betyder |
|---|---|
| Vänta | Första året har inte kommit än |
| Drick nu | Vinet är inne i sitt fönster |
| Drick snart | Det här är sista året |
| Passerat | Sista året har varit |

Åren från AI är en uppskattning och märks så tills du ändrar dem eller bockar ur rutan.

## Mat
AI:n föreslår maträtter och förklarar varför de passar när den läser etiketten. Det är förslag som
du kan ändra. Viner som lades in före version 1.1.0 får förslag med **Ny AI-analys**.

Skriv en maträtt i sökfältet så visas viner som har den under **Passar till**.

## Ny AI-analys
Öppna ett vin som har en bild och tryck på **Ny AI-analys**. Formuläret fylls i på nytt från bilden,
och fält som skiljer sig från dina listas så att du kan behålla det du hade. Inget sparas förrän du
trycker på **Spara**. Saknar vinet bild lägger du till en under **Ändra** först.

## Pris och köpställe
Uppgifterna gäller det senaste köpet av vinet. Köper du samma vin igen till ett annat pris ersätts
det gamla. Butikens artikelnummer, till exempel Systembolagets, går att söka på.
Är vinet köpt på Systembolaget blir numret en länk till vinets sida där.

## Din data
Allt ligger i appens egen mapp och följer med i Home Assistants säkerhetskopior. Appen stoppas
en kort stund medan kopian tas. Avinstallerar du appen försvinner vinlistan, så ta en kopia först.
Bara etikettfotot skickas till Bedrock.

Under **Druckit** kan du spara listorna som CSV. Händer inget när du trycker i mobilappen,
öppna Home Assistant i en webbläsare.

## Felsökning
- **Bedrock nekade åtkomst:** nyckeln är fel eller har gått ut, eller så saknar kontot tillgång till modellen.
- **Bedrock godtog inte anropet:** modellen finns troligen inte i den valda regionen.
- Efter **AWS svarade** står Bedrocks egen förklaring. Hela svaret finns i loggen.
