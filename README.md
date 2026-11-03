# FitOn Invoice Automation — Chrome extension

Books revenue **and cost** lines on FitOnPortal from per-client rate templates.
Everything is reviewed and editable before a single line is written.

- `manifest.json` — extension definition, and the `update_url` that drives auto-updates
- `content/invoice.js` — the whole tool: rate tables, config dialog, review screen, booking loop
- `content/pdf-crypto.js` — decryption and glyph tables for PDFs that hide their text
- `content/shipment.js` — "Shipment inlezen": shipping documents → a new sea shipment (P605 → P890), and a missing vessel in Vessel Control (P579)
- `ui/shipment-tasks.js` — what Gemini is asked for a shipment: the documents, and the vessel looked up on Google
- `content/page-debug.js` — the `fiton.*` console commands, injected into the page
- `background.js` — install/update handling, the version check, and sending reports (with the PDF) to Supabase
- `ui/version.js` — comparing version numbers, shared by the worker, popup and settings
- `ui/expected-rates.js` — the expected-cost rates and the carriers with their rates (storage, export), shared by the settings and the content script
- `supabase/` — `setup.sql` for the shared Supabase project (reports, PDFs, released versions), and how to connect (its own README)
- `dashboard/` — the older self-hosted dashboard server; **not part of the extension**
- `ui/options.html|js` — settings, field mappings, remote rates URL, dashboard connection; `options-nav.js` switches its sections, `options-expected.js` edits the expected-cost and carrier rates, `options-learned.js` shows what was learned
- `ui/dashboard.html|js` — the shared dashboard, read straight from Supabase
- `ui/supabase.js` — the Supabase calls shared by the worker, settings and dashboard
- `ui/popup.html|js` — status, the dashboard, and a manual update check
- `updates.xml` — self-hosted update manifest
- `build.sh` — packs a `.zip` and optionally a signed `.crx`

---

## 1. Try it locally

1. `chrome://extensions` → turn on **Developer mode**
2. **Load unpacked** → select this folder
3. Open a FitOnPortal revenue page — the panel appears bottom right

Local loading ignores `update_url`, so this is for testing only.

---

## 2. Reading invoices in

Panel → **Facturen inlezen** (on Forwarding > Search). Drop **one or more** PDFs
on it: a stack of container notes from the same carrier goes in one go.

Each document keeps its own invoice number, creditor and totals check — nothing
is shared between them, so two notes from the same carrier do not overwrite each
other's creditor. Every shipment found across all of them lands in one worklist,
and each line is booked with the invoice number and creditor of the invoice it
came from. Tick per shipment, per invoice, or the lot.

Afterwards the end report groups per invoice, and the dashboard gets **one row
per invoice** rather than one for the batch — it is searched by invoice number,
and a row covering three of them would be findable under none. Every row carries
the id of the batch it was read in with, and the dashboard folds them back into
**one dossier per batch**, with the invoices inside it.

### Gemini leest mee (optional)

Settings → **Gemini**: switch it on, paste an API key from Google AI Studio and
pick a model ("Modellen ophalen" lists what the key may use). Every PDF read in
then also goes to Gemini, from the service worker, which holds the key
(`ui/gemini.js`). The import window compares both readings per shipment:

- **the same** → our own reading stays, *Gemini leest hetzelfde ✓*
- **different, and Gemini's reading holds** (its lines add up to the total, and
  that total, every amount and every container is printed on the document) →
  Gemini's reading is used and the differences are listed
- **different, and it does not hold** → our own reading stays, with the reason

A scanned PDF without text is read by Gemini alone. Either reading can be chosen
by hand, and booking waits until Gemini has answered. Pasted text is not sent.

Use a key from a Google project **with billing**: on a free key Google may use
what is sent to improve its products.

**On a free key** (Settings → Gemini → Modelkeuze *Automatisch*, the default),
`ui/gemini-budget.js` spreads the work over the free models: every task has
its own row of models (documents: Flash 3.x then Flash-Lite; invoices:
Flash-Lite 3.x first; vessel search: Gemini 2.5 only), the service worker
counts per model per minute and per day, waits when all are at their
per-minute limit, and keeps a model out until 09:00 (midnight Pacific) after a
daily 429. *Facturen meelezen: alleen bij twijfel* sends an invoice to Gemini
only for a scan, a total that does not add up, no invoice number, more than one
shipment, or a creditor Gemini has not confirmed yet. Settings → Gemini →
*Verbruik vandaag* shows what is left.

### Klanttemplate uit een offerte

In the panel, **+ Nieuwe klant uit offerte**: drop the offer (PDF) and Gemini
reads it into the parts of a client template (transport per destination with
Maut/Tol, documentation and inspection point, fixed lines, options, coldstore
and terminal rates per unit, diesel). The editor shows it all, every price
marked ✓ when it is printed in the offer's own text (⚠ when not, ? when the PDF
is only partly readable), with the ledger chosen per line. **Opslaan** puts the
client in the list, marked *· eigen*; it works like the built-in templates.
Own templates live per person in `chrome.storage.local` (`customClients`);
**Exporteren** / **Importeren** pass them on as a JSON file. Without Gemini,
**Leeg beginnen** opens the same editor empty.

---

## 2b. Shipment inlezen (P605)

Next to **Create [TE]** on page 605 sits **Shipment inlezen**. Drop the shipping
documents on it — bill of lading, health certificate, commercial invoice,
packing list, certificate of origin; one scanned PDF or several files.

1. **Gemini reads the documents** (needs the key under Settings → Gemini; the
   on/off switch there is about invoices and does not matter here).
2. **Gemini looks the vessel up on Google**: IMO (its check digit is verified),
   call sign, flag, departure from the port of loading, arrival at the port of
   discharge and the discharge terminal. Its sources are listed. The documents
   win where they say something themselves: the ETD is the B/L's *shipped on
   board* date.
3. **One review screen** with every value, editable. Values found on Google are
   marked. Checks: net above gross, more than one container, package counts
   that differ.
4. **Aanmaken** presses Create [TE], fills what the new P890 shows, presses
   **Create**, and fills the rest once the page is back. It never presses
   **Apply Changes**: the page shows green (filled) and red (not filled)
   fields, and a list of what was not found.

Choices made for you:

- Master BL with the carrier's SCAC in front (CMA CGM → `CMDU…`). The carrier
  is the line that issued the B/L, not necessarily the vessel's owner.
- The seal number comes from the health certificate (the B/L when there is
  none) and goes into **Shipper Seal Nr**.
- The order / PO number goes into Client, Consignee and Unload Reference.
- Carrier, Contractor and Shipping Agent get the same relation.
- Unload is the place of destination on the health certificate.
- Only the first container is filled; more are listed in the review.

**Popup lists** (vessel, ports, relations, terminal, unload address, customs
article) are filled the way a person does it: open, search, and take a row only
when exactly one row fits. When a name maps to a FitOn code (KUEHNE + HEITZ →
`KUHNDOR`), the code is remembered in this browser, both when the extension
finds it and when you pick it yourself before Apply Changes.

**The vessel lookup needs Google Search**, which has a quota per model family:
without billing it is 0 for Gemini 3 and newer, and Gemini 2.5 is no longer
available to new users. On such a key the review says once that the vessel
cannot be looked up, and the extension stops asking for a week (*Toch zoeken*
tries anyway). With billing (and *Deze sleutel heeft facturering* ticked) it
searches with the newest Flash models. **When the lookup still fails** (a 429), the
review says which limit it was and offers *Opnieuw zoeken*. Settings → Gemini →
*Zoeken via Google testen* checks a key; a reserve model has a quota of its own.

**A vessel FitOn does not know** stops the run with *Schip aanmaken*: that
opens Vessel Control (P579) in a new tab, fills name, IMO, call sign and
nationality, presses Create and closes the tab, after which the shipment tab
picks the vessel and carries on. An existing vessel opened on P579 is never
overwritten. *Zonder schip verder* skips it.

## 3. Cost lines

The revenue page field names are known and built in. The **cost page differs per
installation**, so it is mapped once, in the browser, without anyone reading HTML:

1. Open a cost entry page in FitOn
2. In the panel, click **Kosten**
3. Click **Velden leren**
4. Click each field as the blue bar asks for it — grootboek, aantal, prijs,
   omschrijving, btw, valuta, and the two buttons

Clicks are swallowed while learning, so pressing the Create button teaches its id
without submitting anything. The map is saved to `chrome.storage.sync`, so
colleagues signed into Chrome get it on every machine — and if you send them the
map, they never have to do this themselves.

The rate tables are sales prices. On the cost side use **Prijzen leegmaken** in
the review screen to blank them and type the actual supplier amounts, or work
from the *net net as per outlay* fields, which are already amount-entry.

Carrier charges go the other way by themselves. Whenever a shipment page shows
its Costs region, the extension keeps those lines for that shipment; the
revenue dialog then lists the carrier ones under *Net net per outlay* —
ticked, on their own ledger, at cost — before **Start template** books
anything. `fiton.costs()` shows what was read.

---

## 3b. Verwachte kosten

Op het kostenformulier zet **Verwachte kosten** de kosten die een zending gaat
maken alvast op de zending, met "VERWACHTE KOSTEN" in de omschrijving:
transport, keurpunt en rijkskeurloon volgens de inkooptarieven in
*Instellingen > Verwachte kosten*, en de THC volgens de rederijtarieven van
het carriertemplate. Open daarvoor eerst de zending, de containerpagina en de
booking, zodat terminal, checkpoint, losadres en rederij bekend zijn. De
tarieventabel staat per persoon in Chrome; geef hem door met Exporteren en
Importeren. Een dieselregel staat op € 0,01 met "NOG AANPASSEN".

Komt de echte factuur, dan wordt die gewoon geboekt. Het rapport zegt hoeveel
verwachte regels er nog staan, en die verwijder je met de hand.

---

## 4. Distribution with auto-updates

Two routes. Pick one before sharing anything.

### A. Chrome Web Store, unlisted (recommended)

Auto-updates work with no IT involvement and no signing keys to protect.
Unlisted means it does not appear in search — only people with the link can install.

1. One-off developer registration (a small fee applies)
2. `./build.sh` → upload the `fiton-invoice-<version>.zip` it writes
3. Set visibility to **Unlisted**, submit for review (usually a few days)
4. Share the link; Chrome updates everyone automatically when you publish a new version

Delete `update_url` from `manifest.json` for this route — the Web Store handles it.

### B. Self-hosted

Full control, no review wait, but **Chrome blocks self-hosted CRX installs
unless the extension is allowlisted by enterprise policy**. This route needs IT.

1. Generate a key once: `openssl genrsa -out key.pem 2048` — **back this up**;
   losing it means a new extension id and everyone reinstalling
2. `./build.sh key.pem` → produces `.zip` and `.crx`
3. Get the extension id from `chrome://extensions` after loading the CRX once,
   and put it in `updates.xml` as `appid`
4. Host `updates.xml` and the `.crx` on an internal HTTPS path
5. Point `update_url` in `manifest.json` at `updates.xml`
6. Ask IT to force-install via the `ExtensionSettings` policy with
   `installation_mode: force_installed` and your `update_url`

### Shipping a new version (either route)

1. Bump `version` in `manifest.json` — Chrome only updates when it **increases**
2. Route A: upload the new zip. Route B: rebuild the CRX, upload it, and update
   the `version` and `codebase` in `updates.xml`

Each version is also a GitHub release. `.github/workflows/release.yml` runs on
every push that changes `manifest.json`: when the version there has no release
yet, it builds the zip, publishes it as release `v<version>` (tagging that
commit) with that version's part of `CHANGELOG.md` as the notes. Download the
zip from the Releases page of the repository.

Chrome checks roughly every 5 hours. The popup's **Controleer op updates** forces
a check immediately, which is useful when you want everyone on a fix today.

### Is everyone on the current version?

Neither route above says anything while you are still on route zero — loading
the folder unpacked — and a colleague can then sit on a version from months ago
without a thing to tell them. So the extension asks as well, every six hours,
and shows it in the popup, in the settings and in the panel on the page itself.
Nothing is downloaded or installed by that check; it only says you are behind.

It asks the shared Supabase project (`supabase/setup.sql`, section 4). Announce
a version by putting one row in `releases`:

```sql
insert into public.releases (version, notes, url)
values ('9.21.0', 'MSC, OOCL en ONE worden goed gelezen', 'https://…');
```

With no row there, the newest version is derived from the reports themselves —
every booking run says which version it ran on, and a version counts once two
runs have carried it. So even without anyone maintaining that table, a colleague
who is behind finds out the first time someone else books on a newer one.

Not on Supabase? Settings takes the HTTPS URL of a JSON file instead:
`{"version": "9.21.0", "notes": "wat er nieuw is", "url": "https://…"}`.

---

## 5. Crediteuren bijwerken

Open een kostenregel in FitOn en klik in het paneel op **Crediteuren verversen**.
De extensie leest dan het crediteurvenster helemaal uit, inclusief "Show More",
en controleert de gelezen nummers tegen de crediteuren die ze al kent voordat er
iets wordt opgeslagen. Dit geldt per browser, dus elke collega klikt één keer.

Herkent de extensie een afzender niet — een dienstenspecificatie met alleen een
logo bijvoorbeeld — kies de crediteur dan zelf. Bij het boeken onthoudt ze het
logo, jullie klantnummer en het vaste deel van de factuurnummering, zodat
dezelfde afzender daarna vanzelf herkend wordt. `fiton.marks()` laat zien wat er
geleerd is.
Americold (klantnummer K240007) is al ingebouwd en hoeft niemand te leren.

Pas je bij het inlezen een grootboek of omschrijving aan, dan onthoudt de
extensie dat ook, per crediteur: de volgende keer staat het er vanzelf, als
*geleerd*. Leest ze een factuur verkeerd of niet, klik dan op **Opmaak
aanwijzen** en wijs één keer de kopregel, het bedrag, de omschrijving, het
einde van de tabel en het totaal aan. Elke volgende factuur van die crediteur
wordt dan zo gelezen, gecontroleerd tegen het totaal. Alles wat geleerd is
staat in de instellingen onder **Geleerd**, is daar te wissen, en gaat mee
met Exporteren.

---

## 6. Optioneel: gedeeld dashboard

Zonder dit blijft alles zoals het was: rapporten staan alleen op je eigen
machine. Met een gedeeld Supabase-project ziet iedereen op de afdeling elke
boekrun, met de regels, wie hem inlas en de factuur-PDF. Er draait geen eigen
server; het dashboard zit in de extensie (popup → **Dashboard openen**).

Instellen: zie `supabase/README.md`. Kort: project aanmaken, `supabase/setup.sql`
draaien, en Project URL plus key invullen bij de instellingen.

Wie liever een eigen server draait: `dashboard/README.md`.

---

## 7. Optional: rates from a URL

Settings accepts an HTTPS URL to a JSON rate file. With it set, rates can be
changed for everyone without shipping a version. Leave it blank to use the tables
built into the extension. Add the host to `host_permissions` in `manifest.json`
before using this, or the fetch is blocked.

---

## Debuggen (F12)

Op een FitOnPortal-pagina:

```
fiton.help()          alle commando's
fiton.info()          versie, herkende pagina, veldnamen, knoppen
fiton.version()       draai je de nieuwste versie?
fiton.readFile()      kies één of meer facturen en zie precies wat eruit komt
fiton.readText(`…`)   idem voor geplakte tekst
fiton.rows()          de gelezen regels met posities
fiton.ledger('Tol')   welk grootboek een omschrijving krijgt
fiton.state()         lopende boekrun en werklijst
fiton.timing()        hoe lang elke regel duurde in de laatste run
fiton.costs()         rederijkosten die het omzetformulier overneemt
fiton.facts()         wat er per zending gelezen is voor de verwachte kosten
fiton.marks()         geleerde kenmerken (logo, klantnr) per crediteur
fiton.capture(true)   POST-verzoeken opnemen (overleeft de refresh van APEX)
fiton.requests()      opgenomen verzoeken; fiton.requests(3) toont er één helemaal
```

`fiton.capture` is een hulpmiddel om te zien wat FitOn precies verstuurt. Het
staat standaard uit, want de opgenomen verzoeken bevatten sessietokens. Wis ze
na gebruik met `fiton.requests('clear')`.

Werkt `fiton` niet, dan draait de console in een andere context: kies in de
dropdown linksboven in het Console-tabblad (staat op "top") de extensie, of
herlaad de pagina. In Edge en Chrome heet die dropdown hetzelfde.

## Notes

- Settings and field maps live in `chrome.storage.sync` (shared between machines).
  Run state and presets stay in page `localStorage` (per browser).
- The booking loop verifies each line against the revenue list before moving on,
  stops rather than skipping if a line does not save, and never types into a
  saved record. Those checks matter more on a shared install than a personal one.
- All amounts are EUR and the currency field is forced to EUR on every line.
- De btw-code wordt door FitOn zelf bepaald (het proces `getVatSeq`, dat afgaat
  als crediteur, grootboek of datum verandert). De extensie wacht tot de server
  klaar is, zet daarna 0% en controleert dat het blijft staan. Houdt de pagina
  een andere code vast, dan stopt ze in plaats van de regel verkeerd te boeken.
