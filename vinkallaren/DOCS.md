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

### Textmodell
En annan modell kan skriva **Passar till** och **Om vinet**. Tryck på **Textmodell** längst ned på **Start**, jämför på ett
av dina viner och välj den som skriver bäst. Appen behöver inte startas om. Bara producent, namn, årgång, typ, land, region
och druvor skickas. Förslagen körs inom EU, och modeller med id som börjar på `global.` eller `us.` går inte att välja.
Svarar textmodellen inte när en etikett läses används texten från modellen som läser etiketten.

**Skriv om texterna** gör om texterna på vinerna du har hemma. Det du själv har ändrat i de fälten skrivs över.

### Om etiketterna läses fel
Läser modellen fel ofta, prova en annan. Kontrollera alltid årgång och drickfönster innan du sparar.

## Drickfönster
| Visas | Betyder |
|---|---|
| Vänta | Första året har inte kommit än |
| Drick nu | Vinet är inne i sitt fönster |
| Drick snart | Det här är sista året |
| Passerat | Sista året har varit |

Åren från AI är en uppskattning och märks så tills du ändrar dem eller bockar ur rutan.

## Kö för foton
Fota med telefonens vanliga kamera, en bild per vin. Det fungerar utan internet.

1. Tryck på **Lägg till** och sedan **Flera bilder till kön** när du är uppkopplad, och välj bilderna.
2. Bilderna sparas i telefonen och skickas till Home Assistant. Därefter läser appen etiketterna på egen hand.
3. Har du flera flaskor av samma vin ställer du in antalet med **−** och **+** på raden. Det går även utan nät.
4. Öppna kön på **Start**, tryck på en bild, kontrollera uppgifterna och spara.

Står du redan i **Kö** lägger **Lägg till** nya bilder direkt i kön. Tryck på en bild för att öppna den i
helskärm, och nyp eller dubbeltryck för att zooma.

Försvinner nätet ligger bilderna kvar i telefonen, även om appen stängs, och skickas när du öppnar den med nät
igen. De ligger kvar under den adress du använde: har appen en adress hemma och en annan ute syns de först när
den är tillbaka på samma adress. Är täckningen dålig är telefonens vanliga kamera säkrast, för då finns bilderna
även i Bilder.

Inget blir ett vin förrän du har sparat det. Bilden försvinner ur kön när vinet är sparat.

## Fotomall
Efter varje foto passar du in flaskan i en kontur. Dra för att flytta, nyp eller använd reglaget för att
zooma och räta upp vid behov. Räcker fotot inte till fylls resten med bakgrundens färger. Resultatet är alltid 600 × 1200 punkter.

För att bilderna ska bli lika: ta med hela flaskan, vrid etiketten rakt mot kameran, håll telefonen i höjd
med flaskans mitt och fota på samma plats varje gång.

Originalet sparas också. AI läser det, och du kan göra om inpassningen med **Ändra** och **Passa in bilden**.

## Mat
AI:n föreslår maträtter och förklarar varför de passar när den läser etiketten. Det är förslag som
du kan ändra. Viner som lades in före version 1.1.0 får förslag om etiketten läses av igen, se nedan.

Skriv en maträtt i sökfältet så visas viner som har den under **Passar till**.

## Start
Sök på det du ska äta, ett vin eller en druva. Under sökfältet ligger det som väntar på dig: bilder i kön och
anteckningar som inte är klara eller skickade.

**Vad ska jag äta?** föreslår en rätt till ett vin som har passerat sitt drickfönster eller bör drickas i år. Finns
inget sådant gäller förslaget ett vin som är bra att dricka nu. Rätterna kommer från **Passar till** på vinet, så viner
utan det är inte med. Förslaget är detsamma hela dagen. Tryck på **Annat förslag** för fler.

## Drack ute
Tryck på **Drack ute** i **Druckit** eller i **Lägg till**, ta en bild och skriv vad du drack vinet till. Betyg och
plats är frivilligt. Appen läser etiketten på egen hand och anteckningen hamnar under **Vill köpa**.

Det fungerar även utan nät. Bilden och texten sparas i telefonen medan du skriver, och skickas när appen är öppen och
har nät igen. Blev du avbruten ligger anteckningen kvar under **Vill köpa** som **Inte klar**. För osända
anteckningar gäller samma sak om olika adresser som för kön.

När du har köpt vinet öppnar du anteckningen och trycker på **Lägg in på riktigt**. Anteckningen flyttar då till
vinets sida. Antalet flaskor påverkas inte av det du dricker ute.

## Köp igen
Överst i **Druckit** visas viner som har minst 4 i snittbetyg och är slut hemma. Har du en annan årgång av vinet
hemma visas det inte. **Köp** går till Systembolaget om vinet är köpt där och har ett artikelnummer.

## Statistik
Tryck på **Statistik** vid **Källaren** på **Start**. Inköpsvärde och marknadsvärde räknas på flaskorna du har hemma,
och olika valutor räknas var för sig. **Sedan köpet** jämför bara viner som har båda beloppen i samma valuta. Vad du brukar tycka om visas när minst två viner av samma typ, land eller
druva har betyg. Varje vin räknas en gång, även om du har druckit flera flaskor av det.

## Om vinet
Öppna ett vin och tryck på **Om vinet**. AI:n skriver en guide utifrån det du har sparat: producent,
namn, årgång, typ, ursprung och druvor. Guiden sparas och fälls ut med samma rad. Ändrar du någon av de uppgifterna tas den bort, så att
du kan skriva en ny. Den beskriver vad som är typiskt för vinet, inte just din flaska.

## Läsa av etiketten igen
Öppna ett vin, tryck på **Ändra** och sedan på stjärnikonen bredvid **Passa in bilden**. Formuläret fylls i på nytt från bilden,
och fält som skiljer sig från dina listas så att du kan behålla det du hade. Inget sparas förrän du
trycker på **Spara**. Saknar vinet bild lägger du till en först.

## Marknadsvärde
Fyll i vad en flaska är värd i dag när du lägger till eller ändrar ett vin. Värdet hämtas inte automatiskt.
**Sök pris på Wine-Searcher** öppnar en sökning på vinet. Appen sparar vilken dag du skrev in värdet.

## Pris och köpställe
Uppgifterna gäller det senaste köpet av vinet. Köper du samma vin igen till ett annat pris ersätts
det gamla. Inköpsdatum skrivs som åååå-mm-dd. Du kan också klistra in en text eller länk med ett datum i,
till exempel från CellarTracker. Butikens artikelnummer, till exempel Systembolagets, går att söka på.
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
