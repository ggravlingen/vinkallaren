# Ändringar

## 1.8.0
- **Textmodell:** en egen modell kan skriva **Passar till** och **Om vinet**, medan etiketterna läses som förut. Jämför modellerna på ett av dina viner längst ned på **Start** och välj den som skriver bäst. Alla förslag körs inom EU
- **Skriv om texterna** på vinerna du redan har, i bakgrunden
- **Rättat:** varje maträtt har sin egen förklaring. Tidigare kunde startsidan visa en förklaring som hörde till en annan rätt

## 1.7.0
- **Ny startsida** med sökning på mat eller vin, det som väntar på dig, viner att dricka snart och en översikt av källaren. Listan har fått en egen flik, **Viner**
- **Vad ska jag äta?** föreslår en maträtt till det vin som är mest bråttom att dricka. Ett nytt förslag varje dag, och fler med **Annat förslag**
- Kön öppnas från startsidan. Siffran på **Start** visar hur många bilder som ligger i den

## 1.6.3
- **Drack ute** har samma skydd som kön. Bilden och texten sparas i telefonen medan du skriver, och finns kvar om nätet försvinner eller sidan laddas om
- **Spara** fungerar utan nät. Anteckningen ligger under **Vill köpa** och skickas av sig själv när nätet är tillbaka, utan dubbletter
- **Avbryt** frågar innan en påbörjad anteckning kastas

## 1.6.2
- **Rättat: bilder i kön kunde försvinna när nätet försvann.** Bilderna sparas nu i telefonen innan de skickas, och tas bort därifrån först när Home Assistant har bekräftat dem. De finns kvar om sidan laddas om eller appen stängs
- Osända bilder skickas av sig själva när nätet är tillbaka och appen är öppen, utan dubbletter
- **Antal i kön:** ställ in hur många flaskor du har med − och + på varje rad, även innan bilden är skickad. Antalet följer med när du granskar vinet
- Säkerhetskopiera före uppdateringen om du vill kunna gå tillbaka. Databasen fungerar inte med äldre versioner efteråt

## 1.6.1
- **Inköpsdatum** skrivs som åååå-mm-dd, och bindestrecken sätts in av sig själva. Klistrar du in en länk eller text med ett datum, till exempel från CellarTracker, plockas datumet ut

## 1.6.0
- Nya fält: **Inköpsdatum** och **Marknadsvärde** per flaska, med en länk som söker upp vinet på Wine-Searcher
- **Statistik** visar inköpsvärde, marknadsvärde och skillnaden sedan köpet för hela källaren
- Säkerhetskopiera före uppdateringen om du vill kunna gå tillbaka. Databasen fungerar inte med äldre versioner efteråt

## 1.5.1
- **Lägg till** fyller på kön direkt när du står i **Kö**, med kameran eller flera bilder på en gång
- Tryck på en bild för att öppna den i helskärm, nyp eller dubbeltryck för att zooma. Det fungerar i kön, på vinets sida, i formuläret och i **Drack ute**

## 1.5.0
- **Drack ute:** spara en snabb bild med vad du drack vinet till, betyg och plats. Den hamnar under **Vill köpa** i **Druckit**, och blir historik på vinet när du har köpt det och lagt in det på riktigt
- Säkerhetskopiera före uppdateringen om du vill kunna gå tillbaka. Databasen fungerar inte med äldre versioner efteråt

## 1.4.0
- **Köp igen:** överst i **Druckit** visas viner som du har gett minst 4 i snitt men inte har hemma, med länk till Systembolaget när artikelnumret finns
- **Statistik:** vad vinerna hemma har kostat, hur de fördelar sig, vad du har druckit och vilka typer, länder och druvor du brukar tycka om

## 1.3.1
- AI-funktionerna tar mindre plats. Guiden är en hopfälld rad, **Om vinet**, på vinets sida
- **Ny AI-analys** är nu en liten stjärnikon bredvid **Passa in bilden** när du ändrar ett vin

## 1.3.0
- **Lär dig mer om vinet:** en guide på vinets sida berättar om vintypen och vad du ska titta, dofta och smaka efter, hur du serverar vinet och ett litet experiment att prova
- Säkerhetskopiera före uppdateringen om du vill kunna gå tillbaka. Databasen fungerar inte med äldre versioner efteråt

## 1.2.2
- Namn som står i versaler på etiketten får vanlig stor och liten bokstav: Casteloro Prosecco i stället för CASTELORO PROSECCO
- Den rosa ramen runt hela rutan är borta

## 1.2.1
- Fotomallen: det går att zooma ut längre, även när en del av flaskan saknas i fotot. Tomrummet fylls med bakgrundens färger
- Antalet flaskor i listan är mindre och står på samma rad som vinets namn

## 1.2.0
- **Kö för foton:** fota med telefonens vanliga kamera när du saknar täckning och välj alla bilder på en gång senare. AI läser etiketterna medan du gör annat, och du granskar och sparar när det passar
- **Fotomall:** passa in flaskan i en kontur så att alla bilder får samma storlek, läge och format. Går även på viner du redan har
- Vinlistan är uppdelad efter typ
- Säkerhetskopiera före uppdateringen om du vill kunna gå tillbaka. Databasen fungerar inte med äldre versioner efteråt

## 1.1.1
- Sök på en maträtt för att hitta viner som passar till. Träfflistan visar vad vinet passar till
- Artikelnumret länkar till Systembolagets sida för viner som är köpta där
- Nova 2 Lite får tänka efter före svaret, och instruktionen om svenska, druvor och drickfönster är tydligare. En analys tar lite längre tid
- När Bedrock säger nej visas AWS egen förklaring i appen
- Modeller som svarar långsamt får upp till två minuter på sig

## 1.1.0
- Pris per flaska, valuta, köpställe och butikens artikelnummer går att spara för varje vin
- AI föreslår mat som passar till vinet och förklarar varför
- **Ny AI-analys** läser etiketten igen för ett sparat vin. Du ser vad som ändras och kan behålla det du hade

## 1.0.1
- Rättat: sidan kunde vara helt tom i Home Assistants app på iPhone och iPad

## 1.0.0
- Första versionen: vinlista, drickfönster, etikettläsning med AI och anteckningar om druckna viner
