# Wat er veranderd is

## 9.75.1

**Shipment inlezen: "Vraag kopiëren" zoekt via de track & trace van de
rederij.** De vraag voor een AI-assistent begint nu met het B/L-nummer en de
containers. Ze vraagt eerst op de site van de rederij (bijvoorbeeld
one-line.com bij ONE) te kijken met welk schip de container in Rotterdam
aankomt, op welke terminal hij wordt gelost en wanneer. Daarna vraagt ze de
scheepsgegevens (IMO, MMSI, call sign, vlag, voyage) van dát inkomende schip.

- Bij overslag is dat vaak een ander schip dan op de B/L. Het antwoord wordt
  dan niet meer geweigerd: het inkomende schip en zijn voyage worden
  overgenomen, met een melding om het te controleren.
- Noemt het antwoord geen voyage, dan meldt het venster dat de voyage van het
  B/L-schip er nog staat.

## 9.75.0

**FitOn-codes in Instellingen.** Nieuwe pagina **FitOn-codes**: wat
**Shipment inlezen** heeft geleerd over welke FitOn-relatie, terminal of
los-adres bij een naam op een document hoort.

- Per regel de soort, de naam op het document en de FitOn-code. Zoeken, en
  filteren op relaties, terminals of los-adressen.
- Klik in een naam of code om hem aan te passen, of verwijder een regel.
- **Zelf toevoegen**: kies de soort, typ de naam zoals hij op de booking
  confirmation of B/L staat en de code zoals je hem in FitOn kiest.
  Hoofdletters, accenten en leestekens in de naam maken niet uit.
- **Exporteren / Importeren** om de codes met een collega te delen.
  Importeren voegt toe; bij dezelfde naam wint het bestand.
- Wat je hier wijzigt of verwijdert, telt bij Shipment inlezen meteen, zonder
  de pagina te herladen.
## 9.74.6

**CMR heet naar de zending waar hij op komt.** De CMR in E-documents kreeg
het dossiernummer uit het wachturenbericht in de naam; dat kan een ander
dossier zijn dan dat van de container. Nu: *CMR-1002002832[ONEU9481285].gif*,
het dossier waar de container op staat.

## 9.74.5

**De container is leidend; een afwijkend dossiernummer staat in het
verslag.** 9.74.4 zocht een wachturenbericht op het dossiernummer; dat is
teruggedraaid. Er wordt weer op de container gezocht en op die zending
geboekt. Noemt het document een ander dossier (*UW REFERENTIE 1002002835*
terwijl de container op 1002002832 staat), of staat de container niet op de
zending die gevonden is, dan komt dat vooraan in de reden: *Let op: container
ONEU9481285 staat op dossier 1002002832, het document noemt dossier
1002002835.* Dat geldt voor elk document dat een dossiernummer noemt, niet
alleen wachturen.

## 9.74.4

**Wachturen gaan naar het dossier dat het bericht noemt.** Zoeken op de
container vond alleen de zending waar de container aan hangt (1002002832),
niet het dossier uit *UW REFERENTIE* (1002002835). Een wachturenbericht wordt
nu eerst op dat shipment id gezocht; alleen als dat niet bestaat op de
container. Staat de container niet op dat dossier, dan boekt de extensie
niets en zegt het verslag dat iemand moet kiezen.

## 9.74.3

**Wachturen: geen "Onvolledig" meer na het boeken.** De controle achteraf
zocht het factuurnummer (*VERWACHT 871071*) in de geboekte regel, en dat staat
er bewust niet in. Nu zoekt hij de referentie (871071), die wel in de
omschrijving staat.

**De juiste zending als één container op twee zendingen staat.** Noemt het
document een shipment id (*UW REFERENTIE 1002002835*), dan opent de extensie
in de zoekresultaten de rij met dat id, niet de eerste rij met de container.

## 9.74.2

**Wachturenbericht: ook als de PDF de cellen door elkaar aanlevert.** In de
extensie kwam *WACHTKOSTEN* op een eigen regel en werden de vrije uren (1,00
en 2,00) als bedragen gelezen. Nu: het totaal dat het bericht noemt
(TOTALE/EXTRA KOSTEN), en de twee bedragen erop die samen dat totaal maken
(uren × tarief van 30 - 200). Referentie en container worden ook gevonden als
ze los van hun label staan. Een stop zonder leesbare vrije uren krijgt zijn
tijden in de omschrijving.

**Factuurnummer *VERWACHT 871071*.** Het veld is niet meer leeg. De
omschrijving van de regel blijft *VERWACHTE KOSTEN - WACHTKOSTEN …*, wat de
instelling voor de omschrijving of "één regel" ook zegt; dat nummer komt dus
nooit op de zending en kan de echte factuur niet in de weg zitten.

## 9.74.1

**Wachturenbericht ruimer herkend.** De regel *WACHTKOSTEN 9,75 x € 70,00 =
€ 682,50* wordt gelezen ook als het euroteken als ander teken of helemaal niet
uit de PDF komt, of als de bedragen op twee regels staan. Een factuur van
Hurkens (met FACTUUR NR.) wordt nooit als wachturenbericht gezien. Gemini
leest een wachturenbericht niet mee: die maakte er een factuur van met 871071
als factuurnummer.

## 9.74.0

**Outlook-mails inlezen (.msg).** Sleep een mail uit Outlook in het
importvenster: de bijlagen worden eruit gehaald (in de browser, er gaat niets
weg). PDF's worden gelezen zoals altijd; foto's en scans gaan mee.

**Wachturen vooraf gemeld (Hurkens "EXTRA KOSTEN").** Het bericht wordt
herkend (dossier, container, referentie, de stops met tijden en vrije uren,
"WACHTKOSTEN 9,75 x € 70,00") en geboekt als één regel *VERWACHTE KOSTEN -
WACHTKOSTEN 871071: Kloosterboer 7-12 8,75u, Nordfrost 8-12 1u* op Waiting
Hours, uren × tarief. Kloppen de stops niet met de uren van het bericht, dan
staat dat in het venster. Komt de factuur van Hurkens, dan gaat deze regel er
vanzelf af (zoals alle verwachte kosten van die crediteur). Hetzelfde bericht
twee keer ingelezen wordt niet twee keer geboekt.

**CMR en bericht in E-documents.** Op de zending opent de extensie
E-documents en zet daar het wachturenbericht en de CMR uit dezelfde mail in
(type CMR, met omschrijving). Wat er al hangt - een CMR van die container,
een bestand met dezelfde naam, een wachturenbericht met dezelfde referentie
- wordt niet nog eens toegevoegd. In het verslag staat wat er is toegevoegd
en wat er al stond.

## 9.73.3

**Verwachte kosten verwijderen: het juiste vinkje.** 9.73.0 vinkte de kolom
*Prepay* aan (f10) in plaats van *Delete* (f33), dus er werd niets
verwijderd en elke zending wachtte twee keer 15 seconden. De Delete-kolom
wordt nu aan de kop van de lijst herkend (het "alles aanvinken"-vakje onder
*Delete*), nooit meer een vaste naam. Is er geen Delete-kolom, dan blijven de
verwachte regels staan.

**Stop werkt weer tijdens een specificatie.** *Stop & herlaad* wiste alleen de
boekingsrij, niet de lijst van de specificatie; na het herladen ging hij dus
gewoon verder. Nu stopt alles, en wat al gedaan was staat in het verslag.

## 9.73.2

**Kortere redenen in het verslag.** "Overgeslagen" staat al in de kolom
Resultaat, dus de reden begint daar niet meer mee, en een regel wordt kort
genoemd (grootboek en bedrag) in plaats van crediteur, grootboek en de
halve omschrijving. Bijvoorbeeld:

- *Factuur NL261215580D staat al op de zending: Demurrage €710,00*
- *Mogelijk dubbel: factuur €710,00, op de zending al €713,00 van
  MEDITERRANEAN SHIPPING COMPANY in 4 regels: Terminal Handling Charges
  €345,00 · Terminal Security Destination €25,00 · Storage Charges €285,00 ·
  Admin Fee Destination €58,00*
- *Mogelijk dubbel: er staat al een regel van precies €710,00: Demurrage
  €710,00*

## 9.73.1

**Minder vaak onterecht "mogelijk al geboekt".** Een MSC-demurragefactuur
werd overgeslagen omdat vier andere MSC-regels van die container (THC,
security, storage, admin) samen €713 waren, en dat "leek" op €710. Nu:

- Een kostenregel met **een ander factuurnummer van dezelfde soort**
  (NL261208445I bij factuur NL261216003D) hoort bij een andere factuur en
  telt niet meer mee bij de controle op dubbel boeken. Alleen voor
  factuurnummers met letters vooraan; een kaal nummer kan ook een ritnummer
  zijn.
- Een reeks regels van de crediteur moet nu **op de cent** het factuurtotaal
  zijn, niet meer "binnen 1%". Uit een lange lijst vond hij anders bijna
  altijd wel een paar regels die ongeveer klopten.

## 9.73.0

**Verwachte kosten gaan eraf als de echte factuur erop gaat.** Boekt de
extensie een factuur, en staan er op de zending nog regels *VERWACHTE KOSTEN*
van dezelfde crediteur, dan worden die eerst verwijderd: in de Costs-lijst
aanvinken, **Delete**, bevestigen. Daarna worden de echte regels geboekt.
Alleen regels met VERWACHTE KOSTEN van die ene crediteur; andere regels
blijven staan. Lukt het verwijderen na twee pogingen niet, dan boekt hij toch
en zegt het verslag dat de regels nog met de hand weg moeten. In het verslag
staat hoeveel verwachte regels er zijn verwijderd.

## 9.72.1

**Verwachte kosten niet meer dubbel.** De knop Verwachte kosten kijkt eerst
naar de kostenregels die al op de zending staan, en laat weg:

- alle regels van een crediteur die **al gefactureerd** heeft (zijn echte
  kosten staan er al);
- regels die er **al als VERWACHTE KOSTEN** op staan (zelfde omschrijving,
  zelfde bedrag).

In het controlescherm staat hoeveel regels zijn weggelaten en waarom. Staat
alles er al, dan wordt er niets geboekt. Kent de extensie de kosten van de
zending nog niet (zending niet geopend), dan vraagt hij het zoals vroeger.

## 9.72.0

**Rederijkosten op één regel.** Onder *Rederijkosten uit de inkoop* staat een
vinkje **Alles samen op één regel: THC / Terminal Handling Charges**. Aan:
alle aangevinkte rederijregels (THC, documentation fee, security, equipment,
…) gaan samen als één regel *THC / Terminal Handling Charges* op grootboek
4959, voor het totaal ernaast. Uit: zoals altijd, elke regel op zijn eigen
grootboek. De keuze wordt onthouden. Regels van een vervoerder die je net
net doorbelast (*? niet in de offerte*) blijven een eigen regel.

## 9.71.1

**Omzet uit de kosten: verwachte kosten werden verkeerd gekoppeld.** De
verwachte kosten van Lemm staan allemaal op *Trucking Costs*, en daardoor
zag de extensie elke Lemm-regel als de rit zelf. *RWG TOESLAG HARDERWIJK* en
*(MAASVLAKTETOESLAG)* werden zo de bestemming, en de €86 voor *Surcharge
Maasvlakte Terminals* bleef op 0. Nu:

- Een regel met *toeslag*, *surcharge*, *piek* of *handling* is een toeslag,
  wat het grootboek ook is. *MAASVLAKTETOESLAG* (aan elkaar) wordt de
  Maasvlakte-toeslag van de offerte.
- *BASISPRIJS + KEURSTOP + VOORMELDKOSTEN* is de rit (en geeft de
  bestemming), niet meer "zit in het transporttarief".
- Een **fictieve** diesel uit de verwachte kosten is onze inkoopschatting:
  die zet het dieselpercentage van de klant niet meer. De klant houdt het
  maandpercentage van de template. Een echte factuurregel
  (*Dieseltoeslag (43%)*) zet het nog wel.
- Een dieselregel die tol is (*DIESELTOESLAG (TOL NL)*) gaat naar tol.
- Lineage *Kosten keurplek* is *Use of inspection point*, hoort bij de
  GGB / CHED (telt niet dubbel met een certificaatregel).
- Lineage *Print/Handle documents* wordt herkend als de vaste regel voor
  het afhandelen van douanedocumenten.

## 9.71.0

**Shipment exporteren.** Op de [TE]-pagina van een bestaande shipment (P890)
staat naast **Back / Message** de knop **Shipment exporteren**. Eén klik zet
alles van de pagina als JSON op het klembord, om in een ander portaal te
plakken:

- **booking**: schip, reis, POL/POD, ETA/ETD, carrier, master B/L, …
- **shipment**: klant, consignee, notify, referenties, house B/L, documenten
- **containers**: container, type, temperatuur, seals, data, losadres, depot,
  en de lading (colli, gewicht, omschrijving, land van herkomst)
- **reports**: Costs, Revenues, History en de andere tabellen op de pagina
- **fields**: elk veld van de pagina zoals het er staat

Datums staan erin als 2026-12-16, getallen als getallen, een leeg veld als
null. Wat elke sleutel betekent en uit welk FitOn-veld hij komt staat in
`docs/shipment-export.md`; het formele schema in
`docs/shipment-export.schema.json`. Lukt kopiëren niet, dan staat de JSON in
het venster om zelf te kopiëren, of download hem als `.json`.

## 9.70.1

**Verwachte kosten vonden tarieven met meerdere waarden niet.** Stond bij een
tarief *Terminal: ECT DELTA, ECT DELTA TERMINAL GATE*, dan zocht de extensie
naar die hele zin als één terminal, en die bestaat niet. Daardoor viel het
tarief weg, en met het transporttarief ook de diesel. Nu:

- Een komma (of puntkomma) scheidt alternatieven: één ervan is genoeg.
  *ECT DELTA, EUROMAX* past op *ECT DELTA TERMINAL GATE* en op *EUROMAX*.
  Geldt voor alle voorwaarden: terminal, checkpoint, losadres, rederij,
  containertype en klant.
- Nog steeds hele woorden: *ECT* past op *ECT DELTA*, niet op *SECTION*.
- **Losadres** kijkt nu naar de code (CONSNIJ) én de plaats (Unload City),
  dus *NIJKERK* past ook zodra de plaats op de containerpagina staat.

## 9.70.0

**Een verkeerd geleerde code vergeten.** In het controlescherm staat bij
client, consignee, notify, carrier en unload nu *geleerd voor … ·
**vergeten***. Klik je op **vergeten**, dan:

- gebruikt de extensie die code niet meer voor die naam,
- staat in elk veld dat de code van die naam kreeg weer de naam van de B/L.

Bij de volgende **Aanmaken** zoekt de extensie in FitOn op de naam, of op de
code (KUHNDOR).

**Waarom KUEHNE + HEITZ op KUEHROT kwam.** Zocht de extensie op *KUEHNE* en
gaf FitOn één rij (KUEHROT, een andere Kuehne), dan werd die genomen, ook
al klopte alleen het eerste woord. Daarna werd hij ook nog geleerd. Nu:

- Bij een naam van meer woorden is alleen het eerste woord nooit genoeg.
  Een code met dezelfde beginletters alleen (KUEH…) ook niet.
- Alleen een duidelijke treffer wordt onthouden: de code (KUHNDOR) of de
  volledige naam.

## 9.69.0

**Backup voor grote documenten: zelf via Gemini of Copilot.** Een pakket dat
te groot is voor de API, of een tegoed dat op is? In het venster **Shipment
inlezen** staat nu **Backup: zelf via Gemini of Copilot**:

1. **Vraag kopiëren**: dezelfde instructies die de extensie zelf aan Gemini
   geeft, met het JSON-formaat erbij.
2. Open gemini.google.com (of Copilot), voeg de PDF('s) toe en plak de
   vraag.
3. Plak het antwoord terug en druk op **Antwoord inlezen**.

Het antwoord gaat verder als een gewone lezing: controlescherm, geschiedenis
(met de vingerafdruk van de PDF als je die eerst in het vak sleept) en het
opzoeken van het schip. Er gaat geen API-aanvraag uit en er is geen
tijdslimiet.

- Mislukt het lezen, dan staat de backup meteen open onder de foutmelding.
- Wat de extensie verdraagt in het antwoord:
  - codeblok-tekens (```json) en tekst eromheen
  - een komma te veel
  - getallen als tekst
  - velden waar nog "text or null" staat: die blijven leeg
- Is het antwoord geen geldige JSON, of geen lezing van shipping-documenten,
  dan zegt de extensie dat en wordt niets overgenomen.

## 9.68.0

**Vessel, POL, POD en contractor: de lijst wordt echt geopend.** Deze velden
openen pas met een echte muisklik. Een klik van een script is alleen het
klik-event, en een lijst die op het indrukken van de muis opent, reageert
daar niet op.

- De extensie bootst nu de hele klik na (muis omlaag, omhoog, klik), eerst
  op de knop van het veld en dan op het veld zelf. Daarna probeert ze Enter
  en pijl-omlaag.
- **Gaat een lijst toch niet open**, of geeft hij geen antwoord? Dan staat in
  het overzicht **Details van de lijsten die niet lukten**, met de knop
  **Kopiëren**. Daarin staat wat de extensie op de pagina zag. Stuur dat door,
  dan kan het precies passend gemaakt worden.

**Terminal: ECT Delta.** *ECT Delta Marine Terminal* werd niet gevonden,
terwijl FitOn *ECT DELTA* (meerdere keren) kent.

- Alles wat onder ECT Delta valt, wordt *ECT DELTA*. Staat die meer dan eens
  in de lijst, dan wordt de eerste gekozen.
- Hetzelfde voor Euromax, RWG (Rotterdam World Gateway) en APM.
- Andere namen worden gezocht van de hele naam terug naar de eerste twee
  woorden.

**Depot en Depot Reference: altijd ZIE DELIVERY ORDER.** Beide staan in het
controlescherm en worden bij elke shipment ingevuld. Het veld wordt gevonden
op het label (*Depot*, *Depot Reference*). Is het een lijst, dan kiest de
extensie de rij *ZIE DELIVERY ORDER*. Is het een tekstveld, dan typt ze het in.

**Maersk is MAERCOP.** Contractor, carrier en shipping agent van Maersk
krijgen Kopenhagen als stad, niet de loshaven: MAERCOP, nooit Maersk
Rotterdam.

**Schip aanmaken via Vessel Control (P578).**

- **Schip aanmaken** opent de lijst van Vessel Control (P578) en drukt daar
  op **Create**. Zo komt er altijd een leeg formulier (P579).
- Toont het formulier al een bestaand schip, dan gaat de extensie terug naar
  P578 en drukt ze opnieuw op Create.
- Na het aanmaken zoekt de extensie de naam opnieuw op bij **Vessel**. De
  lijst onthoudt de vorige zoekopdracht en toonde het nieuwe schip daardoor
  niet. Nu zoekt ze eerst op niets en dan op de naam. Is het een gewone
  dropdown, dan wordt die opnieuw geladen. Vindt ze het schip nog niet, dan
  probeert ze het tot twee keer opnieuw.

## 9.67.0

**"Lezen lukte niet: A listener indicated an asynchronous response…"** Bij een
groot documentenpakket (19 pagina's, 3,5 MB) stopte het lezen halverwege.
Chrome sluit de achtergrond van een extensie na 30 seconden zonder
activiteit, ook als die nog op Gemini wacht. Het antwoord ging dan verloren.

- **De extensie blijft wakker zolang Gemini bezig is**: elke 20 seconden een
  kleine extensie-aanroep. Dat geldt voor het lezen van shipments, facturen,
  de testknoppen en het versturen van rapporten.
- **Meer tijd voor grote scans**: 90 seconden, plus 30 seconden per MB, tot
  4 minuten. Een factuur houdt 90 seconden.
- **Een begrijpelijke melding**: in plaats van Chrome's Engelse tekst zegt
  het controlescherm wat er gebeurde en wat je kunt doen, met de knop
  **Opnieuw lezen**.

## 9.66.0

**Contractor op de FitOn-code: EVERROT, KUHNDOR.** Bij het aanmaken van een
nieuwe shipment toont FitOn de contractors alleen als code: de eerste 4
letters van het bedrijf en de eerste 3 van de stad. De extensie maakt die
code nu zelf:

| Op de B/L | Stad | Code |
|---|---|---|
| Evergreen (carrier) | Rotterdam (loshaven) | EVERROT |
| KUEHNE + HEITZ HOLLAND B.V. | Dordrecht (uit het adres) | KUHNDOR |

- **Carrier, contractor en shipping agent**: de stad is de loshaven, want
  daar zit het kantoor van de rederij.
- **Client, consignee en notify**: de stad komt uit hun adres op de B/L (het
  woord na de postcode).
- **Umlauten**: KUEHNE geeft KUHN én KUEH, MAERSK geeft MAER én MARS. Alleen
  een code die echt in de lijst staat, wordt gekozen.
- **Geen passende code**: dan blijft het veld leeg, en het overzicht noemt de
  codes die wel met die letters beginnen (*wel EVERAMS, EVERANT*).
- **Gewone dropdown**: dat werkt ook, niet alleen bij een popup-lijst.
- **Naam aangepast** in het controlescherm: dan gebruikt de extensie de stad
  van de B/L niet meer.

## 9.65.0

**Contractor, POL en POD worden weer gekozen.** FitOn toont die lijsten als
een uitklaplijst onder het veld, zonder eigen zoekvak. De extensie zocht een
venster met zoekvak, zag niets, en liet het veld leeg. Nu:

- De lijst wordt gevonden via het veld zelf, ook als het een uitklaplijst
  is. Zonder zoekvak leest de extensie de rijen en drukt zo nodig op
  *Show More*.
- Wordt de lijst van het veld niet gevonden, dan wordt nooit een andere
  open lijst gebruikt.
- **POL en POD**: gezocht op UN/LOCODE (CNTAO) én op de naam van de B/L
  (QINGDAO). Een lijst die de code niet toont, vindt de haven zo toch.
  *ROTTERDAM* wint van *ROTTERDAM MAASVLAKTE*.

**Kuehne is Kühne.** Op de B/L staat *KUEHNE + HEITZ*, in FitOn *Kühne +
Heitz*. De extensie vergelijkt nu zonder umlaut (ue = ü, oe = ö, ae = ä) en
zoekt ook op *KÜHNE* en op *HEITZ*. Dat geldt voor client, consignee, notify,
carrier, contractor en shipping agent.

**Customs Article wordt niet meer ingevuld.** De HS-code staat nog wel in
het controlescherm, ter info.

**Datums altijd als dd-mm-jjjj.** In het controlescherm stond *12/02/2026*
(Chrome in het Engels: maand/dag). Nu staat er *02-12-2026*, wat de taal van
de browser ook is. Je kunt typen in dd-mm-jjjj, met - . of /. Een datum die
niet bestaat, krijgt een rode rand, en **Aanmaken** zegt welke datum niet
klopt.

## 9.64.0

**Het antwoord van een AI-assistent plakken.** Onder **Scheepsgegevens
plakken** staat nu **Vraag kopiëren**. Dat kopieert een vraag voor déze
shipment (schip, rederij, voyage, laadhaven en loshaven). Plak die in ChatGPT,
Claude of de Gemini-app en plak het antwoord terug, bijvoorbeeld:

    Vessel: EVER ACT
    IMO: 9893905
    MMSI: 352978199
    Call Sign: HPAN
    Flag: Panama
    Voyage: 1424-019W
    ETD Shanghai: 2026-10-29 (actual)
    ETA Rotterdam: 2026-12-02 (estimated)
    Terminal Rotterdam: Rotterdam World Gateway

Na **Overnemen** staan IMO (alleen met een kloppend controlegetal), callsign,
vlag (*Panama* wordt *PA*), voyage, ETD, ETA (met *actual* of *verwacht*) en
terminal in het formulier. Dit antwoord leest de extensie zelf, zonder
Gemini-aanvraag, dus ook als je limiet op is. Het mag ook op één regel staan.

- *onbekend* blijft leeg.
- Gaat het antwoord over een ander schip, dan wordt niets overgenomen.
- Een ETA of terminal voor een andere haven dan de loshaven wordt niet gebruikt.
- Voyage en ETD van de documenten (B/L) blijven staan. Wijkt het antwoord
  af, dan zie je dat.
- Een gekopieerde webpagina gaat zoals voorheen naar Gemini. Een callsign
  "onbekend" wordt daar niet meer als callsign gelezen.

## 9.63.0

**Shipment inlezen onthoudt wat er al is ingelezen.**

- **Hetzelfde bestand opnieuw:** de extensie herkent het aan zijn vingerafdruk
  (SHA-256), nog vóór er iets naar Gemini gaat. Je ziet wanneer het is
  ingelezen en wat ermee gebeurd is (*gelezen*, *shipment aangemaakt (booking
  168823)* of *aanmaken gestopt*). Met **Vorige lezing gebruiken** krijg je
  meteen het controlescherm, zonder nieuwe Gemini-aanvraag. **Inlezen** leest
  het toch opnieuw.
- **Een ander bestand van dezelfde shipment** (zelfde container of B/L): het
  controlescherm waarschuwt, in het rood als die shipment al is aangemaakt.
- **Eerder ingelezen**: onder het sleepvak staat de lijst van de laatste
  shipments, met **Openen** per regel en **Geschiedenis wissen**.

Bewaard worden de lezing en de vingerafdrukken, niet de PDF zelf; per browser
de laatste 150.

**Scheepsgegevens plakken.** Zoeken via Google kan niet op een sleutel zonder
facturering, en MarineTraffic automatisch uitlezen mag niet volgens hun
voorwaarden. Daarom staat er in het controlescherm nu **Scheepsgegevens
plakken**. Open de pagina van het schip (MarineTraffic, VesselFinder, het
vaarschema van de rederij), selecteer alles, kopieer, plak, **Overnemen**. Je
krijgt IMO (alleen met een kloppend controlegetal), callsign, vlag, ETA en
terminal. Dat werkt op de gratis sleutel.

- Gaat de geplakte tekst over een ander schip, dan wordt niets overgenomen.
- Een ETA voor een andere haven dan de loshaven wordt niet gebruikt.
- Wat zo is overgenomen, onthoudt de extensie voor de volgende container op
  hetzelfde schip.

## 9.62.0

**"Model voor zoeken via Google" zegt wat het doet.** Er stond *Automatisch
(gemini-2.5-flash)*, terwijl Gemini 2.5 niet meer beschikbaar is. Nu:

- **Zonder facturering**: *Automatisch (zoeken kan niet zonder facturering)*.
  Er gaat dan geen enkele zoekopdracht meer naar Google, ook niet de eerste
  keer: het controlescherm zegt meteen dat het schip niet kan worden opgezocht.
- **Met facturering** (*Deze sleutel heeft facturering* aangevinkt):
  *Automatisch (nieuwste Flash-modellen)*. Wie zoeken zo goedkoop mogelijk wil,
  kiest Gemini 3.5 Flash Lite.

Gemini 2.5 is nergens meer de standaard.

## 9.61.0

**Nooit meer dan het limiet per minuut, ook niet bij grote scans.** AI Studio
toonde voor Gemini 3.6 Flash *6 / 5* aanvragen per minuut. De extensie telde
een aanvraag op het moment dat ze hem verstuurde, maar Google telt hem als hij
binnenkomt. Een scan van een paar MB uploaden duurt seconden, dus een vertraagde
aanvraag kon in Google's minuut naast een zesde belanden. In een simulatie (drie
tegelijk, 1–10 s upload) zag Google zo 6 tot 8 per minuut.

Nu telt een aanvraag mee tot een minuut **nadat het antwoord binnen is**, plus
2 seconden marge. In dezelfde simulatie kwamen er nooit meer dan 5 per minuut
aan. Een stapel op één model duurt daardoor iets langer; het budget spreidt een
stapel toch al over meerdere modellen.

De piek in AI Studio is die van de laatste 28 dagen. Een *6 / 5* van vóór deze
versie blijft daar nog even staan.

## 9.60.0

**Gemini 2.5 is weg voor nieuwe gebruikers.** *"Gemini 404: This model
models/gemini-2.5-flash-lite is no longer available to new users."* Google
noemt de 2.5-modellen nog in de lijst van de sleutel, maar ze geven een 404.
Zonder facturering mogen Gemini 3 en nieuwer niet zoeken via Google (*Search
grounding 0*). Met een gratis sleutel kan het schip dus niet meer worden
opgezocht.

- **Een verdwenen model (404)** blijft een maand buiten elke rij, en het
  volgende model neemt het meteen over. Dat geldt voor lezen én zoeken.
- **Zoeken via Google kan niet**: het controlescherm zegt dat één keer, met de
  reden, en de extensie onthoudt het een week. Volgende shipments sturen er
  geen aanvraag meer voor. ETA en terminal vul je zelf in. **Toch zoeken**
  probeert het alsnog. Staat *Deze sleutel heeft facturering* aan, dan wordt
  weer gewoon gezocht, met de nieuwste Flash-modellen.
- **Verbruik vandaag** toont bij zo'n model *niet meer beschikbaar voor deze
  sleutel tot …* met de datum.

Het lezen van de documenten zelf werkt gewoon, met de 3.x-modellen.

## 9.59.0

**Gratis blijven: het tegoed van alle modellen verdelen.** Een sleutel zonder
facturering heeft per model een klein tegoed: een paar aanvragen per minuut en
20 tot 500 per dag. Alles naar één model (Gemini 3.8 Flash: 5 per minuut, 20
per dag) liep dus snel vast. Nu, onder Instellingen → Gemini → **Modelkeuze:
Automatisch** (standaard):

- **Elke taak zijn eigen rij modellen, de beste eerst.**

  | Taak | Volgorde |
  |---|---|
  | Shipmentdocumenten, offertes | Flash 3.x (3.8, 3.6, 3), dan Flash-Lite 3.x |
  | Facturen meelezen | Flash-Lite 3.x (2 × 500 per dag), dan Flash 3.x |
  | Schip zoeken via Google | Gemini 2.5 Flash, dan 2.5 Flash-Lite |

  Gemini 2.5 komt voor het lezen achteraan, zodat de 20 per dag voor het
  zoeken overblijven. De lijst modellen haalt de extensie één keer per dag op.
- **Tellen per model.** De extensie houdt bij wat ze vandaag en deze minuut
  naar elk model stuurt, en slaat een vol model over. Zijn alle modellen even
  op hun limiet per minuut, dan wacht ze tot er weer ruimte is, in plaats van
  een 429 te krijgen.
- **Wat Google weigert, telt zwaarder.** Een daglimiet of een tegoed van 0
  houdt een model buiten de rij tot het tegoed opnieuw begint (09:00,
  middernacht in Californië). Zo gaat het ook goed als collega's dezelfde
  sleutel gebruiken.
- **Verbruik vandaag**: een overzicht per model, met wat er nog over is en welke
  taak het in welke volgorde gebruikt.
- **Sleutel met facturering**: aanvinken, en er wordt niets geteld; zoeken via
  Google mag dan ook met Gemini 3.
- **Vast**: het oude gedrag, met het gekozen model en reservemodel.

**Facturen: Gemini leest alleen mee bij twijfel** (standaard; *Altijd* kan
ook). Gemini leest mee bij:

- een scan;
- regels die niet optellen tot het totaal;
- geen factuurnummer;
- meer dan één zending op de factuur (het totaal kan kloppen terwijl een regel
  bij de verkeerde zending staat);
- een crediteur waarvan Gemini nog geen factuur heeft bevestigd.

Een factuur die klopt, van een crediteur waarvoor Gemini al eens hetzelfde las,
gaat niet naar Gemini. In het inleesvenster staat dan *Gemini niet gevraagd*,
met een knop **Toch laten meelezen**.

**Shipment inlezen onthoudt schepen.** IMO, callsign en vlag worden bewaard
(die veranderen niet), het vaarschema 12 uur. Een tweede container op hetzelfde
schip en dezelfde reis kost geen zoekopdracht: *Uit het geheugen — geen
zoekopdracht gebruikt*, met een knop **Opnieuw zoeken**.

De testknoppen onder Gemini lopen nu via hetzelfde tellen, en laten zien welk
model het antwoord gaf.

## 9.58.0

**Schip opzoeken via Gemini 2.5 Flash.** Zoeken via Google heeft per
modelfamilie een eigen tegoed. Op een sleutel zonder facturering is dat **0 voor
Gemini 3 en nieuwer** en 1.500 per dag voor Gemini 2.5 (AI Studio → Rate limits
→ Tools → Search grounding). Met Gemini 3.8 Flash als model gaf het opzoeken van
het schip dus altijd *429: You exceeded your current quota*, ook al lukte het
lezen van de documenten wel.

- Het opzoeken gaat nu eerst naar **Gemini 2.5 Flash**, daarna naar het hoofd-
  en het reservemodel, en als laatste naar Gemini 2.5 Flash-Lite.
- Een model dat de sleutel niet heeft (404) wordt bij het zoeken overgeslagen.
- Onder Instellingen → Gemini kies je met **Model voor zoeken via Google** een
  ander model. *Automatisch* is Gemini 2.5 Flash.
- Het lezen van facturen, offertes en scheepsdocumenten blijft bij het gekozen
  model en reservemodel.

## 9.57.0

**Gemini 429: welk tegoed op is, en wat helpt.** *"You exceeded your current
quota, please check your plan and billing details"* zei niet welk limiet het
was. Google stuurt dat wel mee; de extensie leest het nu uit en zegt het in
gewone taal:

- **Tegoed 0** (het model mag met deze sleutel niet voor lezen of zoeken via
  Google worden gebruikt): facturering aanzetten op het Google-project van de
  sleutel, of een ander model kiezen.
- **Daglimiet op**: morgen kan het weer.
- **Limiet per minuut**: de extensie wacht zo lang als Google aangeeft (tot
  30 s) en probeert het één keer opnieuw.

Bij een daglimiet of een tegoed van 0 wordt niet meer twee keer voor niets
opnieuw geprobeerd: de extensie gaat meteen naar het **reservemodel**, dat een
eigen tegoed heeft.

**Shipment inlezen: "Opnieuw zoeken".** Lukt het opzoeken van het schip niet,
dan staat in het controlescherm waarom, dat het lezen van de documenten wél
lukte, en een knop **Opnieuw zoeken**. De rest van het scherm blijft staan.

**Instellingen → Gemini: "Zoeken via Google testen".** Zoeken via Google heeft
een eigen tegoed: een sleutel kan documenten lezen en toch niet mogen zoeken.
De knop zoekt de EVER GIVEN op en laat zien of IMO 9811000 terugkomt.

## 9.56.0

**Shipment inlezen.** Op pagina 605 staat naast **Create [TE]** een knop
**Shipment inlezen**. Sleep de documenten erop (B/L, health certificate,
commercial invoice, packing list, certificate of origin; één scan of losse
PDF's):

- **Gemini leest de documenten** en zet alles in één controlescherm, elk veld
  aan te passen. Er wordt nagekeken of netto niet boven bruto ligt, of er meer
  containers zijn en of de colli kloppen.
- **Gemini zoekt het schip op via Google**: IMO (met controle van het
  controlegetal), callsign, vlag, vertrek uit de laadhaven, aankomst in de
  loshaven en de terminal waar het gaat lossen. Met de bronnen erbij, en
  gemarkeerd als *Google*. Waar de documenten zelf iets zeggen, winnen die: de
  ETD is de *shipped on board*-datum van de B/L.
- **Aanmaken** drukt op Create [TE], vult P890 in, drukt op **Create** en vult
  daarna de rest. **Apply Changes** druk je zelf: groen is ingevuld, rood is
  niet gelukt, met een lijstje wat ontbrak.
- **Staat het schip nog niet in FitOn**, dan opent *Schip aanmaken* Vessel
  Control in een nieuw tabblad, vult naam, IMO, callsign en nationaliteit in en
  drukt op Create. Het shipment-tabblad gaat daarna vanzelf verder.

Afspraken: de Master BL krijgt de SCAC ervoor (CMA CGM → `CMDU…`); de seal komt
van het health certificate en gaat naar *Shipper Seal Nr*; de voyage mag leeg
blijven. Relatiecodes (KUEHNE + HEITZ → `KUHNDOR`) worden onthouden, ook als je
ze zelf kiest voor Apply Changes.

Alleen de Gemini-sleutel is nodig; de aan/uit-schakelaar onder Gemini gaat over
facturen. Zoeken via Google telt bij Google apart mee in de kosten.

## 9.55.0

**Klanttemplates zelf maken, uit de offerte.** In het paneel: **+ Nieuwe klant
uit offerte**. Sleep de offerte (PDF) erin; Gemini leest hem uit, jij
controleert, en na **Opslaan** staat de klant in de klantenlijst (met *· eigen*
erachter). Een nieuwe versie van de extensie is daarvoor niet meer nodig.

- **Wat Gemini leest:** transport per bestemming (met Maut/Tol; een "TOL" naar
  Duitsland wordt Maut), GGB/CHED, gebruik keurpunt, kopie CHED, keurpunt na
  17:00, wachturen, gen-set, chassishuur en plug-in. Daarnaast de vaste regels
  (op elke zending), de opties (alleen als van toepassing), de coldstore- en
  terminaltarieven per pallet/dag/week, en de dieseltoeslag. Posten "volgens
  nacalculatie" worden genoemd; die vallen al onder *net net per outlay*.
- **Gecontroleerd:** elke prijs wordt vergeleken met de tekst van de offerte
  zelf. ✓ betekent dat hij erin staat, ⚠ dat hij niet gevonden is (nakijken).
  ? betekent niet na te kijken, als de PDF maar deels leesbaar is. Opslaan
  vraagt eerst door als er iets openstaat.
- **Alles aan te passen:** omschrijvingen, prijzen, per container ja/nee en het
  grootboek per regel (vooraf gekozen op de omschrijving). Regels kun je
  toevoegen en weghalen.
- **Delen:** eigen templates staan per persoon in de browser. **Exporteren**
  geeft een bestand dat een collega met **Importeren** inleest. **Bewerken**
  en **Verwijderen** staan in hetzelfde venster.
- **Zonder Gemini:** **Leeg beginnen** opent hetzelfde venster, om zelf in te
  vullen.

**PDF's van Cory zelf lezen weer goed.** Een PDF kan op elke pagina dezelfde
lettertypenaam (/F3) aan een ander lettertype geven. De extensie hield één lijst
voor het hele document bij, zodat de laatste pagina won. Bij de offertes in
Cory's eigen sjabloon kwam daardoor de helft van de tekst eruit als
*"PÙî:èj1ô2eÙ"*: 47% leesbaar, nu 76%. De rest zijn spaties die het lettertype
niet benoemt. Lettertypen worden nu per pagina gekoppeld. Alle testfacturen
lezen precies hetzelfde als eerst.

## 9.54.0

**Terug vanuit het overzicht, en je invoer blijft bewaard.**

- **Terug:** in het overzicht ("Controleer factuurregels") brengt
  **← Terug** je naar het invulscherm, met alles nog ingevuld: aantallen,
  bestemmingen, Maut/Tol/diesel per rit, opties, de kosten-van-de-zending-
  kaart. Heb je in het overzicht zelf regels aangepast, dan vraagt hij eerst
  of je die wijzigingen wilt laten vallen.
- **Bewaard:** de invoer wordt per klant en per zending bewaard, 24 uur lang.
  Sluit je het venster per ongeluk (Esc, een klik ernaast), dan zet Start
  template de invoer terug, met de melding *"Je invoer van 10:42 voor deze
  zending is teruggezet"*. Het paneel laat zien dat er bewaarde invoer klaarstaat.
- **Opnieuw beginnen:** die knop wist de bewaarde invoer. Na het boeken wordt
  hij vanzelf gewist. Invoer van de ene zending komt nooit op een andere.
- **Kosten:** hetzelfde geldt voor de carriertemplate.

**Overzicht.**

- Omschrijvingen staan er helemaal, de regel groeit mee met de tekst (max.
  256 tekens, zoals FitOn).
- Het grootboek kies je per regel uit een lijst. Dat is de lijst van FitOn
  zoals de extensie hem kent; "Grootboeken verversen" houdt hem bij.
- Bovenaan staan de stappen: **Invullen → Controleren → Boeken**.

**Invulscherm.** Bovenaan een balk met de onderdelen (Bestemmingen,
Documentatie, Toeslagen, …). Klik om erheen te springen; het onderdeel waar
je bent licht op.

**Donker thema.** De extensie volgt het thema van FitOn: is FitOn donker,
dan zijn het paneel en alle vensters dat ook. Met ◐ in de kop van het paneel
wissel je tussen *zoals FitOn*, *licht* en *donker*. Alle kleuren lopen nu
via één set variabelen. Knoppen en velden hebben een duidelijke focusrand.

**Opgelost:** het kostenoverzicht liep vast als er geen klant gekozen was
(bij kosten hoeft dat niet).

## 9.53.0

**Brandstoftoeslag als percentage van de vrachtprijs.** Staan er per
transport één vrachtprijs en één brandstoftoeslag op de factuur, dan rekent
de extensie het percentage uit en zet het in de omschrijving:

*5051051 HMMU5427443 - BRANDSTOF TOESLAG - 35% van vrachtprijs 675,00*

(236,25 / 675,00 = 0,35.) Zo kun je het in één oogopslag naast het
afgesproken percentage van de vervoerder leggen.

- Herkend als vracht: *Vrachtprijs*, *Vracht*, *Ritprijs*, *Transport*.
- Herkend als brandstof: *Brandstof toeslag*, *Fuel surcharge*,
  *Dieseltoeslag*.
- Zijn er meerdere brandstofregels, of geen vrachtprijs, dan gebeurt er
  niets.
- Het grootboek blijft Fuel Surcharge.
- Omzet uit de kosten neemt dit percentage niet over als dieseltoeslag voor
  de klant; dat blijft het percentage uit de offerte.

## 9.52.0

**De vrachtprijs van Hurkens noemt de rit.** Hurkens zet per transport onder
de Ref-regel waar is uitgehaald, geladen, gekeurd, gelost en ingeleverd. Dat
komt nu achter de vrachtprijs in de omschrijving:

*5051051 HMMU5427443 - VRACHTPRIJS - Uithalen RWG Maasvlakte Terminal
Rotterdam, Keuren Kloosterboer Maasvlakte, Lossen Nordfrost Herne,
Inleveren ECT Delta Terminal Rotterdam*

- Bedrijfsvormen (B.V., GmbH & Co KG) vallen weg. De plaats staat erachter
  als die nog niet in de naam zit.
- Meerdere stops van dezelfde soort (twee keer *Lossen*) staan er allebei in.
- Het grootboek wordt bepaald op *VRACHTPRIJS* alleen. Een plaatsnaam als
  *Delta* of *Container Services* kan de regel dus nooit op een ander
  grootboek zetten.
- De omschrijving blijft binnen de 256 tekens van FitOn.
- Met omschrijving *alleen factuurnummer* komt er geen rit bij.

**"VRACHTPRIJS rgp".** Een snipper van de stempel onderaan de factuur, 200
punten lager, werd aan de laatste regel geplakt. Een afgebroken omschrijving
neemt nu alleen de regel direct eronder mee.

## 9.51.3

**Verkoop-template stopte na de eerste regel.** *"Gestopt: teller stond op
regel 1 maar er zijn -20 regel(s) geboekt."* Na elke Create controleert de
extensie of de lijst met regels gegroeid is. Die telling las de eerste
regelteller op de hele pagina, en het formulier toont inmiddels meer lijsten
dan alleen de eigen regels: FitOn's *"Additional Surcharges Road"* naast het
formulier (altijd *"No data found"*), en soms de kosten van de zending. Op
het lege formulier telde hij zo die andere lijst (bijvoorbeeld 20 kosten), op
de opgeslagen regel de omzetlijst. Een opgeslagen regel leek daardoor niet
opgeslagen, en de veiligheidsstop greep in voordat dezelfde regel nog eens
geboekt werd. Nu:

- telt hij alleen de lijst van de eigen regels: *Revenues* bij omzet, *Costs*
  bij kosten. Heeft die lijst geen titel, dan telt hij de pagina zonder de
  andere lijst en zonder *Additional Surcharges*;
- geldt het tonen van de opgeslagen regel (Apply Changes, Create Next) als
  bewijs dat hij is opgeslagen;
- staan er na Create minder regels dan ervoor, dan is dat niet de goede lijst.
  Hij boekt de regel dan niet opnieuw en gebruikt de telling voor de rest van
  de run niet meer;
- leest de eindcontrole de omzetlijst bij omzet, niet de kostenlijst.

## 9.51.2

**"Grootboeken verversen": de grootboeklijst is een lijst, geen tabel.** De
dropdown van het grootboekveld toont één kolom, als lijst onder een zoekveld
(*"-"*, *"Admin Fee Destination (Common)"*, …). De extensie zocht een tabel
en vond dus niets. Nu:

- vindt hij de dropdown via het veld zelf (`aria-controls` van
  P673_LEDGER_SEQ);
- leest hij lijstregels net zo goed als tabelrijen;
- wacht hij tot er echte namen in de lijst staan, niet alleen de lege keuze
  *"-"*;
- laat hij, als het toch niet lukt, in de melding zien wat hij aantrof, zodat
  het zonder giswerk op te lossen is.

## 9.51.1

**"Grootboeken verversen" werkt met de dropdown van FitOn.** Het
grootboekveld opent geen venster maar een lijst onder het veld, die dichtgaat
bij elke klik of focus erbuiten. De extensie opende die lijst nog tijdens de
klik op haar eigen knop; die klik kwam daarna bij de pagina aan als klik
buiten de lijst, en de lijst ging meteen weer dicht (*"Het grootboekvenster
ging niet open of bleef leeg"*). Nu:

- wordt de lijst pas geopend als die klik voorbij is;
- worden meer regels geladen met "Show More" of, als die knop er niet is,
  door naar onderen te scrollen in de lijst;
- gaat de lijst halverwege toch dicht, dan wordt hij opnieuw geopend en gaat
  het lezen verder; wat al gelezen was blijft bewaard;
- gaat de lijst dicht met Escape als er geen sluitknop is.

"Crediteuren verversen" opent zijn venster op dezelfde manier.

**Energy Surcharge op Extra Costs (5794), niet op VAT.** Lineage schrijft
*"Energy Surcharge 0% VAT"*; door het woord VAT kwam de regel op 4925 VAT.
Een energietoeslag gaat nu naar 5794 Extra Costs, zoals hij in FitOn al met
de hand geboekt werd. En een omschrijving die alleen het btw-tarief noemt
(*"0% VAT"*, *"excl. BTW"*, *"VAT exempt"*) maakt van een regel geen
btw-regel meer; *"Import VAT"* en *"BTW bij invoer"* blijven op 4925.

## 9.51.0

**Eindrapport: waarom iets is overgeslagen, in gewone taal.** De reden
citeerde een tabelregel van FitOn zoals hij in de pagina staat, met de cellen
aan elkaar en afgekapt: *"MANUAL Lineage Rotterdam Maasvlakte B.V.
Veterinarian Inspection Fee (Common) EXP 1.000 Lu"*. Nu zegt het rapport
**wat** er al op de zending staat en **waarom** dat als dubbel telt:

- *Overgeslagen, mogelijk al geboekt: IKSU2526199 komt op deze factuur op
  €1.320,25, en op de zending staat al één kostenregel van precies dat
  bedrag: HURKENS TRANSPORT BV · Trucking Costs · "Transport Hurkens" ·
  €1.320,25.*
- *Overgeslagen: factuur 5047969 staat al op deze zending — 4 kostenregels
  met dit factuurnummer, samen €416,39. Bijvoorbeeld: …*

Onder de tabel staat, als er iets is overgeslagen, hoe je het toch boekt.
Het Engelse rapport zegt hetzelfde.

**Twee correcties in de controle op dubbel boeken:**

- **Alleen de kolom Amount.** Een kostenregel telt alleen nog mee met zijn
  bedrag in die kolom, niet met de kolommen Price, Expected of Real. Een regel
  die bij het matchen op een ander bedrag is gezet, maakte een factuur anders
  ten onrechte "al geboekt".
- **Andere vestigingen.** *Lineage Rotterdam Cool Port* en *Lineage Rotterdam
  Maasvlakte* zijn twee crediteuren. Plaats- en verzamelwoorden zoals
  Rotterdam, Nederland of International maken twee namen niet meer gelijk.

**Grootboeken verversen.** Op een kosten- of omzetregel staat een nieuwe knop
**Grootboeken verversen**. Die leest het grootboekvenster van FitOn helemaal
uit, net als *Crediteuren verversen*, en controleert de nummers tegen de
bekende grootboeken voordat er iets wordt opgeslagen.

- FitOn heeft grootboeken hernoemd: 4962 *VET Check* heet nu *Veterinarian
  Inspection Fee*, 4961 *GGB Entry* heet *CHED Document*. Kostenregels onder
  de nieuwe naam worden nu herkend; de oude namen ook nog.
- Grootboeken die de extensie nog niet kende, staan daarna in de keuzelijst
  bij het inlezen.
- In de console: `fiton.refreshLedgers()`.

## 9.50.0

**Gemini stelt het factuurnummer voor; jij keurt het goed.** Gemini vergeleek
alleen het factuurnummer als beide lezingen er een hadden. Vond de extensie
zelf geen nummer, dan werd dat van Gemini genegeerd, en stond er toch *Gemini
leest hetzelfde ✓*. Nu:

- **Geen eigen nummer, Gemini vond er wel een** → *Gemini vond factuurnummer
  51326425LK* met een knop **Overnemen**.
- **Ander nummer dan de eigen lezing** → *Gemini leest factuurnummer X, de
  eigen lezing Y* met een knop **Nummer van Gemini gebruiken**.
- Alleen een nummer dat ook echt op de factuur staat, wordt voorgesteld
  (spaties tellen niet mee); een verzonnen of verkeerd gelezen nummer niet.
  Bij een scan kan dat niet worden nagekeken.
- Overgenomen en geboekt? Dan onthoudt de extensie voor die crediteur waar
  het nummer staat, en leest ze het de volgende keer zelf.

Het nummer wordt nooit zonder jouw klik aangepast, ook niet als Gemini's
lezing van de kostenregels het overneemt.

## 9.49.1

**OOCL: factuurnummer aanwijzen en lezen.** Bij *Opmaak aanwijzen* kon je het
factuurnummer van OOCL niet aanklikken. Er waren twee oorzaken:

- **Label op dezelfde regel.** OOCL zet *INVOICE NO.* anderhalve punt lager
  dan het nummer. Op het papier is dat dezelfde regel, maar voor de extensie
  een andere. Ze zocht het label alleen links of boven het nummer. Nu kijkt
  ze ook op de regels die op dezelfde hoogte staan, bij het aanwijzen én bij
  het lezen van de volgende factuur.
- **Nummer met een spatie.** OOCL drukt *513 26425LK* voor 51326425LK. De
  stukken met cijfers worden nu aan elkaar gezet; een woord ervoor, zoals
  *Nr. 5047969*, hoort er niet bij.

De gewone lezing vindt het OOCL-nummer nu ook zelf, zonder aanwijzen.

**Aangeleerde opmaak: een regel met alleen cijfers sluit de tabel niet af.**
OOCL zet tussen twee kostenregels een regel met alleen *0.00* (het btw-%).
Een aangeleerde opmaak stopte daar, waardoor de tweede kostenregel ontbrak.

## 9.49.0

**Omzet uit de kosten: nagelopen voor alle klanten.** Dezelfde zending is door
de template van elke klant gehaald. De regels gelden voor iedereen, elk met de
eigen tarieven uit de offerte. Twee dingen zijn rechtgezet:

- **Ter Maten:** volgens hun offerte gaan de terminaltoeslagen net net. Een
  *Delta-toeslag* of *Delta handlingkosten* van de vervoerder gaat daar dus
  tegen kostprijs door, al aangevinkt, en niet tegen de vaste ECT/RWG-tarieven.
- **Extra stop keurpunt:** die werd bij Ter Maten aangezien voor het
  *Geleidedocument per container / stop*. Nu telt alleen een echte tarief-optie
  (multishop, multistop, extra stop); anders de vaste stopregel van de
  template, anders zit hij in het transporttarief.

Waar de Delta-toeslag (Surcharge Maasvlakte Terminals) per klant terechtkomt:

| Klant | Delta-toeslag wordt |
|---|---|
| VB Food, Dutch Seafood, Eight Swiss Peaks, K+H, Kegge, United Seafood, Vossko | de Maasvlakte-toeslag uit hun offerte |
| Eurofoodlink, Anduronda | al gefactureerd met hun vaste Maasvlakte-regel |
| Kuhne + Heitz | zit in het transporttarief |
| Ter Maten | net net, tegen kostprijs |

## 9.48.1

**Kuhne + Heitz: Maasvlakte-toeslag zit in het transporttarief.** Een
*Delta-toeslag* van de vervoerder (de Surcharge Maasvlakte Terminals) wordt bij
Kuhne + Heitz niet apart gefactureerd: hun transporttarieven zijn er inclusief.
Op de kaart staat hij als *≈ zit in het transporttarief*.

## 9.48.0

**Terminaltoeslagen bij omzet uit de kosten, zoals ze bedoeld zijn.**

| Op de kosten / de zending | Wordt in de omzet |
|---|---|
| *Delta handlingkosten* (de container is bij ECT Delta opgehaald of teruggebracht), of *ECT … toeslag* | ECT Delta (Terminal) toeslag €23,50 |
| Terminal RWG op de zending (containerpagina), of een kostenregel *RWG toeslag* | RWG (Terminal) toeslag €31,00 |
| *Delta-toeslag* (Maasvlakte-terminal) | de **Surcharge Maasvlakte Terminals** uit de offerte van de klant, tegen het offertetarief, en mee in de dieselbasis van de rit |

- **Terminal bekend:** staat de terminal op de zending (open daarvoor de
  containerpagina), dan bepaalt die welke terminaltoeslag geldt, en staat de
  andere uit. De kaart in het venster noemt de terminal.
- **Terminal onbekend:** dan vinken de kostenregels aan wat ze laten zien,
  en blijft de rest zoals de template het heeft.
- **Geen Maasvlakte-tarief:** heeft de template van een klant geen tarief
  voor de Surcharge Maasvlakte Terminals, dan staat de Delta-toeslag als *?*
  op de kaart, met die uitleg.

## 9.47.0

**Omzet ingevuld uit de kosten van de zending.** Open je de klanttemplate (Start
template) op een zending waarvan de kosten zijn gelezen, dan vult de extensie
het venster in aan de hand van die kosten, tegen de prijzen uit de offerte van
de klant. De kosten zeggen alleen wát er gefactureerd wordt, nooit voor hoeveel.
Bovenaan staat per kostenregel wat ervan geworden is:

- **✓ ingevuld**:
  - het keurpunt (*Checkpoint costs, 1st certificate*) → 1 GGB / CHED en
    gebruik keurpunt;
  - de NVWA-keuring (19,910 × 13,77) → netto gewicht 19.910 kg;
  - de rit van de vervoerder → de bestemming, herkend aan de plaatsnaam
    (*ECT Delta NIJKERK* → Barneveld/Nijkerk/Woudenberg/Hansweert);
  - het dieselpercentage van de vervoerder bij die rit;
  - tol en Maut, net net;
  - de wachturen (opgeteld);
  - de verzegeling;
  - ECT/Delta-toeslag en -handling → de ECT-toeslag, één keer, tegen het
    vaste tarief.
- **≈ zit al in een tarief**:
  - voormeldkosten en een extra stop bij het keurpunt zitten in het
    transporttarief, tenzij de offerte er een eigen tarief voor heeft (zoals
    de multishop van VB Food);
  - printen/meegeven van documenten is de afwikkeling documentatie.
- **– al op de omzet**: invoerrechten die al gefactureerd zijn, worden niet
  nog eens aangeboden.
- **? niet in de offerte**: staat onaangevinkt klaar om net net door te belasten.

De kosten van rederijen gaan net net, zoals voorheen. Staan er regels van een
vervoerder op de zending, dan volgen de ECT- en RWG-toeslag die regels in
plaats van de standaard van de template. Alles staat in het venster voordat
er iets geboekt wordt, en is aan te passen.

## 9.46.0

**Gemini: opnieuw proberen, en een reservemodel.** *Gemini 503: This model is
currently experiencing high demand* betekent dat Google op dat moment te weinig
capaciteit heeft voor dat model; aan de sleutel of de extensie ligt het niet.
Nu:

- Bij een overbelast model (503), een limiet per minuut (429) of een storing
  bij Google (500, 504) vraagt de extensie het na 3 en na 8 seconden nog eens.
- Lukt dat niet, dan gaat ze naar het **reservemodel**, in te stellen onder
  Instellingen → Gemini. Een Flash-Lite-model is een goede reserve.
- Een verkeerde sleutel of een document dat Gemini weigert, wordt niet
  opnieuw geprobeerd.

In de modellenlijst staan previewmodellen nu gemarkeerd: die zijn het eerst
overbelast. Kies als hoofdmodel een vast Flash-model.

## 9.45.0

**Gemini leest mee.** Onder Instellingen → **Gemini** zet je het aan, met een
API-sleutel uit Google AI Studio en een model naar keuze. "Modellen ophalen"
toont welke modellen de sleutel mag gebruiken. Daarna leest Gemini elke
ingelezen PDF naast de eigen lezing van de extensie, en vergelijkt het
inleesvenster de twee per zending (bedragen, totalen en factuurnummer):

- **Hetzelfde** → de eigen lezing blijft staan: *Gemini leest hetzelfde ✓*.
- **Anders, en Gemini's lezing klopt** → Gemini neemt het over, en je ziet
  wat er anders was: *MRSU4553206: eigen lezing €388,89, Gemini €370,89*.
  "Klopt" betekent:
  - de regels tellen op tot het totaal;
  - dat totaal staat op de factuur;
  - elk bedrag en elke container staat ook op de factuur.
- **Anders, maar Gemini's lezing klopt niet** → de eigen lezing blijft staan,
  met de reden: *2 bedragen staan niet op het document (€433,00, €107,00)*.
  Zo kan een verzonnen of verkeerd gelezen bedrag nooit stilletjes worden
  geboekt.
- **Gescande PDF** → zonder tekst kan de extensie zelf niets lezen; dan leest
  Gemini hem alleen. Er kan dan alleen worden nagekeken of de regels optellen
  tot het totaal, en dat staat erbij.

Met een knop kies je zelf de andere lezing. **Boek selectie** wacht tot Gemini
heeft geantwoord. Kan Gemini niet meelezen (geen verbinding, limiet bereikt),
dan staat de eigen lezing, met de melding waarom. Gemini leest drie documenten
tegelijk, zodat een stapel facturen de limiet van een sleutel niet in één keer
raakt.

De sleutel staat alleen in je eigen browser en wordt alleen door de
achtergrond van de extensie gebruikt, niet door de FitOn-pagina. Gebruik een
sleutel van een Google-project **met facturering**: op een gratis sleutel mag
Google wat je stuurt gebruiken om zijn producten te verbeteren.

## 9.44.0

**Vijf nieuwe klanten in de templates**, uit hun offertes:

| Klant | Taal | Ritten | Diesel |
|---|---|---|---|
| Eight Swiss Peaks GmbH | Engels | Breskens | 22%, over rit + Maasvlakte |
| K+H Foods Handelsgesellschaft mbH | Engels | Barneveld, Huissen, CTT + leeg retour vanaf CTT | 23% |
| Kegge Garnalenhandel B.V. | Nederlands | Lokaal RTM, Harlingen | 21%, waarvan 15% in het tarief |
| United Seafood Producers B.V. | Nederlands | Lokaal RTM, Harlingen, Urk | 21%, waarvan 15% in het tarief |
| Vossko GmbH & Co. KG | Engels | Venlo, Roermond, Maasvlakte, Barneveld, Lintelo, Ostbevern, Versmold | 20% |

- **Eight Swiss Peaks:** de toeslag Westerschelde-tunnel (circa €50 per
  container) staat aangevinkt, want die geldt voor Breskens.
- **K+H Foods:** het spoor CTT – Basel staat bij de extra's: railtransport,
  plug-in CTT, heavy weight, infrastructuurtoeslag en leeg retour per spoor.
  Daar gaat geen dieseltoeslag over. Wat de offerte in CHF noemt (plug-in
  Basel, Basel – Moehlin, wachturen in Zwitserland) staat er niet in; alles
  wordt in euro geboekt.
- **Kegge en United Seafood:** de Maasvlakte-toeslag en de multistop keurpunt
  staan aangevinkt en tellen mee in de dieselbasis, zoals de offerte het
  rekent. Kegge heeft ook de Frigocare-activiteiten en de aansluitkosten per
  dag. De energietoeslag van het koel-vrieshuis is variabel en gaat per
  outlay.
- **Vossko:** de Maut naar Ostbevern (€95) en Versmold (€130) staat al
  ingevuld bij die rit. De handling fee is per B/L.

Vangstcertificaten hebben nu per klant hun eigen prijs: €60 bij Eight Swiss
Peaks en Kegge, €55 bij United Seafood. Bij de andere klanten blijft het
€50. De ECT- en RWG-toeslag blijven, zoals afgesproken, het vaste tarief
(€23,50 en €31,00) en niet de bedragen uit de offertes.

## 9.43.0

**COSCO-facturen met storage per periode.** Bij een COSCO-factuur als
INV2610002094 werd maar één kostenregel gevonden, en dat was de verkeerde: de
BTW-specificatie onderaan (*CCLN NL827630360B03 VAT CHARGED 684,00*). Elke
kostenregel staat daar over twee regels:

    STORAGE CHARGE at RTM                 10/08 - 10/13
    Total charge = 432,00 EUR   OTPU6645728   6,00   72,00   NL  0,00%   432,00

De regel met het bedrag begint met *Total charge*, en werd daarom als totaal
overgeslagen. Wat de kosten zijn, staat op de regel erboven. Nu:

- **Een regel die zijn eigen bedrag herhaalt is een kostenregel.** *Total
  charge = 432,00 EUR* gevolgd door de container, het aantal en het tarief is
  geen totaal. De omschrijving komt van de regel erboven: *STORAGE CHARGE at
  RTM 10/08 - 10/13*. Aantal × tarief gaat mee (6 × 72,00).
- **De BTW-specificatie is nooit een kostenregel.** Een regel met *VAT
  CHARGED*, *VAT SUMMARY*, *Levied on* of een btw-nummer telt niet mee.

De factuur leest nu als 3 regels op OTPU6645728, samen €684,00, op Storage
Charges. Dat klopt met het totaal, zonder dat je de opmaak hoeft aan te
wijzen.

**Opmaak aanwijzen: omschrijving op de regel erboven.** Staat de omschrijving
van een kostenregel op een eigen regel boven het bedrag, dan pakt een
aangeleerde opmaak die nu ook op. Eerst werd de regel met het bedrag
overgeslagen, en eindigde de tabel bij de eerste regel zonder bedrag. Dat
was precies de omschrijving van de volgende kostenregel. Klik bij stap 3
gewoon op de omschrijving, ook als die een regel hoger staat.

## 9.42.0

**Onbekende pagina: binnen zes seconden door.** Een exportzending opent op
pagina 620, en die kent de extensie nog niet. In 9.41 ging de run daar pas na
een halve minuut verder, en op de pagina zag je niets gebeuren. Nu:

- Een pagina die de extensie helemaal niet kent, wordt niet bekend door te
  wachten. Na zes seconden gaat ze terug naar de zoekpagina en verder met de
  volgende zending. Die zes seconden zijn er voor een doorverwijzing of een
  blok dat laat laadt. Tijdens een boeking is het tien seconden.
- Rechtsonder op de pagina staat wat er gebeurt: *Pagina 620 wordt niet
  herkend. Deze zending wordt overgeslagen; over 4 s verder met de
  volgende.*
- Het rapport noemt het zendingnummer: *Niet geboekt: zending 1002001895
  opent op pagina 620, die de extensie nog niet kent (bijvoorbeeld een
  exportzending) — boek deze zelf*.

Een pagina die de extensie wel kent maar waar het niet verder komt, zoals een
zending zonder *Create* bij Kosten, krijgt nog steeds een halve minuut. Daar
kun je de kostenregel ook zelf openen.

## 9.41.0

**Dubbel boeken: per transport opgeteld.** De controle of kosten al op een
zending staan, keek naar losse bedragen. Bij een factuur als die van Hurkens
zegt dat weinig: dertien containers met dezelfde tarieven, dus 18,00 tol en
317,00 vracht staan overal. Nu telt de extensie per transport op wat er op de
zending staat, en vergelijkt dat met het totaal van dat transport op de
factuur. Het mag een fractie schelen (1%, minstens €1). Overgeslagen wordt
als:

- **het factuurnummer** op regels van dit transport staat. Staat maar een
  deel van de regels erop, dan wordt alleen de rest geboekt (zoals voorheen);
- **de regels met dit containernummer** samen op het transporttotaal komen,
  hoe ze ook verdeeld zijn;
- **de regels van deze crediteur** samen op het transporttotaal komen: alle
  regels, of een reeks die achter elkaar in de lijst staat. *Hurkens
  Transport B.V.* en *HURKENS TRANSPORT BV* tellen als dezelfde;
- het totaal op één regel staat, of elk bedrag van de factuur er al staat.

Het rapport noemt de regels en het bedrag: *Mogelijk al geboekt: de kosten
van Hurkens Transport B.V. staan al op deze zending — 2 regels, samen
€388,89; MRSU4553206 komt op €388,89*.

Wat niet van dit transport is, telt niet mee:

- een verwachte kost (VERWACHTE KOSTEN);
- een regel met een ander containernummer;
- wat deze run net heeft geboekt voor een ander transport op dezelfde
  zending.

Twee containers met hetzelfde bedrag op één zending worden dus allebei
geboekt. Voorheen werd de tweede overgeslagen, omdat het factuurnummer er al
stond.

**Pagina niet herkend: door met de volgende zending.** Kwam de extensie op
een pagina die ze niet kent, dan bleef de hele factuur daar staan. Dat kon een
kostenformulier zijn waarvan ze de velden niet vindt, een foutpagina, of een
zending zonder *Create* in het blok Kosten. Nu wacht ze een halve minuut.
Gebeurt er niets, dan zet ze die zending als *Mislukt* in het rapport, met
het paginanummer, gaat terug naar de zoekpagina en boekt de volgende. Loopt
een boeking op een bekend formulier vast, dan grijpt ze na tweeënhalve
minuut in.

**Wegzending: terug naar Financials na Create.** Kwam FitOn na *Create* terug
op Financials in plaats van op het formulier, dan werd de volgende regel in
een pagina zonder formulier "geboekt" en ging hij verloren. Nu opent de
extensie vanaf de lijst een nieuwe kostenregel. Een regel wordt alleen nog in
een echt invoerformulier getypt.

## 9.40.0

**Wegzendingen: nooit meer "This page was already submitted".** Op een
wegzending gaf het boeken van kosten de fout *This page was already
submitted and can not be re-submitted*, en ging de regel verloren. Het
kostenformulier van een wegzending (3708) heeft geen lijst om te tellen, dus
na *Create* kon de extensie niet zien of de regel was opgeslagen. Duurde het
antwoord van FitOn langer dan twee seconden, dan nam ze de pagina die nog aan
het versturen was voor een leeg formulier, vulde de volgende regel in en
drukte nog eens op *Create*. Hetzelfde kon met *Create* in het blok Kosten en
met *Financials*: die werden elke seconde opnieuw ingedrukt zolang de
volgende pagina nog niet stond.

Nu wordt een knop die de pagina verstuurt maar één keer ingedrukt. Daarna
wacht de extensie tot de volgende pagina er is, hoe lang FitOn ook nodig
heeft. Alleen als duidelijk is dat er niets verstuurd werd, gaat het
verder:

- **FitOn geeft een foutmelding op dezelfde pagina** (een verplicht veld).
  Dan is er niets verstuurd en wordt dezelfde regel opnieuw geboekt. Voorheen
  werd de volgende regel eroverheen getypt, en meldde de run toch *Klaar*.
- **Na een minuut nog geen antwoord.** Dan stopt de run met een duidelijke
  melding, zonder nog eens op *Create* te drukken. Vernieuw dan de pagina en
  controleer de laatste regel.

Zee- en luchtvrachtzendingen werken als voorheen, en net zo snel.

## 9.39.0

**Factuurnummers: meer schrijfwijzen, en zelf aan te leren.** Het
factuurnummer van Hurkens werd niet gevonden. Daar staat *FACTUUR NR .* als
kolomkop met het nummer eronder, en alleen *Factuurnr.* aan elkaar werd
herkend. Elke schrijfwijze van het label telt nu, met de waarde ernaast of
eronder: *Factuur nr.*, *FACTUUR NR .*, *Factuurnummer*, *Invoice No*,
*Invoice Number*, *Rechnungsnummer*, *Facture n°*.

Omdat elke leverancier het anders doet, kun je het factuurnummer ook
aanleren:

- **Intypen.** Vindt de extensie geen factuurnummer, dan zegt het
  inleesvenster dat, en typ je het zelf in. Bij het boeken onthoudt ze voor
  die crediteur waar het stond: naast welk label, eronder, of in dezelfde
  cel. De volgende factuur van die crediteur leest ze daar, met de melding
  *Factuurnummer gelezen op de plek die deze crediteur eerder liet zien*.
  Wat ze zo geleerd heeft, gaat vóór de algemene regels; een fout gelezen
  nummer verbeteren werkt dus ook.
- **Opmaak aanwijzen** heeft een zesde stap, die je mag overslaan: *Klik op
  het factuurnummer*.

In de instellingen onder *Geleerd* staat per crediteur waar het
factuurnummer gelezen wordt, en dat kun je wissen. Exporteren en importeren
nemen het mee.

## 9.38.0

**Crystal Reports-PDF's zijn leesbaar (Hurkens).** Factuur 5047969 van
Hurkens Transport & Expeditie kwam binnen als "4?DM0.D?K>CDJ0./:/". De PDF
gebruikt lettertypen met een eigen nummering van één byte per teken
(*codespacerange &lt;20&gt; &lt;65&gt;*), met een vertaaltabel erbij. De lezer
ging ervan uit dat zo'n tabel altijd twee bytes per teken heeft. Hij las de
codes daarom twee aan twee, vond ze niet, en gaf ze rauw terug. De tabel zegt
nu zelf hoeveel bytes een teken is, en de tekst wordt gewoon gelezen.

Crystal Reports zet een woord ook in stukken achter elkaar, zonder
verplaatsing ertussen: *(BRANDS) Tj (TOF TOESLAG) TJ*. Die stukken werden als
losse cellen met een spatie ertussen gelezen, *BRANDS TOF TOESLAG*, en
daaraan herkende niemand een brandstoftoeslag. Tekst die direct op andere
tekst volgt, loopt nu door in dezelfde cel.

De factuur leest nu als 82 kostenregels over 13 containers, samen
€ 10.325,39, gelijk aan het totaal. Daarnaast:

- Een container die over twee regels breekt (*Ref: 1002001795 … / HLBU* met
  *919461/6* eronder, soms met de datum ertussen) wordt weer één container.
  Ook *OERU 411115 /1*, met een spatie voor de schuine streep, wordt herkend.
- *BTW 0 tarief EUR 10.325,39 0,00* is de grondslag met € 0 btw, geen btw.
  Het inleesvenster meldde "btw € 10.325,39 niet geboekt"; dat is weg.
- Grootboeken van vervoerderregels: *VRACHTPRIJS* naar 4930 Trucking,
  *WACHTKOSTEN* naar 4960 Waiting Hours, *PIEKTOESLAG* en *EUROMAX/ RWG -
  TOESLAG* naar 4952 Peak Season Surcharge. *KEUREN* heeft nog geen vast
  grootboek: kies het één keer, dan wordt het geleerd.

## 9.37.0

**Creditnota's met positieve bedragen.** Een creditnota met de bedragen met
een minteken ervoor (-335,00) of tussen haakjes ((335,00)) werd al als credit
gelezen. Maar veel creditnota's zeggen het alleen in de titel, *CREDIT NOTE*
of *Creditnota*, en drukken de bedragen positief af. Die werden gelezen als
gewone factuur: € 360 kosten geboekt waar € 360 terugkwam. Staat het woord
nu als titel of als documentsoort op het document (*Credit note*,
*Creditnota*, *Credit nota*, *Creditfactuur*, *Credit memo*, *Gutschrift*,
*Avoir*, *Document type: Credit note*), dan worden alle bedragen als credit
geboekt. Het inleesvenster zegt dat met *creditnota — bedragen als negatief
geboekt*. Een zin onderaan de factuur zoals "credit notes must be requested
within 7 days" telt niet. Een factuur met een korting erop blijft gewoon een
factuur.

**Minteken achter het bedrag.** Boekhoudpakketten schrijven een credit vaak
als *335,00-*. Dat minteken werd overgeslagen en het bedrag positief
geboekt. Nu is *335,00-* een credit van 335,00, ook bij hele getallen en in
een aangeleerde opmaak. Een bereik als *10,00-20,00* blijft twee bedragen.

## 9.36.0

**Een nieuwe leverancier zelf aanleren, zonder codewijziging.** Las de
extensie een factuur verkeerd of helemaal niet, dan moest de code worden
aangepast. Nu staat bij elk document in het inleesvenster de knop **Opmaak
aanwijzen**, ook bij een document waarin niets herkend is. Daarin staan de
regels van de PDF zoals ze gelezen zijn, en klik je in vijf stappen aan:

1. de kopregel van de kostentabel (of *Geen kopregel*);
2. in een kostenregel het bedrag;
3. in dezelfde regel de omschrijving;
4. de eerste regel ná de kosten (of *Overslaan*: dan eindigt de tabel bij de
   eerste regel zonder bedrag);
5. het totaalbedrag van de factuur (of *Overslaan*).

Na elke stap zie je welke regels dat oplevert, per zending, en of ze optellen
tot het totaal. Met *Opslaan en gebruiken* onthoudt de extensie deze opmaak
voor de gekozen crediteur, en leest ze elke volgende factuur van die
crediteur zo. Ook de afzender wordt onthouden, zodat de volgende factuur
vanzelf herkend wordt. De container of het zendingnummer wordt per tabel
gezocht, ook als dat onder de kosten staat. Een tabel die op de factuur vaker
voorkomt, bijvoorbeeld per container, geeft een zending per tabel.

De aangeleerde opmaak wordt alleen gebruikt als de regels optellen tot het
totaal, of als de gewone manier van lezen ook niet klopt. Anders wordt de
factuur op de gewone manier gelezen en zegt het inleesvenster dat de
aangeleerde opmaak hier niet paste. Containernummers en andere codes in een
kopregel of eindregel tellen bij het herkennen niet mee: de volgende factuur
heeft een andere container. Kies je bij een onbekende afzender zelf de
crediteur, en heeft die een aangeleerde opmaak, dan wordt het document meteen
opnieuw gelezen.

**Omschrijvingen leren.** Herschrijf je in het inleesvenster een
omschrijving, bijvoorbeeld *DOD DOC FEE AT DESTINATI* naar *Documentation fee
destination*, dan onthoudt de extensie dat bij het boeken voor die crediteur,
net als een grootboek. De volgende factuur krijgt de nieuwe omschrijving
vanzelf, met *geleerd* erbij; de tekst van de factuur staat in de tooltip.

**Geleerd** in de instellingen toont nu ook de aangeleerde opmaak per
crediteur en de geleerde omschrijvingen, elk om te wissen. *Exporteren* neemt
alles wat geleerd is mee. Een collega die het bestand importeert, krijgt het
erbij: wat die zelf al geleerd had, blijft staan.

## 9.35.0

**HMM wordt gelezen: bedragen zonder decimalen.** Op factuur NLF2610150255
van HMM werd geen enkele kostenregel herkend. HMM schrijft elk bedrag als
heel getal, zonder decimalen: *THD THC IN DISCHARGING BX EUR 375 1 375 375*
en *Grand Total 450*. De lezer zag alleen een getal met twee decimalen als
bedrag. Vindt hij in een document geen enkele kostenregel, dan leest hij het
nu nog een keer, met hele getallen als bedrag. Die tweede lezing telt alleen
als de regels precies optellen tot een totaal dat op het document staat
(55 + 20 + 375 = 450). Anders blijft het bij geen regels, met de reden erbij.
De factuur leest nu als drie regels op HMMU5427443: documentation fee 4945,
terminal security 4985 en THC 4959, samen € 450,00.

**HMM wordt herkend aan zijn naam.** Op de factuur staat *HMM (Netherlands)
Shipping BV*, de extensie kent *HMM Shipping BV*. Bij namen die niet
letterlijk gelijk zijn telden alleen woorden van vier letters of meer, en
alleen "Shipping" was te weinig. Een woord van drie letters, zoals HMM, MSC of
ZIM, telt nu mee als het in de tekst staat. Ontbreekt het, dan kost dat niets,
zodat *Lemm Int. Transport BV* nog steeds gevonden wordt in "Lemm
Internationaal Transport BV". Het IBAN van HMM is als extra zekerheid
toegevoegd. HMM staat ook bij de rederijen (HMMU / HDMU), zodat de
rederijtarieven en de verwachte THC voor HMM ingevuld kunnen worden.

**Zelflerend: grootboeken.** Past iemand in het inleesvenster het grootboek
van een regel aan en boekt hij de factuur, dan onthoudt de extensie dat voor
die crediteur en die omschrijving. De volgende factuur van die afzender met
dezelfde kostenregel krijgt dat grootboek vanzelf, met *geleerd* erbij in het
inleesvenster. Een nieuwe correctie gaat voor de oude. Wat al geleerd werd
voor de herkenning van afzenders (logo, klantnummer, factuurnummering) en wat
nu geleerd wordt voor de grootboeken, staat in de instellingen onder
**Geleerd**. Daar kun je elk geleerd item wissen. `fiton.marks()` laat beide
zien.

## 9.34.0

**Nieuwe instellingenpagina.** De instellingen waren één lange pagina met
alles onder elkaar. Nu staat links een menu met de onderdelen: *Overzicht*,
*Verwachte kosten*, *Rederijtarieven*, *Crediteuren*, *Dashboard*, *Updates*
en *Geavanceerd*. Elk onderdeel staat op zijn eigen pagina, en in het menu
zie je meteen de stand: hoeveel tarieven, eigen rederijbedragen, crediteuren,
of het dashboard gekoppeld is, en of je de nieuwste versie hebt. De veldnamen
en paginanummers die bijna niemand hoeft aan te passen staan onder
*Geavanceerd*, ingeklapt. De pagina volgt de donkere modus van je systeem.

**Verwachte kosten als overzichtelijke lijst.** Elk tarief staat op één regel:
crediteur, grootboek, voorwaarden, prijs en per wat. Klik erop om het te
bewerken; de regel past zich aan terwijl je typt. Een tarief zonder crediteur
of prijs valt meteen op. Er is een zoekveld, en het opslaan waarschuwt als er
nog wijzigingen openstaan.

**Rederijtarieven in de instellingen.** De bedragen die elke rederij per
container rekent, staan nu per rederij in een tabel: de kostensoorten onder
elkaar, de containertypes naast elkaar, met het totaal per container eronder.
Wat je zelf invult is geel gemarkeerd en gaat voor de ingebouwde bedragen;
*Ingebouwde bedragen terug* zet een rederij terug. Ze worden gebruikt door
*Verwachte kosten* en door het carriertemplate op het kostenformulier.
Exporteren en importeren nemen ze mee, zodat een collega in één keer de
inkooptarieven én de rederijtarieven overneemt.

De rederijtarieven worden nu in stukken bewaard. Eén Chrome-sleutel neemt
maximaal 8 KB, en met alle rederijen en containertypes ingevuld paste de tabel
daar niet meer in. Wat je eerder in het carriertemplate opsloeg, wordt gewoon
overgenomen.

## 9.33.1

**Verwachte kosten: zeggen wat er ontbreekt, en het tarief klaarzetten.** Op
een zending via Lineage kwam alleen de THC mee. Dat klopte: er stonden alleen
tarieven van Americold in de tabel. Maar het controlescherm zei niet waarom, en
de tabel zat drie klikken weg. Nu:

- Het controlescherm zegt het als er geen tarief past: *Geen transporttarief
  voor terminal RWG, checkpoint LINEAGE MAASVLAKTE, losadres WIJLEV* en *Geen
  keurpunttarief voor checkpoint LINEAGE MAASVLAKTE*.
- In het paneel op het kostenformulier staat **Tarieven voor deze zending**.
  Die opent de tarieventabel in een nieuw tabblad, met twee tarieven al
  klaargezet:
  - een transporttarief (Rit, met dieselregel) met de terminal, het checkpoint
    en het losadres van de zending;
  - een keurpunttarief voor het checkpoint.

  Je vult alleen de crediteur en de prijs in en klikt op *Tarieven opslaan*.
  Er wordt niets opgeslagen voordat je dat doet.

## 9.33.0

**Verwachte kosten: de kosten van een zending vooraf boeken.** Voordat er een
factuur binnen is, zegt de zending al wat ze gaat kosten: de terminal, het
checkpoint, het losadres, de rederij, het containertype en het netto gewicht.
Op het kostenformulier staat nu de knop **Verwachte kosten**. Die zet de
kosten die je daarmee verwacht op de zending, elke regel met *VERWACHTE KOSTEN
- …* in de omschrijving:

- **Transport, keurpunt, rijkskeurloon en wat je verder verwacht:** volgens
  de inkooptarieven in *Instellingen > Verwachte kosten*. Elk tarief hoort bij
  een crediteur, staat op een grootboek, en geldt per container, per zending of
  per ton netto (met minimum en maximum). Je kiest zelf op welke zendingen het
  van toepassing is: terminal RWG, checkpoint LINEAGE, losadres WIJLEV,
  rederij, containertype of klant. Leeg betekent altijd.
- **Diesel:** een tarief dat als *Rit* is aangevinkt krijgt een dieselregel
  van € 0,01 met *NOG AANPASSEN*, want het percentage is vooraf niet bekend.
- **THC en de andere rederijkosten:** uit de rederijtarieven van het
  carriertemplate. De rederij komt van de booking (Carrier YANGROT), anders
  van het containernummer (YMLU). 40HC RF telt als 40' reefer.

De gegevens staan op drie pagina's: de zending (klant, containers, netto
gewicht), de containerpagina (terminal, checkpoint, losadres) en de booking
(rederij). Elke pagina wordt gelezen zodra hij open is en per zending bewaard.
Alles gaat eerst door het controlescherm, gegroepeerd per crediteur, met
waarschuwingen voor wat er ontbreekt.

De tarieventabel staat in je eigen Chrome en reist mee naar je andere
apparaten. Met *Exporteren* maak je er een bestand van; een collega neemt het
over met *Importeren*. Er staan twee tarieven van Americold in als begin
(keurpunt € 105,00 per container en rijkskeurloon € 13,77 per ton), van hun
eigen specificatie.

Daarna:

- **De verkoop** gaat zoals altijd via Start template. De verwachte THC komt
  daar via *Rederijkosten uit de inkoop*, zonder *VERWACHTE KOSTEN* in de
  omschrijving. Staat de echte factuur van die rederij er al, dan worden haar
  verwachte regels overgeslagen, zodat de klant niet twee keer THC betaalt.
- **De echte factuur** wordt bij het inlezen niet meer weggezet als *mogelijk
  al geboekt* omdat een verwachte regel hetzelfde bedrag heeft. Het
  eindrapport zegt per zending hoeveel regels *VERWACHTE KOSTEN* er nog op
  staan. Die verwijder je met de hand: de extensie verandert nooit een
  opgeslagen regel.

## 9.32.0

**Americold-specificatie: herkend, en per zending gesplitst.** De
dienstenspecificatie van Americold draagt geen naam en geen logo. Er staan wel
ons adres en *Klantnr.: K240007* op. De extensie kende geen enkel kenmerk om
de afzender aan te herkennen, want een klantnummer telde alleen als het uit
cijfers bestond. Twee dingen veranderen:

- K240007 is ingebouwd als kenmerk van *Americold Maasvlakte B.V.* (69737):
  het inleesvenster zegt *Herkend aan het klantnummer*, zonder dat iemand iets
  hoeft te leren. Kiest iemand toch een andere crediteur, dan wint wat die
  persoon kiest.
- Een klantnummer met letters ervoor (K240007, AB12345) telt voortaan als
  kenmerk. Een afzender zonder naam wordt zo na één keer handmatig kiezen
  herkend.

Ernstiger: de acht zendingen op de specificatie kwamen allemaal op de eerste
container, € 3.186,61 op HLBU9549629. Elke zending begint met een kop als
*Zending T26009894: 21-09-26 Ref.: 1002002183 Container No.: HLBU9549629 -
Totaal € 464,36*. Omdat die op een totaal eindigt, werd hij als totaalregel
overgeslagen en opende hij geen nieuwe zending. Een regel die een container of
een zendingnummer van ons noemt en eindigt op *Totaal* met een bedrag, opent
nu een zending. Het bedrag op die kop wordt per zending nagerekend: klopt een
zending niet met zijn eigen kop, dan meldt het inleesvenster welke, ook als
het eindtotaal wel klopt. De specificatie leest nu als acht zendingen, elk
gelijk aan zijn kop, samen € 3.186,61. De twee wegzendingen (trailer FT21025
en FT29095) worden op hun zendingnummer gezocht.

Grootboeken van keurpuntkosten: *GGB behandeling keuren* naar 4962 VET Check,
*Rijkskeurloon* naar 4963 NVWA Charges, *Gasvrijverklaring* naar 5101 Gas
Measurement. Eerder gingen die naar 4945 Documentation fee en 5106
Miscellaneous.

## 9.31.1

**Overgenomen rederijkosten houden hun eigen omschrijving.** De regels die uit
de inkoop werden overgenomen, kregen de naam van hun grootboek: *Admin Fee
Destination*, *Equipment Mainenance Fee*. Nu krijgen ze de omschrijving van de
kostenregel zelf, zonder de verwijzingen ervoor. *7556325038 MMAU1266089 -
Terminal Handling Service* wordt *Terminal Handling Service*, en
*NLIC0125218 - Container maintenance Fee at destination* wordt *Container
maintenance Fee at destination*. Factuurnummers, containernummers en
zendingnummers gaan eraf. Een gedeelde regel houdt zijn *(1/2)*. Staat er op de
kostenregel niets dan nummers, dan valt de omschrijving terug op het
grootboek, zoals eerst. Het grootboek zelf blijft dat van de kostenregel.

## 9.31.0

**Template voor J.A. Ter Maten B.V.** Volgens de offerte van 26-01-2026,
import veterinair CAT-3:

- Vast op elke zending: import directe vertegenwoordiging € 45,00 (incl. 2 HS
  codes), stop checkpoint € 62,50 per container, handling fee € 25,00 per B/L
  (incl. 3 containers).
- Per gezondheidscertificaat (het veld GGB / CHED entries): GGB aanvraag
  € 25,00 en VET check € 125,00.
- Optioneel, met aantal: geleidedocument € 25,00 per container / stop (staat
  standaard op 1), GGB extra container / artikel € 5,00, extra HS code € 5,50,
  handling fee extra container boven 3 per B/L € 7,50.
- Transport: uithalen terminal RTM – checkpoint – Ter Maten Bunschoten-Spakenburg
  – leeg retour, € 490,00 per container. Dieseltoeslag 13% (januari 2026).
  Wachturen € 62,50 per uur.
- NVWA per kg, min € 82,62 en max € 633,42.
- THC, ISPS, delivery order en terminaltoeslagen gaan net net: de
  rederijkosten worden uit de inkoop overgenomen, de rest bij net net per outlay.

De offerte noemt geen kopie-CHED, geen toeslag na 17:00 en geen Gen-Set. Die
velden staan daarom niet in het venster van Ter Maten. Een klant zonder die
tarieven kan nu zo worden ingesteld. Een optie kan voortaan ook standaard op een
aantal staan, als er geen preset is die iets anders zegt.

## 9.30.1

**Maasvlakte-toeslag telde niet mee in de diesel van zijn rit.** Sinds 9.30.0
heeft elke rit een eigen dieselpercentage, maar de toeslag Maasvlakte
Terminals (en een vaste Maasvlakte-toeslag in het template) bleef op het
standaardpercentage staan. VB Food, Rhenus → FLX hub op 44%: de diesel werd
254 × 44% = € 111,76, met de 83,00 Maasvlakte apart tegen de standaard,
in plaats van (254 + 83) × 44% = € 148,28. Een terminaltoeslag hoort bij een
rit en krijgt nu het percentage van die rit: van de rit die exclusief die
toeslag geprijsd is, anders van de eerste rit, die van de terminal vertrekt.
Alleen zonder rit valt hij terug op de standaard. Met één percentage voor alle
ritten verandert er niets.

## 9.30.0

**Een aantal bij elk optioneel document.** De optionele documenten en
toeslagen waren een vinkje, dus altijd één stuk. Een rit terminal → keurpunt →
Rhenus → Nijkerk heeft drie T-documenten, en dat was niet in te voeren. Naast
elk vinkje staat nu een aantal: aanvinken zet het op 1, een aantal typen vinkt
het aan, 0 zet het uit. *T1 van keurpunt naar bestemming* × 2 wordt één regel
met aantal 2. Opgeslagen presets werken gewoon door, als aantal 1.

**Dieseltoeslag per rit.** Er was één dieseltoeslag voor alle ritten samen,
terwijl de ene rit op 43% kan staan en de andere op 44%. Bij *Toll, Maut &
diesel per rit* heeft elke rit nu een eigen dieselveld. Leeg betekent de
standaardtoeslag, die als grijze tekst in het veld staat. Ritten met hetzelfde
percentage delen één dieselregel, net als eerst. Bij verschillende percentages
komt er een regel per percentage, met de ritten erachter: *DIESELTOESLAG 43%
(…) - Via keurpunt naar Rhenus* € 105,00 en *DIESELTOESLAG 44% (…) -
Barneveld/Nijkerk/Woudenberg/Hansweert* € 186,18. De controle op een
percentage dat onder wat al in het tarief zit ligt, kijkt nu naar elk
percentage.

## 9.29.0

**Rederijkosten gaan vanzelf mee naar de omzet.** Wat een rederij in rekening
brengt — THC, admin fee, security, container protect — wordt net net
doorbelast, en stond dus al als kostenregel op de zending voordat iemand de
omzet boekte. Toch moest elk bedrag in het omzetformulier opnieuw worden
ingetypt. Nu leest de extensie de Costs-regio van de zending zodra die in beeld
is, en onthoudt ze per zending. Wie daarna via Create bij Revenues het
omzetformulier opent en op **Start template** drukt, ziet onder *Net net per
outlay* een blok **Rederijkosten uit de inkoop**: elke kostenregel van een
rederij, aangevinkt, op zijn eigen grootboek (4959 THC, 4983 admin fee, …) en
tegen het bedrag van de inkoop. Omschrijving en bedrag zijn aan te passen, en
wat niet doorbelast moet worden vink je uit.

Alleen regels van een rederij gaan mee: transport, coldstore en de andere
kosten hebben een tarief in de offerte en worden niet overgenomen — het blok
zegt hoeveel van zulke regels er op de zending stonden. Een regel waarvan het
grootboek niet herkend is, staat op *Extra Costs* met een vraagteken.

De kosten horen altijd bij de zending van het formulier: herkend aan het
bookingnummer of het zendingnummer. Zegt het formulier niet bij welke zending
het hoort, dan staan de kosten van de laatst geopende zending er met een
waarschuwing, en uitgevinkt. Toonde de Costs-regio niet alle regels, dan
staat dat erbij. Staat dezelfde kostensoort ook nog met de hand bij net net,
dan waarschuwt het controlescherm dat hij dubbel doorbelast wordt. Presets
bewaren deze regels nooit: ze horen bij één zending. `fiton.costs()` laat zien
wat er per zending gelezen is.

## 9.28.0

**Eén factuur voor twee containers: de kosten worden verdeeld.** Maersk zet
twee containers van één B/L op één factuur: de kostenregels als één tabel —
*Container Protect Essential 2 CNT 28,00*, *Terminal Handling Service 2 CNT
385,00*, *Documentation fee 1 DOC 50,00* — en de containers eronder in een
lijstje, zonder bedrag. Het blok kosten opende zonder container, en de eerste
container op de pagina (MMAU1266089) kreeg daarna de hele factuur: € 876,00 op
één zending, en MNBU3733010 niets.

Elke container is in FitOn een eigen zending, dus staat er één blok kosten
tegenover twee of meer containers op eigen regels, dan wordt het blok nu over
alle containers verdeeld: een aantal dat een veelvoud is van het aantal
containers wordt uitgedeeld (twee keer € 385,00 wordt één per container), en
elke andere regel — de ene documentation fee — gaat in gelijke delen, met
*(1/2)* achter de omschrijving zodat op de boeking te zien is waarom er € 25,00
staat en geen € 50,00. De delen tellen samen nog altijd op tot de factuur, en
de controle tegen het totaal blijft gewoon staan. In het inleesvenster staat bij
elke zending *factuur gedeeld met …*.

Een blok waarvan de regels zelf een container noemen — een demurragefactuur
die per regel de box vermeldt — is van die container en wordt niet verdeeld;
een factuur met één container leest precies als eerst. De factuur van het
voorbeeld leest nu als MMAU1266089 € 438,00 en MNBU3733010 € 438,00, samen
€ 876,00, gelijk aan het totaal.

## 9.27.0

**Container onbekend in FitOn: dan op ons eigen zendingnummer.** Een ONE-factuur
strandde op *FitOn meldt "no data found" voor dit containernummer*, terwijl
diezelfde factuur onder CUSTOMER'S REFERENCE ons zendingnummer 1002002093
noemt. De zoekroutine probeerde alleen de container en gaf op. Meldt FitOn nu
"no data found" op de container en noemt de factuur een zendingnummer van ons,
dan wordt daarop gezocht voordat de regel als niet gevonden wordt afgedaan.

**ONE-factuur: factuurnummer en omschrijvingen.** Het factuurnummer werd niet
gelezen: ONE zet *INVOICE NUMBER* op één regel, daaronder de adresregel van de
kolom ernaast, en pas twee regels lager het nummer. De zoeker kijkt nu twee
regels onder een label, in dezelfde kolom. De omschrijvingen sleepten de PER-
kolom en het tarief mee (*TERMINAL HANDLING CHARGE (D) BX 370.000*): een
eenheidswoord als *BX* of *BL* telde als tekst, en een eenheid vóór zijn tarief
werd niet als kolom gezien. Allebei verholpen. En een naam die op een voorzetsel
afbreekt — *CONTAINER MANAGEMENT FEE FOR* met *DISCHARGE* onder het bedrag — neemt
dat woord nu mee, net als eerder al bij een woord in kleine letters. De factuur
leest als vier regels op SZLU9744789, € 473,00, gelijk aan het totaal; de acht
andere facturen bij de hand lezen precies als eerst.

## 9.26.1

**Hapag-Lloyd stond op € 65,00 met vier regels van € 495,00.** De twee blokken
van die factuur worden sinds 9.26.0 samengevoegd tot één zending, maar het
zendingtotaal was al eerder in de keten bepaald en ging niet mee. Het
samengevoegde blok krijgt nu zijn eigen totaal: € 495,00, gelijk aan de factuur.
Bij alle acht facturen bij de hand is het zendingtotaal nu de som van de regels.

## 9.26.0

**Hapag-Lloyd en Yang Ming worden gelezen.** Van Hapag-Lloyd kwam alleen de
voettekst binnen, van Yang Ming stonden de bedragen in de kop. Allebei zat in de
PDF-lezer zelf, niet in de kostenherkenning:

- Hapag-Lloyd breekt tekstregels binnen de tekst af met een backslash gevolgd
  door een regeleinde. De lezer nam die escape niet aan, en daarmee viel elke
  regel met zo'n afbreking weg — de hele factuur, op de voettekst na.
- Yang Ming schrijft elke kostenregel met de PDF-operator `'` ("volgende regel,
  toon tekst"). De lezer kende alleen `Tj` en `TJ`, waardoor de regelpositie
  nooit opschoof en alles erna op de verkeerde hoogte belandde. `'` en `"`
  worden nu gelezen.
- Hapag-Lloyd zet elke regel in een vaste-breedte-letter als één tekst, met
  de kolommen door spaties uit elkaar: *ADMIN FEE DEST      65,00 EUR    1 BIL*.
  Zo'n tekst wordt nu op elke reeks spaties in cellen geknipt, geplaatst op
  tekenpositie, zodat de bedragen een kolom vormen zoals op elke andere factuur.

En wat daarna nog overbleef: de titel *I N V O I C E  NO.:* met gespatieerde
hoofdletters wordt dichtgeschoven voor het factuurnummer; een dubbele punt in
een eigen cel tussen *Invoice No.* en het nummer wordt overgeslagen; een
crediteurnaam die met letterspatiëring is gezet (*Y AN G M I N G*) wordt
herkend door spaties en punten weg te laten; een document met precies één
container geeft die ook aan een blok kosten dat vóór de containerregel staat
(Hapag-Lloyd zet *ADMIN FEE DEST* boven *HLBU 9066045*); en *TMNL SECURITY
DEST* en *EQUIPM.MAINTEN.FEE* kennen hun grootboek (4985 en 4984).

Hapag-Lloyd leest nu als vier regels op HLBU9066045, € 495,00; Yang Ming als
vijf regels op YMLU5470952, € 507,00; allebei exact gelijk aan het
factuurtotaal, met factuurnummer en crediteur. De zes andere facturen bij de
hand lezen precies als eerst.

## 9.25.6

**Dezelfde factuur twee keer ingesleept.** Een rapport van 15 facturen telde
7557036174 twee keer: dezelfde nota onder twee bestandsnamen. De eerste boekte
MNBU0363247, de tweede trof de regel aan en werd overgeslagen met "staat al op
deze zending" — correct, maar verwarrend. Het inleesvenster herkent dat nu:
een document met hetzelfde factuurnummer en hetzelfde totaal als een eerder
ingelezen document staat uit, met de melding dat het dezelfde factuur nog een
keer is. Aanvinken kan altijd. En gebeurt het toch, dan zegt het rapport wat er
gebeurde: *Factuur 7557036174 is twee keer ingelezen; de kosten van MNBU0363247
zijn bij de eerste geboekt.*

## 9.25.5

**"Staat al op deze zending" terwijl de run hem net boekte.** Een zending komt
alleen op *Overgeslagen* als het factuurnummer al op de zending stond vóórdat er
geboekt werd — een zending die in de run zelf geboekt is, wordt nooit daarna nog
overgeslagen. Het gebeurt wel als een factuur dezelfde container twee keer noemt:
de eerste vermelding boekt de kosten, de tweede treft ze aan en wordt
overgeslagen, en het rapport zei dan alleen "staat al op deze zending". Dat leest
alsof de run niets gedaan heeft. Nu staat er wat er gebeurde: *MNBU0363247 staat
twee keer op factuur 7557036174; de kosten zijn bij de eerste vermelding geboekt*.
Staat er nog steeds "staat al op deze zending", dan stond hij er echt al — uit een
eerdere run of met de hand.

## 9.25.4

**CMA CGM-omschrijvingen.** CMA CGM zet de naam van een kostenregel op een eigen
regel boven de kolommen — *Container maintenance Fee at destination* boven
*40RH C C2 1 UNI* — en het afgebroken laatste woord (*destination*) nog onder
het bedrag. De regel zelf zei dus niets, de naam kwam er alleen vóór als hij
een grootboek opleverde, en het losse woord raakte kwijt: *Terminal Handling
Charge (DTHC) at - 40RH C*, en *40RH C C2* op Diversen. Zegt een regel zelf
niets, dan is nu de dichtstbijzijnde regel met woorden erboven de naam, met of
zonder grootboek, en vervangt die de kolommen in plaats van ervoor te komen. Een
naam die op *at* afbreekt krijgt het kleine-letterwoord onder de cijfers erbij.
De factuur leest nu als *Terminal Handling Charge (DTHC) at destination*,
*Container maintenance Fee at destination* (op 4984 Equipment Maintenance),
*Container inspection & Survey Fee at destination* en *Documentation Fee at
destination*; bedragen en totaal ongewijzigd. De andere vier facturen bij de
hand lezen precies als eerst.

## 9.25.3

**Een container met het aantal erachter werd geen container.** Samskip schrijft
*HMMU5493213 1 x 40ft Reefer Container*, en het patroon voor een containernummer
stond na de zeven cijfers nog een los cijfer toe — bedoeld voor schrijfwijzen
als *CGMU 803082/7*. Het aantal werd zo een achtste cijfer, HMMU54932131 is geen
container, en de enige container op de factuur werd niet gevonden. Het patroon
is nu strikt: zeven cijfers, óf zes en een los controlecijfer.

Daarbij telt nu het controlecijfer van ISO 6346 mee: staan er op een pagina
twee nummers die op een container lijken, dan wint het nummer dat klopt. Het is
geen poortwachter — een rederij kan er een verkeerd afdrukken, en een eenzaam
nummer telt ook zonder — maar wel de doorslag waar een factuurnummer of
boekingsnummer dezelfde vorm heeft.

## 9.25.2

**De nacontrole leest de lijst onder het formulier, niet de zending opnieuw.**
In 9.25.0 werd elke zending na het boeken opnieuw opgezocht om de kostenregels
na te lezen — een extra zoekopdracht per zending. Dat is niet nodig: na de
laatste Create komt het formulier leeg terug met daaronder de lijst van alle
regels op de zending, dezelfde lijst waar de teller "row(s) 1 - 3 of 3" bij
hoort. Die wordt nu direct gelezen, tegen een nulmeting van dezelfde lijst bij
de start van het boeken, zodat rijen van een andere factuur nooit voor de onze
doorgaan. Elke regel wordt op bedrag en factuurnummer teruggevonden; ontbreekt
er een, dan staat de zending als *onvolledig* in het rapport en het dashboard,
met de regels erbij. Het vinkje en de heropen-lus uit 9.25.0 zijn weg.

## 9.25.1

**Omschrijvingen zonder de kolommen erachter.** Maersk sluit elke regel af met
zijn tariefkolommen — *Documentation fee - Destination 1 DOC EUR DK VAT 0%* — en
dat kwam zo op de boeking. De opschoning stript de aantal-, eenheid-, valuta- en
btw-kolommen van achteren, maar strandde meteen op *0%*. Percentages, het
btw-woord en de landcode (*DK*, *NL*) gaan nu ook, met een grens: het btw-woord
en de landcode alleen als wat ervóór staat óók een kolom is, zodat *Import VAT*
gewoon *Import VAT* blijft. Het geldt voor elke leverancier die zo'n staart
schrijft; de drie facturen bij de hand lezen als *Documentation fee -
Destination*, *Terminal Handling Service - Destination* en *Container Protect
Essential*, met dezelfde bedragen en totalen als eerst.

## 9.25.0

**Na het boeken wordt de zending nagelezen.** Een Maersk-factuur van drie regels
(€ 463,00) kwam in het rapport als volledig geboekt, terwijl er één regel op de
zending stond: FitOn weigerde de eerste twee omdat het btw-bedrag leeg was, en de
run merkte dat niet. Daar zaten twee gaten:

- De opslagcontrole leest "row(s) 1 - 3 of 3" onder het formulier. Op een
  zending zonder kosten staat daar "no data found", en dat las als *onleesbaar*
  — dus geen controle, en de volgende regel werd over de geweigerde heen getypt.
  Dat is nu nul regels, en de eerste regel wordt net zo gecontroleerd als de rest.
- Het btw-bedrag hoort de pagina zelf uit te rekenen. Blijft het leeg bij de
  0%-code, dan wordt het nu op 0 gezet voordat er op Create wordt geklikt.

En het sluitstuk: na het boeken wordt de zending opnieuw opgezocht en worden de
kostenregels nagelezen, regel voor regel, tegen wat erin ging. Rijen die er vóór
de run al stonden tellen niet mee. Staat alles erop, dan is de zending geboekt;
zo niet, dan staat ze als *onvolledig* in het rapport en het dashboard, met
precies de regels die ontbreken. Het kost per zending één extra zoekopdracht; het
vinkje *Na het boeken de zending opnieuw openen en controleren* staat standaard
aan en is per run uit te zetten.

**Een half geboekte factuur is opnieuw in te slepen.** Tot nu toe was een zending
waar het factuurnummer al op stond "al geboekt", ook als er één regel van de drie
stond. Nu wordt per regel gekeken welke er al is — op bedrag, op de rijen met dat
factuurnummer, en twee regels van € 8,50 hebben twee rijen nodig — en alleen wat
ontbreekt wordt geboekt. Staat alles er al, dan wordt de zending overgeslagen
zoals eerst.

## 9.24.0

**Kostenregels zijn aan te passen voor het boeken.** Wat de parser leest is niet
altijd wat geboekt moet worden, en tot nu toe waren er dan twee smaken: het
verkeerde boeken, of helemaal niets. In *Gevonden kosten* staat nu achter elke
regel een ✎: omschrijving, grootboek en bedrag zijn te wijzigen, een regel is te
verwijderen en er is er een toe te voegen. Het totaal wordt daarna opnieuw tegen
de factuur gecontroleerd — komt het uit, dan is de factuur geverifieerd; zo niet,
dan blijft *Toch boeken* nodig. Een gekozen grootboek gaat vóór elke regel en
komt zo ook in het eindrapport en het dashboard terecht.

**Een ONE-demurragefactuur van € 190 kwam binnen als € 570.** De regel SUM en de
regel *Ex.Rate: 1.00000 Sub Total* werden allebei als kosten gelezen. SUM telt nu
als totaal, en een omschrijving die *eindigt* op een totaalwoord ook — de
wisselkoers ervoor verborg het woord. *Lump sum* blijft een kostenregel.

De regel zelf heette *R5 13 Sep 2026 15 Sep 2026 13 Sep 2026 14 Sep 2026 2 1 - 5
190.000* en viel op 4930 Trucking. Data zijn geen woorden, dus zo'n omschrijving
telt nu als leeg, en dan wordt de kostensoort genomen die de factuur bovenaan
noemt: *Charge: DMIF(DEMURRAGE INBOUND LADEN CONTAINER)*. Dat boekt op 4934
Demurrage, en de factuur leest als één regel van € 190,00, gelijk aan het totaal.

## 9.23.0

**Het dashboard groepeert per inlezing.** Wie 34 facturen in één keer inlas,
kreeg 34 losse regels in het dashboard, tussen de regels van collega's door. Elke
inlezing is nu één dossier: één regel met wanneer, door wie, hoeveel facturen,
een balkje met geboekt / deels / mislukt, het totaalbedrag en het resultaat. Klik
erop en de facturen klappen eronder uit; klik op een factuur en rechts staat wat
er geboekt is, per zending, met de PDF erbij zoals eerst.

Daarvoor krijgt elke inlezing in de extensie een eigen id, die met elk
factuurrapport meegaat. Rapporten van vóór deze versie hebben dat id niet, maar
dragen wél het starttijdstip van de run mee — daarop worden ze alsnog tot
dossiers gevouwen, dus ook wat er al staat wordt overzichtelijk. Er hoeft niets
aan Supabase te veranderen: het id zit in het detail-veld dat er al was, en het
dashboard leest het daaruit.

**Het dashboard zelf is opnieuw ingedeeld.** Rustiger: dossiers links, het
detail rechts, en per dossier een overzicht met wat aandacht nodig heeft — de
facturen die niet of maar deels geboekt zijn, met de reden, om direct op door te
klikken. De filters *Volledig geboekt / Deels / Niet gelukt* werken nu op het
dossier. Zoeken vindt een factuur, crediteur, zending of container en opent het
dossier waar die in zit, met de treffers gemarkeerd, zodat je ziet met welke
inlezing hij meekwam. Een dossier waarvan nog niet alle rapporten binnen zijn —
een pc die het dashboard even niet kon bereiken — zegt hoeveel er nog komen.

## 9.22.1

**Cosco-facturen werden niet gelezen.** Een Cosco-factuur gaf *Geen kostenregels
herkend in dit document*, terwijl er zes kostenregels en een totaal op staan.
Cosco schrijft zijn tekst met een tweebytes-lettertype (Identity-H), maar als
gewone `( … )`-strings in plaats van als hex — en alleen hex-strings gingen door
de glyph-tabel van het lettertype. Daardoor kwam ORIGINAL binnen als `25,*,1$/`,
en de bedragen als stuurtekens: geen letters, geen bedragen, geen regels. Zo'n
string gaat nu ook door de tabel, en alleen wanneer élk tekenpaar erin staat,
zodat een lettertype met enkelbyte-codes en een eigen tabel er niets van merkt.
Daarbij worden nu ook de `\b`- en `\f`-escapes gelezen, want bij Cosco zijn dat
de glyphs voor `%` en `)`.

**Het factuurnummer rechtsboven.** Cosco zet *INVOICE NO.* in een kader met het
nummer ernaast, anderhalve punt hoger op de pagina — voor ons een andere regel —
terwijl lager in de goederenomschrijving het eigen factuurnummer van de shipper
staat (`INVOICE NO: 912601382`). Als platte tekst werd díé het eerst gevonden.
Een cel die precies het label is, met een factuurnummer als eerstvolgende cel op
dezelfde regel van de pagina, is nu wat het document zelf zijn factuurnummer
noemt, en gaat vóór elk patroon in de tekst: 3086658819.

**Omschrijvingen sleepten de kolommen mee.** `Port Security Charge 1 8.5000 EUR
1.00000 0%` in plaats van `Port Security Charge`: de volle regel won van de korte
door de drie letters van EUR. Een valutacode telt niet meer als tekst.

**Grootboek.** Cosco's `CUSTMS INSP FEE` gaat naar 5105 Customs Inspection en
*Secure Release Fee* naar 4945 Documentation Fee; de andere vier vielen al goed
(Port/Carrier Security Charge op 4985, DEST TRML HANDLG op 4959, DEST. DOC FEE op
4945). De factuur leest nu als zes regels op container OTPU6156590, € 418,00,
exact gelijk aan het totaal op de factuur.

## 9.22.0

**Het eindrapport is er een om door te sturen.** Kopiëren gaf een rij
tab-gescheiden velden — prima voor Excel, maar niet iets dat je aan de
boekhouding mailt. Er komt nu een uitgeschreven rapport uit, op een vaste breedte
zodat het een plakbeurt in een mail of een ticket overleeft:

- een kop met factuur, crediteur, factuurtotaal, wie hem inlas, wanneer en hoe
  lang het duurde;
- een resultaatblok met geboekt, overgeslagen en niet gelukt — elk met zijn
  aantal én zijn bedrag, want een aantal alleen zegt niet of er nog € 4.000 op
  een mislukking staat;
- bij meerdere facturen in één run een regel per factuur met wat ervan geboekt
  is;
- en daarna elke zending onder het kopje van wat ermee gebeurd is, met z'n
  kostenregels eronder — in plaats van één platte tabel waarin een overgeslagen
  regel er hetzelfde uitziet als een geboekte.

**En in het Engels.** Naast *Kopieer rapport* staat *Copy in English*: hetzelfde
rapport, vertaald, met Engelse getalnotatie en Engelse datums. Ook de reden
waarom een zending is overgeslagen of niet gelukt — die wordt nu naast de
Nederlandse zin als code vastgelegd, zodat het Engelse rapport er zijn eigen zin
van maakt in plaats van er "geen zoekresultaat" in te laten staan.

**Het rapport op het scherm** toont in de samenvatting per uitkomst ook het
bedrag, en een factuur waarvan de leverancier geen nummer afdrukt is nu aan zijn
bestandsnaam te herkennen in plaats van aan een streepje.

## 9.21.1

**Een wegzending op een dienstenspecificatie werd overgeslagen.** Lineage zet bij
een wegzending een trailernummer waar bij een zeezending een container staat —
`Ref.: 2002003905 Container: 21026` — en 21026 bewijst met z'n vorm niets, dus er
werd geen eenheid herkend en geen blok geopend. De kosten van die zending vielen
daardoor bij het blok erboven: € 404,70 aan wegkosten werd meegeboekt op
zeezending 1002002053, die daarmee op € 1.091,48 uitkwam in plaats van € 686,78.
Een regel zonder bedrag die een van onze eigen zendingnummers noemt, opent nu een
eigen blok.

Daarbij hoort: een container die één keer in de kop staat geldt alleen voor het
hele document als géén enkel blok er zelf een noemt. Op een specificatie waar elk
blok z'n eigen container draagt, zou het blok met een trailer anders de eerste
container van de pagina krijgen en als díé zending worden opgezocht.

**Tonnages verloren hun derde decimaal.** `22,862 Ton` werd `22,86`, en daarmee
klopte de regel niet meer: 22,86 × 13,77 is € 314,78, terwijl de factuur € 314,81
zegt. Een aantal wordt nu op drie decimalen bewaard — een tonnage wordt tot op de
kilo gewogen. Op de specificatie waar dit op viel kloppen nu alle 47 regels:
aantal × stuksprijs is precies het bedrag op de factuur.

## 9.21.0

**Facturen die verkeerd gelezen werden.** Allemaal gevonden op echte facturen,
en na elke wijziging zijn alle facturen die we bij de hand hadden opnieuw door
de oude en de nieuwe versie gehaald om te zien dat er niets anders meeschoof.

*MSC.* Een factuur van € 600 kwam binnen als € 1.800: hetzelfde bedrag drie
keer geteld. MSC zet een label en zijn bedrag op één regel, maar met de
basislijnen een halve punt uit elkaar, en regels worden op die basislijn
gegroepeerd — het label belandde in een regel zonder bedrag en het bedrag in een
regel zonder label, waar het als kostenregel werd gelezen. Staat er nu een
totaal-label naast een bedrag op dezelfde regel, dan is dat bedrag van dat label.
En een regel die een btw-percentage noemt is de btw-specificatie, nooit een
kostenregel.

*Containers en zendingen.* Het containernummer kwam als `SZ LU 9491905` uit de
PDF — de lettercode komt in stukjes uit de tekstlaag — en werd zo helemaal niet
als container herkend, dus er werd niets opgezocht. De letters mogen nu uit
elkaar staan. Daarnaast werd alleen de éérste containerkandidaat op de pagina
getest: een factuurnummer als `NLIC0129529` is óók vier letters en zeven cijfers,
en daar hield het zoeken op, waarna een heel blok kosten geen zending had om bij
te horen. Alle kandidaten worden nu getest.

*Wat een shipmentnummer is.* Een kostenregel wordt altijd op een zending met
1002, 2002 of 3002 geboekt. Dat is nu ook wat geaccepteerd wordt. Daarvóór gold
"100 gevolgd door van alles", waardoor het klantnummer van MSC — dat op élke
factuur van ze staat — voor een shipment id werd aangezien en al hun facturen
onder een nummer werden gezocht dat FitOn niet heeft.

*Zoeken.* In Forwarding > Search wordt gezocht op containernummer of B/L, dus
die twee komen eerst; de rest is wat overblijft als een factuur geen van beide
noemt.

*Aantal × stuksprijs.* Een MSC-opslagregel leest "from 18/08/2026 to 27/08/2026",
en 18 × 27 is precies € 486,00 — het bedrag van de regel. Die werd dus geboekt
als 18 stuks à € 27,00. Datums tellen niet meer mee als aantal of prijs. Echte
aantallen blijven staan: 5 × € 320,00 op een Maersk-regel, 24 pallets × € 18,63
op Lineage, 7 dagen × € 42,00 op een regel die z'n datumbereik ernaast draagt.

*Een boeking van € 0,00.* Een zending kan zonder kostenregels overblijven — als
z'n enige regel het factuurtotaal blijkt te zijn, of een herhaling van iets dat
al geteld was. Wat overbleef was een container zonder regels, en die werd alsnog
geboekt. Zo'n zending gaat er nu uit.

*Een halve factuur overgeslagen als dubbele van zichzelf.* Twee blokken voor
dezelfde container werden apart gehouden tenzij hun referenties exact gelijk
waren. Een blok dat géén referentie noemt werd daardoor een eigen zending, apart
geboekt, waarna de tweede helft werd geweigerd omdat het factuurnummer inmiddels
op de zending stond. Een blok zonder referentie splitst een container niet meer;
twee verschillende referenties nog steeds wel.

*OOCL.* Een factuur van € 60,00 kwam binnen als € 180,00. Erachter zit een
Reefer Power and Monitoring Notice die datzelfde bedrag vier keer herhaalt.
Regels onthouden nu van welk vel ze komen: kloppen de kosten samen met geen
enkel totaal uit het document, maar kloppen de kosten van één vel wél met een
totaal op dat vel, dan is dat vel de factuur en is de rest bijlage. Dat gebeurt
alleen bij een document dat toch al niet klopte.

*ONE.* Boekte z'n terminal security als "DISCHARGE", op Diversen. ONE zet de
omschrijving náást de bedragen met de basislijnen een halve punt uit elkaar, en
de regel erbóven is de doorgelopen omschrijving van de vórige kostenregel — er
werd alleen omhoog gekeken. Tekst op dezelfde basislijn wint nu.

*Grootboeken.* Een rij kolomkoppen is geen kostensoort meer (`CHARGE DESCRIPTION
BASIS RATE CUR VAT%` wees een grootboek aan puur door het woord VAT erin).
Noemt een regel zelf geen kostensoort, dan wordt het dichtstbijzijnde kopje
erboven dat dat wél doet ervoor gezet — zo boekt MSC "Plug In" op 4955 Special
Equipment en "Storage" op 4933 Storage Charges, in plaats van allebei op
Trucking Costs. OOCL's `RF PWR AND MONITOR CHRG` is hetzelfde als MSC's
"Plug In" en gaat mee naar 4955; daardoor verhuist ook CMA CGM's "Terminal
Reefer Monitoring at destination" van Diversen naar 4955.

**Het shipmentnummer in het eindrapport.** Per zending staat er nu bij op welk
dossier de kosten terecht zijn gekomen, gelezen van de zendingspagina zelf
(`P606_BOOKING_NO_DISPLAY` voor zee en lucht, `P3701_BOOKING_NO_DISPLAY` voor
weg) — de factuur noemt dat nummer nooit. Het staat in de rapporttabel, in
"Rapport kopiëren" en in het dashboard, waar het de referentie van de factuur
vervangt.

**Versiecontrole.** Een mislukte controle meldde zichzelf als "geen bron
ingesteld" en liet de foutmelding die het verklaarde ongebruikt; de
instellingenpagina zei daarnaast "je hebt de nieuwste versie" in het groen
naast de rode melding dat de controle mislukt was. Verder worden de
releasenotities en de link nu ontdaan van opmaak voordat ze getoond worden, kan
één vertypte regel in `releases` de controle niet meer voor de hele afdeling
breken, en zegt `fiton.version()` eindelijk ook óf je de nieuwste versie draait
in plaats van alleen welke je hebt.

## 9.20.0

**Meerdere facturen tegelijk inlezen.** Sleep zoveel PDF's op de scanner als je
wilt — een stapel containernota's van dezelfde rederij gaat in één keer. Elke
factuur houdt zijn eigen factuurnummer, crediteur en totaalcontrole; er wordt
niets tussen ze gedeeld, dus twee nota's van dezelfde rederij overschrijven
elkaars crediteur niet meer. Alle zendingen komen in één werklijst, en elke
regel wordt geboekt met het factuurnummer en de crediteur van de factuur waar
hij op stond. Dat geldt ook voor de dubbelcontrole en de omschrijving.

Het eindrapport groepeert per factuur, en het dashboard krijgt één regel per
factuur in plaats van één voor de hele stapel: er wordt op factuurnummer
gezocht, en een regel die er drie omvat is onder geen van drieën te vinden.

**Versiecontrole.** Automatisch bijwerken werkt alleen als de extensie uit de
Web Store of van een `update_url` komt; zolang dat er niet is kan een collega
maanden achterlopen zonder dat iets dat zegt. De extensie vraagt nu zelf elke
zes uur aan het gedeelde project welke versie de huidige is, en laat het zien in
de popup, in de instellingen en in het paneel op de pagina zelf. Er wordt niets
gedownload of geïnstalleerd — het meldt alleen dat je achterloopt.

Een versie aankondigen is één regel in `releases` (zie `supabase/README.md`).
Staat daar niets, dan wordt de nieuwste versie afgeleid uit de rapporten, die
al vertellen op welke versie ze draaiden. Wie geen Supabase gebruikt, kan in de
instellingen een eigen JSON-bestand opgeven.

Verder: `fiton.readFile()` leest meerdere bestanden en zet er één regel per
bestand bij, `fiton.version()` zegt nu niet alleen wat hier draait maar ook of
dat de nieuwste is, en `fiton.marks()` werkt eindelijk ook vanuit de console van
de pagina zelf — dat stond wel in de README, maar de brug naar de pagina kende
het commando niet.
