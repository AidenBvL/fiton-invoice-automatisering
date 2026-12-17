/* FitOn Invoice Automation - content script.
   Packaged as a Chrome extension; see README.md for install and auto-update setup. */

(function() {
    'use strict';

    const DEBUG = true;
    const VERSION = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest)
        ? chrome.runtime.getManifest().version : '8.0';
    let isProcessing = false;

    /* =========================================================================
       CURRENCY
       -------------------------------------------------------------------------
       Every rate in this script is in EUR. Nothing is ever expressed in USD.
       CURRENCY_CODE is also pushed into the portal's currency field (if one is
       present on the revenue line) so a line can never be saved in USD by
       accident. Add the real APEX item id to CURRENCY_FIELD_IDS if your portal
       uses a different one - the console will tell you if none was found.
       ========================================================================= */
    /* =========================================================================
       PAGE MAPS - which fields to fill, per FitOn page
       -------------------------------------------------------------------------
       "revenue" is the sales side and its ids are known. "cost" is the purchase
       side; its ids differ per installation, so they are learned in the browser
       (panel > "Velden leren") and stored in the extension's synced settings,
       shared across every machine the user is signed into.
       ========================================================================= */
    const FIELD_KEYS = [
        { key: 'ledger',        label: 'Grootboek (zichtbaar veld)' },
        { key: 'ledgerHidden',  label: 'Grootboek (verborgen waarde)', optional: true },
        { key: 'qty',           label: 'Aantal' },
        { key: 'price',         label: 'Prijs' },
        { key: 'desc',          label: 'Omschrijving' },
        { key: 'vat',           label: 'BTW-code', optional: true },
        { key: 'currency',      label: 'Valuta', optional: true },
        { key: 'createBtn',     label: 'Knop: opslaan (Create)' },
        { key: 'createNextBtn', label: 'Knop: volgende regel (Create Next)' }
    ];

    const DEFAULT_MAPS = {
        revenue: {
            label: 'Omzet',
            breadcrumb: 'Revenue',
            ledger: 'P674_LEDGER_SEQ',
            ledgerHidden: 'P674_LEDGER_SEQ_HIDDENVALUE',
            qty: 'P674_QUANTITY',
            price: 'P674_PRICE',
            desc: 'P674_DESCRIPTION',
            vat: 'P674_VAT_SEQ',
            currency: 'P674_CURRENCY_SEQ',
            amount: 'P674_AMOUNT',
            vatAmount: 'P674_VAT_AMOUNT',
            createBtn: 'B59420024908124917',
            createNextBtn: 'B268178700524764320'
        },
        cost: {
            // Confirmed on FitOn: the cost entry form is APEX page 673.
            label: 'Kosten',
            breadcrumb: 'Cost',
            ledger: 'P673_LEDGER_SEQ',
            ledgerHidden: 'P673_LEDGER_SEQ_HIDDENVALUE',
            qty: 'P673_QUANTITY',
            price: 'P673_PRICE',
            desc: 'P673_DESCRIPTION',
            vat: 'P673_VAT_SEQ',
            currency: 'P673_CURRENCY_SEQ',
            amount: 'P673_AMOUNT',
            vatAmount: 'P673_VAT_AMOUNT',
            creditor: 'P673_CREDITOR_RELATION_SEQ',
            creditorHidden: 'P673_CREDITOR_RELATION_SEQ_HIDDENVALUE',
            createBtn: 'B59359322609116685',
            createNextBtn: 'B268178818434764321'
        },
        costRoad: {
            // Road shipment: Financials > Costs > Create opens APEX page 3708.
            // The buttons are found by their label; their ids are not known yet.
            label: 'Kosten',
            breadcrumb: 'Cost',
            ledger: 'P3708_LEDGER_SEQ',
            ledgerHidden: 'P3708_LEDGER_SEQ_HIDDENVALUE',
            qty: 'P3708_QUANTITY',
            price: 'P3708_PRICE',
            desc: 'P3708_DESCRIPTION',
            vat: 'P3708_VAT_SEQ',
            currency: 'P3708_CURRENCY_SEQ',
            amount: 'P3708_AMOUNT',
            vatAmount: 'P3708_VAT_AMOUNT',
            creditor: 'P3708_CREDITOR_RELATION_SEQ',
            creditorHidden: 'P3708_CREDITOR_RELATION_SEQ_HIDDENVALUE'
        },
        revenueRoad: {
            // The road revenue form's page number is not confirmed yet, so no ids:
            // add it to the road form pages and its fields are found automatically.
            label: 'Omzet',
            breadcrumb: 'Revenue'
        }
    };

    /* -------------------------------------------------------------------------
       AUTO-MAPPING
       FitOn is Oracle APEX, so page items are named P<page>_<ITEM> and the URL
       carries the page number: /ords/f?p=10050:606:<session>:::::
       The cost page therefore usually needs no configuration at all - read the
       page number, try the same item suffixes, and keep whatever exists. The
       Create buttons have generated ids that differ per page, so those are found
       by their label instead. Learn mode stays available for anything unusual.
       ------------------------------------------------------------------------- */
    const ITEM_SUFFIXES = {
        ledger:       ['LEDGER_SEQ'],
        ledgerHidden: ['LEDGER_SEQ_HIDDENVALUE'],
        qty:          ['QUANTITY', 'QTY'],
        price:        ['PRICE', 'UNIT_PRICE', 'COST_PRICE'],
        desc:         ['DESCRIPTION', 'OMSCHRIJVING'],
        vat:          ['VAT_SEQ', 'VAT_CODE'],
        currency:     ['CURRENCY_SEQ', 'CURRENCY', 'CURR_SEQ', 'CURRENCY_CODE', 'VALUTA'],
        amount:       ['AMOUNT'],
        vatAmount:    ['VAT_AMOUNT'],
        creditor:       ['CREDITOR_RELATION_SEQ', 'CREDITOR_SEQ'],
        creditorHidden: ['CREDITOR_RELATION_SEQ_HIDDENVALUE', 'CREDITOR_SEQ_HIDDENVALUE']
    };

    function apexPageId() {
        // /ords/f?p=<app>:<page>:<session>:::::
        const fromUrl = location.href.match(/[?&]p=\d+:(\d+):/);
        if (fromUrl) return fromUrl[1];

        // Fallback: whichever P<n>_ prefix appears most often in the form.
        const counts = {};
        document.querySelectorAll('[id^="P"]').forEach(node => {
            const m = node.id.match(/^P(\d+)_/);
            if (m) counts[m[1]] = (counts[m[1]] || 0) + 1;
        });
        const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
        return best || null;
    }

    function deriveMap() {
        const page = apexPageId();
        if (!page) return null;
        const map = { page };
        let hits = 0;
        for (const [key, suffixes] of Object.entries(ITEM_SUFFIXES)) {
            for (const suffix of suffixes) {
                const id = `P${page}_${suffix}`;
                if (document.getElementById(id)) { map[key] = id; hits++; break; }
            }
        }
        // Needs the fields we actually write, or it is not an entry form.
        if (!map.ledger || !map.qty || !map.price) return null;
        if (deriveMap._last !== page) {            // only when the page changes
            deriveMap._last = page;
            log(`Auto-mapped page ${page} (${hits} fields)`, map);
        }
        return map;
    }

    let autoMapCache = { href: '', map: null };
    function currentAutoMap() {
        if (autoMapCache.href !== location.href || !autoMapCache.map) {
            autoMapCache = { href: location.href, map: deriveMap() };
        }
        return autoMapCache.map;
    }

    /* FitOn page numbers, adjustable on the settings page. Sea and air shipments
       show the Costs region on the shipment page (606); a road shipment (3701)
       keeps it behind the Financials button, on 3706. roadForms are the entry
       forms of a road shipment (3708 = cost), which use the *Road field maps. */
    const DEFAULT_PAGES = { costs: ['606', '3706'], financials: ['3701'], roadForms: ['3708'] };
    const pageList = key => ((SETTINGS.pages || {})[key] || DEFAULT_PAGES[key]).map(String);

    /* The field map for this page: "cost" on a sea/air form, "costRoad" on a
       road one, so what is learned on one never lands on the other. MODE itself
       stays "revenue" or "cost". */
    const MODES = ['revenue', 'cost'];
    function mapKey(mode) {
        return pageList('roadForms').includes(apexPageId()) ? mode + 'Road' : mode;
    }

    // Live settings; replaced once chrome.storage answers.
    let SETTINGS = {
        maps: JSON.parse(JSON.stringify(DEFAULT_MAPS)),
        pages: JSON.parse(JSON.stringify(DEFAULT_PAGES)),
        ratesUrl: '',
        defaultMode: 'revenue'
    };
    let MODE = 'revenue';

    function F() {
        const key = mapKey(MODE);
        const stored = SETTINGS.maps[key] || {};
        const auto = currentAutoMap() || {};
        const base = DEFAULT_MAPS[key] || DEFAULT_MAPS[MODE] || DEFAULT_MAPS.revenue;
        const merged = Object.assign({}, base);
        // auto-derived wins over the built-in default; anything learned or typed
        // by hand wins over both.
        for (const k of Object.keys(auto)) if (auto[k]) merged[k] = auto[k];
        // A field id names its page (P673_...). One saved for another page must not
        // hide what was found on this one: the road cost form is P3708, and saving
        // the settings page stores the P673 ids.
        for (const k of Object.keys(stored)) {
            if (!stored[k]) continue;
            const page = (/^P(\d+)_/.exec(stored[k]) || [])[1];
            if (page && auto.page && page !== auto.page && auto[k]) continue;
            merged[k] = stored[k];
        }
        return merged;
    }
    function el(key) {
        const id = F()[key];
        return id ? document.getElementById(id) : null;
    }
    function mapIsConfigured(mode) {
        const previous = MODE;
        MODE = mode;
        const m = F();
        const fieldsOk = !!(m.ledger && m.qty && m.price && m.desc);
        // Buttons may come from the map or from their label on the page.
        const buttonsOk = (!!m.createBtn || !!findButtonByText(/^create$/i, /next|another|volgende|apply|change|delete|opslaan/i))
                       && (!!m.createNextBtn || !!getCreateNextButton());
        MODE = previous;
        return fieldsOk && (buttonsOk || mode === 'revenue');
    }

    function loadSettings() {
        return new Promise(resolve => {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) return resolve();
            chrome.storage.sync.get(['maps', 'pages', 'ratesUrl', 'defaultMode', 'carrierRates'], data => {
                if (data && data.maps) {
                    SETTINGS.maps = Object.assign(JSON.parse(JSON.stringify(DEFAULT_MAPS)), data.maps);
                }
                if (data && data.pages) {
                    SETTINGS.pages = Object.assign(JSON.parse(JSON.stringify(DEFAULT_PAGES)), data.pages);
                }
                if (data && data.ratesUrl) SETTINGS.ratesUrl = data.ratesUrl;
                if (data && data.defaultMode) SETTINGS.defaultMode = data.defaultMode;
                MODE = SETTINGS.defaultMode || 'revenue';
                resolve();
            });
        });
    }
    // Filled from SEED_CARRIER_RATES once that table is declared (see below).
    let CARRIER_RATES = {};
    let RATES_META = { source: 'ingebouwd', version: null, at: null };

    function carrierRate(carrier, type, chargeKey) {
        const c = CARRIER_RATES[carrier] || {};
        const t = c[type] || {};
        const v = t[chargeKey];
        return (typeof v === 'number' && !isNaN(v)) ? v : null;
    }

    // Your own amounts, without the built-in ones they sit on (see expected-rates.js).
    let CARRIER_OWN = {};

    function setCarrierRates(carrier, type, amounts) {
        CARRIER_RATES[carrier] = CARRIER_RATES[carrier] || {};
        CARRIER_RATES[carrier][type] = Object.assign({}, CARRIER_RATES[carrier][type], amounts);
        CARRIER_OWN[carrier] = CARRIER_OWN[carrier] || {};
        CARRIER_OWN[carrier][type] = Object.assign({}, CARRIER_OWN[carrier][type], amounts);
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
            FitonExpectedRates.saveCarrierRates(CARRIER_OWN).catch(e => log('Carrier rates not saved: ' + e.message));
        }
    }

    /* Remote rates: one JSON file everyone reads, so a tariff change does not
       need a new extension version. Cached locally and only replaced by a valid
       document, so a broken or unreachable file never breaks a booking. */
    function applyRemoteRates(doc, source) {
        if (!doc || typeof doc !== 'object' || !doc.carrierRates) return false;
        const merged = JSON.parse(JSON.stringify(SEED_CARRIER_RATES));
        for (const [carrier, types] of Object.entries(doc.carrierRates)) {
            if (!types || typeof types !== 'object') continue;
            merged[carrier] = merged[carrier] || {};
            for (const [type, charges] of Object.entries(types)) {
                if (!charges || typeof charges !== 'object') continue;
                const clean = {};
                for (const [k, v] of Object.entries(charges)) {
                    const n = parseFloat(v);
                    if (!isNaN(n) && n >= 0) clean[k] = n;
                }
                merged[carrier][type] = Object.assign({}, merged[carrier][type], clean);
            }
        }
        CARRIER_RATES = merged;
        RATES_META = { source, version: doc.version || null, at: doc.updatedAt || null };
        log('Carrier rates applied', RATES_META);
        return true;
    }

    async function loadRemoteRates() {
        if (typeof chrome === 'undefined' || !chrome.storage) return;

        // stored user edits first: Instellingen > Verwachte kosten > Rederijtarieven
        try {
            const stored = await FitonExpectedRates.loadCarrierRates();
            CARRIER_OWN = stored.own;
            CARRIER_RATES = stored.merged;
            if (Object.keys(stored.own).length) RATES_META = { source: 'eigen invoer', version: null, at: null };
        } catch (e) { log('Carrier rates unreadable: ' + e.message); }

        // then the cached remote copy, so we are never worse off offline
        await new Promise(res => chrome.storage.local.get(['ratesCache'], d => {
            if (d && d.ratesCache) applyRemoteRates(d.ratesCache.doc, 'cache');
            res();
        }));

        if (!SETTINGS.ratesUrl) return;
        try {
            const resp = await fetch(SETTINGS.ratesUrl, { cache: 'no-cache' });
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            const doc = await resp.json();
            if (applyRemoteRates(doc, 'online')) {
                chrome.storage.local.set({ ratesCache: { doc, at: Date.now() } });
            } else {
                log('Remote rates document ignored: no usable carrierRates');
            }
        } catch (e) {
            log('Remote rates fetch failed, keeping cached/built-in rates: ' + e.message);
        }
    }

    function persistMaps() {
        if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) return;
        chrome.storage.sync.set({ maps: SETTINGS.maps });
    }

    const DEFAULT_VAT_SEQ = '162';   // per-line override via item.vatSeq (see OUTLAY_ITEMS)
    const CURRENCY_CODE = 'EUR';
    const CURRENCY_SYMBOL = '€';
    const CURRENCY_FIELD_IDS = [
        'P674_CURRENCY', 'P674_CURRENCY_SEQ', 'P674_CURR_SEQ',
        'P674_CURRENCY_CODE', 'P674_VALUTA'
    ];

    /* =========================================================================
       RATE VALIDITY (from the offer letters)
       ========================================================================= */
    const VALIDITY = {
        general:   '2026-12-31',   // all rates
        transport: '2026-12-31'    // confirmed: trucking rates run to the same date
    };

    /* =========================================================================
       CENTRAL RATE CONFIGURATION - all amounts in EUR
       -------------------------------------------------------------------------
       Modal labels AND billed amounts are both generated from these values, so
       a label can never drift away from the price that actually gets booked.

       NOTE ON ECT / RWG: deliberately left at the flat 23.50 / 31.00 on request,
       even though the offer letters quote lower per-client figures.
       ========================================================================= */

    // Confirmed standard rates, applied to every client regardless of the figure
    // printed in that client's offer letter.
    const ECT_SURCHARGE = 23.50;
    const RWG_SURCHARGE = 31.00;

    // NVWA: EUR 0.01377 / kg, min EUR 82.62 (= 6.000 kg), max EUR 633.42 (= 46.000 kg)
    const NVWA = { rate: 0.01377, min: 82.62, max: 633.42, minKg: 6000, maxKg: 46000 };

    const LEDGER = {
        // --- used by the rate templates ---
        trucking:     { id: "4930", name: "Trucking Costs (Common)" },
        fuel:         { id: "4932", name: "Fuel Surcharge (Common)" },
        importDoc:    { id: "4942", name: "Import Document (Common)" },
        transit:      { id: "4943", name: "Transit Document (Common)" },
        docs:         { id: "4945", name: "Documentation Fee (Common)" },
        handling:     { id: "4947", name: "Handling Fee (Common)" },
        peak:         { id: "4952", name: "Peak Season Surcharge (Common)" },
        waiting:      { id: "4960", name: "Waiting Hours (Common)" },
        ggb:          { id: "4961", name: "GGB Entry (Common)" },
        vet:          { id: "4962", name: "VET Check (Common)" },
        nvwa:         { id: "4963", name: "NVWA Charges (Common)" },
        customsInsp:  { id: "5105", name: "Customs Inspection (X-ray and/or Physical) (Common)" },
        misc:         { id: "5106", name: "Miscellaneous (Common)" },
        extraStop:    { id: "5110", name: "Extra Stop  (Common)" },
        toll:         { id: "5113", name: "Toll/Maut Surcharge (Common)" },

        // --- used by the net-net outlay rows ---
        storage:      { id: "4933", name: "Storage Charges (Common)" },
        demurrage:    { id: "4934", name: "Demurrage (Common)" },
        detention:    { id: "4935", name: "Detention (Common)" },
        isps:         { id: "4949", name: "ISPS (Common)" },
        thc:          { id: "4959", name: "Terminal Handling Charges (Common)" },
        specialEquip: { id: "4955", name: "Special Equipment Surcharge (Common)" },
        duty:         { id: "4924", name: "Duty (DUTY/VAT)" },
        vat:          { id: "4925", name: "VAT (DUTY/VAT)" },
        extraCosts:   { id: "5794", name: "Extra Costs (Common)" },

        // --- available but not currently mapped (see reference list below) ---
        scanningFee:      { id: "4968", name: "Scanning Fee (Common)" },
        gasMeasurement:   { id: "5101", name: "Gas Measurement (Common)" },
        kcb:              { id: "5102", name: "KCB Charges (Common)" },
        fumigation:       { id: "5118", name: "Fumigation Charges (Common)" },
        customsFine:      { id: "5270", name: "Customs Fine (Common)" },
        certOrigin:       { id: "4938", name: "Certificate of Origin (Common)" },
        vgm:              { id: "5107", name: "VGM (Common)" },
        lashing:          { id: "4950", name: "Lashing and Securing (Common)" },
        imo:              { id: "4931", name: "IMO Surcharge (Common)" },
        antiDumping:      { id: "5120", name: "Anti Dumping Charges (DUTY/VAT)" },
        barging:          { id: "5138", name: "Barging (Common)" },
        airfreight:       { id: "4936", name: "Airfreight (Common)" },
        postage:          { id: "5121", name: "Postage  (Common)" },
        commission:       { id: "5137", name: "Commission (Common)" },
        insurance:        { id: "4948", name: "Insurance (Common)" },
        adminFeeDest:     { id: "4983", name: "Admin Fee Destination (Common)" },
        containerInspect: { id: "4981", name: "Container inspection fees and survey fees (Common)" },
        containerProtect: { id: "4982", name: "Container Protect Essential (Common)" },
        terminalSecDest:  { id: "4985", name: "Terminal Security Destination (Common)" },
        equipMaintenance: { id: "4984", name: "Equipment Mainenance Fee (Common)" },
        importTerminal:   { id: "4967", name: "Import Terminal & Transfer Fee (Common)" },
        congestion:       { id: "4939", name: "Congestion Surcharge (Common)" },
        emergencyFuel:    { id: "5569", name: "Emergency Fuel Surcharge (Common)" },
        terminalClimate:  { id: "5543", name: "Terminal Climate Fee (Common)" },
        oceanFreight:     { id: "4929", name: "Ocean Freight (Common)" },
        plugIn:           { id: "4955", name: "Special Equipment Surcharge (Common)" },
        closureTransit:   { id: "5134", name: "Closure of Transit Document (Common)" },
        stopGoCheckpoint: { id: "5109", name: "Stop & Go Checkpoint (Common)" },
        storageCustomsDoc:{ id: "5112", name: "Storage Customs Document (Common)" },
        containerHandling:{ id: "5116", name: "Container Handling  (Common)" },
        warehouseInOut:   { id: "5115", name: "Warehouse IN/OUT (Common)" },
        warehouseStorage: { id: "4956", name: "Warehouse Storage (Common)" },
        crossdock:        { id: "5104", name: "Crossdock Charges (Common)" },
        deliveryCharges:  { id: "5103", name: "Delivery Charges (Common)" },
        noShow:           { id: "4964", name: "No Show (Common)" },
        fiscalRep:        { id: "5136", name: "Import Fiscal Representation (Common)" },
        t2l:              { id: "4957", name: "T2L(F) (Common)" },
        exportDoc:        { id: "4941", name: "Export Document (Common)" },
        extraHsCodes:     { id: "5119", name: "Extra HS Codes (Common)" },
        tolheffing:       { id: "5916", name: "Tolheffing (Common)" },
        courier:          { id: "4940", name: "Courier Fee (Common)" },
        telexRelease:     { id: "4958", name: "Telex Release Fee (Common)" },
        cancellation:     { id: "5527", name: "Cancellation Fee (Common)" }
    };

    /* -------------------------------------------------------------------------
       FULL LEDGER REFERENCE (FitOnPortal) - for picking a better match later.

       4924 Duty (DUTY/VAT)                        4983 Admin Fee Destination
       4925 VAT (DUTY/VAT)                         4984 Equipment Mainenance Fee
       4928 Advance fee                            4985 Terminal Security Destination
       4929 Ocean Freight                          5101 Gas Measurement
       4930 Trucking Costs                         5102 KCB Charges
       4931 IMO Surcharge                          5103 Delivery Charges
       4932 Fuel Surcharge                         5104 Crossdock Charges
       4933 Storage Charges                        5105 Customs Inspection (X-ray/Physical)
       4934 Demurrage                              5106 Miscellaneous
       4935 Detention                              5107 VGM
       4936 Airfreight                             5108 Dolavs
       4937 Bill of Lading Fee                     5109 Stop & Go Checkpoint
       4938 Certificate of Origin                  5110 Extra Stop
       4939 Congestion Surcharge                   5111 Mobility Charges
       4940 Courier Fee                            5112 Storage Customs Document
       4941 Export Document                        5113 Toll/Maut Surcharge
       4942 Import Document                        5114 Consultancy Fee
       4943 Transit Document                       5115 Warehouse IN/OUT
       4944 Delivery Order Fee                     5116 Container Handling
       4945 Documentation Fee                      5118 Fumigation Charges
       4946 Emergency Risk Surcharge               5119 Extra HS Codes
       4947 Handling Fee                           5120 Anti Dumping Charges (DUTY/VAT)
       4948 Insurance                              5121 Postage
       4949 ISPS                                   5134 Closure of Transit Document
       4950 Lashing and Securing                   5136 Import Fiscal Representation
       4951 Manifest Correction                    5137 Commission
       4952 Peak Season Surcharge                  5138 Barging
       4953 Piracy Surcharge                       5266 Duty - Bond (DUTY/VAT)
       4954 Profit Share                           5270 Customs Fine
       4955 Special Equipment Surcharge            5344 CMR
       4956 Warehouse Storage                      5527 Cancellation Fee
       4957 T2L(F)                                 5531 Dangerous Goods Declaration (DGD)
       4958 Telex Release Fee                      5533 IMO Declaration Port Authorities
       4959 Terminal Handling Charges              5543 Terminal Climate Fee
       4960 Waiting Hours                          5546 Purchase Container
       4961 GGB Entry                              5558 EUR-1 Document
       4962 VET Check                              5569 Emergency Fuel Surcharge
       4963 NVWA Charges                           5794 Extra Costs
       4964 No Show                                5809 Cargo Rent
       4965 Emission Trading System Charges        5916 Tolheffing
       4966 Airfreight Handling Fee                5917 Uittreksel KVK
       4967 Import Terminal & Transfer Fee         5926 EXCISE DOCUMENT / E-AD
       4968 Scanning Fee                           4971 Guidance Document
       4969 Security Fee                           4981 Container inspection/survey fees
       4982 Container Protect Essential
       ------------------------------------------------------------------------- */

    /* =========================================================================
       CARRIER COST TEMPLATES
       -------------------------------------------------------------------------
       Carrier arrival invoices repeat the same handful of charges; only the
       amounts differ per carrier and container type. So the CHARGE LIST is fixed
       here and the AMOUNTS live in storage, per carrier + container type. Type
       them once and they are remembered; or point the extension at a rates URL
       and one person maintains them for everyone (Instellingen > Tarieven).

       Seeded from a real Hapag-Lloyd arrival notice: 40' HC reefer, Buenos Aires
       to Rotterdam - admin fee 65, terminal security 30, THC 370, equipment
       maintenance 30, total 495 EUR.
       ========================================================================= */
    /* Suppliers that send consolidated specifications, with their FitOn creditor. */
    const SPEC_SUPPLIERS = [
        { key: 'lineage', name: 'Lineage Rotterdam Maasvlakte B.V.', code: 'LINEMAA', creditorSeq: '71587',
          match: /lineage/i }
    ];

    /* The carriers, container types, charges and built-in amounts live in
       ui/expected-rates.js, shared with the settings page (Rederijtarieven). */
    const CARRIERS = FitonExpectedRates.CARRIERS;
    const CONTAINER_TYPES = FitonExpectedRates.CONTAINER_TYPES;
    // The charges a carrier arrival invoice is made of, each on its ledger.
    const CARRIER_CHARGES = FitonExpectedRates.CARRIER_CHARGES.map(c => ({
        key: c.key, desc: c.desc, ledger: Object.values(LEDGER).find(l => l.id === c.ledgerId) || LEDGER.misc
    }));
    // carrierRates[carrier][containerType][chargeKey] = amount
    const SEED_CARRIER_RATES = FitonExpectedRates.CARRIER_SEED;

    CARRIER_RATES = JSON.parse(JSON.stringify(SEED_CARRIER_RATES));

    const CLIENTS = {
        vbfood: {
            name: 'VB Food International AG',
            subtitle: 'Basel, Switzerland · offer 27-03-2026 · payment 21 days',
            lang: 'en',
            ggb:             { price: 31.00, desc: 'CHED / CVED' },
            inspectionPoint: { price: 105.00, desc: 'Use of inspection point' },
            copyChed:        { price: 10.00, desc: 'Copy CHED / CVED', defaultQty: 1 },
            afterHours:      { price: 16.00, desc: 'Extra charges inspection point after 17:00 hrs (15%)' },
            catchCerts: false,
            genset:  { price: 155.00, desc: 'Gen-Set surcharge', defaultChecked: false },
            plugin:  { price: 57.00, desc: 'Plug-in charges at Coldstore Frigocare per container', label: 'Plug-in days Coldstore Frigocare' },
            chassis: { price: 62.00, desc: 'Chassis rental per chassis, per calendar day' },
            waiting: { price: 67.00, desc: 'Waiting hours terminal, inspection points, unloading and loading' },
            dieselDefault: '35%',
            dieselIncluded: 0,
            fixedFuelBase: 0,
            nvwaPerKgLine: false,
            nvwaDesc: kg => `Net weight: ${kg} kg`,
            options: [
                { key: 't1',         ledger: LEDGER.transit,  desc: 'Transit document from (T1)', price: 41.00 },
                { key: 'reexport',   ledger: LEDGER.transit,  desc: 'Re-Exportdocument', price: 41.00 },
                { key: 'splitcved',  ledger: LEDGER.docs,     desc: 'Splitting CVED', price: 15.50 },
                { key: 'maasvlakte', perCtr: true, ledger: LEDGER.trucking, desc: 'Surcharge Maasvlakte Terminals (incl. 1 hr free pick-up/delivery)', price: 83.00, fuelBase: true },
                { key: 'multishop', perCtr: true,  ledger: LEDGER.trucking, desc: 'Multishop checkpoint surcharge 1 hour free', price: 67.00 },
                { key: 'noshowlineage', ledger: LEDGER.noShow, desc: 'Inspection point no show Lineage', price: 60.00 },
                { key: 'noshowthermo',  ledger: LEDGER.noShow, desc: 'Inspection point no show Thermotraffic', price: 160.00 }
            ],
            debtorHints: ['VB Food', 'VBFOOD', 'VB FOOD INTERNATIONAL'],
            extras: [
                { group: 'Terminal Matrans', key: 'mat_thc', ledger: LEDGER.containerHandling, desc: 'Matrans: container handling fee, off and on chassis', price: 125.00, unit: 'ctr' },
                { group: 'Terminal Matrans', key: 'mat_plug1', ledger: LEDGER.plugIn, desc: 'Matrans: storage & plug-in day 1', price: 47.50, unit: 'dag' },
                { group: 'Terminal Matrans', key: 'mat_plug2', ledger: LEDGER.plugIn, desc: 'Matrans: storage & plug-in day 2 and onwards', price: 37.50, unit: 'dag' },
                { group: 'Terminal Matrans', key: 'mat_admin', ledger: LEDGER.docs, desc: 'Matrans: administration and customs handling', price: 90.00, unit: 'ctr' },
                { group: 'Terminal Matrans', key: 'mat_storage', ledger: LEDGER.warehouseStorage, desc: 'Matrans: storage per day', price: 12.50, unit: 'dag' },
                { group: 'Terminal Rhenus', key: 'rhe_thc', ledger: LEDGER.containerHandling, desc: 'Rhenus: container handling fee, off and on chassis', price: 125.00, unit: 'ctr' },
                { group: 'Terminal Rhenus', key: 'rhe_plug', ledger: LEDGER.plugIn, desc: 'Rhenus: plug-in per container per day', price: 75.00, unit: 'dag' },
                { group: 'Terminal Rhenus', key: 'rhe_storage', ledger: LEDGER.warehouseStorage, desc: 'Rhenus: storage per day', price: 12.50, unit: 'dag' }
            ],
            base: [
                { ledger: LEDGER.vet,      desc: 'Inspection appointment', qty: 1.000, price: 16.00, perCtr: true },
                { ledger: LEDGER.handling, desc: 'Handling fee',           qty: 1.000, price: 31.00, perCtr: true }
            ]
        },

        eurofoodlink: {
            name: 'Eurofoodlink B.V.',
            subtitle: 'Breda, Nederland · offerte 27-03-2026 · betaling 30 dagen',
            lang: 'nl',
            ggb:             { price: 36.00, desc: 'CHED / CVED' },
            inspectionPoint: { price: 105.00, desc: 'Gebruik keurpunt en facilitaire kosten' },
            copyChed:        { price: 20.50, desc: 'Kopie GGB / CVED (bij opslag/overladen)', defaultQty: 0 },
            afterHours:      { price: 15.75, desc: 'Toeslag keurpunt na 17:00 uur (15%)' },
            catchCerts: { catchDesc: 'Vangstcertificaat', procDesc: 'Verwerkingsverklaring' },
            genset:  { price: 160.00, desc: 'Gen-Set toeslag', defaultChecked: true },
            plugin:  null,
            chassis: { price: 69.00, desc: 'Chassishuur per chassis, per kalenderdag' },
            waiting: { price: 69.00, desc: 'Wachturen terminal, keurpunten, laden en lossen' },
            dieselDefault: '21%',
            dieselIncluded: 0,
            fixedFuelBase: 85.00,   // Maasvlakte toeslag zit in de vaste template
            nvwaPerKgLine: false,
            nvwaDesc: kg => `Netto gewicht: ${kg} kg`,
            tantieme: ['Fix Fisch', 'EBO v/d Bor', 'Seafood Centre', 'Marcel Wijen', 'Dun Yong Food Services'],
            options: [
                { key: 't1',        ledger: LEDGER.transit, desc: 'Transit document (T1)', price: 46.00 },
                { key: 'opslagdoc', ledger: LEDGER.transit, desc: 'Opslagdocument transito', price: 36.00 },
                { key: 'afmeldt1',  ledger: LEDGER.transit, desc: 'Afmelden T1 document', price: 25.00 },
                { key: 'zegel',     ledger: LEDGER.docs,    desc: 'Douane verzegeling container', price: 15.00 },
                { key: 'uitvoer',   ledger: LEDGER.docs,    desc: 'Aangifte ten uitvoer directe vertegenwoordiging', price: 46.00 },
                { key: 'noshowlineage', ledger: LEDGER.noShow, desc: 'Kosten keurpunt bij no show Lineage', price: 60.00 },
                { key: 'noshowthermo',  ledger: LEDGER.noShow, desc: 'Kosten keurpunt bij no show Thermotraffic', price: 160.00 }
            ],
            debtorHints: ['Eurofoodlink', 'EUROFOOD'],
            extras: [
                { group: 'Frigocare (Lineage)', key: 'inuitslag', ledger: LEDGER.warehouseInOut, desc: 'In- en uitslag per pallet of overladen per pallet', price: 12.60, unit: 'pallet' },
                { group: 'Frigocare (Lineage)', key: 'inuitslaglos', ledger: LEDGER.warehouseInOut, desc: 'In- en uitslag of overladen los (bruto gewicht)', price: 31.50, unit: 'ton' },
                { group: 'Frigocare (Lineage)', key: 'overladenpallet', ledger: LEDGER.crossdock, desc: 'Overladen pallet - vaste prijs', price: 315.00, unit: 'ctr' },
                { group: 'Frigocare (Lineage)', key: 'sorteren', ledger: LEDGER.warehouseInOut, desc: 'Sorteerkosten 2 t/m 5 soorten (bruto gewicht)', price: 8.65, unit: 'ton' },
                { group: 'Frigocare (Lineage)', key: 'folie', ledger: LEDGER.warehouseInOut, desc: 'Folien pallets', price: 5.00, unit: 'pallet' },
                { group: 'Frigocare (Lineage)', key: 'opslag', ledger: LEDGER.warehouseStorage, desc: 'Opslag per kalenderweek of gedeeltelijk', price: 4.45, unit: 'pallet/week' },
                { group: 'Frigocare (Lineage)', key: 'shunting', ledger: LEDGER.containerHandling, desc: 'Container shunting van en aan het dok', price: 52.50, unit: 'ctr' },
                { group: 'Frigocare (Lineage)', key: 'weging', ledger: LEDGER.misc, desc: 'Container / truck weging', price: 47.25, unit: 'unit' },
                { group: 'Frigocare (Lineage)', key: 'europallet', ledger: LEDGER.misc, desc: 'Europallets indien niet geruild', price: 20.00, unit: 'pallet' },
                { group: 'Terminal Matrans', key: 'mat_thc', ledger: LEDGER.containerHandling, desc: 'Matrans: terminal handling, afzetten en opzetten', price: 125.00, unit: 'ctr' },
                { group: 'Terminal Matrans', key: 'mat_plug1', ledger: LEDGER.plugIn, desc: 'Matrans: plug-in kosten dag 1', price: 47.50, unit: 'dag' },
                { group: 'Terminal Matrans', key: 'mat_plug2', ledger: LEDGER.plugIn, desc: 'Matrans: plug-in kosten vanaf dag 2', price: 37.50, unit: 'dag' },
                { group: 'Terminal Matrans', key: 'mat_admin', ledger: LEDGER.docs, desc: 'Matrans: administratie en douanedocumentatie', price: 85.00, unit: 'ctr' },
                { group: 'Terminal Rhenus', key: 'rhe_thc', ledger: LEDGER.containerHandling, desc: 'Rhenus: terminal handling, afzetten en opzetten', price: 125.00, unit: 'ctr' },
                { group: 'Terminal Rhenus', key: 'rhe_plug', ledger: LEDGER.plugIn, desc: 'Rhenus: plug-in kosten per kalenderdag', price: 75.00, unit: 'dag' },
                { group: 'Terminal Rhenus', key: 'rhe_admin', ledger: LEDGER.docs, desc: 'Rhenus: administratie en douanedocumentatie', price: 85.00, unit: 'ctr' },
                { group: 'Terminal Rhenus', key: 'rhe_opslag', ledger: LEDGER.warehouseStorage, desc: 'Rhenus: opslag per kalenderdag', price: 12.50, unit: 'dag' }
            ],
            base: [
                { ledger: LEDGER.vet,       desc: 'Administratieve afwikkeling documentatie', qty: 1.000, price: 18.00 },
                { ledger: LEDGER.vet,       desc: 'Aanmelden van de inspectie',               qty: 1.000, price: 41.00, perCtr: true },
                { ledger: LEDGER.importDoc, desc: 'Maken van invoeraangifte',                 qty: 1.000, price: 82.00 },
                { ledger: LEDGER.handling,  desc: 'Handling fee',                             qty: 1.000, price: 41.00, perCtr: true },
                { ledger: LEDGER.extraStop, desc: 'Toeslag extra stop keurpunt',              qty: 1.000, price: 69.00, perCtr: true },
                { ledger: LEDGER.trucking,  desc: 'Maasvlakte terminal toeslag',              qty: 1.000, price: 85.00, perCtr: true }
            ]
        },

        kuhneheitz: {
            name: 'Kuhne + Heitz',
            subtitle: 'Dordrecht, Nederland · offerte 02-04-2026 · betaling 30 dagen',
            lang: 'nl',
            // CHED / CVED wordt als GGB Entry geboekt - nooit dubbel.
            ggb:             { price: 31.00, desc: 'CHED / CVED' },
            inspectionPoint: { price: 105.00, desc: 'Gebruik keurpunt' },
            copyChed:        { price: 21.00, desc: 'Kopie GGB / CVED (bij opslag/overladen)', defaultQty: 1 },
            afterHours:      { price: 15.75, desc: 'Toeslag keurpunt na 17:00 uur (15%)' },
            catchCerts: { catchDesc: 'Vangstcertificaat + importeursdecl', procDesc: 'Verwerkingsverklaring' },
            genset:  { price: 160.00, desc: 'Gen-Set toeslag', defaultChecked: true },
            plugin:  { price: 55.00, desc: 'Reefer plug-in kosten per container per kalenderdag (Frigocare)', label: 'Reefer plug-in dagen Frigocare' },
            chassis: { price: 69.00, desc: 'Chassishuur per chassis, per kalenderdag' },
            waiting: { price: 69.00, desc: 'Wachturen lossen' },
            dieselDefault: '32%',
            dieselIncluded: 0.15,   // tarieven zijn inclusief 15% dieseltoeslag
            maasvlakteIncluded: true,   // de Surcharge Maasvlakte Terminals zit in het transporttarief
            fixedFuelBase: 0,
            nvwaPerKgLine: true,    // factuurregel als aantal kg x 0,01377
            nvwaDesc: kg => `NVWA keurloon, netto gewicht: ${kg} kg`,
            options: [
                { key: 't1keurpunt',   ledger: LEDGER.transit, desc: 'T1 van terminal naar keurpunt', price: 36.00 },
                { key: 't1bestemming', ledger: LEDGER.transit, desc: 'T1 van keurpunt naar bestemming', price: 41.00 },
                { key: 't2l',          ledger: LEDGER.docs,    desc: 'T2L document', price: 41.00 },
                { key: 'zegel',        ledger: LEDGER.docs,    desc: 'Douane verzegeling container', price: 8.00 },
                { key: 'uitvoer',      ledger: LEDGER.docs,    desc: 'Aangifte ten uitvoer directe vertegenwoordiging', price: 51.00 },
                { key: 'noshowlineage', ledger: LEDGER.noShow, desc: 'Kosten keurpunt bij no show Lineage', price: 60.00 },
                { key: 'noshowthermo',  ledger: LEDGER.noShow, desc: 'Kosten keurpunt bij no show Thermotraffic', price: 160.00 }
            ],
            debtorHints: ['Kuhne + Heitz', 'Kühne + Heitz', 'KUHNDOR', 'Kuhne en Heitz'],
            extras: [
                { group: 'Frigocare', key: 'inuitslag', ledger: LEDGER.warehouseInOut, desc: 'In- en uitslag per pallet (ook indien los/los)', price: 12.50, unit: 'pallet' },
                { group: 'Frigocare', key: 'losseCartons', ledger: LEDGER.warehouseInOut, desc: 'In- en uitslag toeslag losse cartons (bruto gewicht)', price: 30.50, unit: 'ton' },
                { group: 'Frigocare', key: 'sorteren25', ledger: LEDGER.warehouseInOut, desc: 'Sorteerkosten 2 t/m 5 soorten (bruto gewicht)', price: 8.40, unit: 'ton' },
                { group: 'Frigocare', key: 'sorteren610', ledger: LEDGER.warehouseInOut, desc: 'Sorteerkosten 6 t/m 10 soorten (bruto gewicht)', price: 11.00, unit: 'ton' },
                { group: 'Frigocare', key: 'folie', ledger: LEDGER.warehouseInOut, desc: 'Folien pallets', price: 4.70, unit: 'pallet' },
                { group: 'Frigocare', key: 'opslag', ledger: LEDGER.warehouseStorage, desc: 'Opslag per kalenderweek of gedeeltelijk', price: 4.35, unit: 'pallet/week' },
                { group: 'Frigocare', key: 'shunting', ledger: LEDGER.containerHandling, desc: 'Container shunting van en aan het dok', price: 52.50, unit: 'ctr' },
                { group: 'Frigocare', key: 'weging', ledger: LEDGER.misc, desc: 'Container / truck weging', price: 47.00, unit: 'unit' },
                { group: 'Frigocare', key: 'labelling', ledger: LEDGER.misc, desc: 'Labelling / stickeren', price: 0.55, unit: 'sticker' },
                { group: 'Lineage Maasvlakte', key: 'lin_plug', ledger: LEDGER.plugIn, desc: 'Lineage: reefer plug-in en parking per container', price: 94.50, unit: 'dag' },
                { group: 'Lineage Maasvlakte', key: 'lin_shunt', ledger: LEDGER.containerHandling, desc: 'Lineage: shunten container', price: 52.50, unit: 'ctr' },
                { group: 'Terminal Matrans', key: 'mat_thc', ledger: LEDGER.containerHandling, desc: 'Matrans: terminal handling, afzetten en opzetten', price: 125.00, unit: 'ctr' },
                { group: 'Terminal Matrans', key: 'mat_plug1', ledger: LEDGER.plugIn, desc: 'Matrans: plug-in kosten dag 1', price: 47.50, unit: 'dag' },
                { group: 'Terminal Matrans', key: 'mat_plug2', ledger: LEDGER.plugIn, desc: 'Matrans: plug-in kosten vanaf dag 2', price: 37.50, unit: 'dag' },
                { group: 'Terminal Matrans', key: 'mat_admin', ledger: LEDGER.docs, desc: 'Matrans: administratie en douanedocumentatie', price: 85.00, unit: 'ctr' },
                { group: 'Terminal Rhenus', key: 'rhe_thc', ledger: LEDGER.containerHandling, desc: 'Rhenus: terminal handling, afzetten en opzetten', price: 125.00, unit: 'ctr' },
                { group: 'Terminal Rhenus', key: 'rhe_plug', ledger: LEDGER.plugIn, desc: 'Rhenus: plug-in kosten per kalenderdag', price: 75.00, unit: 'dag' },
                { group: 'Terminal Rhenus', key: 'rhe_admin', ledger: LEDGER.docs, desc: 'Rhenus: administratie en douanedocumentatie', price: 85.00, unit: 'ctr' },
                { group: 'Terminal Rhenus', key: 'rhe_opslag', ledger: LEDGER.warehouseStorage, desc: 'Rhenus: opslag per kalenderdag', price: 12.50, unit: 'dag' }
            ],
            base: [
                { ledger: LEDGER.vet,      desc: 'Aanmelden inspectie',      qty: 1.000, price: 21.00, perCtr: true },
                { ledger: LEDGER.vet,      desc: 'Afwikkeling documentatie', qty: 1.000, price: 16.00 },
                { ledger: LEDGER.handling, desc: 'Handling fee',             qty: 1.000, price: 26.00, perCtr: true }
            ]
        },

        anduronda: {
            name: 'Anduronda Import GmbH',
            subtitle: 'Köln, Germany · offer 27-03-2026 · payment 21 days',
            lang: 'en',
            ggb:             { price: 36.00, desc: 'CHED / CVED' },
            inspectionPoint: { price: 105.00, desc: 'Use of inspection point' },
            copyChed:        { price: 20.00, desc: 'Copy CHED / CVED', defaultQty: 1 },
            afterHours:      { price: 15.75, desc: 'Extra charges inspection point after 17:00 hrs (15%)' },
            catchCerts: { catchDesc: 'Catch certificate', procDesc: 'Handling processing statement' },
            genset:  { price: 153.00, desc: 'Gen-Set surcharge', defaultChecked: true, ledger: LEDGER.trucking },
            plugin:  { price: 57.50, desc: 'Reefer plug-in charges per container per calendar day', label: 'Reefer plug-in days' },
            chassis: { price: 66.00, desc: 'Chassis rental per chassis, per calendar day' },
            waiting: { price: 66.00, desc: 'Waiting hours terminal, inspection points, unloading and loading' },
            dieselDefault: '21%',
            dieselIncluded: 0,
            fixedFuelBase: 82.00,   // Maasvlakte surcharge is part of the fixed template
            nvwaPerKgLine: false,
            nvwaDesc: kg => `Net weight: ${kg} kg`,
            options: [
                { key: 't1checkpoint',  ledger: LEDGER.transit, desc: 'Transit document from Terminal to Checkpoint (T1)', price: 41.00 },
                { key: 't1destination', ledger: LEDGER.transit, desc: 'Transit document from Checkpoint to Destination (T1)', price: 41.00 },
                { key: 'seal',          ledger: LEDGER.docs,    desc: 'Customs seal - under transit', price: 12.50 },
                { key: 'noshowlineage', ledger: LEDGER.noShow, desc: 'Inspection point no show Lineage', price: 60.00 },
                { key: 'noshowthermo',  ledger: LEDGER.noShow, desc: 'Inspection point no show Thermotraffic', price: 160.00 }
            ],
            debtorHints: ['Anduronda', 'ANDURONDA'],
            extras: [
                { group: 'Coldstore', key: 'inouttake', ledger: LEDGER.warehouseInOut, desc: 'In and outtake, crossdocking if palletized', price: 12.30, unit: 'pallet' },
                { group: 'Coldstore', key: 'inouttakeloose', ledger: LEDGER.warehouseInOut, desc: 'In and outtake, not palletized / loose (grossweight)', price: 31.50, unit: 'ton' },
                { group: 'Coldstore', key: 'crossloose', ledger: LEDGER.crossdock, desc: 'Crossdocking, not palletized / loose (grossweight)', price: 31.50, unit: 'ton' },
                { group: 'Coldstore', key: 'crosspallet', ledger: LEDGER.crossdock, desc: 'Crossdocking palletized by truck, fixed price per unit', price: 315.00, unit: 'unit' },
                { group: 'Coldstore', key: 'sorting25', ledger: LEDGER.warehouseInOut, desc: 'Sorting sizes 2 to 5 (grossweight)', price: 9.00, unit: 'ton' },
                { group: 'Coldstore', key: 'sorting610', ledger: LEDGER.warehouseInOut, desc: 'Sorting sizes 6 to 10 (grossweight)', price: 10.75, unit: 'ton' },
                { group: 'Coldstore', key: 'foil', ledger: LEDGER.warehouseInOut, desc: 'Foil wrapping pallets', price: 4.70, unit: 'pallet' },
                { group: 'Coldstore', key: 'storage', ledger: LEDGER.warehouseStorage, desc: 'Storage costs per calendar week', price: 4.45, unit: 'pallet/week' },
                { group: 'Coldstore', key: 'shunting', ledger: LEDGER.containerHandling, desc: 'Container shunting - checkpoint & coldstore on and off dock', price: 52.50, unit: 'ctr' },
                { group: 'Coldstore', key: 'weighing', ledger: LEDGER.misc, desc: 'Container / truck weighing', price: 49.50, unit: 'unit' },
                { group: 'Terminal RCT', key: 'rct_handling', ledger: LEDGER.containerHandling, desc: 'RCT: container handling fee, off and on chassis', price: 40.00, unit: 'ctr' },
                { group: 'Terminal RCT', key: 'rct_storage', ledger: LEDGER.plugIn, desc: 'RCT: storage & plug-in per calendar day', price: 60.00, unit: 'dag' },
                { group: 'Terminal Matrans', key: 'mat_thc', ledger: LEDGER.containerHandling, desc: 'Matrans: container handling fee, off and on chassis', price: 125.00, unit: 'ctr' },
                { group: 'Terminal Matrans', key: 'mat_plug1', ledger: LEDGER.plugIn, desc: 'Matrans: storage & plug-in day 1', price: 47.50, unit: 'dag' },
                { group: 'Terminal Matrans', key: 'mat_plug2', ledger: LEDGER.plugIn, desc: 'Matrans: storage & plug-in day 2 and onwards', price: 37.50, unit: 'dag' },
                { group: 'Terminal Matrans', key: 'mat_admin', ledger: LEDGER.docs, desc: 'Matrans: administration and customs handling', price: 85.00, unit: 'ctr' },
                { group: 'Terminal Matrans', key: 'mat_storage', ledger: LEDGER.warehouseStorage, desc: 'Matrans: storage per day', price: 12.50, unit: 'dag' },
                { group: 'Terminal Rhenus', key: 'rhe_thc', ledger: LEDGER.containerHandling, desc: 'Rhenus: container handling fee, off and on chassis', price: 125.00, unit: 'ctr' },
                { group: 'Terminal Rhenus', key: 'rhe_plug', ledger: LEDGER.plugIn, desc: 'Rhenus: plug-in per container per day', price: 75.00, unit: 'dag' },
                { group: 'Terminal Rhenus', key: 'rhe_storage', ledger: LEDGER.warehouseStorage, desc: 'Rhenus: storage per day', price: 12.50, unit: 'dag' }
            ],
            base: [
                { ledger: LEDGER.extraStop, desc: 'Checkpoint Stop',                                                    qty: 1.000, price: 66.00, perCtr: true },
                { ledger: LEDGER.importDoc, desc: 'Import customs clearance processing',                                 qty: 1.000, price: 67.00 },
                { ledger: LEDGER.trucking,  desc: 'Surcharge Maasvlakte Terminals (incl. 1 hr free pick-up/delivery)',   qty: 1.000, price: 82.00, perCtr: true },
                { ledger: LEDGER.vet,       desc: 'Inspection appointment',                                              qty: 1.000, price: 21.00, perCtr: true },
                { ledger: LEDGER.handling,  desc: 'Handling Fee',                                              qty: 1.000, price: 26.00, perCtr: true },
                { ledger: LEDGER.vet,       desc: 'Inspection point surcharge for handling customs document(s)',         qty: 1.000, price: 18.00 }
            ]
        },

        dutchseafood: {
            name: 'Dutch Seafood Trading B.V.',
            subtitle: 'Hoofddorp, Netherlands · offer 27-03-2026 · payment 21 days',
            lang: 'en',
            ggb:             { price: 41.00, desc: 'CHED / CVED' },
            inspectionPoint: { price: 120.00, desc: 'Use of inspection point' },
            copyChed:        { price: 21.00, desc: 'Copy CHED / CVED (on request before inspection)', defaultQty: 0 },
            afterHours:      { price: 15.75, desc: 'Extra charges inspection point after 17:00 hrs (15%)' },
            catchCerts: false,
            genset:  { price: 150.00, desc: 'Gen-Set surcharge', defaultChecked: true },
            plugin:  null,
            chassis: null,          // no chassis rental rate in this offer
            waiting: { price: 70.00, desc: 'Waiting hours terminal, inspection points, unloading and loading' },
            dieselDefault: '21%',
            dieselIncluded: 0,
            fixedFuelBase: 0,
            nvwaPerKgLine: false,
            nvwaDesc: kg => `Net weight: ${kg} kg`,
            options: [
                { key: 't1checkpoint', ledger: LEDGER.transit,  desc: 'Transit document Checkpoint (T1)', price: 51.00 },
                { key: 'maasvlakte', perCtr: true,   ledger: LEDGER.trucking, desc: 'Surcharge Maasvlakte Terminals (incl. 1 hr free pick-up/delivery)', price: 86.00, fuelBase: true },
                { key: 'multishop', perCtr: true,    ledger: LEDGER.trucking, desc: 'Multishop checkpoint surcharge 1 hour free', price: 70.00 },
                { key: 'noshowlineage', ledger: LEDGER.noShow, desc: 'Inspection point no show Lineage', price: 60.00 },
                { key: 'noshowthermo',  ledger: LEDGER.noShow, desc: 'Inspection point no show Thermotraffic', price: 160.00 }
            ],
            debtorHints: ['Dutch Seafood', 'DUTCHSEA', 'DUTCH SEAFOOD TRADING'],
            extras: [
                { group: 'Coldstore', key: 'inouttake', ledger: LEDGER.warehouseInOut, desc: 'In and outtake, crossdocking if palletized', price: 13.10, unit: 'pallet' },
                { group: 'Coldstore', key: 'inouttakeloose', ledger: LEDGER.warehouseInOut, desc: 'In and outtake, not palletized / loose (grossweight)', price: 32.50, unit: 'ton' },
                { group: 'Coldstore', key: 'sorting2', ledger: LEDGER.warehouseInOut, desc: 'Sorting sizes if 2 sizes (grossweight)', price: 8.95, unit: 'ton' },
                { group: 'Coldstore', key: 'foil', ledger: LEDGER.warehouseInOut, desc: 'Foil wrapping pallets', price: 5.25, unit: 'pallet' },
                { group: 'Coldstore', key: 'storage', ledger: LEDGER.warehouseStorage, desc: 'Storage costs per calendar week', price: 4.75, unit: 'pallet/week' },
                { group: 'Coldstore', key: 'shunting', ledger: LEDGER.containerHandling, desc: 'Container shunting - checkpoint & coldstore on and off dock', price: 58.00, unit: 'ctr' },
                { group: 'Coldstore', key: 'weighing', ledger: LEDGER.misc, desc: 'Container / truck weighing', price: 52.50, unit: 'unit' }
            ],
            base: [
                { ledger: LEDGER.vet,       desc: 'Inspection appointment',                                      qty: 1.000, price: 31.50, perCtr: true },
                { ledger: LEDGER.vet,       desc: 'Inspection point surcharge for handling customs document(s)', qty: 1.000, price: 18.00 },
                { ledger: LEDGER.importDoc, desc: 'Import customs clearance under direct representation',        qty: 1.000, price: 104.00 },
                { ledger: LEDGER.handling,  desc: 'Handling fee',                                                qty: 1.000, price: 52.00, perCtr: true }
            ]
        },

        /* Offerte 26-01-2026, import veterinair CAT-3. Geen kopie-CHED, geen
           toeslag na 17:00 en geen Gen-Set in deze offerte, dus die velden
           staan niet in het venster. THC, ISPS, delivery order en de
           terminaltoeslagen gaan net net, as per carrier outlay. */
        termaten: {
            name: 'J.A. Ter Maten B.V.',
            subtitle: 'Bunschoten-Spakenburg, Nederland · import veterinair CAT-3 · offerte 26-01-2026 · betaling 30 dagen',
            lang: 'nl',
            ggb:             { price: 25.00, desc: 'GGB aanvraag per gezondheidscertificaat (incl. 2 artikelen)' },
            inspectionPoint: { price: 125.00, desc: 'VET check kosten per gezondheidscertificaat' },
            copyChed:   null,
            afterHours: null,
            catchCerts: false,
            genset:  null,
            plugin:  null,
            chassis: null,
            waiting: { price: 62.50, desc: 'Wachturen keuring en lossen (1 uur vrij keuring, 2 uur vrij lossen)' },
            dieselDefault: '13%',   // januari 2026
            terminalSurchargesNetNet: true,   // terminaltoeslagen gaan net net, as per outlay
            dieselIncluded: 0,
            fixedFuelBase: 0,
            nvwaPerKgLine: true,
            nvwaDesc: kg => `NVWA keurloon, netto gewicht: ${kg} kg`,
            options: [
                { key: 'geleidedoc',    ledger: LEDGER.docs,         desc: 'Geleidedocument per container / stop', price: 25.00, perCtr: true, defaultQty: 1 },
                { key: 'ggbextra',      ledger: LEDGER.ggb,          desc: 'GGB extra container / artikel', price: 5.00 },
                { key: 'extrahs',       ledger: LEDGER.extraHsCodes, desc: 'Extra HS code (boven 2 per aangifte)', price: 5.50 },
                { key: 'handlingextra', ledger: LEDGER.handling,     desc: 'Handling fee extra container (boven 3 per B/L)', price: 7.50 }
            ],
            debtorHints: ['Ter Maten', 'TERMATEN', 'TER MATEN'],
            extras: [],
            base: [
                { ledger: LEDGER.importDoc, desc: 'Import directe vertegenwoordiging (incl. 2 HS codes)', qty: 1.000, price: 45.00 },
                { ledger: LEDGER.extraStop, desc: 'Stop checkpoint',                                      qty: 1.000, price: 62.50, perCtr: true },
                { ledger: LEDGER.handling,  desc: 'Handling fee per B/L (incl. 3 containers)',            qty: 1.000, price: 25.00 }
            ]
        },

        /* Offer 02-04-2026. Trucking to Breskens only; the Westerschelde tunnel
           (approx. 50,00 per container) applies to that destination, so it
           starts ticked. Fuel goes over the flat rate incl. the terminal
           surcharges (Maasvlakte). No Gen-Set, plug-in, chassis or after-hours
           rate in this offer. */
        eightswisspeaks: {
            name: 'Eight Swiss Peaks GmbH',
            subtitle: 'S-chanf, Switzerland · offer 02-04-2026 · payment 21 days',
            lang: 'en',
            ggb:             { price: 40.00, desc: 'CHED / CVED' },
            inspectionPoint: { price: 120.00, desc: 'Use of inspection point' },
            copyChed:        { price: 20.00, desc: 'Copy CHED / CVED', defaultQty: 0 },
            afterHours: null,
            catchCerts: { catchDesc: 'Catch certificate + importers declaration, registration DG MARE',
                          procDesc: 'Handling processing statement, registration DG MARE', catchPrice: 60.00, procPrice: 25.00 },
            genset:  null,
            plugin:  null,
            chassis: null,
            waiting: { price: 70.00, desc: 'Waiting hours terminal, inspection points, unloading and loading' },
            dieselDefault: '22%',   // March 2026
            dieselIncluded: 0,
            fixedFuelBase: 0,
            nvwaPerKgLine: false,
            nvwaDesc: kg => `Net weight: ${kg} kg`,
            options: [
                { key: 't1nl',       ledger: LEDGER.transit,  desc: 'Transit document (T1) inside the Netherlands', price: 45.00 },
                { key: 't1abroad',   ledger: LEDGER.transit,  desc: 'Transit document (T1) outside the Netherlands', price: 60.00 },
                { key: 'maasvlakte', perCtr: true, ledger: LEDGER.trucking, desc: 'Surcharge Maasvlakte Terminals (incl. 1 hr free pick-up/delivery)', price: 85.00, fuelBase: true },
                { key: 'multishop',  perCtr: true, ledger: LEDGER.extraStop, desc: 'Multishop checkpoint surcharge 1 hour free', price: 70.00 },
                { key: 'westerschelde', perCtr: true, ledger: LEDGER.toll, desc: 'Surcharge Westerschelde tunnel (destination Breskens)', price: 50.00, defaultQty: 1 },
                { key: 'noshowlineage', ledger: LEDGER.noShow, desc: 'Inspection point no show Lineage', price: 60.00 },
                { key: 'noshowthermo',  ledger: LEDGER.noShow, desc: 'Inspection point no show Thermotraffic', price: 160.00 }
            ],
            debtorHints: ['Eight Swiss Peaks', 'EIGHT SWISS', 'EIGHTSWISS'],
            extras: [],
            base: [
                { ledger: LEDGER.handling, desc: 'Administration fee for container handling',                   qty: 1.000, price: 20.00, perCtr: true },
                { ledger: LEDGER.telexRelease, desc: 'Surrendering OBL / container release',                   qty: 1.000, price: 30.00, perCtr: true },
                { ledger: LEDGER.vet,      desc: 'Inspection appointment',                                      qty: 1.000, price: 20.00, perCtr: true },
                { ledger: LEDGER.vet,      desc: 'Inspection point surcharge for handling customs document(s)', qty: 1.000, price: 15.00 }
            ]
        },

        /* Offer 24-04-2026. Trucking to Barneveld, Huissen or CTT; from CTT by
           rail to Basel, the empty box back by rail and truck. The rail legs
           are typed per shipment under Rail CTT – Basel (no fuel over them);
           the empty-return truck legs are rides and carry fuel like any other.
           Left out: what the offer quotes in CHF (plug-in Basel, Basel –
           Moehlin, waiting hours in CH) - everything here is booked in EUR. */
        khfoods: {
            name: 'K+H Foods Handelsgesellschaft mbH',
            subtitle: 'Germany · offer 24-04-2026 · payment 21 days',
            lang: 'en',
            ggb:             { price: 40.00, desc: 'CHED / CVED' },
            inspectionPoint: { price: 110.00, desc: 'Use of inspection point' },
            copyChed:        { price: 20.00, desc: 'Copy CHED / CVED (on request)', defaultQty: 0 },
            afterHours:      { price: 16.50, desc: 'Extra charges inspection point after 17:00 hrs (15%)' },
            catchCerts: false,
            genset:  null,
            plugin:  null,
            chassis: null,
            waiting: { price: 68.00, desc: 'Waiting hours terminal, inspection points, unloading and loading' },
            dieselDefault: '23%',   // March 2026
            dieselIncluded: 0,
            fixedFuelBase: 0,
            nvwaPerKgLine: false,
            nvwaDesc: kg => `Net weight: ${kg} kg`,
            options: [
                { key: 't1checkpoint',  ledger: LEDGER.transit,   desc: 'Transit document from Terminal to Checkpoint (T1)', price: 45.00 },
                { key: 't1destination', ledger: LEDGER.transit,   desc: 'Transit document from Checkpoint to Destination (T1)', price: 45.00 },
                { key: 'importfiscal',  ledger: LEDGER.importDoc, desc: 'Import customs clearance under limited fiscal representation', price: 80.00 },
                { key: 'importlicense', ledger: LEDGER.docs,      desc: 'Surcharge import license including validation', price: 25.00 },
                { key: 'maasvlakte', perCtr: true, ledger: LEDGER.trucking, desc: 'Surcharge Maasvlakte Terminals (incl. 1 hr free pick-up/delivery)', price: 85.00, fuelBase: true },
                { key: 'multishop',  perCtr: true, ledger: LEDGER.extraStop, desc: 'Multishop checkpoint surcharge 1 hour free', price: 68.00 },
                { key: 'noshowlineage', ledger: LEDGER.noShow, desc: 'Inspection point no show Lineage', price: 60.00 },
                { key: 'noshowthermo',  ledger: LEDGER.noShow, desc: 'Inspection point no show Thermotraffic', price: 160.00 }
            ],
            debtorHints: ['K+H Foods', 'KH Foods', 'K+H Handelsgesellschaft', 'KH Handelsgesellschaft'],
            extras: [
                { group: 'Rail CTT – Basel', key: 'rail_basel', ledger: LEDGER.trucking, desc: 'Railtransport from CTT Rotterdam to Basel/CH', price: 975.00, unit: 'ctr' },
                { group: 'Rail CTT – Basel', key: 'rail_plugctt', ledger: LEDGER.plugIn, desc: 'Plug-in at CTT per container', price: 50.00, unit: 'dag' },
                { group: 'Rail CTT – Basel', key: 'rail_heavy', ledger: LEDGER.misc, desc: 'Heavy weight surcharge (payload >= 25.000 kgs)', price: 80.00, unit: 'ctr' },
                { group: 'Rail CTT – Basel', key: 'rail_infra', ledger: LEDGER.trucking, desc: 'Infrastructure surcharge', price: 8.00, unit: 'TEU' },
                { group: 'Empty return', key: 'rail_empty', ledger: LEDGER.trucking, desc: 'Railtransport empty return Basel – CTT', price: 575.00, unit: 'ctr' },
                { group: 'Empty return', key: 'rail_emptyinfra', ledger: LEDGER.trucking, desc: 'Infrastructure surcharge empty return', price: 8.00, unit: 'TEU' }
            ],
            base: [
                { ledger: LEDGER.handling, desc: 'Handling fee',                                                 qty: 1.000, price: 27.00, perCtr: true },
                { ledger: LEDGER.vet,      desc: 'Inspection appointment',                                       qty: 1.000, price: 30.00, perCtr: true },
                { ledger: LEDGER.vet,      desc: 'Inspection point surcharge for handling customs document(s)',  qty: 1.000, price: 20.00 }
            ]
        },

        /* Offerte 23-03-2026. De tarieven zijn inclusief 15% dieseltoeslag
           over basistarief + Maasvlakte-toeslag + stop keurpunt; alleen het
           meerdere wordt doorbelast. Maasvlakte en multistop horen bij de
           gewone rit en staan dus aangevinkt. De energietoeslag van het
           koel-vrieshuis is variabel en staat er niet in: die gaat per outlay. */
        kegge: {
            name: 'Kegge Garnalenhandel B.V.',
            subtitle: 'Harlingen, Nederland · offerte 23-03-2026 · betaling 30 dagen',
            lang: 'nl',
            ggb:             { price: 35.00, desc: 'CHED / CVED' },
            inspectionPoint: { price: 110.00, desc: 'Gebruik keurpunt' },
            copyChed:        { price: 20.00, desc: 'Kopie GGB / CVED (bij opslag/overladen)', defaultQty: 0 },
            afterHours:      { price: 15.75, desc: 'Toeslag keurpunt na 17:00 uur (15%)' },
            catchCerts: { catchDesc: 'Vangstcertificaat + importeursdeclaratie, registratie DG MARE',
                          procDesc: 'Handling process statement + Annex VI, registratie DG MARE', catchPrice: 60.00, procPrice: 25.00 },
            genset:  null,
            plugin:  { price: 67.00, desc: 'Aansluitkosten per container op terrein vervoerder, per dag', label: 'Aansluitdagen terrein vervoerder' },
            chassis: null,
            waiting: { price: 67.00, desc: 'Wachturen terminal, keurpunt, losadres' },
            dieselDefault: '21%',   // maart 2026
            dieselIncluded: 0.15,   // tarieven zijn inclusief 15% dieseltoeslag
            fixedFuelBase: 0,
            nvwaPerKgLine: false,
            nvwaDesc: kg => `Netto gewicht: ${kg} kg`,
            options: [
                { key: 't1keurpunt',   ledger: LEDGER.transit,      desc: 'Transit document keurpunt (T1)', price: 45.00 },
                { key: 't1bestemming', ledger: LEDGER.transit,      desc: 'Transit document bestemming (T1)', price: 45.00 },
                { key: 'uitvoer',      ledger: LEDGER.exportDoc,    desc: 'Aangifte ten uitvoer directe vertegenwoordiging (incl. 3 artikelen)', price: 50.00 },
                { key: 'extrahs',      ledger: LEDGER.extraHsCodes, desc: 'Extra HS codes / artikelen', price: 10.00 },
                { key: 'maasvlakte', perCtr: true, ledger: LEDGER.trucking,  desc: 'Maasvlakte terminal toeslag (1 uur vrij opzetten / afzetten)', price: 82.00, fuelBase: true, defaultQty: 1 },
                { key: 'multistop',  perCtr: true, ledger: LEDGER.extraStop, desc: 'Multistop keurpunt (1 uur vrij voor keuren)', price: 67.00, fuelBase: true, defaultQty: 1 },
                { key: 'noshowlineage', ledger: LEDGER.noShow, desc: 'Kosten keurpunt bij no show Lineage', price: 60.00 },
                { key: 'noshowthermo',  ledger: LEDGER.noShow, desc: 'Kosten keurpunt bij no show Thermotraffic', price: 160.00 }
            ],
            debtorHints: ['Kegge Garnalen', 'KEGGE'],
            extras: [
                { group: 'Frigocare', key: 'inuitslag', ledger: LEDGER.warehouseInOut, desc: 'In- en uitslag per pallet (ook indien los/los)', price: 13.10, unit: 'pallet' },
                { group: 'Frigocare', key: 'losseCartons', ledger: LEDGER.warehouseInOut, desc: 'In- en uitslag toeslag losse cartons (bruto gewicht)', price: 32.50, unit: 'ton' },
                { group: 'Frigocare', key: 'overladenLos', ledger: LEDGER.crossdock, desc: 'Overladen los (bruto gewicht)', price: 32.50, unit: 'ton' },
                { group: 'Frigocare', key: 'overladenPallets', ledger: LEDGER.crossdock, desc: 'Overladen pallets - op pallets in de container (vaste prijs)', price: 331.00, unit: 'ctr' },
                { group: 'Frigocare', key: 'sorteren25', ledger: LEDGER.warehouseInOut, desc: 'Sorteerkosten 2 t/m 5 soorten (bruto gewicht)', price: 9.15, unit: 'ton' },
                { group: 'Frigocare', key: 'sorteren610', ledger: LEDGER.warehouseInOut, desc: 'Sorteerkosten 6 t/m 10 soorten (bruto gewicht)', price: 11.55, unit: 'ton' },
                { group: 'Frigocare', key: 'folie', ledger: LEDGER.warehouseInOut, desc: 'Folien pallets', price: 5.25, unit: 'pallet' },
                { group: 'Frigocare', key: 'opslag', ledger: LEDGER.warehouseStorage, desc: 'Opslag per kalenderweek of gedeeltelijk (excl. toeslag)', price: 4.70, unit: 'pallet/week' },
                { group: 'Frigocare', key: 'shunting', ledger: LEDGER.containerHandling, desc: 'Container shunting van en aan het dok', price: 57.50, unit: 'ctr' },
                { group: 'Frigocare', key: 'weging', ledger: LEDGER.misc, desc: 'Container / truck weging', price: 47.00, unit: 'unit' }
            ],
            base: [
                { ledger: LEDGER.importDoc, desc: 'Aangifte ten invoer directe vertegenwoordiging',          qty: 1.000, price: 85.00 },
                { ledger: LEDGER.handling,  desc: 'Handling fee, organiseren vrijstelling, indienen B/L',    qty: 1.000, price: 40.00, perCtr: true },
                { ledger: LEDGER.vet,       desc: 'Aanmelden inspectie',                                     qty: 1.000, price: 42.00, perCtr: true },
                { ledger: LEDGER.vet,       desc: 'Afwikkeling douanedocumentatie T1 / IMA',                 qty: 1.000, price: 18.00 }
            ]
        },

        /* Offerte 08-04-2026. Zelfde opbouw als Kegge (inclusief 15% diesel
           over basistarief + Maasvlakte + stop keurpunt), zonder koel-vrieshuis. */
        unitedseafood: {
            name: 'United Seafood Producers B.V.',
            subtitle: 'Harlingen, Nederland · offerte 08-04-2026 · betaling 30 dagen',
            lang: 'nl',
            ggb:             { price: 36.00, desc: 'CHED / CVED' },
            inspectionPoint: { price: 110.00, desc: 'Gebruik keurpunt' },
            copyChed:        { price: 21.00, desc: 'Kopie GGB / CVED (op verzoek / standaard bij lab check)', defaultQty: 0 },
            afterHours:      { price: 15.75, desc: 'Toeslag keurpunt na 17:00 uur (15%)' },
            catchCerts: { catchDesc: 'Vangstcertificaat + importeursdeclaratie, registratie DG MARE',
                          procDesc: 'Handling process statement + Annex VI, registratie DG MARE', catchPrice: 55.00, procPrice: 25.00 },
            genset:  null,
            plugin:  null,
            chassis: null,
            waiting: { price: 67.00, desc: 'Wachturen terminal, keurpunt, losadres' },
            dieselDefault: '21%',   // maart 2026
            dieselIncluded: 0.15,   // tarieven zijn inclusief 15% dieseltoeslag
            fixedFuelBase: 0,
            nvwaPerKgLine: false,
            nvwaDesc: kg => `Netto gewicht: ${kg} kg`,
            options: [
                { key: 't1keurpunt',   ledger: LEDGER.transit, desc: 'Transit document keurpunt (T1)', price: 46.00 },
                { key: 't1bestemming', ledger: LEDGER.transit, desc: 'Transit document bestemming (T1)', price: 46.00 },
                { key: 'maasvlakte', perCtr: true, ledger: LEDGER.trucking,  desc: 'Maasvlakte terminal toeslag (1 uur vrij opzetten / afzetten)', price: 82.00, fuelBase: true, defaultQty: 1 },
                { key: 'multistop',  perCtr: true, ledger: LEDGER.extraStop, desc: 'Multistop keurpunt (1 uur vrij voor keuren)', price: 67.00, fuelBase: true, defaultQty: 1 },
                { key: 'noshowlineage', ledger: LEDGER.noShow, desc: 'Kosten keurpunt bij no show Lineage', price: 60.00 },
                { key: 'noshowthermo',  ledger: LEDGER.noShow, desc: 'Kosten keurpunt bij no show Thermotraffic', price: 160.00 }
            ],
            debtorHints: ['United Seafood', 'UNITED SEAFOOD PRODUCERS'],
            extras: [],
            base: [
                { ledger: LEDGER.importDoc, desc: 'Aangifte ten invoer directe vertegenwoordiging',          qty: 1.000, price: 87.00 },
                { ledger: LEDGER.handling,  desc: 'Handling fee, organiseren vrijstelling, indienen B/L',    qty: 1.000, price: 41.00, perCtr: true },
                { ledger: LEDGER.vet,       desc: 'Aanmelden inspectie',                                     qty: 1.000, price: 42.00, perCtr: true },
                { ledger: LEDGER.vet,       desc: 'Afwikkeling douanedocumentatie T1 / IMA',                 qty: 1.000, price: 18.00 }
            ]
        },

        /* Offer 24-03-2026, adjusted version. Rates are terminal - checkpoint -
           destination - empty depot, incl. two hours free of unloading and one
           at the vet check; handling per bill of lading. Maut to Ostbevern
           (95,00) and Versmold (130,00) is in the ride's Maut field from the
           start. Euromax / Delta / RWG: the standard ECT and RWG surcharges. */
        vossko: {
            name: 'Vossko GmbH & Co. KG',
            subtitle: 'Ostbevern, Germany · offer 24-03-2026 (adjusted) · payment 30 days',
            lang: 'en',
            ggb:             { price: 35.00, desc: 'GGB / CHED' },
            inspectionPoint: { price: 105.00, desc: 'Use of inspection point' },
            copyChed:   null,
            afterHours: null,
            catchCerts: false,
            genset:  null,
            plugin:  null,
            chassis: null,
            waiting: { price: 75.00, desc: 'Waiting hours (after 2 hrs free of unloading / 1 hr free at the vet check)' },
            dieselDefault: '20%',   // March 2026
            dieselIncluded: 0,
            fixedFuelBase: 0,
            nvwaPerKgLine: false,
            nvwaDesc: kg => `Net weight: ${kg} kg`,
            options: [
                { key: 't1',           ledger: LEDGER.transit,        desc: 'T1 document', price: 30.00 },
                { key: 't1closure',    ledger: LEDGER.closureTransit, desc: 'T1 closure', price: 12.50 },
                { key: 'extrahs',      ledger: LEDGER.extraHsCodes,   desc: 'Additional HS codes', price: 4.50 },
                { key: 'courier',      ledger: LEDGER.courier,        desc: 'Couriers costs', price: 40.50 },
                { key: 'intcustoms',   ledger: LEDGER.customsInsp,    desc: 'Intervention customs inspection', price: 32.50 },
                { key: 'intnvwa',      ledger: LEDGER.vet,            desc: 'Intervention NVWA (block)', price: 35.00 },
                { key: 'printdocs',    ledger: LEDGER.docs,           desc: 'Printing documents at the inspection point', price: 30.00 },
                { key: 'license',      ledger: LEDGER.docs,           desc: 'License administration incl. SharePoint visibility', price: 5.50 },
                { key: 'maasvlakte', perCtr: true, ledger: LEDGER.trucking,  desc: 'Terminal surcharge Maasvlakte', price: 65.00, fuelBase: true },
                { key: 'extrastop',  perCtr: true, ledger: LEDGER.extraStop, desc: 'Extra stop checkpoint', price: 85.00 },
                { key: 'nvwacancel',   ledger: LEDGER.cancellation,   desc: 'NVWA late cancellation fee', price: 105.00 },
                { key: 'noshow',       ledger: LEDGER.noShow,         desc: 'Inspection point no show', price: 125.00 }
            ],
            debtorHints: ['Vossko'],
            extras: [],
            base: [
                { ledger: LEDGER.importDoc, desc: 'Import direct representation (incl. 3 HS codes)', qty: 1.000, price: 55.00 },
                { ledger: LEDGER.handling,  desc: 'Handling fee per bill of lading',                 qty: 1.000, price: 55.00 }
            ]
        },

        /* Offer 07-04-2026 (Cory Brothers, valid to 31-12-2026). Trucking
           Rotterdam to Tholen only. Terminal surcharge, THC and NVWA are
           charged as per outlay (net net). Fuel: April 29%. GGB drops to 35,-
           per CHED above 5 CHEDs in one container: not automated, change the
           price by hand. */
        tonysdelight: {
            name: "Tony's Delight Europe B.V.",
            subtitle: 'Tholen, Nederland · offer 07-04-2026 · payment 30 days',
            lang: 'en',
            ggb:             { price: 45.00, desc: 'GGB / CHED' },
            inspectionPoint: { price: 145.00, desc: 'Use of inspection point' },
            copyChed:   null,
            afterHours: null,
            catchCerts: false,
            genset:  null,
            plugin:  null,
            chassis: null,
            waiting: { price: 75.00, desc: 'Waiting hours (1 hr free at terminal pick-up and empty delivery, 2 hrs free of unloading)' },
            dieselDefault: '29%',   // April 2026
            terminalSurchargesNetNet: true,   // terminal surcharge as per outlay
            dieselIncluded: 0,
            fixedFuelBase: 0,
            nvwaPerKgLine: false,
            nvwaDesc: kg => `Net weight: ${kg} kg`,
            options: [
                { key: 't1',         ledger: LEDGER.transit,        desc: 'T1 document', price: 40.00 },
                { key: 't1closure',  ledger: LEDGER.closureTransit, desc: 'T1 closure', price: 18.50 },
                { key: 'extrahs',    ledger: LEDGER.extraHsCodes,   desc: 'Additional HS codes', price: 7.00 },
                { key: 'courier',    ledger: LEDGER.courier,        desc: 'Couriers costs', price: 42.50 },
                { key: 'customsoffice', ledger: LEDGER.docs,        desc: 'Documents to/from Customs Office', price: 25.00 },
                { key: 'intcustoms', ledger: LEDGER.customsInsp,    desc: 'Intervention customs inspection', price: 22.50 },
                { key: 'intnvwa',    ledger: LEDGER.vet,            desc: 'Intervention NVWA (block)', price: 35.00 },
                { key: 'printdocs',  ledger: LEDGER.docs,           desc: 'Printing documents at the inspection point', price: 30.00 },
                { key: 'noshow',     ledger: LEDGER.noShow,         desc: 'Inspection point no show', price: 145.00 },
                { key: 'nvwacancel', ledger: LEDGER.cancellation,   desc: 'NVWA late cancellation fee', price: 145.00 },
                { key: 'chedcancel', ledger: LEDGER.cancellation,   desc: 'CHED cancellation fee', price: 185.00 }
            ],
            debtorHints: ["Tony's Delight", 'Tonys Delight', 'TONYSDEL', 'Tony Delight'],
            extras: [],
            base: [
                { ledger: LEDGER.vet,       desc: 'Inspection appointment',                          qty: 1.000, price: 15.00, perCtr: true },
                { ledger: LEDGER.importDoc, desc: 'Import direct representation (incl. 3 HS codes)', qty: 1.000, price: 75.00 },
                { ledger: LEDGER.handling,  desc: 'Handling fee per bill of lading',                 qty: 1.000, price: 65.00 }
            ]
        }
    };

    /* -------------------------------------------------------------------------
       DESTINATIONS - one source for both the checkbox list and the billed price.
       fuelIncluded: the rate already contains fuel, so it stays out of the
       diesel calculation base.
       ------------------------------------------------------------------------- */
    const DESTINATIONS = {
        eurofoodlink: [
            { id: 'EF_1',  price: 412.00,  label: 'Lokaal RTM',                       desc: 'Terminal Rotterdam – Lokaal RTM.' },
            { id: 'EF_2',  price: 385.00,  label: 'Via keurpunt naar Matrans',        desc: 'Terminal Rotterdam – Via keurpunt naar Matrans.' },
            { id: 'EF_3',  price: 385.00,  label: 'Via keurpunt naar Rhenus',         desc: 'Terminal Rotterdam – Via keurpunt naar Rhenus.' },
            { id: 'EF_4',  price: 535.00,  label: 'Amsterdam (3 uur vrij)',           desc: 'Terminal Rotterdam – Amsterdam (3 uur vrij van lossing).' },
            { id: 'EF_5',  price: 562.00,  label: 'Breskens (2 uur vrij)',            desc: 'Terminal Rotterdam – Breskens (2 uur vrij van lossing).' },
            { id: 'EF_6',  price: 385.00,  label: 'Den Haag / Scheveningen (2 uur vrij)', desc: 'Terminal Rotterdam – Den Haag / Scheveningen (2 uur vrij van lossing).' },
            { id: 'EF_7',  price: 455.00,  label: 'Ijmuiden (2 uur vrij)',            desc: 'Terminal Rotterdam – Ijmuiden (2 uur vrij van lossing).' },
            { id: 'EF_8',  price: 562.00,  label: 'Leveroy/Nederweert (2 uur vrij)',  desc: 'Terminal Rotterdam – Leveroy/Nederweert (2 uur vrij van lossing).' },
            { id: 'EF_9',  price: 583.00,  label: 'Horn (2 uur vrij)',                desc: 'Terminal Rotterdam – Horn (2 uur vrij van lossing).' },
            { id: 'EF_10', price: 428.00,  label: 'Nieuw Vennep (2 uur vrij)',        desc: 'Terminal Rotterdam – Nieuw Vennep (2 uur vrij van lossing).' },
            { id: 'EF_11', price: 482.00,  label: 'Nijkerk/Huissen (2 uur vrij)',     desc: 'Terminal Rotterdam – Nijkerk/Huissen (2 uur vrij van lossing).' },
            { id: 'EF_12', price: 385.00,  label: 'Rijnsburg (2 uur vrij)',           desc: 'Terminal Rotterdam – Rijnsburg (2 uur vrij van lossing).' },
            { id: 'EF_13', price: 523.00,  label: 'Lommel (2 uur vrij)',              desc: 'Terminal Rotterdam – Lommel (2 uur vrij van lossing).' },
            { id: 'EF_14', price: 562.00,  label: 'Urk (2 uur vrij)',                 desc: 'Terminal Rotterdam – Urk (2 uur vrij van lossing).' },
            { id: 'EF_15', price: 471.00,  label: 'Yerseke (2 uur vrij)',             desc: 'Terminal Rotterdam – Yerseke (2 uur vrij van lossing).' },
            { id: 'EF_16', price: 1030.00, label: 'Bielefeld (2 uur vrij)',           desc: 'Terminal Rotterdam – Bielefeld (2 uur vrij van lossing).', foreign: true },
            { id: 'EF_17', price: 1750.00, label: 'Deizisau (73779) (2 uur vrij)',    desc: 'Terminal Rotterdam – Deizisau (73779) (2 uur vrij van lossing).', foreign: true },
            { id: 'EF_18', price: 1525.00, label: 'Hamburg (2 uur vrij)',             desc: 'Terminal Rotterdam – Hamburg (2 uur vrij van lossing).', foreign: true, note: 'na-offerte' }
        ],
        kuhneheitz: [
            { id: 'KH_1',  price: 352.00,  label: 'Lokaal RTM afkoppelen All-in',  desc: 'Trucking Rotterdam terminal naar lokaal RTM afkoppelen', checked: true },
            { id: 'KH_2',  price: 375.00,  label: 'Via keurpunt naar Matrans',     desc: 'Trucking Rotterdam terminal via keurpunt naar Matrans' },
            { id: 'KH_3',  price: 375.00,  label: 'Via keurpunt naar Rhenus',      desc: 'Trucking Rotterdam terminal via keurpunt naar Rhenus' },
            { id: 'KH_4',  price: 579.00,  label: 'Alphen a/d Rijn',               desc: 'Trucking Rotterdam terminal naar Alphen a/d Rijn' },
            { id: 'KH_5',  price: 723.00,  label: 'Arnhem / Heerhugowaard',        desc: 'Trucking Rotterdam terminal naar Arnhem / Heerhugowaard' },
            { id: 'KH_6',  price: 642.00,  label: 'Barneveld/Nijkerk/Woudenberg/Hansweert', desc: 'Trucking Rotterdam terminal naar Barneveld/Nijkerk/Woudenberg/Hansweert' },
            { id: 'KH_7',  price: 589.00,  label: 'Breda / Hazeldonk',             desc: 'Trucking Rotterdam terminal naar Breda / Hazeldonk' },
            { id: 'KH_8',  price: 648.00,  label: 'Brecht',                        desc: 'Trucking Rotterdam terminal naar Brecht', foreign: true },
            { id: 'KH_9',  price: 893.00,  label: 'Brugge',                        desc: 'Trucking Rotterdam terminal naar Brugge', foreign: true },
            { id: 'KH_10', price: 787.00,  label: 'Brussel/Drogenbos',             desc: 'Trucking Rotterdam terminal naar Brussel/Drogenbos', foreign: true },
            { id: 'KH_11', price: 1197.00, label: 'Dissen',                        desc: 'Trucking Rotterdam terminal naar Dissen', foreign: true },
            { id: 'KH_12', price: 851.00,  label: 'Harlingen',                     desc: 'Trucking Rotterdam terminal naar Harlingen' },
            { id: 'KH_13', price: 653.00,  label: 'Huissen/Oss',                   desc: 'Trucking Rotterdam terminal naar Huissen/Oss' },
            { id: 'KH_14', price: 664.00,  label: 'Kesteren',                      desc: 'Trucking Rotterdam terminal naar Kesteren' },
            { id: 'KH_15', price: 1106.00, label: 'Koln',                          desc: 'Trucking Rotterdam terminal naar Koln', foreign: true },
            { id: 'KH_16', price: 839.00,  label: 'Leveroy/Urk',                   desc: 'Trucking Rotterdam terminal naar Leveroy/Urk' },
            { id: 'KH_17', price: 824.00,  label: 'Lichtenvoorde',                 desc: 'Trucking Rotterdam terminal naar Lichtenvoorde' },
            { id: 'KH_18', price: 552.00,  label: 'Moerdijk',                      desc: 'Trucking Rotterdam terminal naar Moerdijk' },
            { id: 'KH_19', price: 925.00,  label: 'Niederkruchten',                desc: 'Trucking Rotterdam terminal naar Niederkruchten', foreign: true },
            { id: 'KH_20', price: 733.00,  label: 'Puurs',                         desc: 'Trucking Rotterdam terminal naar Puurs', foreign: true },
            { id: 'KH_21', price: 611.00,  label: 'Rosmalen',                      desc: 'Trucking Rotterdam terminal naar Rosmalen' },
            { id: 'KH_22', price: 552.00,  label: 'Zoetermeer',                    desc: 'Trucking Rotterdam terminal naar Zoetermeer' }
        ],
        anduronda: [
            { id: 'A_1', price: 358.00, label: 'Coldstore Rotterdam All-in',  desc: 'Terminal Rotterdam - Coldstore Rotterdam All-in.' },
            { id: 'A_2', price: 225.00, label: 'RCT (storage & plug-in)',     desc: 'Terminal Rotterdam - RCT (storage & plug-in).' },
            { id: 'A_3', price: 350.00, label: 'Matrans Terminal',            desc: 'Terminal Rotterdam - Matrans Terminal.' },
            { id: 'A_4', price: 764.00, label: 'Koln (D-50996)',              desc: 'Terminal Rotterdam - Koln (D-50996) 2 Hrs free of unloading.', foreign: true },
            { id: 'A_5', price: 820.00, label: 'Troisdorf (D-53842)',         desc: 'Terminal Rotterdam – Troisdorf (D-53842) 2 Hrs free of unloading.', foreign: true },
            { id: 'A_6', price: 702.00, label: 'Herne (D-44653)',             desc: 'Terminal Rotterdam – Herne (D-44653) 2 Hrs free of unloading.', foreign: true, checked: true }
        ],
        termaten: [
            { id: 'TM_1', price: 490.00, label: 'RTM – Checkpoint – Ter Maten Bunschoten-Spakenburg',
              desc: 'Uithalen Terminal RTM – Checkpoint – Ter Maten Bunschoten-Spakenburg – leeg retour Terminal RTM', checked: true }
        ],
        dutchseafood: [
            { id: 'DS_1', price: 430.00,  label: 'Coldstore Rotterdam All-in',        desc: 'Terminal Rotterdam – Coldstore Rotterdam All-in.', checked: true },
            { id: 'DS_2', price: 611.00,  label: 'Amsterdam / Harderwijk (3 hrs free)', desc: 'Terminal Rotterdam – Amsterdam / Harderwijk (3 hours freetime for unloading).' },
            { id: 'DS_3', price: 2300.00, label: 'Neustadt a.d. Aisch (91413) (2 hrs free)', desc: 'Terminal Rotterdam – Neustadt a.d. Aisch (91413) (2 hours freetime for unloading).', foreign: true }
        ],
        vbfood: [
            { id: 'VB_1', price: 352.00,  label: 'Coldstore Eurofrigo / Frigocare All-in', desc: 'Terminal Rotterdam - Coldstore Eurofrigo / frigocare All-in.', checked: true },
            { id: 'VB_2', price: 254.00,  label: 'Coldstore Coolport',   desc: 'Terminal Rotterdam – Coldstore Coolport' },
            { id: 'VB_3', price: 254.00,  label: 'RSC, CTT or Matrans',  desc: 'Terminal Rotterdam – RSC, CTT or Matrans' },
            { id: 'VB_4', price: 190.00,  label: 'Rhenus – CTT',         desc: 'Rhenus – CTT including fuelsurcharge', fuelIncluded: true, note: 'incl. fuel' },
            { id: 'VB_5', price: 518.00,  label: 'Breskens',             desc: 'Terminal Rotterdam – Breskens' },
            { id: 'VB_6', price: 2096.00, label: 'Moehlin (CH-4313)',    desc: 'Terminal Rotterdam – Moehlin (CH-4313)', foreign: true },
            // Excluding surcharges: the Maasvlakte surcharge is added on top and
            // the diesel surcharge is calculated over the base plus Maasvlakte.
            { id: 'VB_7', price: 254.00,  label: 'Rhenus → FLX hub',      desc: 'Rhenus – FLX hub (excl. toeslagen)', note: '+ Maasvlakte', requires: ['maasvlakte'] }
        ],
        eightswisspeaks: [
            { id: 'ES_1', price: 560.00, label: 'Breskens', desc: 'Terminal Rotterdam – Breskens', checked: true }
        ],
        khfoods: [
            { id: 'KF_1', price: 480.00, label: 'Barneveld (2 hrs free)', desc: 'Terminal Rotterdam – Barneveld (2 hours free of unloading)', checked: true },
            { id: 'KF_2', price: 795.00, label: 'Huissen (2 hrs free)',   desc: 'Terminal Rotterdam – Huissen (2 hours free of unloading)' },
            { id: 'KF_3', price: 275.00, label: 'CTT (rail to Basel)',    desc: 'Terminal Rotterdam – CTT' },
            { id: 'KF_4', price: 155.00, label: 'Empty return CTT → Waalhaven / RST South / North / Uniport', desc: 'Empty return: trucking CTT to Waalhaven / RST South / North / Uniport' },
            { id: 'KF_5', price: 190.00, label: 'Empty return CTT → Botlek', desc: 'Empty return: trucking CTT to Botlek' },
            { id: 'KF_6', price: 225.00, label: 'Empty return CTT → RCT Kramer / Maasvlakte RTM', desc: 'Empty return: trucking CTT to RCT Kramer / Maasvlakte RTM' }
        ],
        kegge: [
            { id: 'KG_1', price: 412.00, label: 'Lokaal RTM',             desc: 'Terminal Rotterdam – Lokaal RTM' },
            { id: 'KG_2', price: 644.00, label: 'Harlingen (2 uur vrij)', desc: 'Terminal Rotterdam – Harlingen (2 uur vrij voor lossing)', checked: true }
        ],
        unitedseafood: [
            { id: 'US_1', price: 412.00, label: 'Lokaal RTM',             desc: 'Terminal Rotterdam – Lokaal RTM' },
            { id: 'US_2', price: 643.00, label: 'Harlingen (2 uur vrij)', desc: 'Terminal Rotterdam – Harlingen (2 uur vrij voor lossing)', checked: true },
            { id: 'US_3', price: 540.00, label: 'Urk (2 uur vrij)',       desc: 'Terminal Rotterdam – Urk (2 uur vrij voor lossing)' }
        ],
        vossko: [
            { id: 'VK_1', price: 545.00, label: 'Venlo',      desc: 'Pick up terminal – checkpoint – Venlo – empty depot' },
            { id: 'VK_2', price: 545.00, label: 'Roermond',   desc: 'Pick up terminal – checkpoint – Roermond – empty depot' },
            { id: 'VK_3', price: 225.00, label: 'Maasvlakte', desc: 'Pick up terminal – checkpoint – Maasvlakte – empty depot' },
            { id: 'VK_4', price: 451.00, label: 'Barneveld',  desc: 'Pick up terminal – checkpoint – Barneveld – empty depot' },
            { id: 'VK_5', price: 598.00, label: 'Lintelo',    desc: 'Pick up terminal – checkpoint – Lintelo – empty depot' },
            { id: 'VK_6', price: 818.00, label: 'Ostbevern (D)', desc: 'Pick up terminal – checkpoint – Ostbevern – empty depot', foreign: true, maut: 95.00, checked: true },
            { id: 'VK_7', price: 855.00, label: 'Versmold (D)',  desc: 'Pick up terminal – checkpoint – Versmold – empty depot', foreign: true, maut: 130.00 }
        ],
        tonysdelight: [
            { id: 'TD_1', price: 485.00, label: 'Tholen (1 hr free pick-up, 2 hrs free unloading)', desc: 'Pick up Rotterdam for delivery Tholen', checked: true }
        ]
    };

    /* =========================================================================
       NET NET AS PER OUTLAY
       -------------------------------------------------------------------------
       Terms & conditions, all four offers:
         "Shipping line (agent); seafreight costs, THC, ISPS, ISPC, Demurrage,
          Detention, Storage, Plug-in charges. Customs charges, inspection costs,
          NVWA Laboratory check, extra surcharges, Import Duties are always
          charged net net as per outlay."
       These have NO tariff in any offer, so the script must never invent one.
       Each row below is an empty amount field: you type the figure from the
       supplier invoice and only filled rows become invoice lines.

       LEDGER MAPPING: each row books to its own ledger (THC 4959, ISPS 4949,
       Demurrage 4934, Detention 4935, Storage 4933, Duty 4924, VAT 4925, etc.).
       Nothing falls back to Miscellaneous. See the full ledger reference above
       if you want to move a row.

       VAT: import duties and disbursements often carry a different VAT code
       than the default 162. Set `vatSeq` on a row to override it per line.
       ========================================================================= */
    const OUTLAY_ITEMS = [
        { key: 'thc',               ledger: LEDGER.thc,          nl: 'THC, terminal handling charges',       en: 'THC, terminal handling charges' },
        { key: 'isps',              ledger: LEDGER.isps,         nl: 'ISPS / ISPC toeslag',                   en: 'ISPS / ISPC surcharge' },
        { key: 'demurrage',         ledger: LEDGER.demurrage,    nl: 'Demurrage',                             en: 'Demurrage' },
        { key: 'detention',         ledger: LEDGER.detention,    nl: 'Detention',                             en: 'Detention' },
        { key: 'storage',           ledger: LEDGER.storage,      nl: 'Opslagkosten',                          en: 'Storage charges' },
        { key: 'pluginCarrier',     ledger: LEDGER.specialEquip, nl: 'Plug-in kosten rederij / terminal',     en: 'Plug-in charges carrier / terminal' },
        { key: 'customsInspection', ledger: LEDGER.customsInsp,  nl: 'Douane-inspectie (scan en/of fysiek)',  en: 'Customs inspection (X-ray and/or physical)' },
        { key: 'customsCharges',    ledger: LEDGER.extraCosts,   nl: 'Douanekosten',                          en: 'Customs charges' },
        { key: 'nvwaLab',           ledger: LEDGER.nvwa,         nl: 'NVWA laboratoriumonderzoek',            en: 'NVWA laboratory check' },
        { key: 'extraSurcharges',   ledger: LEDGER.extraCosts,   nl: 'Extra toeslagen rederij',               en: 'Extra carrier surcharges' },
        // Confirmed: duties and import VAT are invoiced with VAT code 162 (0%),
        // the same as every other line, so no per-row vatSeq override is needed.
        { key: 'importDuties',      ledger: LEDGER.duty,         nl: 'Invoerrechten',                         en: 'Import duties',  vatWarning: true },
        { key: 'importVat',         ledger: LEDGER.vat,          nl: 'BTW bij invoer',                        en: 'Import VAT',     vatWarning: true }
    ];

    /* =========================================================================
       HELPERS
       ========================================================================= */

    const round2 = n => parseFloat(Number(n).toFixed(2));
    /* Quantities are not amounts: a tonnage is weighed to the kilo, and cutting
       22,862 Ton back to 22,86 both loses the weight and stops the line adding
       up - 22,86 x 13,77 is 314,78, where the invoice says 314,81. */
    const round3 = n => parseFloat(Number(n).toFixed(3));
    const money = n => CURRENCY_SYMBOL + Number(n).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function log(msg, data = '') {
        if (!DEBUG) return;
        const t = new Date().toISOString().split('T')[1].slice(0, 8);
        console.log(`[InvoiceBot ${t}] ${msg} ${data ? JSON.stringify(data) : ''}`);
    }

    async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

    // Poll for a condition instead of sleeping blind.
    async function waitFor(fn, timeout, interval) {
        const deadline = Date.now() + timeout;
        while (Date.now() < deadline) {
            try { if (fn()) return true; } catch (e) {}
            await sleep(interval || 60);
        }
        return false;
    }

    /* =========================================================================
       ONE SUBMIT PER PAGE
       -------------------------------------------------------------------------
       APEX posts a page once. Pressed a second time before the answer is back,
       FitOn answers "This page was already submitted and can not be
       re-submitted" and the line is lost. A road cost form (3708) has no list
       to count, so after Create the run could not see the save, took the page
       that was still sending for a fresh form, typed the next line into it and
       pressed Create again. Every button that sends the page now goes through
       here: once it is pressed, nothing on this page is pressed again until the
       next page has loaded - or until it is plain that the press went nowhere.
       ========================================================================= */
    let leavingAt = 0;
    const markLeaving = () => { leavingAt = Date.now(); };
    window.addEventListener('beforeunload', markLeaving);
    window.addEventListener('pagehide', markLeaving);
    /* Leaving, for two minutes: a navigation that is cancelled (a "you have
       unsaved changes" question answered with stay) must not stall a run for
       good, and no FitOn page takes that long to answer. */
    const pageIsLeaving = () => !!leavingAt && Date.now() - leavingAt < 120000;

    /* What this page has sent, if anything. Lives as long as the page does: the
       next page starts with nothing sent. */
    let sentHere = null;
    function noteSent(what, extra) {
        sentHere = Object.assign({ what, at: Date.now(), errors: errorText() }, extra || {});
    }
    const sentOnThisPage = what => !!sentHere && (!what || sentHere.what === what);
    /* A button that opens the next page is pressed once. Pressed again only
       when, fifteen seconds on, nothing has happened at all: the page is not
       leaving, so the press went nowhere. */
    const pressedJustNow = what => pageIsLeaving()
        || (sentOnThisPage(what) && Date.now() - sentHere.at < 15000);

    /* FitOn's own error on the page: a check that failed before anything was
       sent (a required field), shown without the page reloading. Then pressing
       again is safe, and needed. Only an error that was not there yet when the
       button was pressed: a red notice a page always carries says nothing. */
    function errorText() {
        const nodes = document.querySelectorAll(
            '#APEX_ERROR_MESSAGE, .t-Alert--danger, .a-Notification--error, .apex-page-item-error, .t-Form-error');
        return Array.from(nodes).filter(n => n.offsetParent !== null)
            .map(n => (n.innerText || n.textContent || '').trim()).filter(Boolean).join(' | ');
    }
    function pageShowsError() {
        const now = errorText();
        return !!now && !(sentHere && sentHere.errors === now);
    }

    /* The entry form still holds what was typed before Create: the page has not
       come back yet. A form that saved without reloading comes back empty. */
    function formStillHolds(values) {
        if (!values) return false;
        const now = formSnapshot();
        return Object.keys(values).some(k => values[k] && now[k] === values[k]);
    }
    function formSnapshot() {
        const out = {};
        for (const k of ['ledger', 'price', 'desc']) {
            const f = el(k);
            if (f) out[k] = String(f.value || '');
        }
        return out;
    }

    /* Button ids on the revenue page, with a label fallback if FitOn renumbers. */
    function findButtonByText(include, exclude) {
        const nodes = document.querySelectorAll('button, a.t-Button, input[type="button"], input[type="submit"]');
        for (const el of nodes) {
            if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
            const label = (el.innerText || el.textContent || el.value || '').trim();
            if (!label || !include.test(label)) continue;
            if (exclude && exclude.test(label)) continue;
            return el;
        }
        return null;
    }

    /* A saved record is shown in EDIT mode: same fields, but the button reads
       "Apply Changes", not "Create". Only a real Create button counts, or the
       next line gets typed over the record that was just saved. */
    function isEditForm() {
        return !!findButtonByText(/^(apply changes|save changes|wijzigingen toepassen|opslaan|delete|verwijderen)$/i);
    }
    function getCreateButton() {
        return el('createBtn')
            || findButtonByText(/^create$/i, /next|another|volgende|apply|change|delete|opslaan/i);
    }
    function getCreateNextButton() {
        return el('createNextBtn')
            || findButtonByText(/create\s*next|create and create another|opslaan en volgende/i);
    }

    /* The only honest proof that a line was booked is the revenue list growing.
       Returns null when the count cannot be read. */
    /* The count is read from the list of this run's own lines. The page holds
       more than that: FitOn's "Additional Surcharges Road" beside the form says
       "No data found" on every form, and a form can show the shipment's Costs
       while revenue is being entered. Read off the whole page, the first count
       found was another list's - 20 costs on the fresh form, the revenue list
       on the saved one - and a line that had been saved looked unsaved. */
    const LIST_TITLES = { cost: /^(costs?|kosten)\b/i, revenue: /^(revenues?|omzet|opbrengst(en)?)\b/i };
    const NOT_THIS_LIST = /surcharge|toeslag/i;
    const regionTitle = r => {
        const t = r.querySelector('.t-Region-title');
        return t ? (t.textContent || '').trim() : '';
    };
    function getSavedRowCount() {
        const own = MODE === 'revenue' ? 'revenue' : 'cost';
        const regions = [...document.querySelectorAll('.t-Region')];
        for (const r of regions.filter(r => LIST_TITLES[own].test(regionTitle(r)) && !NOT_THIS_LIST.test(regionTitle(r)))) {
            const c = rowCountIn(r.innerText || '');
            if (c !== null) return c;
        }
        // no region of its own: the whole page, less the lists that are plainly not this one
        let text = (document.body && document.body.innerText) || '';
        regions.filter(r => NOT_THIS_LIST.test(regionTitle(r)) || LIST_TITLES[own === 'cost' ? 'revenue' : 'cost'].test(regionTitle(r)))
            .forEach(r => { const t = r.innerText || ''; if (t.trim()) text = text.split(t).join('\n'); });
        return rowCountIn(text);
    }
    function rowCountIn(text) {
        const m = text.match(/row\(s\)\s*\d+\s*[-–]\s*\d+\s*of\s*(\d+)/i);
        if (m) return parseInt(m[1], 10);
        if (/\b1\s*row\(s\)\b/i.test(text)) return 1;
        /* A shipment without a single cost line yet shows "no data found" where
           the count would be. That is zero, not unreadable. Read as unreadable,
           the very first line of a fresh shipment was never checked for having
           saved, and a form FitOn refused (VAT amount empty) was typed over by
           the next line - the run then reported three lines booked with one on
           the shipment. Only on the entry form, where the list is the only
           thing that shows those words. */
        if (detectMode() && /\bno data found\b|\bgeen gegevens gevonden\b/i.test(text)) return 0;
        return null;
    }

    /* Identifies the shipment this page belongs to, for resume and duplicate checks. */
    function shipmentKey() {
        const m = location.href.match(/[?&:](\d{4,})(?::|&|$)/);
        return (location.pathname + (m ? m[1] : '')).slice(-80);
    }

    const TIMING = {
        fieldWait: 100, afterLedger: 200, vatStep: 100, settle: 200, ajaxIdle: 4000,
        beforeCreateNext: 300, afterCreateNext: 500, retry: 300, afterCreate: 2200,
        btnWait: 6000, formWait: 8000, saveWait: 12000, submitWait: 60000
    };

    /* Which FitOn page are we on? Prefer the map whose ledger field is present,
       otherwise fall back to the breadcrumb. Returns null when neither matches. */
    function detectMode() {
        // The breadcrumb names the page: Shipment > Revenue, or Shipment > Cost.
        const labels = Array.from(document.querySelectorAll('.t-Breadcrumb-label, .t-Breadcrumb-item'))
            .map(x => (x.textContent || '').trim().toLowerCase());
        for (const mode of MODES) {
            const map = SETTINGS.maps[mapKey(mode)] || {};
            const crumb = map.breadcrumb || (DEFAULT_MAPS[mapKey(mode)] || DEFAULT_MAPS[mode]).breadcrumb;
            if (crumb && labels.some(l => l === crumb.toLowerCase())) {
                if (deriveMap() || document.getElementById(map.ledger || '')) return mode;
            }
        }
        // No breadcrumb match: fall back to an explicitly configured field id.
        // A road map still belongs to its mode: costRoad is "cost".
        for (const key of Object.keys(SETTINGS.maps)) {
            const id = (SETTINGS.maps[key] || {}).ledger;
            if (id && document.getElementById(id)) return key.replace(/Road$/, '');
        }
        // Last resort: a recognisable entry form, assume the current mode.
        return deriveMap() ? MODE : null;
    }

    /* Where are we? The panel is useful on more than the entry forms: the
       specification import starts from Search, and a running worklist passes
       through the shipment page. */
    function pageKind() {
        const found = detectMode();
        if (found) { MODE = found; return 'entry'; }
        if (onSearchPage()) return 'search';
        if (onShipmentPage()) return 'shipment';
        return null;
    }

    function isEntryPage() { return !!pageKind(); }

    function setNativeValue(element, value) {
        element.focus();
        element.value = value;
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        element.blur();
    }

    function expiredRates() {
        const today = new Date().toISOString().slice(0, 10);
        return {
            transport: today > VALIDITY.transport,
            general: today > VALIDITY.general
        };
    }

    /* =========================================================================
       STYLES - light, neutral, print-shop plain. Scoped under .fip-
       ========================================================================= */
    const styleElem = document.createElement('style');
    styleElem.textContent = `
        .fip-root, .fip-root * { box-sizing: border-box; }
        .fip-root {
            --fip-bg: #ffffff;
            --fip-surface: #f8fafc;
            --fip-border: #e2e8f0;
            --fip-text: #0f172a;
            --fip-muted: #64748b;
            --fip-accent: #1d4ed8;
            --fip-accent-soft: #eff6ff;
            --fip-danger: #b91c1c;
            --fip-warn-bg: #fffbeb;
            --fip-warn-border: #fcd34d;
            --fip-warn-text: #92400e;
            --fip-ok: #15803d;
            --fip-border-strong: #cbd5e1;
            --fip-hover: #e2e8f0;
            --fip-subtle: #f1f5f9;
            --fip-faint: #94a3b8;
            --fip-accent-hover: #1e40af;
            --fip-accent-border: #bfdbfe;
            --fip-ok-bg: #f0fdf4;
            --fip-ok-border: #bbf7d0;
            --fip-ok-text: #166534;
            --fip-ok-flash: #dcfce7;
            --fip-ok-line: #16a34a;
            --fip-bad-bg: #fef2f2;
            --fip-bad-border: #fecaca;
            --fip-danger-hover: #991b1b;
            --fip-info-bg: #e0f2fe;
            --fip-cost: #a16207;
            --fip-cost-bar: #ca8a04;
            --fip-ring: rgba(29,78,216,.12);
            --fip-scrim: rgba(15,23,42,.45);
            --fip-shadow: 0 4px 6px -1px rgba(15,23,42,.08), 0 12px 28px -6px rgba(15,23,42,.18);
            --fip-shadow-lg: 0 24px 60px -12px rgba(15,23,42,.4);
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            color: var(--fip-text);
            font-size: 13px;
            line-height: 1.45;
        }

        /* ---- floating panel ---- */
        #fiton-invoice-helper {
            position: fixed; bottom: 20px; right: 20px; z-index: 9999;
            display: flex; flex-direction: column;
            width: 292px; max-height: 92vh;
            background: var(--fip-bg);
            border: 1px solid var(--fip-border); border-radius: 10px;
            box-shadow: var(--fip-shadow);
            overflow: hidden;
            animation: fip-panel-in .28s cubic-bezier(.22,1,.36,1) both;
            transition: box-shadow .2s ease, border-color .2s ease;
        }
        #fiton-invoice-helper.is-busy {
            border-color: var(--fip-accent-border);
            box-shadow: 0 4px 6px -1px var(--fip-ring), 0 14px 32px -6px rgba(29,78,216,.28);
        }
        @keyframes fip-panel-in {
            from { opacity: 0; transform: translateY(10px) scale(.985); }
            to   { opacity: 1; transform: none; }
        }
        .fip-panel-head {
            display: flex; align-items: center; gap: 8px;
            padding: 11px 13px; background: var(--fip-surface);
            border-bottom: 1px solid var(--fip-border);
            cursor: default; user-select: none;
        }
        .fip-panel-head .fip-dot {
            width: 7px; height: 7px; border-radius: 50%; background: var(--fip-muted); flex: none;
        }
        .fip-panel-head.is-running .fip-dot { background: var(--fip-accent); animation: fip-pulse 1.4s infinite; }
        .fip-panel-head.is-done .fip-dot { background: var(--fip-ok); }
        @keyframes fip-pulse { 0%,100% { opacity: 1 } 50% { opacity: .3 } }
        .fip-panel-title { font-weight: 600; font-size: 13px; flex: 1; letter-spacing: -.01em; }
        .fip-ver { font-size: 10px; color: var(--fip-muted); font-weight: 500; }
        .fip-collapse {
            border: none; background: none; cursor: pointer; color: var(--fip-muted);
            font-size: 15px; line-height: 1; padding: 2px 4px; border-radius: 4px;
        }
        .fip-collapse:hover { background: var(--fip-hover); color: var(--fip-text); }
        .fip-panel-body { padding: 13px; flex: 1 1 auto; overflow-y: auto; min-height: 0; }
        #fiton-invoice-helper.is-collapsed .fip-panel-body { display: none; }
        #fiton-invoice-helper.is-collapsed { height: auto; }
        .fip-panel-head { flex: none; }

        /* The dialog resizes freely in both directions from its bottom-right
           corner. A custom grip is used rather than the CSS resize property: the
           dialog is centred, so the native handle only moves at half the speed
           of the pointer and sits underneath the footer buttons.
           The floating panel keeps a fixed size. */
        .fip-modal {
            position: relative;
            resize: none;
            min-width: 380px; min-height: 300px;
            max-width: 96vw; max-height: 92vh;
        }
        .fip-modal-grip {
            position: absolute; right: 0; bottom: 0; width: 22px; height: 22px;
            cursor: nwse-resize; z-index: 5; touch-action: none;
            background: transparent; border: none; padding: 0;
        }
        .fip-modal-grip::before, .fip-modal-grip::after {
            content: ''; position: absolute; right: 4px; background: var(--fip-faint);
            border-radius: 1px; transition: background .15s ease;
        }
        .fip-modal-grip::before { bottom: 4px; width: 12px; height: 2px; transform: rotate(-45deg); transform-origin: 100% 100%; }
        .fip-modal-grip::after  { bottom: 4px; width: 6px;  height: 2px; transform: rotate(-45deg); transform-origin: 100% 100%; margin-bottom: 4px; }
        .fip-modal-grip:hover::before, .fip-modal-grip:hover::after,
        .fip-modal.is-resizing .fip-modal-grip::before, .fip-modal.is-resizing .fip-modal-grip::after {
            background: var(--fip-accent);
        }
        .fip-modal.is-resizing { animation: none; user-select: none; }
        .fip-modal.is-resizing .fip-modal-body { pointer-events: none; }

        .fip-label {
            display: block; font-size: 11px; font-weight: 600; color: var(--fip-muted);
            text-transform: uppercase; letter-spacing: .04em; margin-bottom: 5px;
        }
        .fip-root select, .fip-root input[type="text"], .fip-root input[type="number"] {
            width: 100%; padding: 8px 10px; font-size: 13px; font-family: inherit;
            color: var(--fip-text); background: var(--fip-bg);
            border: 1px solid var(--fip-border-strong); border-radius: 6px; outline: none;
            transition: border-color .15s, box-shadow .15s;
        }
        .fip-root select:focus, .fip-root input:focus {
            border-color: var(--fip-accent); box-shadow: 0 0 0 3px var(--fip-ring);
        }
        .fip-root input[type="checkbox"] { accent-color: var(--fip-accent); width: 15px; height: 15px; margin: 0; flex: none; }

        .fip-btn {
            display: inline-flex; align-items: center; justify-content: center; gap: 6px;
            border: 1px solid transparent; border-radius: 6px; cursor: pointer;
            font-family: inherit; font-size: 13px; font-weight: 600; padding: 9px 14px;
            transition: background .15s, border-color .15s, opacity .15s;
        }
        .fip-btn-primary { background: var(--fip-accent); color: #fff; }
        .fip-btn-primary:hover:not(:disabled) { background: var(--fip-accent-hover); }
        .fip-btn-primary:disabled { opacity: .55; cursor: default; }
        .fip-btn-ghost { background: var(--fip-bg); color: var(--fip-text); border-color: var(--fip-border-strong); }
        .fip-btn-ghost:hover { background: var(--fip-surface); }
        .fip-btn-danger { background: var(--fip-bg); color: var(--fip-danger); border-color: var(--fip-bad-border); }
        .fip-btn-danger:hover { background: var(--fip-bad-bg); }
        .fip-btn-block { width: 100%; }
        .fip-btn-sm { padding: 5px 9px; font-size: 11.5px; font-weight: 500; }

        #fiton-invoice-helper.is-dragging { transition: none; }
        .fip-panel-head { cursor: grab; }
        .fip-panel-head:active { cursor: grabbing; }
        .fip-detected {
            margin-top: 7px; font-size: 11px; color: var(--fip-accent);
            background: var(--fip-accent-soft); border-radius: 5px; padding: 5px 8px;
        }
        .fip-detected.is-quiet { color: var(--fip-muted); background: var(--fip-surface); }
        .fip-detected.is-warn { color: var(--fip-warn-text); background: var(--fip-warn-bg); border: 1px solid var(--fip-warn-border); }
        .fip-detected { display: flex; align-items: center; gap: 6px; }

        .fip-message {
            margin-top: 10px; padding: 8px 10px; border-radius: 6px; font-size: 11.5px; line-height: 1.45;
        }
        .fip-message.is-ok { background: var(--fip-ok-bg); border: 1px solid var(--fip-ok-border); color: var(--fip-ok-text); }
        .fip-message.is-error { background: var(--fip-bad-bg); border: 1px solid var(--fip-bad-border); color: var(--fip-danger); }
        .fip-message.is-info { background: var(--fip-accent-soft); border: 1px solid var(--fip-accent-border); color: var(--fip-accent); }
        .fip-substatus {
            font-size: 10.5px; color: var(--fip-muted); margin-top: 3px;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .fip-modes { display: flex; gap: 4px; padding: 3px; background: var(--fip-surface); border: 1px solid var(--fip-border); border-radius: 7px; margin-bottom: 11px; }
        .fip-mode {
            flex: 1; border: none; background: transparent; cursor: pointer; padding: 6px 8px;
            border-radius: 5px; font: inherit; font-size: 12px; font-weight: 600; color: var(--fip-muted);
            transition: background .15s ease, color .15s ease;
        }
        .fip-mode:hover { color: var(--fip-text); }
        .fip-mode.is-active { background: var(--fip-bg); color: var(--fip-accent); box-shadow: 0 1px 2px rgba(15,23,42,.08); }
        /* only one side available: render it as a label, not a choice */
        .fip-modes.is-single { background: transparent; border: none; padding: 0; margin-bottom: 9px; }
        .fip-modes.is-single .fip-mode {
            background: transparent; box-shadow: none; cursor: default; padding: 0;
            text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .05em;
        }
        #fiton-invoice-helper.is-cost .fip-mode.is-active { color: var(--fip-cost); }
        #fiton-invoice-helper.is-cost .fip-progress-bar.is-running { background: var(--fip-cost-bar); }

        .fip-learn { position: fixed; top: 0; left: 0; right: 0; z-index: 10002; }
        .fip-learn-inner {
            display: flex; align-items: center; gap: 12px; padding: 11px 18px;
            background: var(--fip-accent); color: #fff; font-size: 13px;
            box-shadow: 0 4px 14px rgba(15,23,42,.25);
        }
        .fip-learn-step { font-weight: 700; background: rgba(255,255,255,.2); padding: 2px 8px; border-radius: 99px; font-size: 11px; }
        .fip-learn-text { flex: 1; }
        .fip-learn .fip-btn-ghost { background: rgba(255,255,255,.14); color: #fff; border-color: rgba(255,255,255,.3); }
        body.fip-learning * { cursor: crosshair !important; }
        body.fip-learning input, body.fip-learning select, body.fip-learning button { outline: 1px dashed rgba(29,78,216,.5); }

        .fip-status {
            margin-top: 11px; padding: 9px 10px; border-radius: 6px;
            background: var(--fip-surface); border: 1px solid var(--fip-border);
            font-size: 12px; color: var(--fip-muted);
        }
        .fip-progress-track { height: 4px; background: var(--fip-hover); border-radius: 99px; margin-top: 7px; overflow: hidden; }
        .fip-progress-bar {
            height: 100%; width: 0%; border-radius: 99px;
            background: var(--fip-accent);
            transition: width .35s cubic-bezier(.4,0,.2,1), background-color .3s ease;
            position: relative; overflow: hidden;
        }
        .fip-progress-bar.is-running::after {
            content: ''; position: absolute; inset: 0;
            background: linear-gradient(90deg, transparent, rgba(255,255,255,.55), transparent);
            animation: fip-shimmer 1.15s linear infinite;
        }
        .fip-progress-bar.is-done { background: var(--fip-ok); }
        .fip-progress-bar.is-error { background: var(--fip-danger); }
        @keyframes fip-shimmer { from { transform: translateX(-100%); } to { transform: translateX(100%); } }

        /* status dot: pulsing halo while looping */
        .fip-panel-head .fip-dot { position: relative; transition: background-color .25s ease; }
        .fip-panel-head.is-running .fip-dot::after {
            content: ''; position: absolute; inset: -4px; border-radius: 50%;
            border: 1.5px solid var(--fip-accent); opacity: 0;
            animation: fip-halo 1.4s ease-out infinite;
        }
        @keyframes fip-halo {
            0%   { transform: scale(.6); opacity: .8; }
            100% { transform: scale(1.9); opacity: 0; }
        }

        /* line counter ticking over */
        .fip-status-line { display: flex; align-items: baseline; gap: 6px; }
        #fip-status-text { transition: color .2s ease; }
        .fip-tick { display: inline-block; animation: fip-tick-in .3s cubic-bezier(.22,1,.36,1); }
        @keyframes fip-tick-in { from { opacity: 0; transform: translateY(-5px); } to { opacity: 1; transform: none; } }

        /* button working state */
        .fip-spinner {
            width: 13px; height: 13px; border-radius: 50%; flex: none;
            border: 2px solid rgba(255,255,255,.35); border-top-color: #fff;
            animation: fip-spin .7s linear infinite; display: none;
        }
        .fip-btn.is-working .fip-spinner { display: inline-block; }
        @keyframes fip-spin { to { transform: rotate(360deg); } }
        .fip-btn:active:not(:disabled) { transform: translateY(1px); }
        .fip-btn { transition: background .15s, border-color .15s, opacity .15s, transform .08s ease; }

        /* completion flash */
        @keyframes fip-flash {
            0%   { background: var(--fip-ok-flash); }
            100% { background: var(--fip-surface); }
        }
        .fip-status.is-done { animation: fip-flash 1.1s ease-out; }

        /* waiting-for-form skeleton */
        .fip-waiting { opacity: .55; pointer-events: none; }
        .fip-skeleton {
            height: 34px; border-radius: 6px; margin-top: 11px;
            background: linear-gradient(90deg, var(--fip-subtle) 25%, var(--fip-hover) 37%, var(--fip-subtle) 63%);
            background-size: 400% 100%; animation: fip-skel 1.3s ease-in-out infinite;
        }
        @keyframes fip-skel { from { background-position: 100% 50%; } to { background-position: 0 50%; } }

        /* modal entrance */
        .fip-ask {
            position: fixed; inset: 0; z-index: 10005; display: flex;
            align-items: center; justify-content: center; padding: 24px;
            background: rgba(15,23,42,.5); backdrop-filter: blur(3px);
            animation: fip-fade .15s ease both;
        }
        .fip-ask-box {
            background: var(--fip-bg); border-radius: 11px; padding: 20px 22px;
            width: 100%; max-width: 430px; box-shadow: 0 20px 50px -12px rgba(15,23,42,.45);
            animation: fip-modal-in .2s cubic-bezier(.22,1,.36,1) both;
        }
        .fip-ask-title { font-size: 14.5px; font-weight: 650; margin-bottom: 7px; letter-spacing: -.01em; }
        .fip-ask-msg { font-size: 13px; color: var(--fip-text); line-height: 1.55; }
        .fip-report-summary {
            display: flex; gap: 16px; flex-wrap: wrap; font-size: 12px; color: var(--fip-muted);
            padding: 10px 0 12px; border-bottom: 1px solid var(--fip-border); margin-bottom: 10px;
        }
        .fip-report-summary b { color: var(--fip-text); font-size: 14px; }
        /* Each outcome as a block of its own, with its money under it, so the
           eye lands on "niet gelukt 441,62" rather than counting badges. */
        .fip-report-summary > span {
            display: flex; flex-direction: column; gap: 1px;
            padding-left: 10px; border-left: 3px solid var(--fip-border);
        }
        .fip-report-summary .fip-sum { color: var(--fip-text); font-variant-numeric: tabular-nums; }
        .fip-report-summary .is-ok { border-left-color: var(--fip-ok-line); }
        .fip-report-summary .is-warn { border-left-color: #f59e0b; }
        .fip-report-summary .is-bad { border-left-color: var(--fip-danger); }
        .fip-ask-actions .fip-hint { align-self: center; max-width: 300px; }
        /* Sideways too: the shipment column makes this table wider than the box. */
        .fip-report-scroll { max-height: 45vh; overflow: auto; }
        .fip-badge { font-size: 10.5px; font-weight: 600; padding: 2px 8px; border-radius: 99px; white-space: nowrap; }
        .fip-badge.is-ok { background: var(--fip-ok-bg); color: var(--fip-ok-text); }
        .fip-badge.is-warn { background: var(--fip-warn-bg); color: var(--fip-warn-text); }
        .fip-badge.is-bad { background: var(--fip-bad-bg); color: var(--fip-danger); }
        .fip-reason { color: var(--fip-muted); font-size: 11.5px; }
        .fip-ask-actions { display: flex; justify-content: flex-end; gap: 9px; margin-top: 18px; }
        .fip-btn-danger-solid { background: var(--fip-danger); color: #fff; }
        .fip-btn-danger-solid:hover { background: var(--fip-danger-hover); }

        .fip-overlay { animation: fip-fade .18s ease both; }
        .fip-overlay .fip-modal { animation: fip-modal-in .26s cubic-bezier(.22,1,.36,1) both; }
        @keyframes fip-fade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes fip-modal-in {
            from { opacity: 0; transform: translateY(14px) scale(.98); }
            to   { opacity: 1; transform: none; }
        }
        .fip-foot-total strong { transition: color .2s ease; }
        .fip-check { transition: background .12s ease; }
        .fip-route { animation: fip-row-in .22s ease both; }
        @keyframes fip-row-in { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }

        @media (prefers-reduced-motion: reduce) {
            .fip-root, .fip-root *, #fiton-invoice-helper, .fip-overlay, .fip-overlay * {
                animation: none !important; transition: none !important;
            }
        }

        /* ---- modal ---- */
        .fip-overlay {
            position: fixed; inset: 0; z-index: 10000; display: flex;
            align-items: center; justify-content: center; padding: 24px;
            background: var(--fip-scrim); backdrop-filter: blur(3px);
        }
        .fip-modal {
            display: flex; flex-direction: column;
            width: 100%; max-width: 720px; max-height: 90vh;
            background: var(--fip-bg); border-radius: 12px;
            box-shadow: var(--fip-shadow-lg);
            overflow: hidden;
        }
        .fip-modal-head {
            padding: 16px 22px; border-bottom: 1px solid var(--fip-border); background: var(--fip-bg);
            display: flex; align-items: flex-start; gap: 12px;
        }
        .fip-modal-head h3 { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: -.01em; }
        .fip-modal-head p { margin: 2px 0 0; font-size: 11.5px; color: var(--fip-muted); }
        .fip-modal-close {
            margin-left: auto; border: none; background: none; cursor: pointer;
            color: var(--fip-muted); font-size: 20px; line-height: 1; padding: 2px 6px; border-radius: 5px;
        }
        .fip-modal-close:hover { background: var(--fip-surface); color: var(--fip-text); }
        .fip-modal-body { padding: 18px 22px; overflow-y: auto; background: var(--fip-surface); }
        .fip-modal-foot {
            position: relative;
            padding: 13px 22px; border-top: 1px solid var(--fip-border); background: var(--fip-bg);
            display: flex; align-items: center; gap: 12px;
        }
        .fip-preset-bar { display: flex; align-items: center; gap: 6px; }
        .fip-preset-bar select { width: 150px; margin-top: 0; padding: 6px 8px; font-size: 12px; }
        .fip-foot-total { flex: 1; font-size: 12px; color: var(--fip-muted); }
        .fip-foot-total strong { display: block; font-size: 18px; color: var(--fip-text); font-weight: 650; letter-spacing: -.02em; }

        .fip-card {
            background: var(--fip-bg); border: 1px solid var(--fip-border);
            border-radius: 9px; padding: 14px 15px; margin-bottom: 13px;
        }
        .fip-card-title {
            display: flex; align-items: center; gap: 8px;
            font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em;
            color: var(--fip-muted); margin-bottom: 11px;
        }
        .fip-card-title .fip-count {
            margin-left: auto; text-transform: none; letter-spacing: 0; font-weight: 600;
            font-size: 11px; color: var(--fip-accent); background: var(--fip-accent-soft);
            padding: 2px 7px; border-radius: 99px;
        }
        .fip-tarifflink {
            display: inline-block; margin-top: 6px; font-size: 12px; color: var(--fip-accent);
            text-decoration: none; border-bottom: 1px solid rgba(29,78,216,.3);
        }
        .fip-tarifflink:hover { border-bottom-color: var(--fip-accent); }
        .fip-tarifflink.is-off { color: var(--fip-muted); border-bottom: none; cursor: default; }
        .fip-drop {
            border: 2px dashed var(--fip-border-strong); border-radius: 9px; padding: 22px 16px; text-align: center;
            background: var(--fip-surface); transition: border-color .15s ease, background .15s ease;
        }
        .fip-drop.is-over { border-color: var(--fip-accent); background: var(--fip-accent-soft); }
        .fip-drop-icon { font-size: 22px; margin-bottom: 6px; }
        .fip-drop-link { color: var(--fip-accent); cursor: pointer; text-decoration: underline; }
        .fip-update {
            display: block; font-size: 11.5px; line-height: 1.4; margin-bottom: 9px;
            padding: 8px 10px; border-radius: 7px;
            background: var(--fip-warn-bg); color: var(--fip-warn-text);
            border: 1px solid var(--fip-warn-border);
        }
        .fip-update b { display: block; font-weight: 700; }
        .fip-ver.is-old { color: var(--fip-warn-text); font-weight: 700; }

        .fip-doc {
            border: 1px solid var(--fip-border); border-radius: 8px; padding: 9px 10px;
            margin-top: 8px; background: var(--fip-surface);
        }
        .fip-doc.is-bad { border-color: var(--fip-bad-border); background: var(--fip-bad-bg); }
        .fip-doc-head { display: flex; align-items: center; gap: 8px; }
        .fip-doc-name {
            font-size: 12.5px; font-weight: 600; flex: none; max-width: 42%;
            overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .fip-doc-meta { flex: 1; font-size: 11px; color: var(--fip-muted); text-align: right; }
        .fip-doc-del {
            flex: none; border: none; background: none; cursor: pointer; line-height: 1;
            font-size: 17px; color: var(--fip-muted); padding: 0 2px;
        }
        .fip-doc-del:hover { color: var(--fip-danger); }
        .fip-doc-fields {
            display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
            gap: 8px; margin-top: 8px;
        }
        .fip-docgroup td { background: var(--fip-bg); font-size: 11.5px; padding-top: 7px; }
        .fip-docgroup td:last-child { font-variant-numeric: tabular-nums; }

        .fip-details { margin-top: 10px; }
        .fip-details summary { font-size: 12px; color: var(--fip-muted); cursor: pointer; }
        .fip-details[open] summary { margin-bottom: 7px; }
        .fip-textarea {
            width: 100%; min-height: 90px; resize: vertical; font-family: inherit; font-size: 12px;
            padding: 9px 10px; border: 1px solid var(--fip-border-strong); border-radius: 6px; background: var(--fip-bg);
            color: var(--fip-text); line-height: 1.45;
        }
        .fip-textarea:focus { outline: none; border-color: var(--fip-accent); box-shadow: 0 0 0 3px var(--fip-ring); }
        /* takes what is left of the row, so a long description is cut short
           with an ellipsis instead of pushing the total off the card */
        .fip-lines { padding: 4px 6px; width: 100%; max-width: 0; min-width: 240px; }
        .fip-linerow { display: flex; align-items: baseline; gap: 8px; font-size: 11.5px; padding: 1px 0; }
        .fip-linedesc { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .fip-lineledger {
            font-size: 10px; font-weight: 600; color: var(--fip-accent);
            background: var(--fip-accent-soft); border-radius: 4px; padding: 1px 5px; flex: none;
        }
        .fip-lineledger.is-guess { color: var(--fip-warn-text); background: var(--fip-warn-bg); }
        .fip-lineamt { flex: none; font-variant-numeric: tabular-nums; color: var(--fip-muted); min-width: 62px; text-align: right; }
        .fip-linebtn {
            flex: none; border: none; background: none; cursor: pointer; line-height: 1;
            font-size: 12px; color: var(--fip-muted); padding: 0 3px;
        }
        .fip-linebtn:hover { color: var(--fip-accent); }
        .fip-linebtn.is-ok { color: var(--fip-ok-text); font-weight: 700; font-size: 13px; }
        .fip-linebtn.is-del:hover { color: var(--fip-danger); }
        /* editing: the description on a line of its own, the rest below it -
           the column is too narrow for all of it side by side */
        .fip-linerow.is-editing { align-items: center; flex-wrap: wrap; gap: 4px 5px; padding: 3px 0 5px; }
        .fip-linerow.is-editing .fip-lineinput[data-edit="desc"] { flex: 1 1 100%; }
        .fip-lineinput, .fip-lineselect {
            font: inherit; font-size: 11.5px; padding: 3px 6px; min-width: 0;
            border: 1px solid var(--fip-border); border-radius: 5px; background: var(--fip-bg); color: inherit;
        }
        .fip-lineinput:focus, .fip-lineselect:focus { outline: none; border-color: var(--fip-accent); }
        .fip-lineinput { flex: 1; }
        .fip-lineselect { flex: 1 1 120px; }
        .fip-lineinput-amt { flex: none; width: 80px; text-align: right; }
        .fip-addline { border: none; background: none; cursor: pointer; font-size: 11px; color: var(--fip-accent); padding: 3px 0 0; }
        .fip-addline:hover { text-decoration: underline; }
        .fip-spec-row { cursor: pointer; }
        .fip-spec-row:hover td { background: var(--fip-surface); }
        .fip-spec-row.is-chosen td { background: var(--fip-accent-soft); }
        .fip-cc-row { cursor: default; }
        .fip-costmap { display: grid; grid-template-columns: 18px minmax(0, 1.2fr) minmax(0, 1fr) auto; gap: 8px; align-items: baseline;
            padding: 5px 0; border-top: 1px solid var(--fip-border); font-size: 12px; }
        .fip-costmap:first-of-type { border-top: 0; }
        .fip-costmap-i { font-weight: 700; text-align: center; }
        .fip-costmap.is-used .fip-costmap-i { color: var(--fip-ok-text); }
        .fip-costmap.is-unknown .fip-costmap-i { color: var(--fip-warn-text); }
        .fip-costmap.is-covered, .fip-costmap.is-skip { color: var(--fip-muted); }
        .fip-costmap-src .fip-price { margin-left: 4px; }
        .fip-cc-other { display: inline-flex; gap: 4px; align-items: center; white-space: nowrap; cursor: pointer; }
        .fip-root .fip-cc-row input.cc-desc,
        .fip-root .fip-cc-row input.cc-price { padding: 5px 8px; font-size: 12px; min-width: 0; }
        .fip-root .fip-cc-row input.cc-desc { flex: 1 1 auto; width: auto; }
        .fip-root .fip-cc-row input.cc-price { flex: none; width: 92px; text-align: right; }
        .fip-cc-row .fip-tag { white-space: nowrap; }
        .fip-cc-row .fip-price { margin-left: 0; white-space: nowrap; }
        #carrier-costs { margin-bottom: 14px; }
        /* ---- teaching a layout ---- */
        .fip-teach-modal { width: min(1100px, 96vw); max-height: 92vh; }
        .fip-teach-step { display: flex; align-items: center; gap: 14px; padding: 12px 22px; background: var(--fip-accent-soft); border-bottom: 1px solid var(--fip-border); }
        .fip-teach-step > div:nth-child(2) { flex: 1; }
        .fip-teach-n { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--fip-accent); white-space: nowrap; }
        .fip-teach-body { padding: 10px 16px; }
        .fip-teach-rows { font: 11.5px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
        .fip-trow { display: flex; flex-wrap: wrap; gap: 4px; padding: 3px 6px; border-radius: 5px; cursor: pointer; border-left: 3px solid transparent; }
        .fip-trow:hover { background: var(--fip-surface); }
        .fip-trow.is-start { background: var(--fip-accent-soft); border-left-color: var(--fip-accent); }
        .fip-trow.is-charge { background: var(--fip-ok-bg); border-left-color: var(--fip-ok-line); }
        .fip-trow.is-end { background: var(--fip-subtle); border-left-color: var(--fip-faint); }
        .fip-trow.is-total { background: var(--fip-warn-bg); border-left-color: var(--fip-cost-bar); }
        .fip-tcell { padding: 1px 5px; border-radius: 4px; border: 1px solid transparent; white-space: pre-wrap; }
        .fip-tcell:hover { border-color: var(--fip-accent); background: var(--fip-bg); }
        .fip-tcell.is-num { color: var(--fip-accent-hover); }
        .fip-tcell.is-amt { background: var(--fip-ok-flash); border-color: var(--fip-ok-line); font-weight: 700; }
        .fip-tcell.is-desc { background: var(--fip-info-bg); border-color: #0284c7; }
        .fip-teach-result { padding: 10px 22px; border-top: 1px solid var(--fip-border); max-height: 190px; overflow: auto; }
        .fip-teach-sum { font-size: 12.5px; margin-bottom: 6px; }
        .fip-teach-sum.is-ok { color: var(--fip-ok); }
        .fip-teach-sum.is-bad { color: var(--fip-warn-text); }
        .fip-teach-lines > div { display: grid; grid-template-columns: 130px 1fr 90px; gap: 10px; font-size: 12px; padding: 2px 0; }
        .fip-teach-lines > div > span:last-child { text-align: right; font-variant-numeric: tabular-nums; }
        .fip-subgroup { margin-bottom: 12px; }
        .fip-subgroup:last-child { margin-bottom: 0; }
        .fip-subgroup-title {
            font-size: 11.5px; font-weight: 600; color: var(--fip-text); margin-bottom: 7px;
            padding-bottom: 5px; border-bottom: 1px solid var(--fip-border);
        }
        .fip-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
        .fip-field label { display: block; font-size: 11.5px; color: var(--fip-muted); margin-bottom: 4px; font-weight: 500; }
        .fip-hint { font-size: 10.5px; color: var(--fip-muted); margin-top: 4px; }

        .fip-check {
            display: flex; align-items: center; gap: 9px; padding: 6px 8px;
            border-radius: 6px; cursor: pointer; font-size: 12.5px;
        }
        .fip-check:hover { background: var(--fip-surface); }
        .fip-check .fip-price { margin-left: auto; color: var(--fip-muted); font-variant-numeric: tabular-nums; font-size: 12px; }
        .fip-check .fip-tag {
            font-size: 9.5px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em;
            background: var(--fip-accent-soft); color: var(--fip-accent); padding: 1px 6px; border-radius: 4px;
        }
        .fip-checklist { display: flex; flex-direction: column; gap: 1px; }
        .fip-root .fip-check input.fip-opt-qty { flex: none; width: 58px; padding: 4px 6px; font-size: 12px; text-align: right; }
        .fip-scroll { max-height: 210px; overflow-y: auto; margin: 0 -6px; padding: 0 6px; }

        .fip-toolbar { display: flex; gap: 8px; margin-bottom: 9px; }
        .fip-toolbar input { flex: 1; padding: 6px 9px; font-size: 12px; }

        .fip-route {
            display: flex; align-items: center; gap: 10px; padding: 8px 10px;
            border: 1px solid var(--fip-border); border-radius: 7px; margin-top: 7px; background: var(--fip-surface);
        }
        .fip-route-name { flex: 1.6; font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .fip-route-fld { flex: 1; }
        .fip-route-fld label { display: block; font-size: 10px; color: var(--fip-muted); margin-bottom: 2px; }
        .fip-route-fld input { padding: 5px 7px; font-size: 12px; }

        .fip-banner {
            display: flex; gap: 9px; padding: 10px 12px; border-radius: 7px; margin-bottom: 13px;
            background: var(--fip-warn-bg); border: 1px solid var(--fip-warn-border);
            color: var(--fip-warn-text); font-size: 11.5px; line-height: 1.5;
        }
        .fip-banner b { font-weight: 700; }
        .fip-empty { font-size: 11.5px; color: var(--fip-muted); font-style: italic; padding: 4px 2px; }

        /* ---- preview table ---- */
        .fip-table { width: 100%; border-collapse: collapse; font-size: 12px; background: var(--fip-bg); }
        .fip-table th {
            position: sticky; top: 0; background: var(--fip-bg); z-index: 1;
            text-align: left; font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em;
            color: var(--fip-muted); font-weight: 700; padding: 8px 6px; border-bottom: 1px solid var(--fip-border);
        }
        .fip-table td { padding: 7px 6px; border-bottom: 1px solid var(--fip-subtle); vertical-align: top; }
        .fip-table td.num, .fip-table th.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .fip-table .fip-ledger { color: var(--fip-muted); font-size: 11px; }
        .fip-table tr.fip-total td {
            font-weight: 700; font-size: 13px; border-top: 2px solid var(--fip-text); border-bottom: none; padding-top: 10px;
        }
        .fip-table tr.fip-credit td { color: var(--fip-ok); }
        .fip-table .fip-rownum { color: var(--fip-faint); padding-top: 11px; }
        .fip-group-head td {
            background: var(--fip-surface); font-size: 10.5px; font-weight: 700;
            text-transform: uppercase; letter-spacing: .04em; color: var(--fip-muted);
            padding: 6px; border-bottom: 1px solid var(--fip-border);
        }
        .fip-group-head .fip-group-total { color: var(--fip-text); font-size: 12px; text-transform: none; letter-spacing: 0; }
        .fip-cell {
            width: 100%; border: 1px solid transparent; border-radius: 5px;
            padding: 4px 6px; font: inherit; font-size: 12px; color: inherit; background: transparent;
            transition: border-color .15s ease, background .15s ease;
        }
        .fip-cell:hover { border-color: var(--fip-border); background: var(--fip-bg); }
        .fip-cell:focus { border-color: var(--fip-accent); background: var(--fip-bg); outline: none; box-shadow: 0 0 0 3px var(--fip-ring); }
        .fip-cell-num { text-align: right; font-variant-numeric: tabular-nums; }
        .fip-line-total { padding-top: 11px; font-variant-numeric: tabular-nums; }
        .fip-row-del {
            border: none; background: none; cursor: pointer; color: var(--fip-border-strong);
            font-size: 15px; line-height: 1; padding: 4px 5px; border-radius: 4px;
        }
        .fip-row-del:hover { background: var(--fip-bad-bg); color: var(--fip-danger); }
        tr.fip-removed { opacity: .4; }
        tr.fip-removed .fip-cell { text-decoration: line-through; }
        /* ---- template steps, sections, kept input ---- */
        .fip-steps { display: flex; gap: 6px; list-style: none; margin: 0 0 9px; padding: 0; font-size: 11px; font-weight: 600; color: var(--fip-faint); }
        .fip-steps li { display: flex; align-items: center; gap: 6px; }
        .fip-steps li + li::before { content: ''; width: 18px; height: 1px; background: var(--fip-border-strong); margin-right: 2px; }
        .fip-steps span {
            display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 50%;
            border: 1px solid var(--fip-border-strong); font-size: 10px; background: var(--fip-bg);
        }
        .fip-steps li.is-active { color: var(--fip-accent); }
        .fip-steps li.is-active span { background: var(--fip-accent); border-color: var(--fip-accent); color: #fff; }
        .fip-steps li.is-done { color: var(--fip-ok); }
        .fip-steps li.is-done span { background: var(--fip-ok-bg); border-color: var(--fip-ok-border); color: var(--fip-ok); }

        .fip-secnav {
            position: sticky; top: -18px; z-index: 3; display: flex; gap: 6px; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none;
            margin: -18px -22px 14px; padding: 10px 22px; background: var(--fip-bg);
            border-bottom: 1px solid var(--fip-border);
        }
        .fip-secnav button {
            border: 1px solid var(--fip-border); background: var(--fip-surface); color: var(--fip-muted);
            border-radius: 99px; padding: 3px 10px; font: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer; white-space: nowrap; flex: none;
            transition: background .15s, color .15s, border-color .15s;
        }
        .fip-secnav button:hover { color: var(--fip-text); border-color: var(--fip-border-strong); }
        .fip-secnav button.is-active { background: var(--fip-accent-soft); color: var(--fip-accent); border-color: var(--fip-accent-border); }

        .fip-draft {
            display: flex; align-items: center; gap: 10px; margin-bottom: 12px; padding: 9px 12px;
            border: 1px solid var(--fip-accent-border); background: var(--fip-accent-soft); color: var(--fip-accent);
            border-radius: 9px; font-size: 12.5px;
        }
        .fip-draft > div { flex: 1; }
        .fip-draft > span { font-size: 15px; }
        .fip-draft-hint { cursor: default; }
        .fip-linkbtn { display: inline-block; margin-top: 5px; padding: 0; border: none; background: none; font: inherit; font-size: 11.5px;
                       color: var(--fip-accent); cursor: pointer; }
        .fip-linkbtn:hover { text-decoration: underline; }

        /* ---- review screen: whole descriptions, ledger to choose ---- */
        .fip-table-edit { table-layout: fixed; width: 100%; }
        .fip-table-edit td.num .fip-cell-num { min-width: 0; width: 100%; }
        textarea.fip-cell-desc { resize: none; overflow: hidden; line-height: 1.4; min-height: 30px; font: inherit; display: block; width: 100%; }
        .fip-ledger select.fip-cell-ledger {
            width: auto; max-width: 100%; margin-top: 3px; padding: 2px 22px 2px 6px; height: auto; font-size: 11px;
            color: var(--fip-muted); background-color: transparent; border: 1px solid transparent; border-radius: 5px; cursor: pointer;
        }
        .fip-ledger select.fip-cell-ledger:hover, .fip-ledger select.fip-cell-ledger:focus { border-color: var(--fip-border-strong); color: var(--fip-text); background-color: var(--fip-bg); }

        /* ---- a little more finish ---- */
        .fip-root .fip-btn { transition: background .15s, border-color .15s, box-shadow .15s, transform .05s; }
        .fip-root .fip-btn:active:not(:disabled) { transform: translateY(1px); }
        .fip-root .fip-btn:focus-visible, .fip-root button:focus-visible { outline: 2px solid var(--fip-accent); outline-offset: 2px; }
        .fip-modal-body { scrollbar-width: thin; scrollbar-color: var(--fip-border-strong) transparent; }
        .fip-card { transition: border-color .2s; }
        .fip-card:focus-within { border-color: var(--fip-accent-border); }

        /* ---- client templates from an offer ---- */
        .fip-overlay .fip-modal.fip-modal-wide { width: 1040px; max-width: 96vw; }
        .fip-banner.fip-banner-quiet { background: var(--fip-accent-soft); border-color: var(--fip-accent-border); color: var(--fip-text); }
        .fip-ownclient { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--fip-border); }
        .fip-ownclient:last-child { border-bottom: none; }
        .fip-ownclient > div { flex: 1; min-width: 0; }
        .fip-ownclient span { display: block; font-size: 11.5px; color: var(--fip-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .fip-ed-table { width: 100%; margin-bottom: 8px; }
        .fip-ed-table th.num, .fip-ed-table td.num { text-align: right; width: 96px; }
        .fip-ed-table th.ctr, .fip-ed-table td.ctr { text-align: center; width: 58px; }
        .fip-ed-table td { padding: 4px 4px; vertical-align: middle; }
        .fip-ed-table input:not([type="checkbox"]), .fip-ed-table select { width: 100%; padding: 5px 7px; font-size: 12.5px; }
        .fip-ed-table select { max-width: 230px; }
        .fip-pricecell { display: flex; align-items: center; gap: 4px; }
        .fip-pricecell input { text-align: right; }
        .fip-printed { font-style: normal; width: 14px; flex: none; font-size: 12px; text-align: center; }
        .fip-printed.is-ok { color: var(--fip-ok); }
        .fip-printed.is-warn { color: var(--fip-warn-text); font-weight: 700; }
        .fip-printed.is-unknown { color: var(--fip-faint); font-weight: 700; }
        .fip-docgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 10px 14px; margin-bottom: 8px; }
        .fip-docpair { display: grid; grid-template-columns: 1fr 118px; gap: 6px; }
        .fip-docpair input { width: 100%; }

        /* ---- dark: as FitOn's own dark theme, or chosen with ◐ in the panel ---- */
        html.fip-theme-dark .fip-root {
            color-scheme: dark;
            --fip-bg: #161b22;
            --fip-surface: #1c222c;
            --fip-border: #2b3340;
            --fip-text: #e6e9ef;
            --fip-muted: #9aa5b4;
            --fip-accent: #6d97ff;
            --fip-accent-soft: rgba(109,151,255,.13);
            --fip-danger: #f87171;
            --fip-warn-bg: rgba(234,179,8,.10);
            --fip-warn-border: rgba(234,179,8,.38);
            --fip-warn-text: #facc15;
            --fip-ok: #4ade80;
            --fip-border-strong: #3a4352;
            --fip-hover: #262d39;
            --fip-subtle: #1f252f;
            --fip-faint: #6c7788;
            --fip-accent-hover: #4f7df0;
            --fip-accent-border: rgba(109,151,255,.38);
            --fip-ok-bg: rgba(74,222,128,.10);
            --fip-ok-border: rgba(74,222,128,.32);
            --fip-ok-text: #86efac;
            --fip-ok-flash: rgba(74,222,128,.22);
            --fip-ok-line: #22c55e;
            --fip-bad-bg: rgba(248,113,113,.10);
            --fip-bad-border: rgba(248,113,113,.35);
            --fip-danger-hover: #fca5a5;
            --fip-info-bg: rgba(56,189,248,.13);
            --fip-cost: #fbbf24;
            --fip-cost-bar: #eab308;
            --fip-ring: rgba(109,151,255,.28);
            --fip-scrim: rgba(0,0,0,.62);
            --fip-shadow: 0 4px 6px -1px rgba(0,0,0,.35), 0 12px 28px -6px rgba(0,0,0,.55);
            --fip-shadow-lg: 0 24px 60px -12px rgba(0,0,0,.7);
        }
        html.fip-theme-dark .fip-root .fip-btn-primary { background: #3b6ef0; }
        html.fip-theme-dark .fip-root .fip-btn-primary:hover:not(:disabled) { background: #4f7df0; }
        html.fip-theme-dark .fip-root select option { background: #161b22; color: #e6e9ef; }
    `;
    document.head.appendChild(styleElem);

    /* =========================================================================
       PRICING
       ========================================================================= */

    function nvwaAmount(kg) {
        return Math.min(Math.max(round2(kg * NVWA.rate), NVWA.min), NVWA.max);
    }

    function parseDieselSurcharge(input, base, alreadyIncluded) {
        if (!input) return { amount: 0 };
        const clean = String(input).trim();
        const hasCurrency = /€|eur/i.test(clean);
        const absMatch = clean.match(/^(?:€|eur\s*)?\s*([\d.,]+)\s*(?:eur|€)?$/i);
        if (hasCurrency && absMatch) {
            return { amount: round2(parseFloat(absMatch[1].replace(',', '.')) || 0) };
        }
        let pct = null;
        if (clean.endsWith('%')) pct = parseFloat(clean) / 100;
        else if (!isNaN(parseFloat(clean))) { const v = parseFloat(clean); pct = v <= 1 ? v : v / 100; }
        if (pct === null || isNaN(pct)) return { amount: 0 };
        return { amount: round2(base * Math.max(0, pct - (alreadyIncluded || 0))) };
    }

    /* An option is ticked with a count; presets from before 9.30 hold true. */
    const optionCount = (options, key) => {
        const v = options && options[key];
        return v === true ? 1 : Math.max(0, Math.round(Number(v) || 0));
    };
    // A ride's own diesel percentage, or the standard one when left empty.
    const routeDiesel = (dest, o) => String((dest && dest.diesel) || '').trim() || o.dieselInput;

    function buildItemsList(templateType, o) {
        const cfg = CLIENTS[templateType];
        const nl = cfg.lang === 'nl';
        const items = [];
        const ctr = Math.max(1, Math.round(o.containers || 1));   // per-container multiplier

        const G = {
            base:    nl ? 'Basis' : 'Base charges',
            docs:    nl ? 'Documenten' : 'Documents',
            check:   nl ? 'Keurpunt & NVWA' : 'Inspection & NVWA',
            transport: nl ? 'Transport' : 'Transport',
            surch:   nl ? 'Toeslagen' : 'Surcharges',
            extras:  nl ? 'Coldstore & terminal' : 'Coldstore & terminal',
            outlay:  nl ? 'Net net per outlay' : 'Net net as per outlay',
            other:   nl ? 'Overig' : 'Other'
        };

        // raw = keep full precision (used only for the per-kg NVWA rate)
        const push = (ledger, desc, qty, price, group, raw) => items.push({
            ledgerId: ledger.id, ledgerName: ledger.name, desc, qty,
            price: raw ? price : round2(price), group: group || G.other
        });

        // 1. Fixed base lines. Anything marked perCtr scales with the container count.
        cfg.base.forEach(l => push(l.ledger, l.desc, l.qty * (l.perCtr ? ctr : 1), l.price, G.base));

        // 2. GGB / CHED entries. CHED/CVED IS the GGB entry - never booked twice.
        //    Two entries means one line with quantity 2, not two identical lines.
        if (o.ggbEntries > 0) {
            push(LEDGER.ggb, cfg.ggb.desc, o.ggbEntries, cfg.ggb.price, G.check);
            push(LEDGER.vet, cfg.inspectionPoint.desc, o.ggbEntries, cfg.inspectionPoint.price, G.check);
        }

        // 3. Copies of the CHED / CVED
        if (cfg.copyChed && o.copyChedQty > 0) push(LEDGER.docs, cfg.copyChed.desc, o.copyChedQty, cfg.copyChed.price, G.docs);

        // 4. After-hours inspection surcharge
        if (cfg.afterHours && o.includeAfterHours) push(LEDGER.vet, cfg.afterHours.desc, 1.000, cfg.afterHours.price, G.check);

        // 5. Catch certificates / processing statements
        if (cfg.catchCerts) {
            // 50,00 and 25,00 unless the client's offer names its own price
            if (o.catchCerts > 0) push(LEDGER.docs, cfg.catchCerts.catchDesc, o.catchCerts, cfg.catchCerts.catchPrice || 50.00, G.docs);
            if (o.procStatements > 0) push(LEDGER.docs, cfg.catchCerts.procDesc, o.procStatements, cfg.catchCerts.procPrice || 25.00, G.docs);
        }

        // 6. Optional charges, driven by each client's own options list. Each
        //    one has a count: a T1 terminal -> keurpunt -> Rhenus -> bestemming
        //    is two T1 documents after the first, not one.
        const optionalFuel = [];   // { key, amount }: terminal surcharges that carry fuel
        (cfg.options || []).forEach(opt => {
            const count = optionCount(o.options, opt.key);
            if (!count) return;
            const qty = count * (opt.perCtr ? ctr : 1.000);
            const group = (opt.ledger === LEDGER.noShow || opt.ledger === LEDGER.ggb) ? G.check
                        : [LEDGER.transit, LEDGER.docs, LEDGER.importDoc, LEDGER.extraHsCodes].includes(opt.ledger) ? G.docs
                        : opt.ledger === LEDGER.handling ? G.base
                        : G.surch;
            push(opt.ledger, opt.desc, qty, opt.price, group);
            if (opt.fuelBase) optionalFuel.push({ key: opt.key, amount: opt.price * qty });   // terminal surcharge counts towards fuel
        });

        // 7. Peak surcharges (standard rates, identical for every client)
        if (o.includeEct) push(LEDGER.peak, nl ? 'ECT (Terminal) toeslag' : 'ECT (Terminal) Peak Surcharge', ctr, ECT_SURCHARGE, G.surch);
        if (o.includeRwg) push(LEDGER.peak, nl ? 'RWG (Terminal) toeslag' : 'RWG (Terminal) Peak Surcharge', ctr, RWG_SURCHARGE, G.surch);

        // 8. Optional minimum inspection fee
        if (o.includeMinKg) push(LEDGER.nvwa, nl ? 'Minimum KG Keurloon' : 'Minimum KG inspection fee', o.minKgQty, NVWA.min, G.check);

        // 9. Trucking per destination + toll/maut. Every ride carries its own
        //    diesel percentage; rides on the same percentage share one line.
        const fuelGroups = new Map();
        const addFuel = (input, base, route) => {
            const key = String(input || '').replace(/\s+/g, '').toLowerCase();
            if (!fuelGroups.has(key)) fuelGroups.set(key, { input: String(input || '').trim(), base: 0, routes: [] });
            const g = fuelGroups.get(key);
            g.base += base;
            if (route && !g.routes.includes(route)) g.routes.push(route);
        };
        const destTable = DESTINATIONS[templateType] || [];
        const rides = [];   // the rides whose rate carries fuel, in the order chosen
        (o.destChoices || []).forEach(dest => {
            const d = destTable.find(x => x.id === dest.id);
            if (!d) { log('Unknown destination id, skipped', dest); return; }
            push(LEDGER.trucking, d.desc, ctr, d.price, G.transport);
            if (!d.fuelIncluded) rides.push({ d, input: routeDiesel(dest, o) });
            if (dest.maut > 0) push(LEDGER.toll, `Maut (DE) Rotterdam -> ${d.label}`, 1.000, dest.maut, G.transport);
            if (dest.toll > 0) push(LEDGER.toll, `Toll (NL) Rotterdam -> ${d.label}`, 1.000, dest.toll, G.transport);
        });
        rides.forEach(r => addFuel(r.input, r.d.price * ctr, r.d.label));
        /* A terminal surcharge (Maasvlakte) is part of a ride, so it takes that
           ride's diesel percentage: 254 + 83 at 44%, not 254 at 44% and 83 at
           the default. It goes with the ride that is quoted excluding it, else
           with the first ride - the one that leaves the terminal. Only without
           a ride does it fall back to the default percentage. */
        const rideFor = key => rides.find(r => (r.d.requires || []).includes(key)) || rides[0] || null;
        const fixedFuel = [{ key: '', amount: cfg.fixedFuelBase * ctr }, ...optionalFuel].filter(f => f.amount > 0);
        fixedFuel.forEach(f => {
            const ride = rideFor(f.key);
            addFuel(ride ? ride.input : o.dieselInput, f.amount, ride ? ride.d.label : null);
        });

        // 10. NVWA - always clamped between the minimum and maximum fee
        if (o.nettKg > 0) {
            const clampedKg = Math.min(Math.max(o.nettKg, NVWA.minKg), NVWA.maxKg);
            const withinBand = o.nettKg >= NVWA.minKg && o.nettKg <= NVWA.maxKg;
            if (cfg.nvwaPerKgLine && withinBand) {
                push(LEDGER.nvwa, cfg.nvwaDesc(o.nettKg), o.nettKg, NVWA.rate, G.check, true);
            } else if (cfg.nvwaPerKgLine) {
                const note = o.nettKg > NVWA.maxKg
                    ? ` (max. tarief ${money(NVWA.max)} bij ${NVWA.maxKg} kg)`
                    : ` (min. tarief ${money(NVWA.min)} bij ${NVWA.minKg} kg)`;
                push(LEDGER.nvwa, cfg.nvwaDesc(o.nettKg) + note, clampedKg, NVWA.rate, G.check, true);
            } else {
                let desc = cfg.nvwaDesc(o.nettKg);
                if (o.nettKg > NVWA.maxKg) desc += nl ? ` (max. ${money(NVWA.max)})` : ` (capped at ${money(NVWA.max)})`;
                else if (o.nettKg < NVWA.minKg) desc += nl ? ` (min. ${money(NVWA.min)})` : ` (minimum ${money(NVWA.min)})`;
                push(LEDGER.nvwa, desc, 1.000, nvwaAmount(o.nettKg), G.check);
            }
        }

        // 11. Coldstore and terminal activities - quantities typed per shipment
        (cfg.extras || []).forEach(ex => {
            const qty = (o.extras && o.extras[ex.key]) || 0;
            if (qty > 0) push(ex.ledger, ex.desc, qty, ex.price, G.extras);
        });

        // 12. Net net as per outlay. First the carrier charges taken over from
        //     the shipment's cost lines, each on its own ledger at cost...
        (o.carrierCosts || []).forEach(c => {
            if (!c.qty || !c.price) return;
            push({ id: c.ledgerId, name: c.ledgerName }, c.desc, c.qty, c.price, G.outlay);
            const line = items[items.length - 1];
            line.isOutlay = true;
            line.fromCost = true;
        });
        //     ...then what is typed per shipment, never a fixed tariff
        OUTLAY_ITEMS.forEach(oi => {
            const amount = (o.outlays && o.outlays[oi.key]) || 0;
            if (amount <= 0) return;
            push(oi.ledger, nl ? oi.nl : oi.en, 1.000, amount, G.outlay);
            const line = items[items.length - 1];
            line.isOutlay = true;
            if (oi.vatSeq) line.vatSeq = oi.vatSeq;
        });
        if (o.outlayOtherAmount > 0) {
            push(LEDGER.misc, o.outlayOtherDesc || (nl ? 'Doorbelasting per outlay' : 'Disbursement as per outlay'),
                 1.000, o.outlayOtherAmount, G.outlay);
            items[items.length - 1].isOutlay = true;
        }

        // 13. Gen-Set (per container, separate from any plug-in charge)
        if (cfg.genset && o.includeGenset) push(cfg.genset.ledger || LEDGER.misc, cfg.genset.desc, ctr, cfg.genset.price, G.surch);

        // 14. Plug-in charges per calendar day
        if (cfg.plugin && o.pluginDays > 0) push(LEDGER.misc, cfg.plugin.desc, o.pluginDays, cfg.plugin.price, G.other);

        // 15. Chassis rental
        if (cfg.chassis && o.chassisDays > 0) push(LEDGER.misc, cfg.chassis.desc, o.chassisDays, cfg.chassis.price, G.other);

        // 16. Tantieme (credit)
        if (o.tantiemeClient) push(LEDGER.misc, `Tantieme directe levering aan: ${o.tantiemeClient}`, 1.000, -50.00, G.other);

        // 17. Fuel surcharge over the trucking base (excl. rates that already include fuel),
        //     one line per percentage; the rides are named only when there are several
        if (!fuelGroups.size) addFuel(o.dieselInput, 0, null);   // a fixed amount needs no base
        const fuelLines = [...fuelGroups.values()];
        fuelLines.forEach(g => {
            const diesel = parseDieselSurcharge(g.input, g.base, cfg.dieselIncluded);
            if (diesel.amount <= 0) return;
            let desc = cfg.dieselIncluded > 0
                ? `DIESELTOESLAG ${g.input} (incl. ${Math.round(cfg.dieselIncluded * 100)}% in transportprijs, resterend extra)`
                : (nl ? `${g.input} brandstoftoeslag` : `${g.input} fuel surcharge`);
            if (fuelLines.length > 1 && g.routes.length) desc += ` - ${g.routes.join(', ')}`;
            push(LEDGER.fuel, desc, 1.000, diesel.amount, G.transport);
        });

        // 18. Waiting hours
        if (o.waitingHours > 0) push(LEDGER.waiting, cfg.waiting.desc, o.waitingHours, cfg.waiting.price, G.other);

        return items;
    }

    /* =========================================================================
       VALIDATION - non-blocking sanity checks shown before booking
       ========================================================================= */
    function validate(templateType, o, items) {
        const warnings = [];
        const cfg = CLIENTS[templateType];
        const destTable = DESTINATIONS[templateType] || [];
        const exp = expiredRates();

        if (exp.transport) warnings.push(`Transporttarieven waren geldig t/m ${VALIDITY.transport} (kilometertoeslag) — controleer of de trucking rates nog kloppen.`);
        if (exp.general) warnings.push(`De offertetarieven waren geldig t/m ${VALIDITY.general}.`);

        (o.destChoices || []).forEach(dest => {
            const d = destTable.find(x => x.id === dest.id);
            if (!d) return;
            if (dest.maut > 0 && !d.foreign) warnings.push(`Maut (DE) ingevuld voor ${d.label}, maar dat is geen Duitse bestemming.`);
            if (dest.maut === 0 && dest.toll === 0 && d.foreign) warnings.push(`Geen Maut/Tol ingevuld voor buitenlandse bestemming ${d.label}.`);
        });

        (o.destChoices || []).forEach(dest => {
            const d = destTable.find(x => x.id === dest.id);
            if (!d || !d.requires) return;
            d.requires.forEach(key => {
                if (o.options && o.options[key]) return;
                const opt = (cfg.options || []).find(x => x.key === key);
                warnings.push(`${d.label} is exclusief toeslagen — ${opt ? opt.desc : key} staat niet aangevinkt.`);
            });
        });

        if (o.ggbEntries === 0) warnings.push('Geen GGB / CHED entries — er wordt geen keurpunt en geen CHED in rekening gebracht.');
        if (o.copyChedQty > o.ggbEntries && o.ggbEntries > 0) warnings.push('Meer kopie-CHED regels dan GGB entries.');
        if (o.nettKg === 0) warnings.push('Netto gewicht is 0 — er wordt geen NVWA keurloon geboekt.');
        if (o.nettKg > NVWA.maxKg) warnings.push(`Netto gewicht boven ${NVWA.maxKg} kg — NVWA is afgetopt op ${money(NVWA.max)}.`);
        const dieselInputs = [...new Set([o.dieselInput, ...(o.destChoices || []).map(d => routeDiesel(d, o))]
            .map(v => String(v || '').trim()).filter(Boolean))];
        if (!dieselInputs.length) warnings.push('Geen dieseltoeslag ingevuld.');
        if (cfg.dieselIncluded > 0) dieselInputs.filter(v => v.endsWith('%')).forEach(v => {
            if (parseFloat(v) <= cfg.dieselIncluded * 100) warnings.push(`Dieseltoeslag ${v} ligt op of onder de ${Math.round(cfg.dieselIncluded * 100)}% die al in het tarief zit — er wordt niets extra doorbelast.`);
        });
        const outlayLines = items.filter(i => i.isOutlay && !i.fromCost);
        if (outlayLines.length) {
            warnings.push(`${outlayLines.length} regel(s) net net per outlay — controleer de bedragen tegen de leveranciersfactuur.`);
        }
        const fromCost = items.filter(i => i.fromCost);
        if (fromCost.length) {
            const sum = fromCost.reduce((s, i) => s + i.qty * i.price, 0);
            warnings.push(`${fromCost.length} rederijkost(en) overgenomen uit de inkoop van deze zending, samen ${money(sum)} — net net doorbelast.`);
        }
        // The same charge from the cost lines and typed by hand is charged twice.
        OUTLAY_ITEMS.forEach(oi => {
            if (!(o.outlays && o.outlays[oi.key] > 0) || oi.ledger === LEDGER.extraCosts) return;
            if (fromCost.some(i => i.ledgerId === oi.ledger.id)) {
                warnings.push(`${oi.nl} staat zowel bij de overgenomen rederijkosten als bij net net per outlay — wordt dubbel doorbelast.`);
            }
        });
        const negatives = items.filter(i => i.price < 0 && !i.fromCost && !/tantieme/i.test(i.desc));
        if (negatives.length) warnings.push('Er staan onverwachte negatieve bedragen in de regels.');

        return warnings;
    }

    /* =========================================================================
       PRESETS
       ========================================================================= */
    const presetKey = t => `fiton_presets_${t}`;

    function loadPresets(t) {
        try {
            const raw = JSON.parse(localStorage.getItem(presetKey(t)) || 'null');
            if (Array.isArray(raw)) return raw;
            if (raw && typeof raw === 'object') return [{ name: 'Standaard', opts: raw }];  // migrate the old single default
        } catch (e) { log('Presets unreadable'); }
        return [];
    }
    /* Carrier costs on one THC line or one line per charge: remembered,
       so the choice stays until it is changed. */
    const CARRIER_COMBINE_KEY = 'fiton_carrier_combine';
    function carrierCombinePref(value) {
        try {
            if (value === undefined) return localStorage.getItem(CARRIER_COMBINE_KEY) === '1';
            localStorage.setItem(CARRIER_COMBINE_KEY, value ? '1' : '0');
        } catch (e) { /* storage blocked: the box just starts unticked */ }
        return !!value;
    }
    function savePresets(t, list) {
        try { localStorage.setItem(presetKey(t), JSON.stringify(list)); }
        catch (e) { log('Preset save failed'); }
    }
    function upsertPreset(t, name, opts) {
        const list = loadPresets(t).filter(p => p.name !== name);
        // carrier costs belong to one shipment, never to a preset
        const { carrierCosts, ...kept } = opts || {};
        list.push({ name, opts: kept });
        savePresets(t, list);
        return list;
    }
    function deletePreset(t, name) {
        const list = loadPresets(t).filter(p => p.name !== name);
        savePresets(t, list);
        return list;
    }

    /* =========================================================================
       WHAT WAS TYPED IN A WINDOW - kept, and put back
       -------------------------------------------------------------------------
       Everything filled in on the template window is kept: going back from the
       review screen opens the window as it was, and a window shut by accident
       (Esc, a click beside it) opens again with the same input on the same
       shipment. Each field is known by what it is (id, name, class, data-key,
       its place among its likes), so rows drawn afresh - the routes under the
       destinations - find their values again.
       ========================================================================= */
    const SNAP_FIELDS = 'input, select, textarea';
    function fieldKeys(root) {
        const seen = {};
        return [...root.querySelectorAll(SNAP_FIELDS)]
            .filter(e => e.type !== 'file' && e.type !== 'button' && !e.closest('[data-nosnap]'))
            .map(e => {
                const sig = [e.tagName, e.id, e.name, e.className, e.dataset.key || '', e.dataset.val || '',
                             e.dataset.seq || '', /^(checkbox|radio)$/.test(e.type) ? e.value : ''].join('|');
                seen[sig] = (seen[sig] || 0) + 1;
                return { e, k: `${sig}#${seen[sig]}` };
            });
    }
    function modalSnapshot(root) {
        return fieldKeys(root).map(({ e, k }) => ({ k, v: e.value, c: !!e.checked }));
    }
    // only = which fields to put back now (the ones that draw other fields go first)
    function modalRestore(root, fields, only) {
        const by = new Map((fields || []).map(x => [x.k, x]));
        let n = 0;
        fieldKeys(root).forEach(({ e, k }) => {
            const x = by.get(k);
            if (!x || (only && !only(e))) return;
            if (/^(checkbox|radio)$/.test(e.type)) { if (e.checked !== x.c) { e.checked = x.c; n++; } }
            else if (e.value !== x.v) { e.value = x.v; n++; }
        });
        return n;
    }

    /* A draft per window and shipment. Only for a page that names its
       shipment: input from one shipment must never turn up on another. */
    const DRAFT_HOURS = 24;
    const draftKey = name => `fiton_draft_${name}`;
    const draftShipment = () => (/\d{4,}/.test(shipmentKey()) ? shipmentKey() : '');
    function saveDraft(name, fields) {
        const shipment = draftShipment();
        if (!shipment) return;
        try { localStorage.setItem(draftKey(name), JSON.stringify({ at: Date.now(), shipment, fields })); } catch (e) {}
    }
    function loadDraft(name) {
        try {
            const d = JSON.parse(localStorage.getItem(draftKey(name)) || 'null');
            if (!d || !d.shipment || d.shipment !== draftShipment()) return null;
            if (Date.now() - d.at > DRAFT_HOURS * 3600 * 1000) { localStorage.removeItem(draftKey(name)); return null; }
            return d;
        } catch (e) { return null; }
    }
    function clearDraft(name) { try { localStorage.removeItem(draftKey(name)); } catch (e) {} }
    const timeOf = at => new Date(at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });

    /* The steps of a template run, on top of each window: where you are, and
       that there is a way back. */
    function stepsHtml(active, nl) {
        const names = nl ? ['Invullen', 'Controleren', 'Boeken'] : ['Fill in', 'Review', 'Book'];
        return `<ol class="fip-steps">${names.map((n, i) =>
            `<li class="${i < active ? 'is-done' : i === active ? 'is-active' : ''}"><span>${i < active ? '✓' : i + 1}</span>${n}</li>`).join('')}</ol>`;
    }

    /* A long window gets a row of its sections on top, to jump to. */
    function addSectionNav(overlay) {
        const body = overlay.querySelector('.fip-modal-body');
        const cards = [...body.querySelectorAll(':scope > .fip-card')].filter(c => c.querySelector('.fip-card-title'));
        if (cards.length < 4) return;
        const nav = document.createElement('nav');
        nav.className = 'fip-secnav';
        nav.setAttribute('data-nosnap', '');
        cards.forEach((card, i) => {
            const title = card.querySelector('.fip-card-title').childNodes[0].textContent.trim();
            if (!title) return;
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = title.length > 26 ? title.split(/\s+/).slice(0, 3).join(' ') + '…' : title;
            b.title = title;
            b.addEventListener('click', () => {
                body.scrollTo({ top: topOf(card) - nav.offsetHeight - 8, behavior: 'smooth' });
            });
            card.dataset.sec = i;
            b.dataset.sec = i;
            nav.appendChild(b);
        });
        body.prepend(nav);
        const topOf = el => el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
        const mark = () => {
            const y = body.scrollTop + nav.offsetHeight + 24;
            let cur = cards[0];
            cards.forEach(c => { if (topOf(c) <= y) cur = c; });
            nav.querySelectorAll('button').forEach(b => {
                const on = b.dataset.sec === cur.dataset.sec;
                if (on && !b.classList.contains('is-active')) nav.scrollTo({ left: b.offsetLeft - 22, behavior: 'smooth' });
                b.classList.toggle('is-active', on);
            });
        };
        body.addEventListener('scroll', mark, { passive: true });
        mark();
    }

    /* =========================================================================
       THEME - light, dark, or as FitOn is
       ========================================================================= */
    const THEME_KEY = 'fiton_theme';
    const THEMES = ['auto', 'light', 'dark'];
    const themePref = () => { try { const v = localStorage.getItem(THEME_KEY); return THEMES.includes(v) ? v : 'auto'; } catch (e) { return 'auto'; } };
    function pageIsDark() {
        // FitOn's dark theme paints its body or the APEX page wrapper; the first that is not transparent says
        const nodes = [document.querySelector('.t-Body-content'), document.querySelector('.t-Body'), document.body, document.documentElement];
        for (const n of nodes) {
            if (!n) continue;
            const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(getComputedStyle(n).backgroundColor || '');
            if (!m || (m[4] !== undefined && parseFloat(m[4]) < 0.5)) continue;
            const [r, g, b] = [m[1], m[2], m[3]].map(Number);
            return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.4;
        }
        return false;
    }
    function applyTheme() {
        const pref = themePref();
        const dark = pref === 'dark' || (pref === 'auto' && pageIsDark());
        document.documentElement.classList.toggle('fip-theme-dark', dark);
        const b = document.getElementById('fip-theme');
        if (b) {
            b.textContent = pref === 'auto' ? '◐' : pref === 'dark' ? '☾' : '☀';
            b.title = `Thema: ${pref === 'auto' ? 'zoals FitOn' : pref === 'dark' ? 'donker' : 'licht'} (klik om te wisselen)`;
        }
    }

    /* =========================================================================
       CONFIG MODAL
       ========================================================================= */

    /* Modals resize from the bottom-right corner; the size is remembered per
       modal so you only have to drag it once. */
    function enableModalResize(overlay, key) {
        const modal = overlay.querySelector('.fip-modal');
        if (!modal) return;

        const MIN_W = 380, MIN_H = 300;
        const maxW = () => Math.min(window.innerWidth - 32, window.innerWidth * 0.96);
        const maxH = () => Math.min(window.innerHeight - 32, window.innerHeight * 0.92);
        const clampW = w => Math.max(MIN_W, Math.min(maxW(), w));
        const clampH = h => Math.max(MIN_H, Math.min(maxH(), h));

        function applySize(w, h) {
            modal.style.width = clampW(w) + 'px';
            modal.style.height = clampH(h) + 'px';
            modal.style.maxWidth = 'none';      // an explicit size wins over the caps
            modal.style.maxHeight = 'none';
        }

        // restore the size this dialog was last dragged to
        try {
            const saved = JSON.parse(localStorage.getItem(key) || 'null');
            if (saved && saved.w && saved.h) applySize(saved.w, saved.h);
        } catch (e) { log('Stored modal size unreadable'); }

        const grip = document.createElement('div');
        grip.className = 'fip-modal-grip';
        grip.title = 'Sleep om te vergroten · dubbelklik om te herstellen';
        modal.appendChild(grip);

        let drag = null;

        grip.addEventListener('pointerdown', e => {
            e.preventDefault();
            e.stopPropagation();
            const r = modal.getBoundingClientRect();
            drag = { x: e.clientX, y: e.clientY, w: r.width, h: r.height };
            modal.classList.add('is-resizing');
            try { grip.setPointerCapture(e.pointerId); } catch (err) {}
        });

        grip.addEventListener('pointermove', e => {
            if (!drag) return;
            // The dialog is centred, so it grows from both edges: a 1px pointer
            // move changes the corner by half a pixel. Doubling the delta keeps
            // the grip exactly under the cursor.
            applySize(drag.w + (e.clientX - drag.x) * 2, drag.h + (e.clientY - drag.y) * 2);
        });

        function endDrag(e) {
            if (!drag) return;
            drag = null;
            modal.classList.remove('is-resizing');
            try { grip.releasePointerCapture(e.pointerId); } catch (err) {}
            const r = modal.getBoundingClientRect();
            localStorage.setItem(key, JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height) }));
        }
        grip.addEventListener('pointerup', endDrag);
        grip.addEventListener('pointercancel', endDrag);

        // double-click the grip to go back to the default size
        grip.addEventListener('dblclick', e => {
            e.stopPropagation();
            modal.style.width = '';
            modal.style.height = '';
            modal.style.maxWidth = '';
            modal.style.maxHeight = '';
            localStorage.removeItem(key);
        });

        // keep a restored size inside the window if it got smaller since
        const onWindowResize = () => {
            if (!modal.style.width) return;
            applySize(parseFloat(modal.style.width), parseFloat(modal.style.height));
        };
        window.addEventListener('resize', onWindowResize);
        overlay.addEventListener('fip-close', () => window.removeEventListener('resize', onWindowResize));
    }

    function showConfigModal(templateType, callback, restore) {
        if (document.querySelector('.fip-overlay')) return;
        const cfg = CLIENTS[templateType];
        if (!cfg) return;
        const nl = cfg.lang === 'nl';
        const t = (nlText, enText) => (nl ? nlText : enText);
        const presets = loadPresets(templateType);
        const stored = (presets[0] && presets[0].opts) || {};
        const exp = expiredRates();

        /* Carrier charges already on this shipment as cost lines, offered as
           net net revenue lines. Ticked when it is certainly this shipment. */
        const carrierSrc = carrierCostsForRevenue();
        const carrierSure = carrierSrc.how === 'live' || carrierSrc.how === 'matched';
        /* The other costs say what to bill (see REVENUE FROM THE COSTS ON THE
           SHIPMENT) - only when they are certainly this shipment's. */
        const factsHere = shipmentFactsHere();
        const costPlan = carrierSure ? costsToTemplate(templateType, carrierSrc, nl, factsHere && factsHere.how === 'matched' ? factsHere : null) : null;
        const preset = Object.assign({}, stored);
        if (costPlan) {
            const { optionsFromCosts, ...fromCosts } = costPlan.preset;
            Object.assign(preset, fromCosts);
            if (optionsFromCosts) {
                const base = stored.options || Object.fromEntries((cfg.options || []).filter(o => o.defaultQty).map(o => [o.key, o.defaultQty]));
                preset.options = Object.assign({}, base, optionsFromCosts);
            }
        }

        const destList = (DESTINATIONS[templateType] || []).map(d => {
            const checked = preset.destIds ? preset.destIds.includes(d.id) : !!d.checked;
            return `
            <label class="fip-check" data-search="${esc(d.label.toLowerCase())}">
                <input type="checkbox" name="modal-dest" value="${d.id}" data-name="${esc(d.label)}" ${checked ? 'checked' : ''}>
                <span>${esc(d.label)}</span>
                ${d.note ? `<span class="fip-tag">${esc(d.note)}</span>` : ''}
                <span class="fip-price">${money(d.price)}</span>
            </label>`;
        }).join('');

        const pv = (key, fallback) => (preset[key] !== undefined ? preset[key] : fallback);
        const ck = (key, fallback) => (pv(key, fallback) ? 'checked' : '');

        /* Expected THC stands in until the carrier's invoice is booked; once
           a real line of that carrier is there, its expected lines are left
           out, or the client pays the THC twice. */
        const carrierAll = (carrierSrc.lines || []).filter(l => l.carrier);
        const invoicedCarriers = new Set(carrierAll.filter(l => !isExpectedCost(l.desc)).map(l => l.carrier.name));
        const carrierLines = carrierAll.filter(l => !isExpectedCost(l.desc) || !invoicedCarriers.has(l.carrier.name));
        const carrierOthers = (carrierSrc.lines || []).length - carrierAll.length;
        const carrierReplaced = carrierAll.length - carrierLines.length;
        const carrierRows = carrierLines.map(l => Object.assign(carrierCostAsRevenue(l, nl), { from: l }));
        const carrierAt = carrierSrc.at ? new Date(carrierSrc.at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }) : '';
        const carrierWho = carrierSrc.shipmentNo || (carrierSrc.seqs && carrierSrc.seqs[0]) || '';
        const carrierBlock = `
                    <div class="fip-subgroup" id="carrier-costs">
                        <div class="fip-subgroup-title">${t('Rederijkosten uit de inkoop', 'Carrier costs from purchasing')} <span class="fip-count" id="carrier-count">0</span></div>
                        ${carrierSrc.how === 'none' ? `<div class="fip-empty">${t(
                            'Nog geen kosten van deze zending gelezen. Open de zending, zodat de Costs-regio in beeld is, en open dit formulier daarna opnieuw — dan staan de rederijkosten hier al ingevuld.',
                            'No costs read for this shipment yet. Open the shipment so its Costs region shows, then open this form again - the carrier costs will be filled in here.')}</div>`
                        : `
                        ${carrierSrc.how === 'recent' ? `<div class="fip-banner"><span>⚠</span><div>${t(
                            `Deze pagina zegt niet bij welke zending ze hoort. Hieronder de kosten van de laatst geopende zending${carrierWho ? ' (' + esc(carrierWho) + ')' : ''}, om ${carrierAt}. Vink alleen aan wat bij deze zending hoort.`,
                            `This page does not say which shipment it belongs to. Below are the costs of the shipment opened last${carrierWho ? ' (' + esc(carrierWho) + ')' : ''}, at ${carrierAt}. Tick only what belongs to this shipment.`)}</div></div>` : ''}
                        ${carrierSrc.partial ? `<div class="fip-banner"><span>⚠</span><div>${t(
                            'De Costs-regio toonde niet alle kostenregels. Blader daar door de regels of controleer zelf of er rederijkosten ontbreken.',
                            'The Costs region did not show every cost line. Page through it there, or check yourself that no carrier costs are missing.')}</div></div>` : ''}
                        ${carrierRows.length ? `<div class="fip-checklist">${carrierRows.map((r, i) => `
                            <div class="fip-check fip-cc-row">
                                <input type="checkbox" class="cc-use" data-i="${i}" ${carrierSure ? 'checked' : ''}>
                                <input type="text" class="fip-lineinput cc-desc" data-i="${i}" value="${esc(r.desc)}" title="${esc(r.from.desc || '')}">
                                <span class="fip-tag" title="${esc(r.ledgerName)}${r.guessedLedger ? ' — ' + esc(r.from.ledgerText || t('grootboek niet herkend', 'ledger not recognised')) : ''}">${esc(r.ledgerId)}${r.guessedLedger ? ' ?' : ''} · ${esc(r.carrier)}</span>
                                ${r.qty !== 1 ? `<span class="fip-price">${String(r.qty).replace('.', ',')} ×</span>` : ''}
                                <input type="number" class="fip-lineinput fip-lineinput-amt cc-price" data-i="${i}" step="0.01" value="${Number(r.price).toFixed(2)}">
                            </div>`).join('')}</div>
                        <label class="fip-check" style="margin-top:6px;"><input type="checkbox" id="cc-combine" ${carrierCombinePref() ? 'checked' : ''}>
                            <span>${t('Alles samen op één regel: THC / Terminal Handling Charges', 'Everything on one line: THC / Terminal Handling Charges')}</span>
                            <span class="fip-price" id="cc-combine-total"></span></label>`
                        : `<div class="fip-empty">${t('Geen kostenregels van een rederij op deze zending.', 'No cost lines from a carrier on this shipment.')}</div>`}
                        <div class="fip-hint">${t('Gelezen', 'Read')}${carrierWho ? ' ' + t('van zending', 'from shipment') + ' ' + esc(carrierWho) : ''}${carrierAt ? ' ' + t('om', 'at') + ' ' + carrierAt : ''} · ${t('tegen inkoopprijs, op het eigen grootboek', 'at cost, on their own ledger')}${carrierOthers > 0 ? ' · ' + carrierOthers + ' ' + t('andere kostenregel(s) zijn niet van een rederij en worden niet overgenomen', 'other cost line(s) are not from a carrier and are not taken over') : ''}${carrierReplaced > 0 ? ' · ' + carrierReplaced + ' ' + t('regel(s) verwachte kosten overgeslagen: de factuur van die rederij staat er al', 'expected-cost line(s) left out: that carrier has invoiced') : ''}</div>`}
                    </div>`;

        const costCard = (() => {
            if (!costPlan || !costPlan.notes.length) return '';
            const firstOther = carrierRows.length;
            // in the card's own order, so every box sits beside its own line
            const boxed = costPlan.notes.map(n => n.line).filter((l, i, all) => all.indexOf(l) === i
                && (costPlan.unknown.includes(l) || costPlan.passOn.includes(l)));
            boxed.forEach(l => carrierRows.push(Object.assign(carrierCostAsRevenue(l, nl), { from: l, other: true, carrier: l.creditor || '' })));
            const icon = { used: '✓', covered: '≈', skip: '–', unknown: '?' };
            let k = firstOther;
            const rows = costPlan.notes.map(n => {
                const l = n.line;
                const name = esc(chargeFromCostDesc(l.desc) || l.desc || l.ledgerText || '—');
                const passOn = costPlan.passOn.includes(l);
                const tick = (n.kind === 'unknown' && costPlan.unknown.includes(l)) || passOn
                    ? `<label class="fip-cc-other"><input type="checkbox" class="cc-use cc-other" data-i="${k}"${passOn ? ' checked' : ''}><input type="hidden" class="cc-price" data-i="${k}" value="${Number(carrierRows[k].price).toFixed(2)}"><input type="hidden" class="cc-desc" data-i="${k++}" value="${esc(carrierRows[k - 1].desc)}"> ${t('net net doorbelasten', 'pass on net net')}</label>` : '';
                return `<div class="fip-costmap is-${n.kind}"><span class="fip-costmap-i">${icon[n.kind]}</span>
                    <span class="fip-costmap-src"><b>${esc(l.creditor || '')}</b> ${name}${l.amount ? ` <span class="fip-price">${money(l.amount)}</span>` : ''}</span>
                    <span class="fip-costmap-to">→ ${esc(n.what)}</span>${tick}</div>`;
            }).join('');
            return `
                <div class="fip-card" id="cost-plan">
                    <div class="fip-card-title">${t('Ingevuld uit de kosten van deze zending', 'Filled in from this shipment\'s costs')}</div>
                    <div class="fip-hint" style="margin:0 0 8px;">${t('Tegen de prijzen uit de offerte; de kosten zeggen alleen wát er gefactureerd wordt. Controleer en pas aan waar nodig.',
                        'At the offer prices; the costs only say what is billed. Check and change where needed.')}</div>
                    ${rows}
                    <div class="fip-hint">${t('✓ ingevuld · ≈ zit al in een tarief · – al op de omzet · ? niet in de offerte', '✓ filled in · ≈ covered by a rate · – already on the revenue side · ? not in the offer')}</div>
                </div>`;
        })();

        const optionalDocs = (cfg.options && cfg.options.length) ? `
            <div class="fip-card">
                <div class="fip-card-title">${t('Optionele documenten en toeslagen', 'Optional documents &amp; surcharges')}</div>
                <div class="fip-checklist">
                    ${cfg.options.map(opt => {
                        const n = preset.options ? optionCount(preset.options, opt.key) : (opt.defaultQty || 0);
                        return `
                    <label class="fip-check">
                        <input type="checkbox" class="fip-opt" data-key="${opt.key}" ${n ? 'checked' : ''}>
                        <span>${esc(opt.desc)}</span>
                        <span class="fip-price">${money(opt.price)}${opt.perCtr ? ' ' + t('per ctr', 'per ctr') : ''}</span>
                        <input type="number" class="fip-opt-qty" data-key="${opt.key}" min="0" step="1" value="${n || ''}" placeholder="0" title="${t('Aantal', 'Quantity')}">
                    </label>`;
                    }).join('')}
                </div>
            </div>` : '';

        const overlay = document.createElement('div');
        overlay.className = 'fip-overlay fip-root';
        overlay.innerHTML = `
        <div class="fip-modal" role="dialog" aria-modal="true">
            <div class="fip-modal-head">
                <div>
                    ${stepsHtml(0, nl)}
                    <h3>${esc(cfg.name)}</h3>
                    <p>${esc(cfg.subtitle)} · ${t('alle bedragen in', 'all amounts in')} ${CURRENCY_CODE}</p>
                </div>
                <button class="fip-modal-close" id="modal-cancel" title="${t('Sluiten — je invoer blijft bewaard', 'Close — your input is kept')} (Esc)">&times;</button>
            </div>

            <div class="fip-modal-body">
                <div class="fip-draft" id="modal-draft" data-nosnap style="display:none;"></div>
                ${exp.transport ? `<div class="fip-banner"><span>⚠</span><div><b>${t('Let op: tariefgeldigheid verlopen.', 'Note: rate validity expired.')}</b> ${t(`Transporttarieven waren geldig t/m ${VALIDITY.transport}.`, `Transport rates were valid until ${VALIDITY.transport}.`)}</div></div>` : ''}
                ${costCard}

                <div class="fip-card">
                    <div class="fip-card-title">${t('Zending', 'Shipment')}</div>
                    <div class="fip-grid">
                        <div class="fip-field">
                            <label>${t('Aantal containers', 'Number of containers')}</label>
                            <input type="number" id="modal-containers" min="1" step="1" value="${pv('containers', 1)}">
                            <div class="fip-hint">${t('Vermenigvuldigt alle per-container regels', 'Multiplies every per-container line')}</div>
                        </div>
                    </div>
                </div>

                <div class="fip-card">
                    <div class="fip-card-title">${t('Bestemmingen', 'Destinations')} <span class="fip-count" id="dest-count">0</span></div>
                    <div class="fip-toolbar">
                        <input type="text" id="dest-filter" placeholder="${t('Zoek bestemming…', 'Filter destinations…')}">
                        <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" id="dest-clear">${t('Wis', 'Clear')}</button>
                    </div>
                    <div class="fip-scroll"><div class="fip-checklist" id="dest-list">${destList}</div></div>
                </div>

                <div class="fip-card">
                    <div class="fip-card-title">${t('Toll, Maut &amp; diesel per rit', 'Toll, Maut &amp; diesel per ride')}</div>
                    <div id="per-shipment-toll-container"></div>
                </div>

                <div class="fip-card">
                    <div class="fip-card-title">${t('Documentatie', 'Documentation')}</div>
                    <div class="fip-grid">
                        <div class="fip-field">
                            <label>GGB / CHED entries</label>
                            <input type="number" id="modal-ggb-entries" min="0" step="1" value="${pv('ggbEntries', 1)}">
                            <div class="fip-hint">${money(cfg.ggb.price)} + ${money(cfg.inspectionPoint.price)} ${t('keurpunt', 'inspection point')}</div>
                        </div>
                        ${cfg.copyChed ? `
                        <div class="fip-field">
                            <label>${esc(cfg.copyChed.desc)}</label>
                            <input type="number" id="modal-copy-ched" min="0" step="1" value="${pv('copyChedQty', cfg.copyChed.defaultQty)}">
                            <div class="fip-hint">${money(cfg.copyChed.price)} ${t('per stuk', 'each')}</div>
                        </div>` : ''}
                        ${cfg.catchCerts ? `
                        <div class="fip-field">
                            <label>${t('Vangstcertificaten', 'Catch certificates')}</label>
                            <input type="number" id="modal-catch-certs" min="0" step="1" value="${pv('catchCerts', 1)}">
                            <div class="fip-hint">${money(cfg.catchCerts.catchPrice || 50)} ${t('per stuk', 'each')}</div>
                        </div>
                        <div class="fip-field">
                            <label>${t('Verwerkingsverklaringen', 'Processing statements')}</label>
                            <input type="number" id="modal-proc-statements" min="0" step="1" value="${pv('procStatements', 1)}">
                            <div class="fip-hint">${money(cfg.catchCerts.procPrice || 25)} ${t('per stuk', 'each')}</div>
                        </div>` : ''}
                    </div>
                </div>

                ${optionalDocs}


                ${(cfg.extras && cfg.extras.length) ? `
                <div class="fip-card">
                    <div class="fip-card-title">${t('Coldstore & terminal', 'Coldstore & terminal')} <span class="fip-count" id="extras-count">0</span></div>
                    <div class="fip-hint" style="margin:-4px 0 10px;">${t('Laat leeg wat niet van toepassing is.', 'Leave blank what does not apply.')}</div>
                    ${[...new Set(cfg.extras.map(x => x.group))].map(group => `
                        <div class="fip-subgroup">
                            <div class="fip-subgroup-title">${esc(group)}</div>
                            <div class="fip-grid">
                                ${cfg.extras.filter(x => x.group === group).map(x => `
                                <div class="fip-field">
                                    <label>${esc(x.desc)}</label>
                                    <input type="number" class="fip-extra" data-key="${x.key}" min="0" step="0.01"
                                           placeholder="0" value="${(pv('extras', {})[x.key]) || ''}">
                                    <div class="fip-hint">${money(x.price)} / ${esc(x.unit)}</div>
                                </div>`).join('')}
                            </div>
                        </div>`).join('')}
                </div>` : ''}

                <div class="fip-card">
                    <div class="fip-card-title">${t('Net net per outlay', 'Net net as per outlay')} <span class="fip-count" id="outlay-count">0</span></div>
                    <div class="fip-hint" style="margin:-4px 0 10px;">${t(
                        'Geen tarief in de offerte — vul het werkelijke bedrag van de leveranciersfactuur in. Leeg = niet doorbelasten.',
                        'No tariff in the offer — enter the actual amount from the supplier invoice. Blank = not charged.')}</div>
                    ${carrierBlock}
                    <div class="fip-grid">
                        ${OUTLAY_ITEMS.map(oi => `
                        <div class="fip-field">
                            <label>${esc(nl ? oi.nl : oi.en)}</label>
                            <input type="number" class="outlay-input" id="outlay-${oi.key}" data-key="${oi.key}" min="0" step="0.01" placeholder="0,00" value="${pv('outlays', {})[oi.key] || ''}">
                        </div>`).join('')}
                        <div class="fip-field">
                            <label>${t('Overig — omschrijving', 'Other — description')}</label>
                            <input type="text" id="outlay-other-desc" value="${esc(pv('outlayOtherDesc', ''))}" placeholder="${t('bijv. weegkosten', 'e.g. weighing costs')}">
                        </div>
                        <div class="fip-field">
                            <label>${t('Overig — bedrag', 'Other — amount')}</label>
                            <input type="number" id="outlay-other-amount" min="0" step="0.01" placeholder="0,00" value="${pv('outlayOtherAmount', '') || ''}">
                        </div>
                    </div>
                </div>

                <div class="fip-card">
                    <div class="fip-card-title">${t('Toeslagen', 'Surcharges')}</div>
                    <div class="fip-checklist">
                        ${cfg.genset ? `<label class="fip-check"><input type="checkbox" id="modal-genset" ${ck('includeGenset', cfg.genset.defaultChecked)}><span>${esc(cfg.genset.desc)}</span><span class="fip-price">${money(cfg.genset.price)}</span></label>` : ''}
                        <label class="fip-check"><input type="checkbox" id="modal-ect" ${ck('includeEct', templateType === 'kuhneheitz')}><span>ECT (Terminal) peak surcharge</span><span class="fip-price">${money(ECT_SURCHARGE)}</span></label>
                        <label class="fip-check"><input type="checkbox" id="modal-rwg" ${ck('includeRwg', templateType === 'vbfood' || templateType === 'kuhneheitz')}><span>RWG (Terminal) peak surcharge</span><span class="fip-price">${money(RWG_SURCHARGE)}</span></label>
                        ${cfg.afterHours ? `<label class="fip-check"><input type="checkbox" id="modal-afterhours" ${ck('includeAfterHours', false)}><span>${esc(cfg.afterHours.desc)}</span><span class="fip-price">${money(cfg.afterHours.price)}</span></label>` : ''}
                        <label class="fip-check"><input type="checkbox" id="modal-min-kg-keurloon" ${ck('includeMinKg', false)}><span>${t('Minimum KG keurloon', 'Minimum KG inspection fee')}</span><span class="fip-price">${money(NVWA.min)}</span></label>
                    </div>
                    <div id="modal-min-kg-container" style="display:none; margin-top:8px; max-width:180px;">
                        <div class="fip-field">
                            <label>${t('Aantal', 'Quantity')}</label>
                            <input type="number" id="modal-min-kg-qty" min="1" step="1" value="${pv('minKgQty', 1)}">
                        </div>
                    </div>
                </div>

                <div class="fip-card">
                    <div class="fip-card-title">${t('Gewicht, dagen en uren', 'Weight, days and hours')}</div>
                    <div class="fip-grid">
                        <div class="fip-field">
                            <label>${t('Netto gewicht (kg)', 'Nett weight (kg)')}</label>
                            <input type="number" id="modal-nett" min="0" step="1" value="${pv('nettKg', 6000)}">
                            <div class="fip-hint">${NVWA.rate}/kg · min ${money(NVWA.min)} · max ${money(NVWA.max)} (${NVWA.maxKg} kg)</div>
                        </div>
                        ${cfg.chassis ? `
                        <div class="fip-field">
                            <label>${t('Chassishuur (dagen)', 'Chassis rental (days)')}</label>
                            <input type="number" id="modal-chassis-days" min="0" step="1" value="${pv('chassisDays', 0)}">
                            <div class="fip-hint">${money(cfg.chassis.price)} ${t('per dag', 'per day')}</div>
                        </div>` : ''}
                        ${cfg.plugin ? `
                        <div class="fip-field">
                            <label>${esc(cfg.plugin.label)}</label>
                            <input type="number" id="modal-plugin-days" min="0" step="1" value="${pv('pluginDays', 0)}">
                            <div class="fip-hint">${money(cfg.plugin.price)} ${t('per dag', 'per day')}</div>
                        </div>` : ''}
                        <div class="fip-field">
                            <label>${t('Wachturen', 'Waiting hours')}</label>
                            <input type="number" id="modal-waiting" min="0" step="0.5" value="${pv('waitingHours', 0)}">
                            <div class="fip-hint">${money(cfg.waiting.price)} ${t('per uur', 'per hour')}</div>
                        </div>
                        <div class="fip-field">
                            <label>${t('Dieseltoeslag (standaard)', 'Diesel surcharge (default)')}</label>
                            <input type="text" id="modal-diesel" value="${esc(pv('dieselInput', cfg.dieselDefault))}">
                            <div class="fip-hint">${t('Per rit aan te passen bij Toll, Maut &amp; diesel. ', 'Can be changed per ride under Toll, Maut &amp; diesel. ')}${cfg.dieselIncluded > 0
                                ? `${Math.round(cfg.dieselIncluded * 100)}% ${t('zit al in het tarief; alleen het meerdere wordt doorbelast', 'is already in the rate; only the excess is charged')}`
                                : t('percentage (21%) of vast bedrag (€45)', 'percentage (21%) or fixed amount (€45)')}</div>
                        </div>
                        ${cfg.tantieme ? `
                        <div class="fip-field">
                            <label>Tantieme (−${money(50)})</label>
                            <select id="modal-tantieme">
                                <option value="">${t('Geen', 'None')}</option>
                                ${cfg.tantieme.map(x => `<option value="${esc(x)}" ${pv('tantiemeClient', '') === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}
                            </select>
                        </div>` : ''}
                    </div>
                </div>
            </div>

            <div class="fip-modal-foot">
                <div class="fip-preset-bar">
                    <select id="modal-preset-select" title="${t('Opgeslagen instellingen', 'Saved presets')}">
                        <option value="">${t('Presets…', 'Presets…')}</option>
                        ${presets.map(pr => `<option value="${esc(pr.name)}">${esc(pr.name)}</option>`).join('')}
                    </select>
                    <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" id="modal-preset-save">${t('Bewaar…', 'Save…')}</button>
                    <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" id="modal-preset-delete" title="${t('Verwijder preset', 'Delete preset')}">&times;</button>
                </div>
                <div class="fip-foot-total">
                    <span id="foot-lines">0 ${t('regels', 'lines')}</span>
                    <strong id="foot-total">${money(0)}</strong>
                </div>
                <button type="button" class="fip-btn fip-btn-primary" id="modal-submit">${t('Controleer regels', 'Review lines')}</button>
            </div>
        </div>`;

        document.body.appendChild(overlay);
        enableModalResize(overlay, 'fiton_modal_size_config');

        const $ = id => document.getElementById(id);
        const numVal = (id, fb = 0) => { const el = $(id); if (!el) return fb; const v = parseFloat(el.value); return isNaN(v) ? fb : v; };
        const boolVal = id => { const el = $(id); return el ? el.checked : false; };

        function collectOpts() {
            const destChoices = [];
            document.querySelectorAll('.fip-route').forEach(row => {
                destChoices.push({
                    id: row.getAttribute('data-val'),
                    name: row.getAttribute('data-name'),
                    maut: parseFloat(row.querySelector('.route-maut').value) || 0,
                    toll: parseFloat(row.querySelector('.route-toll').value) || 0,
                    diesel: (row.querySelector('.route-diesel').value || '').trim()
                });
            });
            const selectedOptions = {};
            document.querySelectorAll('.fip-opt').forEach(cb => {
                if (!cb.checked) return;
                const key = cb.getAttribute('data-key');
                const qty = document.querySelector(`.fip-opt-qty[data-key="${key}"]`);
                selectedOptions[key] = Math.max(1, Math.round(parseFloat(qty && qty.value) || 1));
            });

            const extras = {};
            document.querySelectorAll('.fip-extra').forEach(inp => {
                const v = parseFloat(inp.value);
                if (!isNaN(v) && v > 0) extras[inp.getAttribute('data-key')] = v;
            });

            const outlays = {};
            document.querySelectorAll('.outlay-input').forEach(inp => {
                const v = parseFloat(inp.value);
                if (!isNaN(v) && v > 0) outlays[inp.getAttribute('data-key')] = round2(v);
            });

            const carrierCosts = [];
            document.querySelectorAll('.cc-use').forEach(cb => {
                if (!cb.checked) return;
                const i = cb.getAttribute('data-i');
                const row = carrierRows[i];
                const price = parseFloat((document.querySelector(`.cc-price[data-i="${i}"]`) || {}).value);
                const desc = ((document.querySelector(`.cc-desc[data-i="${i}"]`) || {}).value || '').trim();
                if (!row || isNaN(price) || !price) return;
                carrierCosts.push({ ledgerId: row.ledgerId, ledgerName: row.ledgerName, desc: desc || row.desc,
                                    qty: row.qty, price: round2(price), carrier: row.carrier, other: !!row.other });
            });
            /* The carrier's lines on one THC line instead of one per charge,
               when ticked. Only the carrier's own lines: a trucker's line
               passed on net net stays a line of its own. */
            const carrierCombine = boolVal('cc-combine');
            if ($('cc-combine')) carrierCombinePref(carrierCombine);
            if (carrierCombine) {
                const own = carrierCosts.filter(c => !c.other);
                if (own.length > 1 || (own.length === 1 && own[0].ledgerId !== LEDGER.thc.id)) {
                    const total = round2(own.reduce((sum, c) => sum + c.qty * c.price, 0));
                    const carriers = [...new Set(own.map(c => c.carrier).filter(Boolean))].join(', ');
                    carrierCosts.splice(0, carrierCosts.length, ...carrierCosts.filter(c => c.other));
                    if (total) carrierCosts.unshift({ ledgerId: LEDGER.thc.id, ledgerName: LEDGER.thc.name,
                        desc: 'THC / Terminal Handling Charges', qty: 1, price: total, carrier: carriers });
                }
            }
            return {
                destChoices,
                destIds: destChoices.map(d => d.id),
                outlays,
                carrierCosts,
                outlayOtherDesc: ($('outlay-other-desc') || {}).value || '',
                outlayOtherAmount: Math.max(0, numVal('outlay-other-amount', 0)),
                ggbEntries:     Math.max(0, Math.round(numVal('modal-ggb-entries', 0))),
                copyChedQty:    Math.max(0, Math.round(numVal('modal-copy-ched', 0))),
                catchCerts:     Math.max(0, Math.round(numVal('modal-catch-certs', 0))),
                procStatements: Math.max(0, Math.round(numVal('modal-proc-statements', 0))),
                includeGenset:  boolVal('modal-genset'),
                includeEct:     boolVal('modal-ect'),
                includeRwg:     boolVal('modal-rwg'),
                includeAfterHours: boolVal('modal-afterhours'),
                includeMinKg:   boolVal('modal-min-kg-keurloon'),
                minKgQty:       numVal('modal-min-kg-qty', 1) || 1,
                containers: Math.max(1, Math.round(numVal('modal-containers', 1))),
                options: selectedOptions,
                extras,
                nettKg:      Math.max(0, numVal('modal-nett', 0)),
                chassisDays: Math.max(0, Math.round(numVal('modal-chassis-days', 0))),
                pluginDays:  Math.max(0, Math.round(numVal('modal-plugin-days', 0))),
                dieselInput: ($('modal-diesel') || {}).value || '',
                waitingHours: Math.max(0, numVal('modal-waiting', 0)),
                tantiemeClient: ($('modal-tantieme') || {}).value || ''
            };
        }

        let lastTotal = 0;
        function refreshTotals() {
            const items = buildItemsList(templateType, collectOpts());
            const total = items.reduce((s, i) => s + i.qty * i.price, 0);
            animateNumber($('foot-total'), lastTotal, total, money);
            lastTotal = total;
            $('foot-lines').textContent = `${items.length} ${t('regels', 'lines')}`;
            const n = document.querySelectorAll('input[name="modal-dest"]:checked').length;
            $('dest-count').textContent = n;
            const extrasEl = $('extras-count');
            if (extrasEl) {
                extrasEl.textContent = Array.from(document.querySelectorAll('.fip-extra'))
                    .filter(i => parseFloat(i.value) > 0).length;
            }
            const carrierEl = $('carrier-count');
            const carrierUsed = document.querySelectorAll('.cc-use:checked:not(.cc-other)').length;
            if (carrierEl) carrierEl.textContent = carrierUsed;
            const combineTotal = $('cc-combine-total');
            if (combineTotal) {
                const sum = Array.from(document.querySelectorAll('.cc-use:checked:not(.cc-other)')).reduce((acc, cb) => {
                    const i = cb.getAttribute('data-i'), row = carrierRows[i];
                    const v = parseFloat((document.querySelector(`.cc-price[data-i="${i}"]`) || {}).value);
                    return acc + (row && !isNaN(v) ? row.qty * v : 0);
                }, 0);
                combineTotal.textContent = $('cc-combine').checked && sum ? money(round2(sum)) : '';
            }
            const outlayEl = $('outlay-count');
            if (outlayEl) {
                const filled = Array.from(document.querySelectorAll('.outlay-input')).filter(i => parseFloat(i.value) > 0).length
                    + (numVal('outlay-other-amount', 0) > 0 ? 1 : 0) + carrierUsed;
                outlayEl.textContent = filled;
            }
            $('modal-submit').disabled = n === 0;
        }

        function rebuildRoutes() {
            const container = $('per-shipment-toll-container');
            const checked = Array.from(document.querySelectorAll('input[name="modal-dest"]:checked'));
            if (!checked.length) {
                container.innerHTML = `<div class="fip-empty">${t('Selecteer eerst een bestemming.', 'Select a destination first.')}</div>`;
                return;
            }
            const existing = {};
            document.querySelectorAll('.fip-route').forEach(r => {
                existing[r.getAttribute('data-val')] = {
                    maut: r.querySelector('.route-maut').value,
                    toll: r.querySelector('.route-toll').value,
                    diesel: r.querySelector('.route-diesel').value
                };
            });
            container.innerHTML = checked.map((cb, i) => {
                const id = cb.value, name = cb.getAttribute('data-name');
                // A destination the offer quotes a fixed Maut or Tol for starts with it.
                const dd = (DESTINATIONS[templateType] || []).find(x => x.id === id) || {};
                const seed = (costPlan && costPlan.routeSeed[id]) || {};
                const prev = existing[id] || { maut: (seed.maut || dd.maut || 0).toFixed(2), toll: (seed.toll || dd.toll || 0).toFixed(2), diesel: seed.diesel || '' };
                return `
                <div class="fip-route" data-val="${id}" data-name="${esc(name)}">
                    <div class="fip-route-name" title="${esc(name)}">${i + 1}. ${esc(name)}</div>
                    <div class="fip-route-fld"><label>Maut (DE) ${CURRENCY_SYMBOL}</label><input type="number" class="route-maut" step="0.01" min="0" value="${prev.maut}"></div>
                    <div class="fip-route-fld"><label>Tol (NL) ${CURRENCY_SYMBOL}</label><input type="number" class="route-toll" step="0.01" min="0" value="${prev.toll}"></div>
                    <div class="fip-route-fld"><label>${t('Diesel', 'Diesel')}</label><input type="text" class="route-diesel" value="${esc(prev.diesel)}" placeholder="${esc(($('modal-diesel') || {}).value || '')}" title="${t('Leeg = standaard dieseltoeslag', 'Empty = default diesel surcharge')}"></div>
                </div>`;
            }).join('');
            container.querySelectorAll('input').forEach(inp => inp.addEventListener('input', refreshTotals));
        }

        overlay.addEventListener('input', e => {
            if (e.target.id === 'dest-filter') {
                const q = e.target.value.toLowerCase();
                document.querySelectorAll('#dest-list .fip-check').forEach(l => {
                    l.style.display = l.getAttribute('data-search').includes(q) ? '' : 'none';
                });
                return;
            }
            if (e.target.classList.contains('fip-opt-qty')) {
                const cb = document.querySelector(`.fip-opt[data-key="${e.target.getAttribute('data-key')}"]`);
                if (cb) cb.checked = (parseFloat(e.target.value) || 0) > 0;
            }
            if (e.target.id === 'modal-diesel') {
                document.querySelectorAll('.route-diesel').forEach(inp => { inp.placeholder = e.target.value; });
            }
            if (!e.target.closest('.fip-route')) refreshTotals();
        });
        // Ticked means at least one; unticked means none.
        function syncOptionCount(cb) {
            const qty = document.querySelector(`.fip-opt-qty[data-key="${cb.getAttribute('data-key')}"]`);
            if (!qty) return;
            const n = parseFloat(qty.value) || 0;
            if (cb.checked && n < 1) qty.value = 1;
            if (!cb.checked) qty.value = '';
        }

        // Some destinations are quoted excluding surcharges - tick what they need.
        function applyRequiredOptions() {
            const table = DESTINATIONS[templateType] || [];
            document.querySelectorAll('input[name="modal-dest"]:checked').forEach(cb => {
                const d = table.find(x => x.id === cb.value);
                if (!d || !d.requires) return;
                d.requires.forEach(key => {
                    const opt = document.querySelector(`.fip-opt[data-key="${key}"]`);
                    if (opt && !opt.checked) { opt.checked = true; syncOptionCount(opt); }
                });
            });
        }

        overlay.addEventListener('change', e => {
            if (e.target.classList.contains('fip-opt')) syncOptionCount(e.target);
            if (e.target.name === 'modal-dest') { applyRequiredOptions(); rebuildRoutes(); }
            if (e.target.id === 'modal-min-kg-keurloon') {
                $('modal-min-kg-container').style.display = e.target.checked ? 'block' : 'none';
            }
            refreshTotals();
        });

        $('dest-clear').addEventListener('click', () => {
            document.querySelectorAll('input[name="modal-dest"]').forEach(c => { c.checked = false; });
            $('dest-filter').value = '';
            document.querySelectorAll('#dest-list .fip-check').forEach(l => { l.style.display = ''; });
            rebuildRoutes(); refreshTotals();
        });

        const close = () => {
            overlay.dispatchEvent(new Event('fip-close'));
            if (overlay.parentNode) document.body.removeChild(overlay);
            document.removeEventListener('keydown', onKey);
        };
        function onKey(e) { if (e.key === 'Escape') close(); }
        document.addEventListener('keydown', onKey);
        $('modal-cancel').addEventListener('click', close);
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });

        function applyPresetOpts(opts) {
            if (!opts) return;
            const setNum = (id, v) => { const el = $(id); if (el && v !== undefined) el.value = v; };
            setNum('modal-containers', opts.containers);
            setNum('modal-ggb-entries', opts.ggbEntries);
            setNum('modal-copy-ched', opts.copyChedQty);
            setNum('modal-catch-certs', opts.catchCerts);
            setNum('modal-proc-statements', opts.procStatements);
            setNum('modal-nett', opts.nettKg);
            setNum('modal-chassis-days', opts.chassisDays);
            setNum('modal-plugin-days', opts.pluginDays);
            setNum('modal-waiting', opts.waitingHours);
            setNum('modal-diesel', opts.dieselInput);
            if ($('modal-tantieme')) $('modal-tantieme').value = opts.tantiemeClient || '';

            [['modal-genset','includeGenset'], ['modal-ect','includeEct'], ['modal-rwg','includeRwg'],
             ['modal-afterhours','includeAfterHours'], ['modal-min-kg-keurloon','includeMinKg']]
                .forEach(([id, key]) => { const el = $(id); if (el) el.checked = !!opts[key]; });

            document.querySelectorAll('.fip-opt').forEach(cb => {
                const n = optionCount(opts.options, cb.getAttribute('data-key'));
                cb.checked = n > 0;
                const qty = document.querySelector(`.fip-opt-qty[data-key="${cb.getAttribute('data-key')}"]`);
                if (qty) qty.value = n || '';
            });
            document.querySelectorAll('.fip-extra').forEach(inp => {
                inp.value = (opts.extras && opts.extras[inp.getAttribute('data-key')]) || '';
            });
            document.querySelectorAll('.outlay-input').forEach(inp => {
                inp.value = (opts.outlays && opts.outlays[inp.getAttribute('data-key')]) || '';
            });
            document.querySelectorAll('input[name="modal-dest"]').forEach(cb => {
                cb.checked = !!(opts.destIds && opts.destIds.includes(cb.value));
            });
            $('modal-min-kg-container').style.display = $('modal-min-kg-keurloon').checked ? 'block' : 'none';
            applyRequiredOptions();
            rebuildRoutes();
            refreshTotals();
        }

        $('modal-preset-select').addEventListener('change', e => {
            const chosen = loadPresets(templateType).find(pr => pr.name === e.target.value);
            if (chosen) applyPresetOpts(chosen.opts);
        });

        $('modal-preset-save').addEventListener('click', () => {
            const sel = $('modal-preset-select');
            const suggested = sel.value || t('Standaard', 'Default');
            const name = (prompt(t('Naam voor deze instellingen:', 'Name for these settings:'), suggested) || '').trim();
            if (!name) return;
            const list = upsertPreset(templateType, name, collectOpts());
            sel.innerHTML = `<option value="">${t('Presets…', 'Presets…')}</option>`
                + list.map(pr => `<option value="${esc(pr.name)}">${esc(pr.name)}</option>`).join('');
            sel.value = name;
        });

        $('modal-preset-delete').addEventListener('click', () => {
            const sel = $('modal-preset-select');
            if (!sel.value) return;
            const list = deletePreset(templateType, sel.value);
            sel.innerHTML = `<option value="">${t('Presets…', 'Presets…')}</option>`
                + list.map(pr => `<option value="${esc(pr.name)}">${esc(pr.name)}</option>`).join('');
        });

        const formBody = overlay.querySelector('.fip-modal-body');
        $('modal-submit').addEventListener('click', () => {
            const opts = collectOpts();
            if (!opts.destChoices.length) return;
            const fields = modalSnapshot(formBody);
            saveDraft(templateType, fields);
            close();
            callback(opts, fields);
        });

        /* Input kept: from the review screen (restore), or from an earlier go
           on this shipment (the draft). Destinations first - they draw the
           route rows whose Maut, Tol and diesel come next. */
        const kept = restore || loadDraft(templateType);
        if (kept && kept.fields) {
            modalRestore(formBody, kept.fields, e => e.name === 'modal-dest');
            rebuildRoutes();
            modalRestore(formBody, kept.fields, e => e.name !== 'modal-dest' && e.id !== 'dest-filter');
            $('modal-min-kg-container').style.display = $('modal-min-kg-keurloon').checked ? 'block' : 'none';
            const note = $('modal-draft');
            note.innerHTML = `<span>↺</span><div>${restore
                ? t('Terug uit het overzicht — je invoer staat er nog.', 'Back from the review — your input is still here.')
                : t(`Je invoer van ${timeOf(kept.at)} voor deze zending is teruggezet.`, `Your input from ${timeOf(kept.at)} for this shipment is back.`)}</div>
                <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" id="draft-reset">${t('Opnieuw beginnen', 'Start over')}</button>`;
            note.style.display = '';
            $('draft-reset').addEventListener('click', () => {
                discardDraft = true;
                clearDraft(templateType);
                close();
                showConfigModal(templateType, callback);
            });
        }
        let draftTimer = null, discardDraft = false;
        const keepDraft = () => {
            clearTimeout(draftTimer);
            draftTimer = setTimeout(() => saveDraft(templateType, modalSnapshot(formBody)), 300);
        };
        overlay.addEventListener('input', keepDraft);
        overlay.addEventListener('change', keepDraft);
        overlay.addEventListener('fip-close', () => {
            clearTimeout(draftTimer);
            if (!discardDraft && overlay.isConnected) saveDraft(templateType, modalSnapshot(formBody));
        });
        addSectionNav(overlay);

        if ($('modal-min-kg-keurloon').checked) $('modal-min-kg-container').style.display = 'block';
        overlay.addEventListener('keydown', e => {
            if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') {
                e.preventDefault();
                $('modal-submit').click();
            }
        });

        applyRequiredOptions();
        rebuildRoutes();
        refreshTotals();
        const firstField = $('modal-containers');
        if (firstField) { firstField.focus(); firstField.select(); }
    }

    /* =========================================================================
       WORKLIST - one specification, many containers
       -------------------------------------------------------------------------
       A consolidated invoice covers containers spread over many shipments, so
       booking it means: look the container up in Forwarding > Search, open its
       shipment, open the cost form, book that container's lines, go back, next.
       The worklist survives every page load in localStorage, so the run
       continues across all that navigation.
       ========================================================================= */
    const SEARCH_MAP = {
        containerField: 'P4999_CONTAINER_NR',
        bookingField: 'P4999_BOOKING_NO',
        searchBtn: 'set_btn',
        breadcrumb: 'Search'
    };
    const WORKLIST_KEY = 'fiton_worklist';
    const REPORT_KEY = 'fiton_last_report';
    const REPORT_DOC_KEY = 'fiton_report_document';   // chrome.storage.local: the PDF for the dashboard
    const MAX_REPORT_DOC_BYTES = 4 * 1024 * 1024;     // per invoice, as before
    const MAX_REPORT_DOC_TOTAL = 32 * 1024 * 1024;   // for a stack of them together

    /* How long to give FitOn to return a search result before deciding a
       container does not exist. The result grid loads after the page does, so
       counting attempts was wrong: three ticks passed in well under a second
       and every container looked missing. This waits on the clock instead. */
    const SEARCH_WAIT_MS = 12000;      // no result yet, keep waiting
    const SEARCH_RETRY_MS = 6000;      // press Search once more after this
    const NODATA_WAIT_MS = 2500;       // "no data found" shown: confirm briefly first

    const loadWorklist = () => {
        try { return JSON.parse(localStorage.getItem(WORKLIST_KEY) || 'null'); }
        catch (e) { return null; }
    };
    const saveWorklist = w => localStorage.setItem(WORKLIST_KEY, JSON.stringify(w));
    const clearWorklist = () => localStorage.removeItem(WORKLIST_KEY);

    /* The Search page's "Shipment id" field, found by its label so the APEX
       item name does not have to be known in advance. */
    function findFieldByLabel(re) {
        for (const lab of document.querySelectorAll('label[for]')) {
            if (!re.test((lab.textContent || '').replace(/\s+/g, ' ').trim())) continue;
            const field = document.getElementById(lab.getAttribute('for'));
            if (field && /^(input|textarea|select)$/i.test(field.tagName)) return field;
        }
        return null;
    }
    const shipmentIdField = () => findFieldByLabel(/^shipment\s*id\b/i);

    /* A Search field for a unit other than a container, by its label. Not every
       FitOn search page has one for each kind; without it the unit is reported
       as not found, with the number to look up by hand. */
    const UNIT_SEARCH_LABELS = {
        awb: /\b([mh]?awb|air\s*waybill)\b/i,
        bl: /\b([hm]?b\/?l|bill\s*of\s*lading)\b/i,
        trailer: /\b(trailer|oplegger)\b/i,
        plate: /\b(kenteken|licen[cs]e\s*plate|truck)\b/i,
        wagon: /\bwag(on|en)\b/i,
        cmr: /\bcmr\b/i
    };
    const unitSearchField = kind => (UNIT_SEARCH_LABELS[kind] ? findFieldByLabel(UNIT_SEARCH_LABELS[kind]) : null);

    function onSearchPage() {
        return !!document.getElementById(SEARCH_MAP.containerField);
    }
    /* Pages a worklist passes through on its way to the cost form: those with
       the Costs region, and those where Financials has to be opened first
       (SETTINGS.pages, see DEFAULT_PAGES). */
    function onShipmentPage() {
        const page = apexPageId();
        return !!page && (pageList('costs').includes(page) || pageList('financials').includes(page));
    }

    /* The number of the shipment a cost is being booked on, as FitOn shows it
       on the shipment page: P606_BOOKING_NO_DISPLAY on a sea or air shipment,
       P3701_BOOKING_NO_DISPLAY on a road one. An invoice names a container or a
       B/L and never this number, so unless it is read here while we are on the
       page, the end report cannot say which dossier a line ended up on. Other
       page numbers carry the same field under their own prefix, so those are
       tried too rather than guessed at. */
    const BOOKING_NO_IDS = ['P606_BOOKING_NO_DISPLAY', 'P3701_BOOKING_NO_DISPLAY'];

    function shipmentNoOnPage(doc) {
        doc = doc || document;
        const value = el => (el && (el.textContent || '').trim()) || '';
        for (const id of BOOKING_NO_IDS) {
            const v = value(doc.getElementById(id));
            if (isShipmentId(v)) return v;
        }
        for (const el of doc.querySelectorAll('[id$="_BOOKING_NO_DISPLAY"]')) {
            const v = value(el);
            if (isShipmentId(v)) return v;
        }
        return '';
    }

    /* Only on a Financials page itself, so a sea shipment that has not finished
       drawing its Costs region is never sent somewhere else. */
    function findFinancialsButton() {
        if (!pageList('financials').includes(apexPageId())) return null;
        return Array.from(document.querySelectorAll('a.t-Button, button'))
                .find(b => /^financials$/i.test((b.innerText || b.textContent || '').trim()))
            || pageList('costs').map(p => document.querySelector(`a[href*=":${p}:"]`)).find(Boolean)
            || null;
    }

    /* The search result row links to the shipment and carries its booking seq:
       f?p=10050:606:<session>:::RP:P606_BOOKING_SEQ,P606_RETURN_PAGE:162917,4999&cs=...
       We follow that link rather than building a URL, because APEX checksums
       links and a hand-made one would be rejected. */
    function findShipmentLink(container, preferShipment) {
        // letters and digits only: a waybill shows as 176-12345675 or 17612345675
        const wanted = String(container || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        /* One container can be on two shipments (the sea leg and the trucking
           one). When the document names its shipment id, the row with that
           id is the one; the first match only when none has it. */
        const prefer = String(preferShipment || '').replace(/\D/g, '');
        if (prefer) {
            for (const pencil of document.querySelectorAll('img.apex-edit-pencil')) {
                const link = pencil.closest('a'), row = pencil.closest('tr');
                if (!link || !row) continue;
                const text = (row.innerText || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                if (wanted && !text.includes(wanted)) continue;
                if (!text.includes(prefer)) continue;
                const seq = /P\d+_BOOKING_SEQ[^:]*:(\d+)/.exec(link.getAttribute('href') || '');
                return { link, seq: seq ? seq[1] : null };
            }
        }

        // The pencil in the result row opens the shipment. Match the row on the
        // container number first so we can never open the wrong shipment.
        for (const pencil of document.querySelectorAll('img.apex-edit-pencil')) {
            const link = pencil.closest('a');
            if (!link) continue;
            const row = pencil.closest('tr');
            const text = ((row && row.innerText) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (wanted && !text.includes(wanted)) continue;
            const seq = /P\d+_BOOKING_SEQ[^:]*:(\d+)/.exec(link.getAttribute('href') || '');
            return { link, seq: seq ? seq[1] : null };
        }
        return null;
    }

    /* The shipment page has a Costs region and a Revenues region, each with its
       own Create button. They are told apart by data-otel-label, so Create can
       never be pressed on the wrong region. */
    const REGION_CREATE = { cost: 'CREATE_COSTS', revenue: 'CREATE_REVENUES' };

    function findRegionCreateButton(kind) {
        const label = REGION_CREATE[kind] || REGION_CREATE.cost;
        const byLabel = document.querySelector(`[data-otel-label="${label}"]`);
        if (byLabel) return byLabel;

        // Fallback: the Create button inside the region titled Costs.
        const wanted = kind === 'revenue' ? /revenue|omzet/i : /^costs?$|kosten/i;
        for (const region of document.querySelectorAll('.t-Region')) {
            const title = region.querySelector('.t-Region-title');
            if (!title || !wanted.test((title.textContent || '').trim())) continue;
            const btn = Array.from(region.querySelectorAll('button, a.t-Button'))
                .find(b => /^create$/i.test((b.innerText || b.textContent || '').trim()));
            if (btn) return btn;
        }
        return document.querySelector('a[href*="P673_BOOKING_SEQ"], a[href*=":673:"]');
    }

    /* A run touches many shipments across many page loads, so it has to say
       plainly afterwards what was booked and what was not, with the reason. */
    function loadLastReport() {
        try { return JSON.parse(localStorage.getItem(REPORT_KEY) || 'null'); }
        catch (e) { return null; }
    }

    function refreshReportButton() {
        const btn = document.getElementById('report-btn');
        if (!btn) return;
        const rep = loadLastReport();
        if (!rep || !rep.worklist) { btn.style.display = 'none'; return; }
        const when = new Date(rep.at).toLocaleString('nl-NL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        btn.textContent = `Laatste rapport (${when})`;
        btn.style.display = 'block';
    }

    /* =========================================================================
       THE END REPORT AS TEXT
       -------------------------------------------------------------------------
       The report on screen is for the person who just booked; this is the one
       that gets pasted into a mail to bookkeeping, who were not there and read
       it cold. So it names the invoice, who read it in and when, says what went
       through and what did not, and then lists every shipment with its charges
       under the heading of what happened to it - rather than one flat table
       where a skipped line looks like a booked one.

       Plain text, aligned on a fixed width, so it survives a paste into a mail
       or a ticket. In English too: not everybody who has to read it speaks
       Dutch, and a translated afterthought in the mail body is how numbers get
       repeated wrongly.
       ========================================================================= */
    const REPORT_WORDS = {
        nl: {
            title: 'FITON — BOEKRAPPORT', locale: 'nl-NL',
            invoice: 'Factuur', invoices: 'Facturen', creditor: 'Crediteur',
            invoiceTotal: 'Factuurtotaal', readBy: 'Ingelezen door', when: 'Datum',
            took: 'Duur', descMode: 'Omschrijving',
            perInvoice: 'PER FACTUUR', result: 'RESULTAAT',
            booked: 'Geboekt', skipped: 'Overgeslagen', notDone: 'Niet gelukt', total: 'Totaal',
            sectionBooked: 'GEBOEKT', sectionSkipped: 'OVERGESLAGEN', sectionNotDone: 'NIET GELUKT',
            shipment: 'Shipment', reason: 'Reden', noCharges: 'geen kostenregels',
            one: 'zending', many: 'zendingen', lineOne: 'regel', lineMany: 'regels',
            minutes: 'min', seconds: 'sec', nothing: 'niets',
            footer: 'Gemaakt door FitOn Invoice Automation'
        },
        en: {
            title: 'FITON — BOOKING REPORT', locale: 'en-GB',
            invoice: 'Invoice', invoices: 'Invoices', creditor: 'Supplier',
            invoiceTotal: 'Invoice total', readBy: 'Read in by', when: 'Date',
            took: 'Duration', descMode: 'Description',
            perInvoice: 'PER INVOICE', result: 'RESULT',
            booked: 'Booked', skipped: 'Skipped', notDone: 'Not booked', total: 'Total',
            sectionBooked: 'BOOKED', sectionSkipped: 'SKIPPED', sectionNotDone: 'NOT BOOKED',
            shipment: 'Shipment', reason: 'Reason', noCharges: 'no charge lines',
            one: 'shipment', many: 'shipments', lineOne: 'line', lineMany: 'lines',
            minutes: 'min', seconds: 'sec', nothing: 'none',
            footer: 'Produced by FitOn Invoice Automation'
        }
    };

    const DESC_MODE_WORDS = {
        nl: { both: 'Factuur + zending + kostensoort', invoice: 'Factuur + zending',
              invoiceOnly: 'Alleen factuurnummer', name: 'Alleen kostensoort' },
        en: { both: 'Invoice + shipment + charge', invoice: 'Invoice + shipment',
              invoiceOnly: 'Invoice number only', name: 'Charge only' }
    };

    const MODALITY_EN = { sea: 'Ocean freight', road: 'Road transport', rail: 'Rail transport', air: 'Air freight' };
    const STATUS_WORDS = {
        nl: { done: 'Geboekt', duplicate: 'Overgeslagen', notfound: 'Niet gevonden',
              failed: 'Mislukt', pending: 'Niet verwerkt', booking: 'Onbekend',
              incomplete: 'Onvolledig' },
        en: { done: 'Booked', duplicate: 'Skipped', notfound: 'Not found',
              failed: 'Failed', pending: 'Not processed', booking: 'Unknown',
              incomplete: 'Incomplete' }
    };

    /* The English report writes its own sentence from the code rather than
       showing the Dutch one; a reason with no code falls back to what was
       recorded, so nothing is ever lost. */
    const UNIT_LABEL_TEXT = { container: 'container number', bl: 'B/L', awb: 'AWB',
        wagon: 'wagon number', trailer: 'trailer number', plate: 'licence plate', cmr: 'CMR number' };

    const REASON_EN = {
        invoiceOnShipment: a => `Invoice ${a.invoice} is already on the shipment`
            + (a.quote ? `: ${a.quote}` : '') + (a.count > 1 ? ` (together ${money(a.sum)})` : ''),
        amountOnShipment: a => `Possibly double: there is already a line of exactly ${a.amount != null ? money(a.amount) : ''}` + (a.quote ? `: ${a.quote}` : ''),
        transportTotalOnShipment: a => `Possibly double: invoice ${money(a.total)}, the shipment already has ${money(a.sum)} `
            + `${a.by === 'unit' ? `for ${a.unit || 'it'}` : `from ${a.creditor || 'this creditor'}`} in ${a.count} line${a.count === 1 ? '' : 's'}`
            + (a.quote ? `: ${a.quote}` : ''),
        amountsOnShipment: a => a.count > 1
            ? `Possibly double: all ${a.count} amounts are already on the shipment${a.amounts ? ` (${a.amounts})` : ''}`
            : `Possibly double: ${a.amount != null ? money(a.amount) : ''} is already a line on the shipment`,
        pageStuck: a => a.known
            ? `Not booked: on page ${a.page} booking made no progress for ${a.seconds || 30} seconds — the rest of the invoice went ahead`
            : `Not booked: ${a.shipment ? `shipment ${a.shipment}` : 'this shipment'} opens on page ${a.page}, which the extension does not know yet (an export shipment, for instance) — book it by hand; the rest of the invoice went ahead`,
        noSearchKey: () => 'No container, unit or reference on this line',
        noUnitField: a => `No search field for ${UNIT_LABEL_TEXT[a.kind] || 'this unit'} on the search page`
            + (a.value ? ` — look ${a.value} up by hand` : ''),
        noShipmentField: () => 'Search field "Shipment id" not found on the search page',
        noDataFound: a => `FitOn reports "no data found" for `
            + (a.by === 'container' ? 'this container number'
             : a.by === 'shipment' ? 'this shipment id'
             : a.by === 'unit' ? `${UNIT_LABEL_TEXT[a.kind] || 'this unit'} ${a.value || ''}`.trim()
             : 'this reference'),
        noResult: a => `No search result within ${a.seconds || 12} seconds`,
        blindCheck: () => 'Duplicate check not possible (description carries no invoice number)',
        aborted: () => 'Booking stopped — check the shipment',
        linesAlreadyThere: a => `${a.present} of ${a.total} lines were on the shipment already; only the missing ${a.missing} booked`,
        bookedThisRun: a => a.sameDoc
            ? `${a.unit || 'This container'} appears twice on invoice ${a.invoice}; its charges were booked at the first mention`
            : `Invoice ${a.invoice} was read in twice; the charges of ${a.unit || 'this container'} were booked with the first copy`,
        linesMissing: a => `After booking, ${a.found} of ${a.total} lines are on the shipment. Missing: `
            + (a.missing || []).map(m => `${m.desc} (${money(m.amount)})`).join(', ')
    };

    const reasonIn = (item, lang) => {
        const build = lang === 'en' && REASON_EN[item.reasonCode];
        const base = (build && build(item.reasonArgs || {})) || item.reason || '';
        // a container/dossier mismatch stands in front, whatever else happened
        const warn = lang === 'en' ? (item.warningEn || item.warning) : item.warning;
        return [warn, base].filter(Boolean).join(' · ');
    };

    function worklistReportText(w, lang) {
        const t = REPORT_WORDS[lang] || REPORT_WORDS.nl;
        const W = 76;
        const rule = ch => ch.repeat(W);
        const pad = (s, n) => { s = String(s); return s.length >= n ? s : s + ' '.repeat(n - s.length); };
        const padL = (s, n) => { s = String(s); return s.length >= n ? s : ' '.repeat(n - s.length) + s; };
        const clip = (s, n) => { s = String(s == null ? '' : s); return s.length <= n ? s : s.slice(0, n - 1) + '…'; };
        /* An amount always carries its cents; a quantity carries as many
           decimals as it has, up to the three a tonnage needs. The currency
           sign stays put and the digits line up under each other, which is how
           a column of money is read. */
        const dec = n => Number(n || 0).toLocaleString(t.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const qty = n => Number(n || 0).toLocaleString(t.locale, { maximumFractionDigits: 3 });
        const cash = n => `${CURRENCY_SYMBOL} ${dec(n)}`;
        const cashCol = n => `${CURRENCY_SYMBOL} ${padL(dec(n), 11)}`;
        const field = (label, value) => `  ${pad(label, 17)}${value}`;
        const countOf = n => `${n} ${n === 1 ? t.one : t.many}`;

        const out = [];
        const blank = () => { if (out[out.length - 1] !== '') out.push(''); };

        /* ---- who this is about ---- */
        const invoices = worklistInvoices(w);
        const many = invoices.length > 1;
        const items = w.items || [];
        const sum = list => round2(list.reduce((a, i) => a + (Number(i.total) || 0), 0));
        const itemsOf = inv => items.filter(i => invoiceKey(w, i) === (inv.docId || inv.invoiceNo || ''));
        /* Not every supplier prints a number we can find. Naming the file it
           came from still lets a reader put the amount back with a document. */
        const nameOf = inv => inv.invoiceNo || inv.docName || w.fileName || '—';

        out.push(rule('='), `  ${t.title}`, rule('='), '');
        if (many) {
            out.push(field(t.invoices, String(invoices.length)));
        } else {
            const only = invoices[0] || {};
            out.push(field(t.invoice, nameOf(only)));
            out.push(field(t.creditor, [only.creditorName, only.creditorSeq && `(${only.creditorSeq})`]
                .filter(Boolean).join(' ') || '—'));
        }
        out.push(field(t.invoiceTotal, cash(many || w.amount == null ? sum(items) : w.amount)));
        if (w.user) out.push(field(t.readBy, w.user));
        out.push(field(t.when, new Date(w.startedAt || Date.now()).toLocaleString(t.locale,
            { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
            .replace(',', '')));
        if (w.startedAt) {
            const secs = Math.max(0, Math.round((Date.now() - w.startedAt) / 1000));
            out.push(field(t.took, secs >= 90 ? `${Math.round(secs / 60)} ${t.minutes}` : `${secs} ${t.seconds}`));
        }
        out.push(field(t.descMode, (DESC_MODE_WORDS[lang] || DESC_MODE_WORDS.nl)[w.descMode] || '—'));

        /* ---- what happened ---- */
        const groups = [
            { key: 'booked',  label: t.booked,  section: t.sectionBooked,  has: i => i.status === 'done' },
            { key: 'skipped', label: t.skipped, section: t.sectionSkipped, has: i => i.status === 'duplicate' },
            { key: 'notDone', label: t.notDone, section: t.sectionNotDone, has: i => i.status !== 'done' && i.status !== 'duplicate' }
        ].map(g => Object.assign(g, { items: items.filter(g.has) }));

        const tally = (label, n, amount) =>
            `  ${pad(label, 17)}${padL(n, 3)}  ${pad(n === 1 ? t.one : t.many, 12)}${cashCol(amount)}`;
        blank();
        out.push(rule('-'), `  ${t.result}`, rule('-'), '');
        groups.forEach(g => {
            if (g.items.length) out.push(tally(g.label, g.items.length, sum(g.items)));
        });
        out.push(`  ${pad('', 17)}${padL('---', 3)}  ${pad('', 12)}  ${'-'.repeat(11)}`);
        out.push(tally(t.total, items.length, sum(items)));

        /* ---- per invoice, when several went in at once ---- */
        if (many) {
            blank();
            out.push(rule('-'), `  ${t.perInvoice}`, rule('-'), '');
            invoices.forEach(inv => {
                const mine = itemsOf(inv);
                const okCount = mine.filter(i => i.status === 'done').length;
                out.push(`  ${pad(clip(nameOf(inv), 16), 17)}${pad(clip(inv.creditorName || '', 34), 35)}`
                    + `${padL(`${okCount}/${mine.length}`, 7)}  ${cashCol(sum(mine))}`);
            });
        }

        /* ---- every shipment, under what happened to it ---- */
        groups.forEach(g => {
            if (!g.items.length) return;
            blank();
            out.push(rule('-'));
            out.push(`  ${g.section}  (${countOf(g.items.length)}, ${cash(sum(g.items))})`);
            out.push(rule('-'), '');

            g.items.forEach(i => {
                out.push(`  ${pad(clip(transportName(i) || '—', 60), 61)}${cashCol(i.total)}`);

                /* Under the name, what it is and where it landed. The shipment
                   number is only repeated when it is not already the name or
                   the reference the invoice quoted. */
                const inv = itemInvoice(w, i);
                const facts = transportFacts(i, lang);
                if (i.shipmentNo && i.shipmentNo !== i.ref && i.shipmentNo !== transportName(i)) {
                    facts.push(`${t.shipment} ${i.shipmentNo}`);
                }
                const lines = i.lines || [];
                const shown = i.bookedLines || (w.combine ? 1 : lines.length);
                if (shown) facts.push(`${shown} ${shown === 1 ? t.lineOne : t.lineMany}`);
                // With several invoices in one run the invoice gets a line to
                // itself, or it is the first thing the clipping cuts off.
                if (many) out.push(`     ${t.invoice} ${clip(nameOf(Object.assign({ docName: i.docName }, inv)), 62)}`);
                if (facts.length) out.push(`     ${clip(facts.join(' · '), 69)}`);
                const why = reasonIn(i, lang);
                if (why) out.push(`     ${t.reason}: ${clip(why, 63)}`);
                if (i.status === 'done' && i.expectedOnShipment) {
                    out.push(lang === 'en'
                        ? `     Note: ${i.expectedOnShipment} expected-cost line(s) are still on the shipment - remove them by hand.`
                        : `     Let op: ${i.expectedOnShipment} regel(s) VERWACHTE KOSTEN staan nog op de zending - verwijder die met de hand.`);
                }

                lines.forEach(l => {
                    const rate = Number(l.qty) === 1 ? '' : `${qty(l.qty)} × ${dec(l.unitPrice)}`;
                    out.push(`       ${pad(clip(l.desc, 42), 43)}${padL(rate, 15)}${padL(dec(l.amount), 11)}`);
                });
                if (!lines.length) out.push(`       ${t.noCharges}`);
                out.push('');
            });
        });

        blank();
        out.push(rule('='));
        out.push(`  ${t.footer} v${VERSION}`);
        return out.join('\n');
    }

    function showWorklistReport(w) {
        if (document.querySelector('.fip-ask')) return;

        const LABEL = {
            done:      { text: 'Geboekt',        cls: 'ok' },
            duplicate: { text: 'Overgeslagen',   cls: 'warn' },
            notfound:  { text: 'Niet gevonden',  cls: 'bad' },
            failed:    { text: 'Mislukt',        cls: 'bad' },
            pending:   { text: 'Niet verwerkt',  cls: 'warn' },
            booking:   { text: 'Onbekend',       cls: 'warn' },
            incomplete:{ text: 'Onvolledig',     cls: 'bad' }
        };
        /* What went through, what was left alone and what did not work, each
           with its money: a count on its own does not say whether the evening
           is finished or whether 4.000 euro is still sitting on a failure. */
        const sumOf = test => round2(w.items.filter(test).reduce((a, i) => a + (Number(i.total) || 0), 0));
        const groupsOf = [
            { label: 'geboekt',      cls: 'ok',   test: i => i.status === 'done' },
            { label: 'overgeslagen', cls: 'warn', test: i => i.status === 'duplicate' },
            { label: 'niet gelukt',  cls: 'bad',  test: i => i.status !== 'done' && i.status !== 'duplicate' }
        ].map(g => Object.assign(g, { n: w.items.filter(g.test).length, sum: sumOf(g.test) }));
        const lineCount = i => i.bookedLines || (w.combine ? 1 : (i.lines || []).length) || '';
        const chargeNames = i => [...new Set((i.lines || []).map(l => l.desc).filter(Boolean))];

        /* Every column filled whatever the transport: a road invoice has no
           container, a rail one no shipment id - so each row shows what it does
           have, and what was on the invoice for it. */
        const invoices = worklistInvoices(w);
        const many = invoices.length > 1;
        const nameOf = inv => (inv && (inv.invoiceNo || inv.docName)) || w.fileName || '—';
        const rows = w.items.map(i => {
            const l = LABEL[i.status] || LABEL.pending;
            const facts = transportFacts(i);
            const names = chargeNames(i);
            const inv = itemInvoice(w, i);
            return `<tr>
                ${many ? `<td><b>${esc(inv.invoiceNo || i.docName || '—')}</b>${inv.creditorName ? `<div class="fip-ledger">${esc(inv.creditorName)}</div>` : ''}</td>` : ''}
                <td><b>${esc(transportName(i) || '—')}</b>${facts.length ? `<div class="fip-ledger">${esc(facts.join(' · '))}</div>` : ''}</td>
                <td>${i.shipmentNo ? `<b>${esc(i.shipmentNo)}</b>` : '<span class="fip-ledger">—</span>'}</td>
                <td class="fip-reason">${names.length ? esc(names.slice(0, 3).join(', ')) + (names.length > 3 ? ` +${names.length - 3}` : '') : '—'}</td>
                <td class="num">${lineCount(i)}</td>
                <td class="num">${money(i.total)}</td>
                <td><span class="fip-badge is-${l.cls}">${l.text}</span></td>
                <td class="fip-reason">${esc(reasonIn(i, 'nl') || (i.status === 'done' ? '' : '—'))}</td>
            </tr>`;
        }).join('');
        const head = many
            ? invoices.map(i => [nameOf(i), i.creditorName].filter(Boolean).join(' — ')).join(' · ')
            : [w.creditor || w.creditorName, w.amount != null ? `factuurtotaal ${money(w.amount)}` : '']
                .filter(Boolean).join(' · ');

        const overlay = document.createElement('div');
        overlay.className = 'fip-ask fip-root';
        overlay.innerHTML = `
            <div class="fip-ask-box" style="max-width:880px;">
                <div class="fip-ask-title">Eindrapport — ${many ? `${invoices.length} facturen` : `factuur ${esc(nameOf(invoices[0]))}`}</div>
                ${head ? `<div class="fip-hint" style="margin:-4px 0 8px;">${esc(head)}</div>` : ''}
                <div class="fip-report-summary">
                    ${groupsOf.filter(g => g.n).map(g => `<span class="is-${g.cls}"><b>${g.n}</b> ${g.label}
                        <span class="fip-sum">${money(g.sum)}</span></span>`).join('')}
                    <span><b>${w.items.length}</b> zendingen${many ? ` uit <b>${invoices.length}</b> facturen` : ''}
                        <span class="fip-sum">${money(sumOf(() => true))}</span></span>
                </div>
                <div class="fip-report-scroll">
                    <table class="fip-table">
                        <thead><tr>${many ? '<th>Factuur</th>' : ''}<th>Zending</th><th>Shipment</th><th>Kosten</th><th class="num">Regels</th><th class="num">Bedrag</th><th>Resultaat</th><th>Reden</th></tr></thead>
                        <tbody>${rows}</tbody>
                    </table>
                </div>
                ${groupsOf[1].n ? `<div class="fip-hint" style="margin:8px 0 0;"><b>Overgeslagen terwijl het wél geboekt moet worden?</b>
                    Lees de factuur opnieuw in en zet onder Boeken <i>Ook boeken als dezelfde bedragen al op de zending staan</i> aan;
                    vink dan alleen die zending aan.</div>` : ''}
                <div class="fip-ask-actions">
                    <span class="fip-hint" style="margin-right:auto;">Kopiëren geeft een uitgeschreven rapport,
                        klaar om door te sturen.</span>
                    <button type="button" class="fip-btn fip-btn-ghost" data-act="copy" data-lang="nl">Kopieer rapport</button>
                    <button type="button" class="fip-btn fip-btn-ghost" data-act="copy" data-lang="en">Copy in English</button>
                    <button type="button" class="fip-btn fip-btn-primary" data-act="close">Sluiten</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);

        const close = () => { if (overlay.parentNode) document.body.removeChild(overlay); };
        overlay.addEventListener('click', e => {
            const act = (e.target.closest('[data-act]') || {}).dataset;
            if (act && act.act === 'close') close();
            if (act && act.act === 'copy') {
                const button = e.target.closest('[data-act="copy"]');
                const lang = button.getAttribute('data-lang') === 'en' ? 'en' : 'nl';
                const was = button.textContent;
                navigator.clipboard.writeText(worklistReportText(w, lang)).then(() => {
                    button.textContent = lang === 'en' ? 'Copied ✓' : 'Gekopieerd ✓';
                    setTimeout(() => { button.textContent = was; }, 1800);
                }).catch(() => fipTell(lang === 'en'
                    ? 'Copying to the clipboard failed.'
                    : 'Kopiëren naar het klembord is mislukt.'));
            }
            if (e.target === overlay) close();
        });
    }

    /* Which invoice a line came from. Several invoices can be read in at once,
       and then each line carries its own number and creditor; a worklist saved
       by an older version has them only at the top, so that is the fallback. */
    function itemInvoice(w, item) {
        const own = item || {};
        const has = key => own[key] !== undefined && own[key] !== null;
        return {
            invoiceNo:    String((has('invoiceNo')    ? own.invoiceNo    : w.invoiceNo) || '').trim(),
            creditorSeq:  String((has('creditorSeq')  ? own.creditorSeq  : w.creditorSeq) || '').trim(),
            creditorName: String((has('creditorName') ? own.creditorName : (w.creditorName || w.creditor)) || '').trim()
        };
    }

    /* The distinct invoices in a worklist, in the order they were read in.
       `w.docs` holds what was read per document — the totals and whether they
       added up — and is the source when it is there; a worklist from before
       9.20 has only the lines, so the invoices are derived from those. */
    const invoiceKey = (w, item) => item.docId || itemInvoice(w, item).invoiceNo || '';

    function worklistInvoices(w) {
        const used = new Set((w.items || []).map(i => invoiceKey(w, i)));
        if (Array.isArray(w.docs) && w.docs.length) {
            const known = w.docs.filter(d => used.has(d.docId || d.invoiceNo || ''));
            if (known.length) return known.map(d => Object.assign({}, d));
        }
        const seen = new Map();
        (w.items || []).forEach(item => {
            const key = invoiceKey(w, item);
            if (!seen.has(key)) {
                seen.set(key, Object.assign({
                    docId: item.docId || '', docName: item.docName || w.fileName || ''
                }, itemInvoice(w, item)));
            }
        });
        return [...seen.values()];
    }

    /* Is this container's cost already on the shipment? The description we write
       carries the invoice number and the container, so finding both in the costs
       list means it has been booked before. With descriptions set to "alleen
       kostensoort" there is nothing unique to match on, and we say so. */
    function alreadyBooked(item, w) {
        const text = (document.body && document.body.innerText) || '';
        if (w.descMode === 'name') return { dup: false, blind: true };
        const invoice = itemInvoice(w, item).invoiceNo;
        // Found by shipment id or reference: the page IS that shipment, so only
        // the invoice number decides.
        const unitValue = item.container || (item.unit && item.unit.value);
        const hasContainer = unitValue ? text.includes(unitValue) : true;
        const hasInvoice = invoice ? text.includes(invoice) : false;
        if (invoice) return { dup: hasContainer && hasInvoice, blind: false };
        return { dup: false, blind: true };
    }

    /* Are these costs already on the shipment? Asked on the shipment page,
       before Create, against the lines of its Costs region (readShipmentCosts:
       amount, creditor and the row's text). Done per transport: an invoice
       such as Hurkens' lists thirteen containers at the same rates, so one
       amount - 18,00 toll, 317,00 freight - proves nothing. What counts:

       1. The invoice number on rows of this transport: what is there is left
          alone and the rest is booked.
       2. The lines of this transport added up: rows naming this container, or
          rows of this creditor - all of them, or a run of them in the list -
          coming to the same total, near enough (1%, at least €1), however they
          were split when booked, by hand or by an earlier run.
       3. The invoice total on one row, or every amount of it there.

       Rows that are not this transport's never count: an expected cost (a
       reservation), a row naming another container, and the lines this very
       run booked a moment ago for another transport on the same shipment.
       Returns the reason to skip, { partial } to book only what is missing,
       or null. */
    const moneyIn = text => [...String(text).matchAll(/-?\d[\d.,]*[.,]\d{2}(?!\d)/g)]
        .map(m => round2(parseAmount(m[0]))).filter(v => !isNaN(v) && v !== 0);
    const creditorKey = s => normalise(s).replace(/[^a-z0-9]+/g, ' ').trim();
    const SIMILAR = total => Math.max(1, Math.abs(total) * 0.01);
    const squashUnit = t => String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const containersIn = text => [...String(text || '').toUpperCase().matchAll(new RegExp(CONTAINER_ANY.source, 'g'))]
        .map(m => squashUnit(m[1] + m[2]));

    /* The same company, however FitOn and the creditor list spell it:
       "HURKENS TRANSPORT BV" is "Hurkens Transport B.V.". Its own words count,
       not the legal form, and the first of them has to be there. */
    /* Nor the place or the trade: "Lineage Rotterdam Cool Port" and "Lineage
       Rotterdam Maasvlakte" are two creditors, and "Rotterdam" made them one. */
    const LEGAL_WORDS = new Set(['bv', 'b v', 'nv', 'vof', 'gmbh', 'co', 'kg', 'ltd', 'limited', 'llc', 'inc',
        'sa', 'sas', 'srl', 'spa', 'ag', 'the', 'and', 'en', 'van', 'de', 'der', 'den', 'het', 'cv',
        'rotterdam', 'amsterdam', 'antwerpen', 'antwerp', 'hamburg', 'nederland', 'netherlands', 'holland', 'benelux',
        'europe', 'international', 'int', 'group', 'holding']);
    function creditorWords(name) {
        return creditorKey(String(name || '').replace(/\bb\.\s?v\.?/ig, ' ')).split(' ')
            .filter(x => x.length >= 3 && !LEGAL_WORDS.has(x));
    }
    function sameCreditor(name, text) {
        const want = creditorWords(name);
        if (!want.length) return false;
        const have = new Set(creditorKey(text).split(' '));
        if (!have.has(want[0])) return false;
        return want.filter(x => have.has(x)).length >= Math.ceil(want.length / 2);
    }

    function matchExistingCosts(costLines, item, w) {
        const clean = t => String(t || '').replace(/\s+/g, ' ').trim();
        const all = (costLines || []).map(l => {
            const text = clean(l.text || [l.ledgerText, l.desc, l.creditor].filter(Boolean).join(' '));
            return { text, amount: round2(Number(l.amount) || 0), amounts: moneyIn(text), creditor: clean(l.creditor),
                     ledger: clean(l.ledgerText).replace(/\s*\((common|duty\/vat)\)\s*$/i, ''), desc: clean(l.desc), byColumn: !!l.byColumn };
        }).filter(r => r.amount && !isExpectedCost(r.text));
        if (!all.length) return null;
        /* A cost row as a person reads it - who, which ledger, what it says,
           how much - not the row's cells run together ("MANUAL Lineage ...
           Veterinarian Inspection Fee (Common) EXP 1.000 Lu"). */
        const quote = r => {
            if (!r.creditor && !r.ledger && !r.desc) return `"${r.text.slice(0, 90)}"`;
            const desc = r.desc && r.desc !== '-' ? `"${r.desc.length > 70 ? r.desc.slice(0, 67) + '…' : r.desc}"` : '(zonder omschrijving)';
            return [r.creditor, r.ledger, desc, money(r.amount)].filter(Boolean).join(' · ');
        };
        /* Short, for the report: what the line is and how much - "Demurrage
           €710,00". The creditor is the invoice's own, the description is
           in FitOn. */
        const short = r => {
            const what = r.ledger || (r.desc && r.desc !== '-' ? r.desc.replace(/^[A-Z0-9]{8,}\s+[A-Z]{4}\d{7}\s*-\s*/, '').slice(0, 40) : '') || 'regel';
            return `${what} ${money(r.amount)}`;
        };
        const quotes = (group, n) => group.slice(0, n || 4).map(short).join(' · ') + (group.length > (n || 4) ? ` · +${group.length - (n || 4)}` : '');
        const shortName = c => String(c || '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\b(b\.?\s?v\.?|n\.?\s?v\.?)$/i, '').trim().split(/\s+/).slice(0, 3).join(' ');
        const near = (a, b) => Math.abs(a - b) < 0.005;
        const sum = rows => round2(rows.reduce((a, r) => a + r.amount, 0));

        const ctx = itemInvoice(w, item);
        const invoice = ctx.invoiceNo;
        const lines = (item.lines || []).filter(l => l.amount);
        const total = round2(item.total || lines.reduce((a, l) => a + (Number(l.amount) || 0), 0));
        const unit = squashUnit(item.container || (item.unit && item.unit.value));
        const who = transportName(item) || 'dit transport';

        const namesUs = r => unit.length >= 6 && squashUnit(r.text).includes(unit);
        const namesOther = r => !namesUs(r) && containersIn(r.text).some(c => c !== unit);

        // Not this transport's: rows naming another container, and what this
        // run booked here for another transport a moment ago.
        let rows = all.filter(r => !namesOther(r));
        const sameShipment = o => (item.shipmentNo && o.shipmentNo === item.shipmentNo)
            || (item.bookingSeq && o.bookingSeq === item.bookingSeq);
        (w.items || []).filter(o => o !== item && sameShipment(o) && unitKey(o) !== unitKey(item)
                && ['done', 'incomplete', 'booking'].includes(o.status))
            .forEach(o => {
                const booked = w.combine ? [round2(o.total)] : (o.lines || []).map(l => round2(l.amount));
                booked.forEach(v => {
                    const k = rows.findIndex(r => !namesUs(r) && near(r.amount, v));
                    if (k >= 0) rows.splice(k, 1);
                });
            });
        if (!rows.length) return null;

        // 1. The invoice number, on rows of this transport.
        if (invoice.length >= 4) {
            const hits = rows.filter(r => r.text.includes(invoice));
            if (hits.length) {
                /* Which of this invoice's lines are on those rows? A run that
                   stopped after one line of three used to leave the shipment
                   untouchable: the invoice number was there, so the whole
                   invoice was "already booked". Now the lines that are there
                   are left alone and the rest is booked. Amounts are taken off
                   a pool, so two lines of 8,50 need two rows of 8,50. */
                const pool = hits.map(r => r.amount);
                const take = v => {
                    const k = pool.findIndex(a => near(a, v));
                    if (k < 0) return false;
                    pool.splice(k, 1);
                    return true;
                };
                const missing = w.combine ? (take(total) ? [] : lines) : lines.filter(l => !take(l.amount));
                if (!w.combine && missing.length && missing.length < lines.length) {
                    return { partial: { missing, present: lines.length - missing.length, total: lines.length } };
                }
                const hit = hits[0];
                return { text: `Factuur ${invoice} staat al op de zending: ${quotes(hits)}`
                             + (hits.length > 1 ? ` (samen ${money(sum(hits))})` : ''),
                         code: 'invoiceOnShipment', args: { invoice, quote: quotes(hits), count: hits.length, sum: sum(hits) } };
            }
        }
        if (!total) return null;

        /* Rows that name ANOTHER invoice of the same kind are another
           invoice's lines, whatever they add up to. MSC writes its invoice
           number in every line ("NL261208445I OTPU1036890 - THC ..."): a
           demurrage invoice NL261216003D is not on a shipment because the
           THC invoice NL261208445I is. Same shape = same letters in front,
           about as many digits, at most one letter after. Only for numbers
           with letters in front: a bare number like 5052726 would take a
           ride number or a weight for another invoice. */
        const shape = /^([A-Z]+)(\d{5,})([A-Z]?)$/.exec(squashUnit(invoice));
        if (shape) {
            const n = shape[2].length;
            const re = new RegExp(`\\b${shape[1]}\\d{${n - 1},${n + 1}}[A-Z]?\\b`, 'g');
            const own = squashUnit(invoice);
            const otherInvoice = r => (String(r.text).toUpperCase().match(re) || [])
                .some(tok => tok !== own && !containersIn(tok).length);
            rows = rows.filter(r => !otherInvoice(r));
            if (!rows.length) return null;
        }

        // 2. This transport's lines added up.
        const similar = v => Math.abs(v - total) <= SIMILAR(total);
        const totalReason = (group, how, by) => ({
            text: `Mogelijk dubbel: factuur ${money(total)}, op de zending al ${money(sum(group))} `
                + `${by === 'unit' ? `voor ${who}` : `van ${shortName(creditor)}`} in ${group.length} regel${group.length === 1 ? '' : 's'}: ${quotes(group)}`,
            code: 'transportTotalOnShipment',
            args: { unit: transportName(item), creditor: shortName(creditor), count: group.length, sum: sum(group), total, by, quote: quotes(group) }
        });
        const creditor = ctx.creditorName;
        const ours = rows.filter(namesUs);
        if (ours.length && similar(sum(ours))) return totalReason(ours, 'de kosten van ' + who, 'unit');

        const fromCreditor = r => !!creditor && sameCreditor(creditor, r.creditor || r.text);
        const theirs = rows.filter(fromCreditor);
        if (theirs.length >= 2) {
            if (similar(sum(theirs))) return totalReason(theirs, `de kosten van ${creditor}`, 'creditor');
            /* Booked together, they stand together in the list: a run of this
               creditor's rows that adds up to the transport. */
            for (let i = 0; i < theirs.length; i++) {
                let acc = 0;
                for (let j = i; j < theirs.length; j++) {
                    acc = round2(acc + theirs[j].amount);
                    /* Fishing a run out of many rows finds a near total by
                       chance (345 + 25 + 285 + 58 = 713 "is" 710), so a run
                       has to add up to the cent. */
                    if (j > i && near(acc, total)) return totalReason(theirs.slice(i, j + 1), `kosten van ${creditor}`, 'creditor');
                    if (acc > total + SIMILAR(total)) break;
                }
            }
        }

        // 3. The total on one row, or every amount of it there.
        // the Amount column when FitOn shows one; Price, Expected or Real are not the line's amount
        const has = (r, v) => near(r.amount, v) || (!r.byColumn && r.amounts.some(a => near(a, v)));
        const several = lines.length >= 2;
        const asOne = rows.find(r => has(r, total) && (several || fromCreditor(r)));
        if (asOne) {
            return { text: `Mogelijk dubbel: er staat al een regel van precies ${money(total)}: ${short(asOne)}`,
                     code: 'amountOnShipment', args: { amount: total, quote: short(asOne), unit: transportName(item) } };
        }
        if (lines.length) {
            const pool = rows.slice();
            const found = lines.every(l => {
                const k = pool.findIndex(r => has(r, l.amount) && (several || fromCreditor(r)));
                if (k < 0) return false;
                pool.splice(k, 1);
                return true;
            });
            if (found) {
                const amounts = lines.slice(0, 6).map(l => money(l.amount)).join(', ') + (lines.length > 6 ? ', …' : '');
                return { text: several
                            ? `Mogelijk dubbel: alle ${lines.length} bedragen staan al op de zending (${amounts})`
                            : `Mogelijk dubbel: ${money(lines[0].amount)} staat al als regel van ${shortName(creditor)} op de zending`,
                         code: 'amountsOnShipment', args: { count: lines.length, amount: lines[0].amount, unit: transportName(item), amounts } };
            }
        }
        return null;
    }

    /* The list under the entry form: every saved line of this shipment, the
       same list the "row(s) 1 - 3 of 3" counter belongs to. */
    /* This run's own list: the Revenues region for revenue, Costs for cost -
       never the other one, nor "Additional Surcharges Road" (see getSavedRowCount). */
    function listRowsOnPage() {
        const own = MODE === 'revenue' ? 'revenue' : 'cost';
        const regions = [...document.querySelectorAll('.t-Region')];
        const rowsOf = list => [...new Set(list.flatMap(r => [...r.querySelectorAll('tbody tr')]))];
        const mine = rowsOf(regions.filter(r => LIST_TITLES[own].test(regionTitle(r)) && !NOT_THIS_LIST.test(regionTitle(r))));
        if (mine.length) return mine.map(tr => tr.innerText || tr.textContent || '');
        const skip = regions.filter(r => NOT_THIS_LIST.test(regionTitle(r)) || LIST_TITLES[own === 'cost' ? 'revenue' : 'cost'].test(regionTitle(r)));
        return Array.from(document.querySelectorAll('table tbody tr'))
            .filter(tr => !skip.some(r => r.contains(tr)))
            .map(tr => (tr.innerText || tr.textContent || '').replace(/\s+/g, ' ').trim())
            .filter(t => moneyIn(t).length);
    }

    /* After the last line: the list under the form, read back against what
       went in, line for line. Rows that were there when the run started are
       taken off first, so a line of the same amount from another invoice can
       never stand in for ours. A line is found when a new row carries its
       amount and - unless descriptions carry no invoice number - the invoice
       number. The counter says how many rows came; this says which. */
    function verifyBookedLines(state, rowTexts) {
        const items = state.items || [];
        if (!items.length || !rowTexts || !rowTexts.length) return null;
        const clean = t => String(t).replace(/\s+/g, ' ').trim();
        const pool = rowTexts.map(clean);
        (state.rowTextsAtStart || []).map(clean).forEach(t => { const k = pool.indexOf(t); if (k >= 0) pool.splice(k, 1); });
        const fresh = pool.map(text => ({ text, amounts: moneyIn(text) }));
        const invoice = state.descMode === 'name' ? '' : String(state.invoiceNo || '');
        const found = [], missing = [];
        items.forEach(i => {
            const amount = round2((Number(i.qty) || 0) * (Number(i.price) || 0));
            const k = fresh.findIndex(r => r.amounts.some(a => Math.abs(a - amount) < 0.005)
                && (!invoice || r.text.includes(invoice)));
            const line = { desc: i.desc || i.ledgerName || '', amount };
            if (k >= 0) { fresh.splice(k, 1); found.push(line); } else missing.push(line);
        });
        return { found: found.length, total: items.length, missing };
    }

    /* The rows of the Costs region on a shipment or Financials page, as text. */
    /* Which checkbox column of the Costs list is Delete. Read from the
       header - its "check all" box says $('[name=f33]') - because the list
       has more checkbox columns: f10 is Prepay, and ticking that one instead
       is the wrong thing entirely. Null when there is no Delete column. */
    function deleteBoxName(region) {
        for (const th of region.querySelectorAll('th')) {
            if (!/^\s*(delete|verwijder)/i.test(th.textContent || '')) continue;
            const all = th.querySelector('input[type="checkbox"]');
            const m = all && /name=(f\d+)/.exec(all.getAttribute('onclick') || '');
            if (m) return m[1];
        }
        return null;
    }

    /* The rows of the Costs list that are VERWACHTE KOSTEN of this creditor,
       each with its Delete box. */
    function expectedRowsOfCreditor(creditor) {
        if (!creditor) return [];
        const out = [];
        document.querySelectorAll('.t-Region').forEach(region => {
            const title = region.querySelector('.t-Region-title');
            if (!title || !/^(costs?|kosten)\b/i.test((title.textContent || '').trim())) return;
            const name = deleteBoxName(region);
            if (!name) { log('Costs list: no Delete column found - expected costs are left alone'); return; }
            region.querySelectorAll('tbody tr').forEach(tr => {
                const box = tr.querySelector(`input[type="checkbox"][name="${name}"]`);
                if (!box) return;
                const cells = [...tr.querySelectorAll('td')].map(td => (td.innerText || td.textContent || '').replace(/\s+/g, ' ').trim());
                if (!cells.some(isExpectedCost)) return;
                if (!cells.some(c => c && !isExpectedCost(c) && bothWays(c, creditor))) return;
                out.push({ tr, box, name });
            });
        });
        return out;
    }

    /* Tick the rows, press the Costs list's Delete (DELETE_COSTS) and confirm
       APEX's "Would you like to perform this delete action?". */
    function deleteCostRows(rows) {
        if (!rows.length) return;
        document.querySelectorAll(`.t-Region tbody input[type="checkbox"][name="${rows[0].name}"]:checked`)
            .forEach(b => { if (!rows.some(r => r.box === b)) b.click(); });   // nothing else goes with them
        rows.forEach(r => { if (!r.box.checked) r.box.click(); });
        const btn = document.querySelector('[data-otel-label="DELETE_COSTS"]');
        if (!btn) { log('Delete button of the Costs list not found'); return; }
        btn.click();
        let tries = 0;
        const confirm = () => {
            const ok = [...document.querySelectorAll('.ui-dialog .js-confirmBtn')]
                .find(b => b.offsetParent !== null && /delete|verwijder|ok/i.test(b.textContent || ''));
            if (ok) { ok.click(); return; }
            if (++tries < 25) setTimeout(confirm, 200);
            else log('The delete confirmation did not appear');
        };
        setTimeout(confirm, 200);
    }

    /* ---- E-documents upload (page 872) ----
       The shipment page writes a job; the E-documents page (a dialog frame,
       or a page of its own) works through it: per file, is it there already
       (a CMR of this container, a sheet of this name or reference), and if
       not: put the file in the drop zone, fill Description and Type, Create.
       Each Create reloads the page, which carries on with the next. */
    const DOC_JOB_KEY = 'fiton_doc_job';
    const loadDocJob = () => { try { return JSON.parse(localStorage.getItem(DOC_JOB_KEY) || 'null'); } catch (e) { return null; } };
    const saveDocJob = job => localStorage.setItem(DOC_JOB_KEY, JSON.stringify(job));
    function clearDocJob(job) {
        localStorage.removeItem(DOC_JOB_KEY);
        const keys = ((job && job.docs) || []).map(d => d.key).filter(Boolean);
        if (keys.length) chrome.storage.local.remove(keys).catch(() => {});
    }
    function docJobSummary(job) {
        const r = job.results || [];
        const added = r.filter(x => x.ok).map(x => x.label), there = r.filter(x => x.skipped).map(x => x.label),
              failed = r.filter(x => !x.ok && !x.skipped);
        const parts = [
            added.length ? `${added.join(' en ')} toegevoegd` : '',
            there.length ? `${there.join(' en ')} stond er al` : '',
            failed.length ? `niet gelukt: ${failed.map(x => (x.label || x.name || '') + (x.why ? ' (' + x.why + ')' : '')).join(', ')}` : ''
        ].filter(Boolean);
        return 'E-documents: ' + (parts.join('; ') || 'niets te doen');
    }
    const onDocsPage = () => !!(document.getElementById('P872_ATTACHMENT_DROPZONE') || document.getElementById('P872_TYPE_SEQ'));
    function docsOnPage() {
        const out = [];
        document.querySelectorAll('tr').forEach(tr => {
            const tds = tr.querySelectorAll('td');
            if (tds.length < 3) return;
            const f02 = tr.querySelector('textarea[name="f02"]'), f03 = tr.querySelector('select[name="f03"]');
            if (!f02 && !f03) return;
            out.push({ name: (tds[0].textContent || '').trim(), desc: f02 ? f02.value : '', type: f03 ? f03.value : '' });
        });
        return out;
    }
    function docAlreadyThere(d, list) {
        const sq = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        return list.some(r => {
            const all = sq(r.name + ' ' + r.desc);
            if (r.name.toLowerCase() === String(d.name).toLowerCase()) return true;
            if (d.kind === 'cmr') {
                const isCmr = r.type === '470' || /CMR/.test(all);
                const names = containersIn(r.name + ' ' + r.desc);
                return isCmr && (!d.container || all.includes(sq(d.container)) || !names.length);
            }
            if (d.kind === 'wachturen') return /WACHT/.test(all) && (!d.ref || all.includes(sq(d.ref)));
            return false;
        });
    }
    const docLabel = d => d.kind === 'cmr' ? 'CMR' : d.kind === 'wachturen' ? 'wachturen' : d.name;
    let docUploadBusy = false;
    const DOC_PAGE_LOADED = Date.now();
    async function runDocUpload() {
        if (docUploadBusy || document.readyState !== 'complete') return;
        const job = loadDocJob();
        if (!job || job.done) return;
        docUploadBusy = true;
        try {
            const list = docsOnPage();
            // the file sent on the page before this one: is it in the list now?
            if (job.pending && job.pending.at >= DOC_PAGE_LOADED) {
                // sent from this very page: wait for the reload, 20 seconds at most
                if (Date.now() - job.pending.at < 20000) return;
                const d = job.docs[job.idx];
                job.results.push({ name: d ? d.name : '', label: d ? docLabel(d) : '', why: 'Create gaf geen nieuwe pagina' });
                job.pending = null; job.idx++; job.at = Date.now();
                saveDocJob(job);
            } else if (job.pending) {
                const d = job.docs[job.idx];
                const ok = d && list.some(r => r.name.toLowerCase() === String(d.name).toLowerCase());
                job.results.push(ok ? { ok: true, label: docLabel(d), name: d.name } : { name: d ? d.name : '', label: d ? docLabel(d) : '', why: 'niet in de lijst na Create' });
                job.pending = null; job.idx++; job.at = Date.now();
                saveDocJob(job);
            }
            while (job.idx < job.docs.length && docAlreadyThere(job.docs[job.idx], list)) {
                const d = job.docs[job.idx];
                job.results.push({ skipped: true, label: docLabel(d), name: d.name });
                job.idx++;
            }
            if (job.idx >= job.docs.length) {
                job.done = true; job.at = Date.now();
                saveDocJob(job);
                log('E-documents: ' + docJobSummary(job));
                if (window.top === window && job.returnUrl) location.href = job.returnUrl;   // a page of its own: back to the shipment
                return;
            }
            const d = job.docs[job.idx];
            const stored = (await chrome.storage.local.get(d.key))[d.key];
            const input = document.querySelector('#P872_ATTACHMENT[type="file"], #P872_ATTACHMENT_DROPZONE input[type="file"], input[type="file"][id^="P872_ATTACHMENT"]')
                || document.querySelector('input[type="file"]');
            const create = document.querySelector('[data-otel-label="CREATE"]');
            if (!stored || !input || !create) {
                job.results.push({ name: d.name, label: docLabel(d), why: !stored ? 'bestand kwijt' : !input ? 'geen bestandsveld' : 'geen Create-knop' });
                job.idx++; job.at = Date.now();
                saveDocJob(job);
                docUploadBusy = false;
                return runDocUpload();
            }
            const bin = atob(stored.base64), bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const dt = new DataTransfer();
            dt.items.add(new File([bytes], d.name, { type: d.mime || stored.mime || 'application/octet-stream' }));
            input.files = dt.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
            const descEl = document.getElementById('P872_DESCRIPTION');
            if (descEl) { descEl.value = d.description || ''; descEl.dispatchEvent(new Event('input', { bubbles: true })); descEl.dispatchEvent(new Event('change', { bubbles: true })); }
            const typeEl = document.getElementById('P872_TYPE_SEQ');
            if (typeEl && d.typeSeq) { typeEl.value = d.typeSeq; typeEl.dispatchEvent(new Event('change', { bubbles: true })); }
            job.pending = { at: Date.now() }; job.at = Date.now();
            saveDocJob(job);
            log(`E-documents: ${d.name} toevoegen`);
            await new Promise(r => setTimeout(r, 1500));      // let the drop zone take the file
            create.click();
        } catch (e) {
            log('E-documents upload failed: ' + e.message);
        } finally {
            docUploadBusy = false;
        }
    }

    function costRegionRows() {
        const texts = [];
        document.querySelectorAll('.t-Region').forEach(region => {
            const title = region.querySelector('.t-Region-title');
            if (!title || !/^(costs?|kosten)\b/i.test((title.textContent || '').trim())) return;
            region.querySelectorAll('tbody tr').forEach(tr => texts.push(tr.innerText || tr.textContent || ''));
        });
        return texts;
    }

    /* =========================================================================
       CARRIER COSTS INTO REVENUE - net net as per outlay
       -------------------------------------------------------------------------
       What a shipping line charges is passed on to the client at cost, so the
       revenue side repeats amounts that are already on the shipment as cost
       lines. Typing them over is only a chance to get one wrong. So the Costs
       region is read whenever a shipment page shows it, and kept per shipment;
       the revenue dialog then lists that shipment's carrier lines, ticked,
       each on its own ledger and at its own amount, before Start template has
       written anything.
       ========================================================================= */
    const SHIPMENT_COSTS_KEY = 'fiton_shipment_costs';
    const SHIPMENT_COSTS_KEEP = 30;                  // shipments remembered
    const SHIPMENT_COSTS_GUESS_MS = 30 * 60 * 1000;  // see carrierCostsForRevenue

    /* The booking seqs a URL carries. APEX writes them two ways: names and
       values as two lists, f?p=10050:674:<session>::NO:RP:P674_BOOKING_SEQ,P674_RETURN_PAGE:162917,606,
       or as query parameters, /r/<app>/<page>?p674_booking_seq=162917. */
    function bookingSeqsIn(href) {
        const seqs = [];
        let url;
        try { url = new URL(String(href || ''), location.href); } catch (e) { return seqs; }
        const p = url.searchParams.get('p');
        if (p) {
            const parts = p.split(':');
            const names = (parts[6] || '').split(',');
            const values = (parts[7] || '').split(',');
            names.forEach((n, i) => {
                if (/_BOOKING_SEQ$/i.test(n) && /^\d+$/.test(values[i] || '')) seqs.push(values[i]);
            });
        }
        url.searchParams.forEach((v, k) => { if (/_booking_seq$/i.test(k) && /^\d+$/.test(v)) seqs.push(v); });
        return seqs;
    }

    /* Which shipment a page belongs to: its booking seq, from the URL, the
       hidden page item, or - on the shipment page - the links its Create
       buttons follow to the cost and revenue forms; and the shipment number
       where the page shows it. Either one is enough to tell two apart. */
    function shipmentRef(doc) {
        doc = doc || document;
        const seqs = new Set(bookingSeqsIn(doc.location ? doc.location.href : location.href));
        doc.querySelectorAll('[id$="_BOOKING_SEQ"]').forEach(n => {
            const v = String(n.value !== undefined ? n.value : (n.textContent || '')).trim();
            if (/^\d+$/.test(v) && v !== '0') seqs.add(v);
        });
        if (doc === document) {
            ['cost', 'revenue'].forEach(kind => {
                const btn = document.querySelector(`[data-otel-label="${REGION_CREATE[kind]}"]`);
                if (!btn) return;
                const raw = [btn.getAttribute('href'), btn.getAttribute('onclick'), btn.getAttribute('data-link')].join(' ');
                const links = raw.match(/f\?p=[^'"\s]+|[^'"\s]*_booking_seq=\d+[^'"\s]*/gi) || [];
                links.forEach(l => bookingSeqsIn(l).forEach(s => seqs.add(s)));
            });
        }
        return { seqs: [...seqs], shipmentNo: shipmentNoOnPage(doc) };
    }

    /* Columns of the Costs region, by their heading. VAT is tried before
       amount, so "VAT Amount" is never taken for the amount itself. */
    const COST_COLUMNS = [
        ['ledger',   /ledger|grootboek|kostensoort|charge\s*type|cost\s*type/i],
        ['desc',     /descr|omschr/i],
        ['creditor', /credit|crediteur|supplier|leverancier|relati|vendor/i],
        ['qty',      /^(qty|quantity|aantal)\b/i],
        ['price',    /^(unit\s*)?(price|prijs|tarief)\b/i],
        ['vat',      /\b(vat|btw)\b/i],
        ['amount',   /amount|bedrag|total|totaal/i]
    ];

    const LEDGER_LIST = Object.values(LEDGER).filter((l, i, all) => all.findIndex(x => x.id === l.id) === i);
    const ledgerKey = name => normalise(String(name || '').replace(/\((common|duty\/vat)\)/i, '')).replace(/\s+/g, ' ');

    /* The ledger a cost row names: by its number in the ledger column, else by
       the longest ledger name in the text. */
    function ledgerFromText(text, isLedgerCell) {
        const s = String(text || '');
        if (isLedgerCell) {
            const byId = LEDGER_LIST.find(l => new RegExp(`(^|\\D)${l.id}(\\D|$)`).test(s));
            if (byId) return byId;
        }
        const hay = ' ' + ledgerKey(s) + ' ';
        // its FitOn name, and the name it had before FitOn renamed it (GGB Entry, now CHED Document)
        const hit = l => [l.name, ...(l.aliases || [])].filter(n => ledgerKey(n) && hay.includes(' ' + ledgerKey(n) + ' '))
            .sort((a, b) => b.length - a.length)[0] || '';
        return LEDGER_LIST.map(l => ({ l, n: hit(l) })).filter(x => x.n)
            .sort((a, b) => b.n.length - a.n.length).map(x => x.l)[0] || null;
    }

    /* Is this creditor a shipping line? With the creditor column read on its
       own, the short codes and hints count too (HAPAROT, MSC); in the whole
       row they do not, or a trucker's "Transport HLBU 9066045" would be
       Hapag-Lloyd. */
    function carrierOf(text, isCreditorCell) {
        const raw = String(text || '');
        const words = ' ' + raw.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim() + ' ';
        const norm = ' ' + normalise(raw).replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
        const named = name => {
            const n = normalise(name).replace(/[^a-z0-9]+/g, ' ').trim();
            return n.length >= 4 && norm.includes(' ' + n + ' ');
        };
        for (const c of CARRIER_CREDITORS) {
            if ((isCreditorCell && words.includes(' ' + c.code + ' ')) || named(c.name)) {
                const known = CARRIERS.find(x => x.creditorSeq === c.seq);
                return { seq: c.seq, name: known ? known.name : c.name };
            }
        }
        for (const c of CARRIERS) {
            const hints = isCreditorCell ? (c.creditorHints || []) : [];
            if (named(c.name) || hints.some(h => words.includes(' ' + h.toUpperCase().replace(/[^A-Z0-9]+/g, ' ') + ' '))) {
                return { seq: c.creditorSeq || '', name: c.name };
            }
        }
        return null;
    }

    /* The Costs region of a page, row by row: ledger, creditor, quantity,
       price and amount where the headings say which column is which, the row
       text where they do not. null while the region is not there or still
       drawing; lines: [] when it says there are none. */
    function readShipmentCosts(doc) {
        doc = doc || document;
        const region = [...doc.querySelectorAll('.t-Region')].find(r => {
            const title = r.querySelector('.t-Region-title');
            return title && /^(costs?|kosten)\b/i.test((title.textContent || '').trim());
        });
        if (!region) return null;
        const regionText = (region.innerText || region.textContent || '').replace(/\s+/g, ' ');
        const trs = [...region.querySelectorAll('tbody tr')].filter(tr => tr.querySelector('td'));
        if (!trs.length && !/\bno data found\b|\bgeen gegevens\b/i.test(regionText)) return null;

        const cellText = c => ((c && (c.innerText || c.textContent)) || '').replace(/\s+/g, ' ').trim();
        // The headings of the table the rows are in; an Interactive Grid keeps
        // them in a table of their own, so then every heading in the region.
        // A th beside td cells is a row heading, not a column.
        const isHead = th => !(th.parentElement && th.parentElement.querySelector('td'));
        const own = trs.length ? [...trs[0].closest('table').querySelectorAll('th')].filter(isHead) : [];
        const heads = own.length ? own : [...region.querySelectorAll('th')].filter(isHead);
        const colOf = {};
        heads.forEach((th, i) => {
            const label = cellText(th);
            const hit = COST_COLUMNS.find(([key, re]) => !(key in colOf) && re.test(label));
            if (hit) colOf[hit[0]] = { index: i, id: th.id || '' };
        });
        const pick = (tds, key) => {
            const col = colOf[key];
            if (!col) return null;
            const byHeader = col.id && tds.find(td => (td.getAttribute('headers') || '').split(/\s+/).includes(col.id));
            if (byHeader) return cellText(byHeader);
            return tds.length === heads.length && tds[col.index] ? cellText(tds[col.index]) : null;
        };
        const num = v => { const n = parseAmount(v); return isFinite(n) ? n : null; };

        const lines = [];
        trs.forEach(tr => {
            const tds = [...tr.querySelectorAll('td')];
            const text = cellText(tr);
            const amounts = moneyIn(text);
            if (!amounts.length || TOTAL_DESC.test(text)) return;

            const ledgerCell = pick(tds, 'ledger');
            const creditorCell = pick(tds, 'creditor');
            const qty = num(pick(tds, 'qty'));
            const price = num(pick(tds, 'price'));
            let amount = num(pick(tds, 'amount'));
            const byColumn = amount !== null;
            if (amount === null && qty !== null && price !== null) amount = round2(qty * price);
            if (amount === null) amount = amounts.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
            if (!amount) return;
            const split = qty !== null && price !== null && qty !== 0 && Math.abs(qty * price - amount) < 0.01;

            lines.push({
                ledger: ledgerFromText(ledgerCell || text, ledgerCell !== null),
                ledgerText: ledgerCell || '',
                desc: pick(tds, 'desc') || '',
                creditor: creditorCell || '',
                carrier: carrierOf(creditorCell !== null ? creditorCell : text, creditorCell !== null),
                qty: split ? round3(qty) : 1,
                price: split ? round2(price) : round2(amount),
                amount: round2(amount),
                byColumn,                           // the Amount column, not a figure found somewhere in the row
                text: text.slice(0, 240)            // the duplicate check reads invoice and container in it
            });
        });

        // "row(s) 1 - 15 of 22": the rest is on another page of the region
        const count = /(\d+)\s*[-–]\s*(\d+)\s*of\s*(\d+)/i.exec(regionText);
        const partial = !!count && parseInt(count[3], 10) > trs.length;
        /* What is on the revenue side already, so a cost that has been
           invoiced to the client (the duty, often) is not offered again. */
        const revRegion = [...doc.querySelectorAll('.t-Region')].find(r => {
            const title = r.querySelector('.t-Region-title');
            return title && /^(revenues?|omzet|opbrengsten)\b/i.test((title.textContent || '').trim());
        });
        const revenueRows = revRegion ? [...revRegion.querySelectorAll('tbody tr')]
            .map(tr => cellText(tr)).filter(t => moneyIn(t).length && !/^sum\s*:/i.test(t))
            .map(t => ({ text: t.slice(0, 200), amounts: moneyIn(t) })) : [];
        return { lines, partial, columns: Object.keys(colOf), revenueRows };
    }

    function loadShipmentCosts() {
        try {
            const list = JSON.parse(localStorage.getItem(SHIPMENT_COSTS_KEY) || '[]');
            return Array.isArray(list) ? list : [];
        } catch (e) { return []; }
    }

    /* Called on every tick: keeps what the Costs region shows, per shipment.
       Only written when it changed, since the tick runs every second. */
    function captureShipmentCosts() {
        const read = readShipmentCosts(document);
        if (!read) return;
        const ref = shipmentRef(document);
        if (!ref.seqs.length && !ref.shipmentNo) return;
        const sig = JSON.stringify([ref, read]);
        if (sig === captureShipmentCosts.last) return;
        captureShipmentCosts.last = sig;

        const same = e => (ref.shipmentNo && e.shipmentNo === ref.shipmentNo)
            || (e.seqs || []).some(s => ref.seqs.includes(s));
        const list = loadShipmentCosts().filter(e => !same(e));
        list.unshift(Object.assign({ at: Date.now() }, ref, read));
        try { localStorage.setItem(SHIPMENT_COSTS_KEY, JSON.stringify(list.slice(0, SHIPMENT_COSTS_KEEP))); }
        catch (e) { log('Shipment costs not saved: ' + e.message); }
        log(`Costs read for ${ref.shipmentNo || ref.seqs.join('/')}`, { lines: read.lines.length, partial: read.partial });
    }

    /* The cost lines of the shipment this revenue form is for.
       how: 'live'    - read just now from the shipment page under this form
            'matched' - kept from the shipment page, same seq or number
            'recent'  - the shipment opened last, within half an hour, where
                        neither page says which shipment it is: offered, not ticked
            'none'    - nothing known for this shipment */
    function carrierCostsForRevenue() {
        try {
            if (window.parent && window.parent !== window) {
                const read = readShipmentCosts(window.parent.document);
                if (read) return Object.assign({ how: 'live', at: Date.now() }, shipmentRef(window.parent.document), read);
            }
        } catch (e) { /* another origin: fall through to what was kept */ }

        const here = shipmentRef(document);
        const list = loadShipmentCosts();
        const sameNo = e => !!here.shipmentNo && e.shipmentNo === here.shipmentNo;
        const sameSeq = e => (e.seqs || []).some(s => here.seqs.includes(s));
        const match = list.find(e => sameNo(e) || sameSeq(e));
        if (match) return Object.assign({ how: 'matched' }, match);

        // Two pages that each name their shipment, differently, are two shipments.
        const differs = e => (here.shipmentNo && e.shipmentNo && e.shipmentNo !== here.shipmentNo)
            || (here.seqs.length && (e.seqs || []).length && !sameSeq(e));
        const recent = list.find(e => Date.now() - (e.at || 0) < SHIPMENT_COSTS_GUESS_MS && !differs(e));
        if (recent) return Object.assign({ how: 'recent' }, recent);
        return { how: 'none', lines: null };
    }

    /* A carrier cost line as a revenue line: same ledger, same amount, and a
       description in the client's language - the outlay row's wording where
       one exists for that ledger, the ledger's own name otherwise. */
    /* The charge a cost line describes, without the references in front of
       it. Cost lines are booked as "7556325038 MMAU1266089 - Terminal Handling
       Service" or "NLIC0125218 - Container maintenance fee": the invoice
       number, container and shipment id mean nothing to the client. A part
       made of references only is dropped, and so are references in front of
       the words. '' when nothing but references is left. */
    const REF_TOKEN = /^(?=.*\d)[A-Z0-9][A-Z0-9\/._-]{4,}$/i;
    function chargeFromCostDesc(desc) {
        const parts = String(desc || '')
            .replace(/\bverwachte kosten\b\s*[-–:]?\s*/i, '')
            .replace(new RegExp(CONTAINER_RE.source, 'g'), ' ')
            .split(/\s+[-–]\s+/)
            .map(part => {
                const words = part.trim().split(/\s+/).filter(Boolean);
                while (words.length && REF_TOKEN.test(words[0])) words.shift();
                return words.join(' ').replace(/^[\s:;,·|/-]+|[\s:;,·|/-]+$/g, '');
            })
            .filter(part => /[a-z]{2}/i.test(part));
        return parts.join(' - ');
    }

    function carrierCostAsRevenue(line, nl) {
        const ledger = line.ledger || LEDGER.extraCosts;
        const outlay = OUTLAY_ITEMS.find(oi => oi.ledger.id === ledger.id && oi.key !== 'extraSurcharges' && oi.key !== 'customsCharges');
        // The cost line's own wording first; the ledger only when it has none.
        const desc = chargeFromCostDesc(line.desc)
            || (outlay ? (nl ? outlay.nl : outlay.en)
            : line.ledger ? ledger.name.replace(/\s*\((common|duty\/vat)\)\s*$/i, '').replace(/\s{2,}/g, ' ').trim()
            : (nl ? 'Extra toeslagen rederij' : 'Extra carrier surcharges'));
        return { ledgerId: ledger.id, ledgerName: ledger.name, desc, qty: line.qty || 1, price: line.price,
                 carrier: line.carrier ? line.carrier.name : '', guessedLedger: !line.ledger };
    }

    /* =========================================================================
       REVENUE FROM THE COSTS ON THE SHIPMENT
       -------------------------------------------------------------------------
       The costs a shipment carries say most of what the client is billed for:
       a checkpoint certificate is a CHED and the use of the inspection point,
       the veterinary inspection gives the net weight, the trucker's line names
       where the box went, his diesel line the percentage of the month. So the
       template window starts from them - at the client's own offer prices,
       never at the cost price; the costs only say WHAT to bill.
         - a carrier's lines go net net, as before (Rederijkosten uit de inkoop)
         - what the offer prices: filled in (GGB, NVWA weight, destination,
           diesel, toll, ECT/RWG, waiting hours, seal, extra stop...)
         - what the offer's transport rate already covers: left out, and said
           (extra stop at the checkpoint where the offer has no rate for it,
           pre-announcement costs, the Delta surcharge and handling beyond the
           standard ECT surcharge)
         - what the revenue side already has (the duty, invoiced): left out
         - anything else: listed, unticked, to pass on net net if wanted
       Nothing is booked before the window has been seen.
       ========================================================================= */
    const COST_STOP_WORDS = new Set(['terminal', 'rotterdam', 'trucking', 'transport', 'naar', 'via', 'keurpunt',
        'checkpoint', 'empty', 'depot', 'pick', 'hours', 'free', 'vrij', 'lossing', 'unloading', 'uithalen', 'leeg',
        'retour', 'lokaal', 'delta', 'euromax', 'maasvlakte', 'container', 'kosten', 'costs', 'charges', 'incl', 'excl',
        'toeslagen', 'surcharges', 'from', 'with', 'hrs', 'uur', 'and', 'the']);
    const placeWords = text => (normalise(text).match(/[a-zà-ÿ]{4,}/g) || []).filter(w => !COST_STOP_WORDS.has(w));

    /* The terminal the box came off or went back to, from the container page
       (Terminal: RWG). Only for the shipment this page belongs to. */
    function terminalsOf(facts) {
        const names = ((facts && facts.containers) || []).map(c => String(c.terminal || '')).filter(Boolean);
        return {
            names,
            rwg: names.some(n => /\brwg\b|world gateway/i.test(n)),
            ect: names.some(n => /\bect\b|delta|euromax/i.test(n))
        };
    }

    function costsToTemplate(templateType, src, nl, facts) {
        const cfg = CLIENTS[templateType];
        const t = (a, b) => (nl ? a : b);
        const out = { preset: {}, routeSeed: {}, notes: [], unknown: [], passOn: [] };
        if (!cfg || !src || !(src.lines || []).length) return out;
        const dests = DESTINATIONS[templateType] || [];
        const findOpt = re => (cfg.options || []).find(o => re.test(o.key) || re.test(o.desc));
        const baseHas = re => (cfg.base || []).some(b => re.test(b.desc));
        const options = {};
        const setOpt = (opt, n) => { options[opt.key] = Math.max(options[opt.key] || 0, n || 1); };
        const note = (line, kind, what) => out.notes.push({ line, kind, what });
        let ggb = 0, keurplek = 0, nettKg = 0, waiting = 0, fuelPct = '', destId = '', toll = 0, maut = 0, sawRide = false;
        const revAmounts = (src.revenueRows || []).flatMap(r => r.amounts || []);
        const invoiced = v => revAmounts.some(a => Math.abs(a - v) < 0.005);

        // an expected cost only counts while its creditor has not invoiced
        const lines = src.lines.filter(l => !l.carrier);
        const invoicedBy = new Set(lines.filter(l => !isExpectedCost(l.desc)).map(l => creditorKey(l.creditor)));
        const usable = lines.filter(l => !isExpectedCost(l.desc) || !invoicedBy.has(creditorKey(l.creditor)));

        usable.forEach(l => {
            const d = chargeFromCostDesc(l.desc) || l.desc || '';
            const text = `${d} ${l.ledgerText || ''}`;
            const led = l.ledger ? l.ledger.id : '';
            const qty = Number(l.qty) || 1, amount = Number(l.amount) || 0;
            if (led === LEDGER.duty.id || /\b(duty|invoerrecht)/i.test(text)) {
                if (invoiced(amount)) return note(l, 'skip', t('staat al op de omzet', 'already on the revenue side'));
                out.preset.outlays = Object.assign(out.preset.outlays || {}, { importDuties: round2(((out.preset.outlays || {}).importDuties || 0) + amount) });
                return note(l, 'used', t('Invoerrechten, net net', 'Import duties, net net'));
            }
            if (led === LEDGER.vat.id) {
                if (invoiced(amount)) return note(l, 'skip', t('staat al op de omzet', 'already on the revenue side'));
                out.preset.outlays = Object.assign(out.preset.outlays || {}, { importVat: round2(((out.preset.outlays || {}).importVat || 0) + amount) });
                return note(l, 'used', t('BTW bij invoer, net net', 'Import VAT, net net'));
            }
            if (/certificate|certificaat|checkpoint costs|keurpuntkosten|gebruik keurpunt|use of inspection point/i.test(text)) {
                const n = Math.max(1, Math.round(qty));
                ggb += n;
                return note(l, 'used', t(`${n} GGB / CHED en gebruik keurpunt`, `${n} CHED and use of inspection point`));
            }
            /* Lineage bills the inspection point as "Kosten keurplek": that is
               the offer's Use of inspection point, which goes with the CHED.
               Counted apart, so a certificate line and a keurplek line for the
               same box do not make two CHEDs. */
            if (/keurplek|inspection point (fee|costs?|charges?)|inspectieplek/i.test(text)) {
                const n = Math.max(1, Math.round(qty));
                keurplek += n;
                return note(l, 'used', t(`gebruik keurpunt (${n}×), hoort bij de GGB / CHED`, `use of inspection point (${n}×), goes with the CHED`));
            }
            if (led === LEDGER.nvwa.id || /veterinary inspection|nvwa|keurloon/i.test(text)) {
                const price = Number(l.price) || 0;
                const kg = Math.abs(price - NVWA.rate * 1000) < 0.05 ? qty * 1000
                         : Math.abs(price - NVWA.rate) < 0.0005 ? qty : amount / NVWA.rate;
                nettKg += Math.round(kg);
                return note(l, 'used', t(`netto gewicht ${Math.round(kg)} kg`, `net weight ${Math.round(kg)} kg`));
            }
            /* An expected-cost rate often rolls the ride, the checkpoint stop
               and the pre-announcement into one line: "MAASVLAKTE -> HARDERWIJK
               (BASISPRIJS + KEURSTOP + VOORMELDKOSTEN)". That is the ride - it
               names the destination - not a stop or a pre-announcement. */
            const combinedRide = /\bbasis(prijs)?\b|vrachtprijs|base ?rate/i.test(d);
            if (!combinedRide && /extra stop|multis[th]op|tweede stop|stop (keurpunt|checkpoint)|keuren te/i.test(text)) {
                const opt = findOpt(/multis[th]op|extra ?stop|stop (keurpunt|checkpoint)/i);
                if (opt) { setOpt(opt); return note(l, 'used', opt.desc); }
                if (baseHas(/stop/i)) return note(l, 'covered', t('vaste regel in de template', 'fixed line of the template'));
                return note(l, 'covered', t('zit in het transporttarief', 'included in the transport rate'));
            }
            if (!combinedRide && /voormeld|pre-?announc|aanmeldkosten/i.test(text)) {
                return note(l, 'covered', t('zit in het transporttarief', 'included in the transport rate'));
            }
            /* Diesel before the terminal lines: "FICTIEVE DIESEL ... (BEREKEND
               OVER BASIS + MAASVLAKTE TOESLAG)" names a surcharge but is the
               diesel. A line that is really toll ("DIESELTOESLAG (TOL NL)")
               goes to the toll below. */
            const isToll = led === LEDGER.toll.id || /\btol\b|toll|maut/i.test(d);
            if (!isToll && (led === LEDGER.fuel.id || /diesel|fuel|brandstof/i.test(text))) {
                /* An expected cost's fictive percentage is our own purchase
                   estimate, not the month's rate the client pays. */
                if (/fictie/i.test(text)) return note(l, 'covered', t('fictieve inkoopdiesel — dieseltoeslag klant volgens de template',
                    'fictive purchase diesel — client fuel surcharge as in the template'));
                // "35% van vrachtprijs 675,00" is the trucker's share worked out on booking, not the client's rate
                const m = /(\d{1,2}(?:[.,]\d+)?)\s*%/.exec(text.replace(/\d+(?:[.,]\d+)?%\s*van vrachtprijs\s*[\d.,]*/i, ''));
                if (m) { fuelPct = m[1].replace(',', '.') + '%'; return note(l, 'used', t(`dieseltoeslag ${fuelPct}`, `fuel surcharge ${fuelPct}`)); }
                return note(l, 'covered', t('dieseltoeslag volgens de template', 'fuel surcharge as in the template'));
            }
            /* "ECT Delta NIJKERK Cetem" is the ride, not a surcharge. But the
               expected-cost rates book every Lemm line on Trucking Costs, so
               the ledger alone does not make a ride: a line that says toeslag,
               surcharge, piek or handling is a surcharge, whatever its ledger. */
            const surchargeWord = /toeslag|surcharge|piek|peak|handling|handeling/i.test(d);
            const isRide = combinedRide || (led === LEDGER.trucking.id && !surchargeWord);
            if (isRide) sawRide = true;
            /* An offer that passes the terminal surcharges on net net (Ter
               Maten): the trucker's terminal lines go over at cost, ticked. */
            const terminalLine = !isRide && (/\b(rwg|ect|delta|euromax|apm)\b/i.test(d) && /toeslag|surcharge|handling|piek|peak/i.test(d)
                || /maasvlakte[\s-]*(terminal|toeslag|surcharge)|(toeslag|surcharge)[\s-]*maasvlakte/i.test(d));
            if (terminalLine && cfg.terminalSurchargesNetNet) {
                out.passOn.push(l);
                return note(l, 'used', t('terminaltoeslag, net net volgens de offerte', 'terminal surcharge, net net as per the offer'));
            }
            /* A trucker's terminal lines, as Lemm writes them:
                 "Delta handlingkosten"  - the box off or back at ECT Delta:
                                           the ECT (Terminal) surcharge, 23,50
                 "Delta-toeslag"         - a Maasvlakte terminal: the offer's
                                           Surcharge Maasvlakte Terminals
                 "RWG toeslag"           - the RWG (Terminal) surcharge, 31,00 */
            if (!isRide && /\brwg\b/i.test(d)) {
                out.preset.includeRwg = true;
                return note(l, 'used', t('RWG (Terminal) toeslag, vast tarief', 'RWG (Terminal) surcharge, standard rate'));
            }
            if (!isRide && (/\b(ect|delta|euromax)\b/i.test(d) && /handling/i.test(d) || /\bect\b/i.test(d))) {
                out.preset.includeEct = true;
                return note(l, 'used', t('ECT Delta (Terminal) toeslag, vast tarief', 'ECT Delta (Terminal) surcharge, standard rate'));
            }
            if (!isRide && (/\b(delta|euromax|apm|maasvlakte)\b[\s-]*(toeslag|surcharge)|(toeslag|surcharge)[\s-]*maasvlakte|maasvlakte[\s-]*(terminal|toeslag|surcharge)/i.test(d))) {
                const opt = findOpt(/maasvlakte/i);
                if (opt) { setOpt(opt); return note(l, 'used', opt.desc); }
                const fixed = (cfg.base || []).find(b => /maasvlakte/i.test(b.desc));
                if (fixed) return note(l, 'covered', `${fixed.desc}, ${t('vaste regel', 'fixed line')}`);
                if (cfg.maasvlakteIncluded) return note(l, 'covered', t('Surcharge Maasvlakte Terminals zit in het transporttarief',
                    'Surcharge Maasvlakte Terminals is included in the transport rate'));
                out.unknown.push(l);
                return note(l, 'unknown', t('Surcharge Maasvlakte Terminals — deze template heeft er nog geen tarief voor',
                    'Surcharge Maasvlakte Terminals — this template has no rate for it yet'));
            }
            if (led === LEDGER.toll.id || /\btol\b|toll|maut/i.test(text)) {
                // the line's own word decides, not the ledger "Toll/Maut Surcharge"
                const isMaut = /maut/i.test(d) && !/\btol\b|toll/i.test(d);
                if (isMaut) maut = round2(maut + amount); else toll = round2(toll + amount);
                return note(l, 'used', `${isMaut ? 'Maut (DE)' : t('Tol (NL)', 'Toll (NL)')} ${money(amount)}, net net`);
            }
            if (led === LEDGER.waiting.id || /wacht|waiting/i.test(text)) {
                waiting = round2(waiting + qty);
                return note(l, 'used', t(`${String(qty).replace('.', ',')} wachturen`, `${qty} waiting hours`));
            }
            if (/\bseal\b|zegel|verzegel/i.test(text)) {
                const opt = findOpt(/zegel|seal/i);
                if (opt) { setOpt(opt); return note(l, 'used', opt.desc); }
            }
            if (/printing|print\s*\/\s*handle|handl(e|ing) documents|handing over documents|documents to driver|afwikkeling|customs document/i.test(text)) {
                const opt = findOpt(/print/i);
                if (opt) { setOpt(opt); return note(l, 'used', opt.desc); }
                if (baseHas(/afwikkeling|customs document|documentatie/i)) return note(l, 'covered', t('afwikkeling documentatie, vaste regel', 'handling of documents, fixed line'));
            }
            if (/gen-?set/i.test(text) && cfg.genset) {
                out.preset.includeGenset = true;
                return note(l, 'used', cfg.genset.desc);
            }
            if (led === LEDGER.trucking.id || /trucking|transport|vracht|\brit\b/i.test(text)) {
                const words = placeWords(text);
                const scored = dests.map(x => ({ x, n: placeWords(`${x.label} ${x.desc}`).filter(w => words.includes(w)).length }))
                    .filter(s => s.n > 0).sort((a, b) => b.n - a.n);
                if (scored.length && (scored.length === 1 || scored[0].n > scored[1].n)) {
                    destId = scored[0].x.id;
                    return note(l, 'used', `${t('bestemming', 'destination')} ${scored[0].x.label} (${money(scored[0].x.price)})`);
                }
                return note(l, 'unknown', t('bestemming niet herkend — kies hem hieronder', 'destination not recognised — pick it below'));
            }
            out.unknown.push(l);
            note(l, 'unknown', t('niet in de offerte', 'not in the offer'));
        });

        /* The terminal on the shipment (the container page) says which
           terminal surcharge applies: RWG 31,00, ECT Delta 23,50. Known, it
           decides, and what it does not name is switched off; unknown, the
           cost lines tick what they show and the rest stays as the template has it. */
        const term = cfg.terminalSurchargesNetNet ? { names: [] } : terminalsOf(facts);
        if (term.rwg && !out.preset.includeRwg) {
            out.preset.includeRwg = true;
            out.notes.push({ line: { creditor: t('Zending', 'Shipment'), desc: `Terminal ${term.names.join(', ')}`, amount: 0 }, kind: 'used',
                what: t('RWG (Terminal) toeslag, vast tarief', 'RWG (Terminal) surcharge, standard rate') });
        }
        if (term.ect && !out.preset.includeEct) {
            out.preset.includeEct = true;
            out.notes.push({ line: { creditor: t('Zending', 'Shipment'), desc: `Terminal ${term.names.join(', ')}`, amount: 0 }, kind: 'used',
                what: t('ECT Delta (Terminal) toeslag, vast tarief', 'ECT Delta (Terminal) surcharge, standard rate') });
        }
        if (term.names.length && sawRide) {
            if (!out.preset.includeEct) out.preset.includeEct = false;
            if (!out.preset.includeRwg) out.preset.includeRwg = false;
        }
        ggb = Math.max(ggb, keurplek);
        if (ggb) out.preset.ggbEntries = ggb;
        if (nettKg) out.preset.nettKg = nettKg;
        if (waiting) out.preset.waitingHours = waiting;
        if (destId) {
            out.preset.destIds = [destId];
            out.routeSeed[destId] = { toll, maut, diesel: fuelPct };
        } else if (fuelPct) {
            out.preset.dieselInput = fuelPct;
        }
        if (Object.keys(options).length) out.preset.optionsFromCosts = options;
        return out;
    }

    /* =========================================================================
       EXPECTED COSTS - reserved from what the shipment already says
       -------------------------------------------------------------------------
       Before a single invoice is in, the shipment already says what it will
       cost: which terminal the box comes off, which checkpoint inspects it,
       where it is unloaded, which carrier brings it and how heavy it is. With
       the purchase rates kept in the settings (Instellingen > Verwachte
       kosten) and the carrier rates the cost template already knows, those
       costs are booked up front, every line marked "VERWACHTE KOSTEN" so
       nobody takes it for an invoice. A ride's diesel is not known yet, so it
       goes on at 0,01 with "NOG AANPASSEN".

       The facts are spread over three pages - the shipment, each container,
       and the booking - so each is read whenever it is open and kept per
       shipment, the same way the Costs region is.
       ========================================================================= */
    const EXPECTED_PREFIX = 'VERWACHTE KOSTEN';
    const isExpectedCost = text => /\bverwachte kosten\b/i.test(String(text || ''));

    /* The same creditor both ways round: "Lemm Int. Transport BV" in the
       rates is "LEMM INTERNATIONAAL TRANSPORT B.V." on the shipment, but
       Lineage Maasvlakte is not Lineage Cool Port (one way it would be). */
    const bothWays = (a, b) => sameCreditor(a, b) && sameCreditor(b, a);

    /* Expected costs the shipment already has, or no longer needs:
         - a creditor that has invoiced: its real lines are on the shipment,
           so an expected line of it would count the cost twice;
         - an expected line already booked: same description, same amount.
       src: the shipment's cost lines (carrierCostsForRevenue). Returns the
       items to book and, per reason, what was left out. */
    function dropExpectedAlreadyThere(items, src) {
        const lines = (src && src.lines) || [];
        const rowCreditor = l => l.creditor || (l.carrier && l.carrier.name) || '';
        const real = lines.filter(l => !isExpectedCost(l.desc || l.text));
        const booked = lines.filter(l => isExpectedCost(l.desc || l.text));
        const plain = d => String(d || '').replace(/\bverwachte kosten\b\s*[-–:]?\s*/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
        const pool = booked.slice();
        const keep = [], invoiced = [], twice = [];
        items.forEach(i => {
            const amount = round2((Number(i.qty) || 0) * (Number(i.price) || 0));
            if (i.creditorName && real.some(l => bothWays(rowCreditor(l), i.creditorName))) return invoiced.push(i);
            const k = pool.findIndex(l => Math.abs((Number(l.amount) || 0) - amount) < 0.005
                && (!l.desc || plain(l.desc) === plain(i.desc) || plain(l.desc).startsWith(plain(i.desc).slice(0, 30))));
            if (k >= 0) { pool.splice(k, 1); return twice.push(i); }
            keep.push(i);
        });
        return { keep, invoiced, twice };
    }
    const SHIPMENT_FACTS_KEY = 'fiton_shipment_facts';
    const BOOKING_ID = v => /^[123]001\d{6}$/.test(String(v || '').trim());

    /* The value of a form field by its label, the APEX Universal Theme way:
       a field container holding the label and the value, whatever kind of
       item the value is (text, select, display only, popup LOV). */
    function valueByLabel(re, doc) {
        doc = doc || document;
        for (const box of doc.querySelectorAll('.t-Form-fieldContainer')) {
            const label = box.querySelector('label, .t-Form-label');
            if (!label || !re.test((label.textContent || '').replace(/\s+/g, ' ').trim())) continue;
            const input = box.querySelector('.t-Form-inputContainer');
            if (!input) continue;
            const sel = input.querySelector('select');
            if (sel && sel.selectedIndex >= 0) return (sel.options[sel.selectedIndex].text || '').trim();
            const field = input.querySelector('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea');
            if (field && field.value) return field.value.trim();
            const shown = (input.innerText || input.textContent || '').replace(/\s+/g, ' ').trim();
            if (shown && shown !== '-') return shown;
        }
        return '';
    }

    /* A report region as rows of { heading: cell text }, headings in lower case. */
    function regionTable(titleRe, doc) {
        doc = doc || document;
        const region = [...doc.querySelectorAll('.t-Region')].find(r => {
            const title = r.querySelector('.t-Region-title');
            return title && titleRe.test((title.textContent || '').trim());
        });
        if (!region) return null;
        const table = [...region.querySelectorAll('table')].find(t => t.querySelector('th') && t.querySelector('tbody tr td'));
        if (!table) return [];
        const heads = [...table.querySelectorAll('th')].filter(th => !(th.parentElement && th.parentElement.querySelector('td')))
            .map(th => (th.innerText || th.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase());
        return [...table.querySelectorAll('tbody tr')].filter(tr => tr.querySelector('td')).map(tr => {
            const tds = [...tr.querySelectorAll('td')];
            const row = {};
            const off = tds.length - heads.length;   // a leading edit column without a heading
            heads.forEach((h, i) => { const td = tds[i + Math.max(0, off)]; if (h && td) row[h] = (td.innerText || td.textContent || '').trim(); });
            return row;
        }).filter(r => !Object.values(r).some(v => /^report total/i.test(v)));
    }
    const cellOf = (row, re) => { const k = Object.keys(row).find(h => re.test(h)); return k ? row[k] : ''; };
    const kgOf = v => { const n = parseAmount(String(v || '').replace(/[^\d.,-]/g, '')); return isFinite(n) ? n : 0; };

    /* What this page says about its shipment. Every field is optional: the
       shipment page has the client and the containers, a container page the
       terminal, checkpoint and unload address, a booking page the carrier. */
    function readShipmentFacts() {
        const label = re => valueByLabel(re);
        const shipLabel = label(/^shipment$/i);
        const shipmentNo = shipmentNoOnPage() || (isShipmentId(shipLabel) ? shipLabel : '');
        const bookingLabel = label(/^booking(\s*id)?$/i);
        const bookingId = BOOKING_ID(bookingLabel) ? bookingLabel : '';
        if (!shipmentNo && !bookingId) return null;

        const facts = { shipmentNo, bookingId, seqs: shipmentRef(document).seqs, containers: [] };
        const set = (key, value) => { if (value) facts[key] = value; };
        set('client', label(/^client$/i));
        set('carrier', label(/^carrier$/i));
        set('contractor', label(/^contractor$/i));
        set('houseBl', label(/^house\s*b\/?l$/i));

        // a container page: one box and where it goes
        const boxNo = label(/^container\s*nr\.?$/i).toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (/^[A-Z]{4}\d{7}$/.test(boxNo)) {
            facts.containers.push({
                no: boxNo,
                type: label(/^container\s*type$/i),
                terminal: label(/^terminal$/i),
                checkpoint: label(/^checkpoint$/i),
                unload: label(/^unload$/i),
                unloadCity: label(/^unload\s*city$/i),
                nettKg: kgOf(label(/^nett?\s*weight$/i))
            });
        }
        // the shipment page: every box, its type and the cargo's net weight
        (regionTable(/^containers?$/i) || []).forEach(r => {
            const no = cellOf(r, /^container\s*nr/).toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (!/^[A-Z]{4}\d{7}$/.test(no) || facts.containers.some(c => c.no === no)) return;
            facts.containers.push({ no, type: cellOf(r, /^type$/) });
        });
        (regionTable(/^cargo\s*details$/i) || []).forEach(r => {
            const no = cellOf(r, /^container\s*nr/).toUpperCase().replace(/[^A-Z0-9]/g, '');
            const nett = kgOf(cellOf(r, /^nett?\b/));
            const box = facts.containers.find(c => c.no === no);
            if (box && nett) box.cargoNettKg = (box.cargoNettKg || 0) + nett;
        });
        return facts;
    }

    function loadShipmentFacts() {
        try { const l = JSON.parse(localStorage.getItem(SHIPMENT_FACTS_KEY) || '[]'); return Array.isArray(l) ? l : []; }
        catch (e) { return []; }
    }

    /* Kept per shipment, merged with what other pages of it said before:
       the shipment page and the booking share the booking id, a container
       page and the shipment page the shipment number. */
    function captureShipmentFacts() {
        const read = readShipmentFacts();
        if (!read) return;
        const sig = JSON.stringify(read);
        if (sig === captureShipmentFacts.last) return;
        captureShipmentFacts.last = sig;

        const list = loadShipmentFacts();
        const same = e => (read.shipmentNo && e.shipmentNo === read.shipmentNo) || (read.bookingId && e.bookingId === read.bookingId);
        const old = list.filter(same);
        const merged = old.reduce((acc, e) => {
            Object.keys(e).forEach(k => { if (k !== 'containers' && k !== 'seqs' && !acc[k] && e[k]) acc[k] = e[k]; });
            acc.seqs = [...new Set([...(acc.seqs || []), ...(e.seqs || [])])];
            (e.containers || []).forEach(c => {
                const mine = acc.containers.find(x => x.no === c.no);
                if (!mine) acc.containers.push(c);
                else Object.keys(c).forEach(k => { if (!mine[k] && c[k]) mine[k] = c[k]; });
            });
            return acc;
        }, JSON.parse(JSON.stringify(read)));
        merged.at = Date.now();
        const rest = list.filter(e => !same(e));
        rest.unshift(merged);
        try { localStorage.setItem(SHIPMENT_FACTS_KEY, JSON.stringify(rest.slice(0, SHIPMENT_COSTS_KEEP))); }
        catch (e) { log('Shipment facts not saved: ' + e.message); }
        log(`Facts read for ${read.shipmentNo || read.bookingId}`, read);
    }

    /* The facts for the shipment of this form, matched as the carrier costs
       are; the booking's carrier joins in through the booking id. */
    function shipmentFactsHere() {
        const here = shipmentRef(document);
        const list = loadShipmentFacts();
        const match = list.find(e => (here.shipmentNo && e.shipmentNo === here.shipmentNo)
            || (e.seqs || []).some(s => here.seqs.includes(s)));
        const differs = e => (here.shipmentNo && e.shipmentNo && e.shipmentNo !== here.shipmentNo)
            || (here.seqs.length && (e.seqs || []).length && !(e.seqs || []).some(s => here.seqs.includes(s)));
        const found = match ? Object.assign({ how: 'matched' }, match)
            : (() => { const r = list.find(e => e.shipmentNo && Date.now() - (e.at || 0) < SHIPMENT_COSTS_GUESS_MS && !differs(e));
                       return r ? Object.assign({ how: 'recent' }, r) : null; })();
        if (!found) return null;
        // the booking page knows the carrier, the shipment page only its booking id
        if (found.bookingId) {
            const booking = list.find(e => e !== match && e.bookingId === found.bookingId && !e.shipmentNo);
            if (booking) ['carrier', 'contractor'].forEach(k => { if (!found[k] && booking[k]) found[k] = booking[k]; });
        }
        return found;
    }

    /* FitOn's container type as the carrier template's: "40HC RF" is 40RF. */
    function carrierTypeKey(type) {
        const t = String(type || '').toUpperCase();
        const reefer = /\bR[FHQE]\b|REEF|RF\b/.test(t);
        const forty = /^4|\b40|45/.test(t);
        if (reefer) return forty ? '40RF' : '20RF';
        if (forty) return /HC|HQ|9'?6/.test(t) ? '40HC' : '40DV';
        return /^2|\b20/.test(t) ? '20DV' : '';
    }

    /* Which carrier: the booking's carrier code (YANGROT) first, then the
       prefix of the containers (YMLU). */
    function carrierOfShipment(facts) {
        const code = String(facts.carrier || facts.contractor || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const byCode = code && CARRIER_CREDITORS.find(c => c.code === code);
        const viaSeq = seq => CARRIERS.find(c => c.creditorSeq === seq);
        if (byCode) return { carrier: viaSeq(byCode.seq) || null, seq: byCode.seq, name: (viaSeq(byCode.seq) || byCode).name, via: 'de booking (' + code + ')' };
        for (const box of facts.containers || []) {
            const prefix = box.no.slice(0, 4);
            const c = CARRIERS.find(x => (x.creditorHints || []).includes(prefix));
            if (c) return { carrier: c, seq: c.creditorSeq || '', name: c.name, via: 'het containernummer (' + prefix + ')' };
        }
        return null;
    }

    const condText = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
    /* A condition may list alternatives - "ECT DELTA, ECT DELTA TERMINAL GATE"
       or "RWG; EUROMAX" - and one of them is enough. Each is matched on whole
       words: terminal "ECT" is in "ECT DELTA TERMINAL GATE", not in "SECTION". */
    const condOptions = v => String(v || '').split(/[,;|\n]+/).map(condText).filter(Boolean);
    const ruleMatches = (rule, ctx) => Object.keys(rule.when || {}).every(k => {
        const wants = condOptions(rule.when[k]);
        if (!wants.length) return true;
        const have = ' ' + condText(ctx[k]) + ' ';
        return wants.some(w => have.includes(' ' + w + ' '));
    });

    /* The expected cost lines for a shipment: the settings' rules, the
       carrier's THC from the carrier template, and a diesel line per
       trucker. Returns { items, warnings }. */
    function buildExpectedCosts(facts, rates) {
        const items = [], warnings = [];
        const boxes = (facts.containers || []).length ? facts.containers : [{ no: '', type: '' }];
        const ledgerById = id => LEDGER_LIST.find(l => l.id === String(id))
            || (() => { const f = (FitonExpectedRates.LEDGERS || []).find(x => x[0] === String(id)); return f ? { id: f[0], name: f[1] } : { id: String(id), name: String(id) }; })();
        const creditorName = r => r.creditorName || ((CREDITORS.find(c => c.seq === r.creditorSeq) || {}).name) || '';
        const line = (ledger, desc, qty, price, seq, name) => items.push({
            ledgerId: ledger.id, ledgerName: ledger.name, desc: `${EXPECTED_PREFIX} - ${desc}`,
            qty: round3(qty), price: round2(price), group: name || 'Verwachte kosten',
            creditorSeq: seq || null, creditorName: name || ''
        });

        const ctxOf = box => ({
            terminal: box.terminal || facts.terminal, checkpoint: box.checkpoint || facts.checkpoint,
            // losadres: the code (CONSNIJ) or the city (NIJKERK), whichever the rule names
            unload: [box.unload || facts.unload, box.unloadCity || facts.unloadCity].filter(v => v && v.trim() !== '-').join(' '),
            carrier: facts.carrier || facts.contractor,
            containerType: box.type || facts.containerType, client: facts.client
        });
        ['terminal', 'checkpoint', 'unload'].forEach(k => {
            if (!boxes.some(b => ctxOf(b)[k])) warnings.push(`Geen ${k === 'unload' ? 'losadres' : k} bekend — open de containerpagina van deze zending, dan wordt die gelezen.`);
        });

        // 1. the rules from the settings
        const dieselFor = new Map();
        (rates.rules || []).forEach(rule => {
            const hits = boxes.filter(b => ruleMatches(rule, ctxOf(b)));
            if (!hits.length) return;
            const ledger = ledgerById(rule.ledgerId);
            const name = creditorName(rule);
            const desc = rule.desc || ledger.name.replace(/\s*\((common|duty\/vat)\)\s*$/i, '').trim();
            if (rule.per === 'shipment') line(ledger, desc, 1, rule.price, rule.creditorSeq, name);
            else if (rule.per === 'ton') {
                const tons = round3(hits.reduce((s, b) => s + (b.nettKg || b.cargoNettKg || 0), 0) / 1000);
                if (!tons) { warnings.push(`${desc}: geen netto gewicht bekend — de regel staat op 0 ton.`); }
                const amount = tons * rule.price;
                const lo = rule.min || 0, hi = rule.max || Infinity;
                if (amount < lo || amount > hi) {
                    const capped = Math.min(Math.max(amount, lo), hi);
                    line(ledger, `${desc} (${String(tons).replace('.', ',')} ton, ${amount < lo ? 'minimum' : 'maximum'})`, 1, capped, rule.creditorSeq, name);
                } else line(ledger, `${desc} (${String(tons).replace('.', ',')} ton)`, tons, rule.price, rule.creditorSeq, name);
            } else line(ledger, desc, hits.length, rule.price, rule.creditorSeq, name);
            if (rule.diesel) dieselFor.set(rule.creditorSeq || name, { seq: rule.creditorSeq, name });
        });

        // 2. a ride's diesel is not known yet: a line to adjust once it is
        dieselFor.forEach(d => line(LEDGER.fuel, 'Dieseltoeslag NOG AANPASSEN', 1, 0.01, d.seq, d.name));

        /* Nothing in the table covers this ride or this checkpoint: say what
           the shipment said, so the rate can be added for exactly that. */
        const said = b => { const c = ctxOf(b); return ['terminal', 'checkpoint', 'unload'].filter(k => c[k]).map(k => `${k === 'unload' ? 'losadres' : k} ${c[k]}`).join(', '); };
        const covered = test => boxes.some(b => (rates.rules || []).some(r => test(r) && ruleMatches(r, ctxOf(b))));
        if (!covered(r => r.diesel)) warnings.push(`Geen transporttarief voor ${said(boxes[0]) || 'deze zending'}. Voeg het toe met "Tarieven voor deze zending" in het paneel.`);
        if (boxes.some(b => ctxOf(b).checkpoint) && !covered(r => r.when && r.when.checkpoint)) {
            warnings.push(`Geen keurpunttarief voor checkpoint ${ctxOf(boxes.find(b => ctxOf(b).checkpoint)).checkpoint}. Voeg het toe met "Tarieven voor deze zending" in het paneel.`);
        }

        // 3. the carrier's charges, from the carrier template's rates
        const who = carrierOfShipment(facts);
        if (!who) warnings.push('Geen rederij bekend — open de booking van deze zending (Carrier), dan wordt de THC meegenomen.');
        else if (!who.carrier) warnings.push(`Rederij ${who.name} heeft geen carriertemplate — de THC wordt niet gereserveerd.`);
        else {
            const byType = new Map();
            boxes.forEach(b => { const k = carrierTypeKey(b.type || facts.containerType); if (k) byType.set(k, (byType.get(k) || 0) + 1); });
            if (!byType.size) warnings.push(`Containertype onbekend — de THC van ${who.name} wordt niet gereserveerd.`);
            byType.forEach((count, type) => {
                const chosen = CARRIER_CHARGES.filter(ch => carrierRate(who.carrier.key, type, ch.key) > 0);
                if (!chosen.length) { warnings.push(`Geen tarieven voor ${who.name} ${type} — vul ze één keer in via Kosten > carriertemplate.`); return; }
                chosen.forEach(ch => line(ch.ledger, ch.desc, count, carrierRate(who.carrier.key, type, ch.key), who.seq, who.name));
            });
            if (byType.size) warnings.push(`Rederij ${who.name}, herkend aan ${who.via}.`);
        }

        if (facts.how === 'recent') warnings.unshift(`Dit formulier zegt niet bij welke zending het hoort. De gegevens komen van de laatst geopende zending ${facts.shipmentNo} — controleer dat dit dezelfde is.`);
        if (!(rates.rules || []).length) warnings.push('Er staan nog geen inkooptarieven in Instellingen > Verwachte kosten.');
        return { items, warnings };
    }

    /* Why a line was skipped or did not go through, recorded as a code beside
       the Dutch sentence. The sentence is what the panel and the Dutch report
       show; the code is what the English report builds its own sentence from,
       because bookkeeping abroad cannot do much with "geen zoekresultaat". */
    function noteReason(item, reason) {
        if (reason && typeof reason === 'object') {
            item.reason = reason.text;
            item.reasonCode = reason.code || '';
            item.reasonArgs = reason.args || {};
        } else {
            item.reason = reason || '';
        }
    }

    function skipWorklistItem(w, item, reason, who) {
        item.status = 'duplicate';
        noteReason(item, reason);
        w.index++; w.attempts = 0; w.awaitSearch = true;
        saveWorklist(w);
        setSubStatus(`${who} · al geboekt, overgeslagen`);
        setTimeout(() => { if (w.searchUrl) location.href = w.searchUrl; else runWorklist(); }, 800);
    }

    /* =========================================================================
       A WORKLIST NEVER STALLS ON ONE SHIPMENT
       -------------------------------------------------------------------------
       A page the extension does not recognise - a cost form whose fields it
       cannot find, an error page, a shipment without a Costs Create - used to
       stop the whole worklist there, with the rest of the invoice waiting
       behind it. Now, when nothing moves for a while, that shipment is put in
       the report as not booked, with the page it stuck on, and the run goes
       back to the search page and on with the next one.
       "Nothing moves": same shipment, same page, same line of the booking run.
       A booking run on a form it knows gets far longer (its own checks stop
       it sooner); an unknown page half a minute.
       ========================================================================= */
    const WATCH_KEY = 'fiton_worklist_watch';
    /* A page the extension does not know at all - an export shipment (620)
       before that module is in, an error page - will not become known by
       waiting: a few seconds, for a redirect or a late region, and on. A page
       it knows but that does not move gets longer. */
    const STALL_MS = { unknown: 6000, unknownRun: 10000, page: 30000, run: 150000 };

    /* On a page the panel does not appear on, say what is about to happen,
       so a run that seems to stand still is not taken for a hang. */
    function stallNote(text) {
        let note = document.getElementById('fip-stall-note');
        if (!text) { if (note) note.remove(); return; }
        if (!note) {
            note = document.createElement('div');
            note.id = 'fip-stall-note';
            note.setAttribute('role', 'status');
            note.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:360px;'
                + 'padding:12px 14px;border-radius:10px;background:#1f2937;color:#fff;font:13px/1.45 system-ui,sans-serif;'
                + 'box-shadow:0 6px 24px rgba(0,0,0,.25)';
            (document.body || document.documentElement).appendChild(note);
        }
        note.textContent = text;
    }

    function worklistWatchdog() {
        const w = loadWorklist();
        if (!w || !w.running) { localStorage.removeItem(WATCH_KEY); return; }
        if (pageIsLeaving()) return;
        if (onSearchPage()) { localStorage.removeItem(WATCH_KEY); return; }   // the search keeps its own clock

        let q = null;
        try { q = JSON.parse(localStorage.getItem('fiton_automation_queue') || 'null'); } catch (e) {}
        if (q && !q.fromWorklist) return;                  // a booking started by hand is not ours to stop
        const kind = pageKind();
        const key = [w.index, w.awaitSearch ? 'back' : '', location.href, kind || '?',
            q ? `${q.currentIndex}:${q.waitingForCreateNext ? 1 : 0}` : '-'].join('|');
        let watch = null;
        try { watch = JSON.parse(localStorage.getItem(WATCH_KEY) || 'null'); } catch (e) {}
        if (!watch || watch.key !== key) {
            watch = { key, since: Date.now() };
            localStorage.setItem(WATCH_KEY, JSON.stringify(watch));
        }
        const limit = !kind ? (q ? STALL_MS.unknownRun : STALL_MS.unknown)
                    : q && kind === 'entry' ? STALL_MS.run : STALL_MS.page;
        const left = limit - (Date.now() - watch.since);
        if (!kind && !w.awaitSearch) {
            stallNote(`FitOn-extensie: pagina ${apexPageId() || '?'} wordt niet herkend. `
                + `Deze zending wordt overgeslagen; over ${Math.max(0, Math.ceil(left / 1000))} s verder met de volgende.`);
        }
        if (left > 0) return;
        if (q && isProcessing) return;      // a line is in hand; its own checks end it
        localStorage.removeItem(WATCH_KEY);

        // On the way back already: only the trip back failed, not this shipment.
        if (w.awaitSearch) {
            if (w.searchUrl) { log('Still not on the search page - going there again'); location.href = w.searchUrl; }
            return;
        }

        const page = apexPageId() || '?';
        const secs = Math.round(limit / 1000);
        const item = w.items[w.index];
        // The page usually still says which shipment it is (P620_BOOKING_NO_DISPLAY).
        const shipmentNo = shipmentNoOnPage() || '';
        if (!q && item && shipmentNo && !item.shipmentNo) item.shipmentNo = shipmentNo;   // in a run, w.index is the next one
        const which = shipmentNo ? `zending ${shipmentNo}` : 'deze zending';
        const reason = {
            text: kind
                ? `Niet geboekt: op pagina ${page} kwam het boeken ${secs} seconden niet verder — de rest van de factuur is doorgegaan`
                : `Niet geboekt: ${which} opent op pagina ${page}, die de extensie nog niet kent (bijvoorbeeld een exportzending) — boek deze zelf; de rest van de factuur is doorgegaan`,
            code: 'pageStuck', args: { page, known: !!kind, seconds: secs, shipment: shipmentNo }
        };
        stallNote(`FitOn-extensie: ${which} overgeslagen (pagina ${page} ${kind ? 'kwam niet verder' : 'niet herkend'}). Terug naar de zoekpagina…`);
        log(`Worklist stuck on page ${page} - giving up on this shipment and moving on`);

        if (q) {
            // The booking run of this shipment ends here; worklistLineFinished
            // marks it and goes back to the search page.
            q.failNote = reason;
            isProcessing = false;
            finishRun(q, 'error', reason.text);
            return;
        }
        if (item) {
            item.status = 'failed';
            noteReason(item, reason);
            w.index++;
        }
        w.attempts = 0; w.awaitSearch = true;
        saveWorklist(w);
        panelMessage(reason.text, 'error');
        setTimeout(() => { if (w.searchUrl) location.href = w.searchUrl; else runWorklist(); }, 800);
    }

    async function runWorklist() {
        const w = loadWorklist();
        if (!w || !w.running) return;
        if (localStorage.getItem('fiton_automation_queue')) return;   // a booking run is busy
        if (pageIsLeaving()) return;                                    // the next page takes over

        // Waiting to return to the search page before touching the next container.
        if (w.awaitSearch) {
            if (!onSearchPage()) { setSubStatus('terug naar zoekpagina…'); return; }
            w.awaitSearch = false;
            saveWorklist(w);
        }

        const item = w.items[w.index];
        if (!item) {
            const booked = w.items.filter(i => i.status === 'done').length;
            const clean = booked === w.items.length;
            clearWorklist();
            setStatus(`Klaar — ${booked}/${w.items.length} zendingen geboekt`, clean ? 'done' : 'error', 100);
            setSubStatus('');
            const invoices = worklistInvoices(w);
            panelMessage(invoices.length > 1
                ? `${invoices.length} facturen: ${booked} van de ${w.items.length} zendingen geboekt.`
                : `Factuur ${invoices[0] ? invoices[0].invoiceNo : (w.invoiceNo || '')}: ${booked} van de ${w.items.length} zendingen geboekt.`,
                clean ? 'ok' : 'error');
            try { localStorage.setItem(REPORT_KEY, JSON.stringify({ at: Date.now(), worklist: w })); } catch (e) {}
            reportWorklist(w, booked, clean);
            showWorklistReport(w);
            refreshReportButton();
            return;
        }

        const pct = (w.index / w.items.length) * 100;
        setStatus(`Container ${w.index + 1} van ${w.items.length}`, 'running', pct);
        setSubStatus(`${transportName(item) || '?'} · ${money(item.total)}`);

        /* STEP 1 - Search: look the shipment up. Forwarding > Search is used on
           the container number or the B/L, so those come first; the rest is what
           is left to try when an invoice names neither - a trucker invoice often
           carries only the dossier number. */
        /* A container FitOn answers "no data found" to is tried once more on
           our own shipment id when the invoice names one (ONE prints it under
           CUSTOMER'S REFERENCE), before the line is given up. */
        const containerFailed = !!item.containerNotFound;
        const searchBy = item.container && !containerFailed ? 'container'
                       : isShipmentId(item.ref) ? 'shipment'
                       : item.unit && item.unit.kind === 'bl' ? 'unit'
                       : item.ref ? 'ref'
                       : item.unit ? 'unit' : null;       // waybill, trailer, wagon...
        const searchValue = searchBy === 'container' ? item.container
                          : searchBy === 'unit' ? item.unit.value : item.ref;
        const who = transportName(item) || '?';
        if (!searchBy) {
            item.status = 'notfound';
            noteReason(item, { text: 'Geen container, eenheid of referentie op deze regel', code: 'noSearchKey' });
            w.index++; saveWorklist(w);
            setTimeout(runWorklist, 300);
            return;
        }

        if (onSearchPage()) {
            const hit = findShipmentLink(searchValue, isShipmentId(item.ref) ? item.ref : '');
            if (hit && hit.link) {
                log(`Opening shipment for ${who}`);
                setSubStatus(`${who} · zending openen…`);
                if (hit.seq) { item.bookingSeq = hit.seq; saveWorklist(w); }
                if (pressedJustNow('openShipment')) return;
                noteSent('openShipment');
                hit.link.click();
                return;
            }

            const fields = {
                container: document.getElementById(SEARCH_MAP.containerField),
                ref: document.getElementById(SEARCH_MAP.bookingField),
                shipment: shipmentIdField(),
                unit: item.unit ? unitSearchField(item.unit.kind) : null
            };
            const field = fields[searchBy];
            if (!field) {
                if (searchBy !== 'shipment' && searchBy !== 'unit') return;
                item.status = 'notfound';
                noteReason(item, searchBy === 'unit'
                    ? { text: `Geen zoekveld voor ${UNIT_KINDS[item.unit.kind].label} op de zoekpagina — zoek ${item.unit.value} handmatig`,
                        code: 'noUnitField', args: { kind: item.unit.kind, value: item.unit.value } }
                    : { text: 'Zoekveld "Shipment id" niet gevonden op de zoekpagina', code: 'noShipmentField' });
                w.index++; saveWorklist(w);
                setTimeout(runWorklist, 300);
                return;
            }

            const typed = (field.value || '').toUpperCase();
            const wanted = String(searchValue).toUpperCase();

            if (typed !== wanted) {
                setSubStatus(`${wanted} opzoeken…`);
                // only one criterion at a time, or the search narrows to nothing
                Object.entries(fields).forEach(([kind, other]) => {
                    if (kind !== searchBy && other && other !== field && other.value) setNativeValue(other, '');
                });
                setNativeValue(field, searchValue);
                w.attempts = 0;
                w.searchedAt = Date.now();
                saveWorklist(w);
                const btn = document.getElementById(SEARCH_MAP.searchBtn) || findButtonByText(/^search$/i);
                if (btn) btn.click();
                return;
            }

            // The container is in the box. Wait for the grid rather than counting
            // ticks - it loads after the page and takes a moment.
            const elapsed = Date.now() - (w.searchedAt || 0);
            const pageText = (document.body && document.body.innerText) || '';
            const noData = /no data found|geen gegevens gevonden/i.test(pageText);
            const seconds = Math.max(0, Math.round((SEARCH_WAIT_MS - elapsed) / 1000));

            if (!noData && elapsed < SEARCH_WAIT_MS) {
                setSubStatus(`${wanted} · wachten op resultaat (${seconds}s)`);
                // One extra press halfway, in case the first click was swallowed
                // while the page was still settling.
                if (elapsed > SEARCH_RETRY_MS && !(w.attempts > 0)) {
                    w.attempts = 1;
                    w.searchedAt = Date.now() - SEARCH_RETRY_MS;
                    saveWorklist(w);
                    const btn = document.getElementById(SEARCH_MAP.searchBtn) || findButtonByText(/^search$/i);
                    if (btn) { log(`Re-running search for ${who}`); btn.click(); }
                }
                return;
            }
            if (noData && elapsed < NODATA_WAIT_MS) {
                setSubStatus(`${who} · resultaat controleren…`);
                return;
            }

            if (searchBy === 'container' && isShipmentId(item.ref)) {
                log(`No shipment found for container ${searchValue} - trying shipment id ${item.ref}`);
                setSubStatus(`${who} · container onbekend, zending ${item.ref} proberen…`);
                item.containerNotFound = true;
                w.attempts = 0; w.searchedAt = 0;
                saveWorklist(w);
                setNativeValue(field, '');
                setTimeout(runWorklist, 500);
                return;
            }
            log(`No shipment found for ${who} after ${Math.round(elapsed / 1000)}s - skipping`);
            item.status = 'notfound';
            noteReason(item, noData
                ? { text: `FitOn meldt "no data found" voor ${searchBy === 'container' ? 'dit containernummer'
                        : searchBy === 'shipment' ? 'dit shipment id'
                        : searchBy === 'unit' ? `${UNIT_KINDS[item.unit.kind].label} ${item.unit.value}` : 'deze referentie'}`,
                    code: 'noDataFound', args: { by: searchBy, value: searchValue,
                        kind: item.unit ? item.unit.kind : '' } }
                : { text: `Geen zoekresultaat binnen ${Math.round(SEARCH_WAIT_MS / 1000)} seconden`,
                    code: 'noResult', args: { seconds: Math.round(SEARCH_WAIT_MS / 1000) } });
            w.index++; w.attempts = 0; w.searchedAt = 0;
            saveWorklist(w);
            setNativeValue(field, '');
            setTimeout(runWorklist, 500);
            return;
        }

        /* STEP 2 - Shipment: press Create in the Costs region. A road shipment
           has no Costs region on its own page, so open Financials first. */
        if (onShipmentPage()) {
            if (!item.shipmentNo) {
                const no = shipmentNoOnPage();
                if (no) { item.shipmentNo = no; saveWorklist(w); log(`${who} is shipment ${no}`); }
            }

            /* The container leads; the document's dossier number is checked
               against it. Container and dossier that do not belong together
               are booked all the same (on the container's shipment) and said
               in the report, for a person to look at. */
            if (!item.refChecked && document.readyState === 'complete' && item.shipmentNo) {
                item.refChecked = true;
                const sq = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                const pageText = sq(document.body && document.body.innerText);
                if (isShipmentId(item.ref) && item.ref !== item.shipmentNo) {
                    item.warning = `Let op: ${item.container ? 'container ' + item.container + ' staat op' : 'geboekt op'} dossier ${item.shipmentNo}, `
                        + `het document noemt dossier ${item.ref}.`;
                    item.warningEn = `Note: ${item.container ? 'container ' + item.container + ' is on' : 'booked on'} shipment ${item.shipmentNo}, `
                        + `the document names shipment ${item.ref}.`;
                } else if (item.container && !pageText.includes(sq(item.container))) {
                    item.warning = `Let op: dossier ${item.shipmentNo} noemt container ${item.container} niet.`;
                    item.warningEn = `Note: shipment ${item.shipmentNo} does not show container ${item.container}.`;
                }
                if (item.warning) log(`${who}: ${item.warning}`);
                saveWorklist(w);
            }

            /* Documents for the E-documents (a waiting-hours sheet, its CMR):
               open E-documents, where the frame of that dialog uploads what is
               not there yet (runDocUpload), then carry on here. */
            if (item.attachDocs && item.attachDocs.length && !item.docsDone) {
                if (document.readyState !== 'complete') return;
                const key = `${w.batchId || w.startedAt}:${w.index}`;
                const job = loadDocJob();
                if (!job || job.itemKey !== key) {
                    const btn = document.querySelector('[data-otel-label^="E_DOCUMENTS"]');
                    if (!btn) {
                        item.docsDone = true;
                        item.docsSummary = 'E-documents niet gevonden op de zending — documenten niet toegevoegd';
                        saveWorklist(w);
                        log(`${who}: no E-documents button`);
                    } else {
                        /* The CMR is named after the shipment it lands on - the
                           one of the container - not the dossier the sheet
                           names, which can be another (Hurkens wrote 1002002835
                           for a container of 1002002832). */
                        const docs = item.attachDocs.map(d => d.kind !== 'cmr' || !item.shipmentNo ? d
                            : Object.assign({}, d, { name: d.name.replace(/^CMR-[^\[]*\[/, `CMR-${item.shipmentNo}[`) }));
                        saveDocJob({ itemKey: key, docs, idx: 0, results: [], done: false,
                                     at: Date.now(), returnUrl: location.href, who });
                        setSubStatus(`${who} · documenten in E-documents zetten…`);
                        btn.click();
                        return;
                    }
                } else if (!job.done) {
                    if (Date.now() - (job.at || 0) < 60000) { setSubStatus(`${who} · documenten in E-documents zetten…`); return; }
                    job.results.push({ name: '', why: 'geen voortgang in E-documents' });
                    job.done = true;
                }
                if (job && job.itemKey === key && job.done) {
                    item.docsDone = true;
                    item.docsSummary = docJobSummary(job);
                    noteReason(item, { text: item.docsSummary, code: '' });
                    clearDocJob(job);
                    saveWorklist(w);
                    log(`${who}: ${item.docsSummary}`);
                    // a dialog that is still open goes shut
                    document.querySelectorAll('.ui-dialog .ui-dialog-titlebar-close').forEach(b => { if (b.offsetParent !== null) b.click(); });
                }
            }

            /* Waiting hours announced before the invoice: booked once. The
               same sheet read in twice finds its own line (VERWACHTE KOSTEN,
               WACHTKOSTEN, its reference) and stops there. */
            if (item.expectedOnly && !w.ignoreExisting && findRegionCreateButton('cost')) {
                const tag = item.extraRef || '';
                const there = costRegionRows().some(t => isExpectedCost(t) && /wacht/i.test(t) && (!tag || t.includes(tag)));
                if (there) {
                    skipWorklistItem(w, item, { text: `Wachturen${tag ? ' ' + tag : ''} staan al als VERWACHTE KOSTEN op de zending`
                        + (item.docsSummary ? ` · ${item.docsSummary}` : ''), code: '' }, who);
                    return;
                }
            }

            /* The creditor has invoiced: its VERWACHTE KOSTEN go off the
               shipment before the real lines go on, or the cost counts twice.
               Tick them in the Costs list, press Delete, confirm; the page
               reloads and this step runs again with them gone. Two tries,
               then it books anyway and the report says to remove them. */
            if (!item.expectedOnly && findRegionCreateButton('cost')) {
                if (document.readyState !== 'complete') return;
                const creditor = itemInvoice(w, item).creditorName;
                const rows = expectedRowsOfCreditor(creditor);
                if (rows.length) {
                    const since = Date.now() - (item.expectedDeleteAt || 0);
                    if (item.expectedDeleteAt && since < 15000) return;     // the delete is on its way
                    if ((item.expectedDeleteTries || 0) < 2) {
                        item.expectedDeleteTries = (item.expectedDeleteTries || 0) + 1;
                        item.expectedDeleteAt = Date.now();
                        item.expectedDeleted = rows.length;
                        saveWorklist(w);
                        setSubStatus(`${who} · ${rows.length} regel(s) VERWACHTE KOSTEN van ${creditor} verwijderen…`);
                        log(`${who}: deleting ${rows.length} expected-cost line(s) of ${creditor}`);
                        deleteCostRows(rows);
                        return;
                    }
                    log(`${who}: expected-cost lines of ${creditor} could not be deleted - booking anyway`);
                } else if (item.expectedDeleteAt && !item.expectedDeleteNoted) {
                    item.expectedDeleteNoted = true;
                    noteReason(item, { text: `${item.expectedDeleted} regel(s) VERWACHTE KOSTEN van ${creditor} van de zending verwijderd`,
                        code: 'expectedDeleted', args: { n: item.expectedDeleted, creditor } });
                    saveWorklist(w);
                }
            }

            // Before anything is created: are these costs on the shipment already?
            if (!w.ignoreExisting && findRegionCreateButton('cost')) {
                if (document.readyState !== 'complete') return;          // let the Costs rows render
                const regionRows = costRegionRows();
                const expectedLeft = regionRows.filter(isExpectedCost).length;
                if (expectedLeft && item.expectedOnShipment !== expectedLeft) { item.expectedOnShipment = expectedLeft; saveWorklist(w); }
                const read = readShipmentCosts(document);
                if (read && read.partial) log(`${who}: the Costs list shows only part of its rows - the duplicate check sees those`);
                const existing = matchExistingCosts(read ? read.lines : [], item, w);
                if (existing && existing.partial) {
                    const { missing, present, total } = existing.partial;
                    log(`${who}: ${present} of ${total} lines already on the shipment - booking the other ${missing.length}`);
                    item.allLines = item.allLines || item.lines.slice();
                    item.lines = missing;
                    item.total = round2(missing.reduce((a, l) => a + (Number(l.amount) || 0), 0));
                    noteReason(item, { text: `${present} van de ${total} regels stond al op de zending; alleen de ontbrekende ${missing.length} geboekt`,
                        code: 'linesAlreadyThere', args: { present, total, missing: missing.length } });
                } else if (existing) {
                    /* The same container, the same invoice, booked a moment ago
                       in this very run: the invoice lists the box twice. Say
                       that, rather than "already on this shipment", which reads
                       as if the run had done nothing. */
                    const invoiceNo = itemInvoice(w, item).invoiceNo;
                    const twin = w.items.find(o => o !== item && o.status === 'done' && invoiceNo
                        && itemInvoice(w, o).invoiceNo === invoiceNo && unitKey(o) && unitKey(o) === unitKey(item));
                    const sameDoc = twin && invoiceKey(w, twin) === invoiceKey(w, item);
                    const reason = twin
                        ? { text: sameDoc
                                ? `${transportName(item) || 'Deze container'} staat twee keer op factuur ${invoiceNo}; de kosten zijn bij de eerste vermelding geboekt`
                                : `Factuur ${invoiceNo} is twee keer ingelezen; de kosten van ${transportName(item) || 'deze container'} zijn bij de eerste geboekt`,
                            code: 'bookedThisRun', args: { unit: transportName(item), invoice: invoiceNo, sameDoc: !!sameDoc } }
                        : existing;
                    log(`${who}: ${reason.text} - skipping`);
                    skipWorklistItem(w, item, reason, who);
                    return;
                }
                item.existingChecked = true;
                saveWorklist(w);
            }
            const createCost = findRegionCreateButton('cost');
            if (createCost) {
                setSubStatus(`${who} · kostenregel openen…`);
                if (pressedJustNow('createCost')) return;      // a road Create posts the page
                noteSent('createCost');
                createCost.click();
                return;
            }
            const financials = findFinancialsButton();
            if (financials) {
                if (!item.modality) { item.modality = 'road'; saveWorklist(w); }   // a road shipment page
                log(`Opening Financials for ${who}`);
                setSubStatus(`${who} · financials openen…`);
                if (pressedJustNow('financials')) return;
                noteSent('financials');
                financials.click();
                return;
            }
            panelMessage('De knop "Create" in het blok Kosten is niet gevonden. Open de kostenregel handmatig; daarna gaat het vanzelf verder. Gebeurt er niets, dan gaat de extensie na een halve minuut door met de volgende zending.', 'info');
            return;
        }

        /* STEP 3 - Cost form: book this container's lines. */
        if (MODE === 'cost' && el('ledger')) {
            // Never book the same specification onto the same shipment twice.
            const ctx = itemInvoice(w, item);
            // The shipment page already said what is there; the invoice number on
            // this page is then the line that was booked before, not a reason to stop.
            const dup = item.existingChecked ? { dup: false, blind: false } : alreadyBooked(item, w);
            if (dup.dup && !w.ignoreExisting) {
                log(`${who} already carries invoice ${ctx.invoiceNo} - skipping`);
                skipWorklistItem(w, item, { text: `Factuur ${ctx.invoiceNo} staat al op deze zending`,
                    code: 'invoiceOnShipment', args: { invoice: ctx.invoiceNo } }, who);
                return;
            }
            if (dup.blind && !item.expectedOnly) noteReason(item, { text: 'Dubbelcontrole niet mogelijk (omschrijving zonder factuurnummer)', code: 'blindCheck' });

            const items = buildSpecItems(item, {
                invoiceNo: ctx.invoiceNo, creditorSeq: ctx.creditorSeq, creditorName: ctx.creditorName,
                descMode: w.descMode, combine: w.combine
            });
            setSubStatus(`${who} · ${items.length} regels boeken…`);
            item.status = 'booking';
            item.bookedLines = items.length;
            if (!item.modality && mapKey('cost') === 'costRoad') item.modality = 'road';
            const worklistIndex = w.index;
            w.index++; w.attempts = 0;
            saveWorklist(w);
            localStorage.setItem('fiton_automation_queue', JSON.stringify({
                running: true, client: '', mode: 'cost', shipmentKey: shipmentKey(),
                fromWorklist: true, worklistIndex, container: item.container,
                // announced waiting hours: no invoice number on the line, its reference is
                invoiceNo: item.expectedOnly ? (item.extraRef || '') : ctx.invoiceNo, descMode: w.descMode,
                currentIndex: 0, waitingForCreateNext: false, createNextRetries: 0,
                createRetries: 0, saveRetries: 0, rowsBefore: null, rowsAtStart: null,
                items
            }));
            processQueue();
        }
    }

    /* When a worklist booking finishes, mark that container done and move on. */
    function worklistLineFinished(state, ok) {
        const w = loadWorklist();
        if (!w || !state.fromWorklist) return false;
        // By position: a road shipment has no container, so matching on it would
        // mark the first ref-only line every time.
        const done = Number.isInteger(state.worklistIndex) ? w.items[state.worklistIndex]
                   : w.items.find(i => i.container === state.container);
        if (done) {
            done.status = ok ? 'done' : 'failed';
            if (!ok) noteReason(done, state.failNote
                || { text: state.failReason || 'Boeken afgebroken — controleer de zending', code: state.failReason ? '' : 'aborted' });
            /* The run's own word is not the last word: the list under the form
               was read back after the last line, line for line (see
               verifyBookedLines). Missing lines make the shipment incomplete,
               whatever the counter said. */
            const v = state.verified;
            if (v && v.total) {
                if (v.missing.length) {
                    done.status = 'incomplete';
                    noteReason(done, { text: `Na het boeken staan ${v.found} van de ${v.total} regels op de zending. Ontbreekt: `
                        + v.missing.map(m => `${m.desc} (${money(m.amount)})`).join(', '),
                        code: 'linesMissing', args: { found: v.found, total: v.total, missing: v.missing } });
                } else if (!ok) {
                    done.status = 'done';           // the counter doubted it; the list does not
                }
            }
        }
        // Block any further booking until we are back on the search page, or the
        // next container's lines would land on the shipment still open here.
        w.awaitSearch = true;
        saveWorklist(w);
        // Back to the search page for the next container.
        setTimeout(() => {
            if (w.index < w.items.length && w.searchUrl) {
                setSubStatus('terug naar zoekpagina…');
                location.href = w.searchUrl;
            } else if (w.searchUrl) {
                location.href = w.searchUrl;   // final summary is shown there
            } else {
                runWorklist();
            }
        }, 1000);
        return true;
    }

    /* =========================================================================
       IN-PAGE DIALOGS
       -------------------------------------------------------------------------
       The browser's own confirm()/alert() freeze the page, look nothing like the
       rest of the tool, and cannot be styled or dismissed with Escape in a
       predictable way. Everything the extension asks now goes through these.
       Own class name so the "is a modal already open?" guards do not trip on it.
       ========================================================================= */
    function fipAsk(opts) {
        return new Promise(resolve => {
            const o = Object.assign({
                title: '', message: '', okLabel: 'Ja', cancelLabel: 'Nee',
                tone: 'default', showCancel: true
            }, opts || {});

            const overlay = document.createElement('div');
            overlay.className = 'fip-ask fip-root';
            overlay.innerHTML = `
                <div class="fip-ask-box" role="alertdialog" aria-modal="true">
                    ${o.title ? `<div class="fip-ask-title">${esc(o.title)}</div>` : ''}
                    <div class="fip-ask-msg">${String(o.message).split('\n').map(line => esc(line)).join('<br>')}</div>
                    <div class="fip-ask-actions">
                        ${o.showCancel ? `<button type="button" class="fip-btn fip-btn-ghost" data-answer="no">${esc(o.cancelLabel)}</button>` : ''}
                        <button type="button" class="fip-btn ${o.tone === 'danger' ? 'fip-btn-danger-solid' : 'fip-btn-primary'}" data-answer="yes">${esc(o.okLabel)}</button>
                    </div>
                </div>`;
            document.body.appendChild(overlay);

            const done = answer => {
                document.removeEventListener('keydown', onKey, true);
                if (overlay.parentNode) document.body.removeChild(overlay);
                resolve(answer);
            };
            function onKey(e) {
                if (e.key === 'Escape') { e.stopPropagation(); done(false); }
                if (e.key === 'Enter') { e.stopPropagation(); done(true); }
            }
            document.addEventListener('keydown', onKey, true);
            overlay.addEventListener('click', e => {
                const btn = e.target.closest('[data-answer]');
                if (btn) done(btn.getAttribute('data-answer') === 'yes');
                else if (e.target === overlay) done(false);
            });

            const okBtn = overlay.querySelector('[data-answer="yes"]');
            if (okBtn) okBtn.focus();
        });
    }

    function fipTell(message, title) {
        return fipAsk({ title: title || '', message, okLabel: 'Oké', showCancel: false });
    }

    /* =========================================================================
       CREDITORS
       -------------------------------------------------------------------------
       The ones that actually send invoices we book. The full list lives in FitOn
       and can be pasted in via Instellingen > Crediteuren importeren, which
       overrides and extends this set - so a new creditor never needs a new
       version of the extension.
       ========================================================================= */
    /* The shipping lines on their own: a cost line from one of these is a
       carrier charge, passed on to the client net net (see CARRIER COSTS INTO
       REVENUE). */
    const CARRIER_CREDITORS = [
        { seq: '66205', code: 'HAPAROT', name: 'Hapag-Lloyd Rotterdam' },
        { seq: '66208', code: 'MEDIROT', name: 'Mediterranean Shipping Company (Nederland) BV' },
        { seq: '66204', code: 'MAERCOP', name: 'Maersk A/S' },
        { seq: '66203', code: 'CMACRHO', name: 'CMA CGM Holland BV' },
        { seq: '66471', code: 'OOCLROT', name: 'OOCL Netherlands' },
        { seq: '71415', code: 'OOCLANT', name: 'OOCL Benelux NV' },
        { seq: '66548', code: 'YANGROT', name: 'Yang Ming (Netherlands) BV' },
        { seq: '66547', code: 'EVERROT', name: 'Evergreen Line Netherlands Branch' },
        { seq: '66378', code: 'ONEOROT', name: 'ONE Ocean Network Express Netherlands BV' },
        { seq: '66210', code: 'COSCROT', name: 'Cosco Shipping Lines (Netherlands)' },
        { seq: '66549', code: 'ZIMIROT', name: 'ZIM Integrated Shipping Services' },
        // the invoice says "HMM (Netherlands) Shipping BV"; its IBAN settles it
        { seq: '68454', code: 'HMMSROT', name: 'HMM Shipping BV', iban: 'NL51ABNA0586291601' },
        { seq: '70345', code: 'KLINANT', name: 'K Line Belgium NV' },
        { seq: '69696', code: 'GRIMROT', name: 'Grimaldi Netherlands BV' },
        { seq: '69693', code: 'ATLAGOT', name: 'Atlantic Container Line AB' },
        { seq: '69675', code: 'WECLROT', name: 'W.E.C. Lines BV' },
        { seq: '69703', code: 'SEATRHO', name: 'Seatrade Rotterdam B.V.' },
        { seq: '70605', code: 'BGFRPOO', name: 'B.G. Freight Line B.V.' },
        { seq: '81990', code: 'SAMSWAA', name: 'Samskip Multimodal B.V.' },
        { seq: '69697', code: 'MACSROT', name: 'MACS Benelux BV' },
        { seq: '71650', code: 'NIRIBAR', name: 'Nirint Shipping B.V.' },
        { seq: '70302', code: 'GEESRHO', name: 'Geest Line Benelux' }
    ];

    const BUILTIN_CREDITORS = [
        ...CARRIER_CREDITORS,

        // coldstores, terminals and handling
        { seq: '71587', code: 'LINEMAA', name: 'Lineage Rotterdam Maasvlakte B.V.' },
        { seq: '69737', code: 'AMERROT', name: 'Americold Maasvlakte B.V.' },
        { seq: '70396', code: 'THERMROT', name: 'Thermotraffic Holland B.V.' },
        { seq: '74230', code: 'RHENMAA', name: 'Rhenus Logistics B.V.' },
        { seq: '69637', code: 'RHENROT', name: 'Rhenus Air & Ocean B.V.' },
        { seq: '69670', code: 'TMATAMS', name: 'TMA Terminals BV' },
        { seq: '70291', code: 'STEIROT', name: 'Steinweg Handelsveem BV' },
        { seq: '70285', code: 'KATOANT', name: 'Katoen Natie Terminals NV' },
        { seq: '83642', code: 'AETNVER', name: 'Antwerp Euroterminal N.V.' },
        { seq: '70368', code: 'MARKBER', name: 'H Essers Container Terminal B.V.' },
        { seq: '83462', code: 'VRIESHE', name: 'Vrieskade bv' },
        { seq: '83637', code: 'NEDCKER', name: 'Nedcool Kerkdriel' },
        { seq: '64142', code: 'MTCWROT', name: 'MTC Warehousing B.V' },

        // authorities and inspection
        { seq: '70374', code: 'NEDEUTR', name: 'Nederlandse Voedsel- en Warenautoriteit' },
        { seq: '70310', code: 'KWALZOE', name: 'Kwaliteits-Controle-Bureau (KCB)' },
        { seq: '66202', code: 'BELAAPE', name: 'Belastingdienst - Douane' },
        { seq: '72138', code: 'GASMROT', name: 'Gasmeetstation Nederland B.V.' },
        { seq: '71147', code: 'FUMIENS', name: 'Fumico Bio & QPS Services BV' },
        { seq: '83643', code: 'VIVOZOE', name: 'Vereniging van Importeurs van Visproducten' },

        // trucking
        { seq: '76076', code: 'LEMMMAA', name: 'Lemm Int. Transport BV' },
        { seq: '70517', code: 'MONSBAR', name: 'Monsma Bevrachtingen B.V.', email: 'vragen@monsma.nl' },
        { seq: '71188', code: 'BASARHO', name: 'Basamro Transport B.V.' },
        { seq: '69583', code: 'BRAAALB', name: 'Braanker Transport BV' },
        { seq: '71165', code: 'KOTRYER', name: 'Kotra Urk B.V.' },
        { seq: '66184', code: 'FARMZEV', name: 'Farm Trans Fresh & Frozen B.V.' },
        { seq: '66768', code: 'DFDSNIJ', name: 'DFDS Logistics Nijmegen BV' }
    ];

    let CREDITORS = BUILTIN_CREDITORS.slice();

    function loadCreditors() {
        return new Promise(resolve => {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return resolve();
            chrome.storage.local.get(['creditors'], d => {
                if (d && Array.isArray(d.creditors) && d.creditors.length) {
                    // imported list wins, built-ins fill any gap
                    const bySeq = {};
                    BUILTIN_CREDITORS.forEach(c => { bySeq[c.seq] = c; });
                    d.creditors.forEach(c => { if (c && c.seq) bySeq[c.seq] = c; });
                    CREDITORS = Object.values(bySeq);
                    log(`Creditors loaded: ${CREDITORS.length}`);
                }
                resolve();
            });
        });
    }

    const normalise = t => String(t || '').toLowerCase()
        .replace(/[.,''`]/g, '').replace(/\b(b\.?v|n\.?v|gmbh|ltd|limited|inc|s\.?a|a\/s|as|sa|srl|pte|plc)\b/g, '')
        .replace(/\s+/g, ' ').trim();

    /* Every invoice we receive carries our own name and VAT number as the
       addressee, and the FitOn list contains our own companies. Matched against
       that, every invoice was "from" Cory Brothers. So our own entries never
       take part in recognising the sender; pick them by hand for the rare
       intercompany invoice. */
    const OWN_IDS = ['NL005173097B01'];
    const isOwnCompany = c => /^cory brothers\b/i.test(String(c.name || '').trim())
        || ['vat', 'iban'].some(k => OWN_IDS.includes(String(c[k] || '').replace(/[\s.]/g, '').toUpperCase()));

    /* The FitOn export often has a city or the company name in the VAT column
       ("BARENDRECHT", "CMA CGM HOLLAND BV"). Those are on half the invoices in
       the country, so only a value shaped like a VAT number or an IBAN - a
       country code followed mostly by digits - counts as an identifier. */
    const looksLikeTaxOrBankId = v => /^[A-Z]{2}[0-9A-Z]{8,32}$/.test(v) && (v.match(/\d/g) || []).length >= 8;

    /* A shared mailbox provider says nothing about who sent the invoice. */
    const GENERIC_MAIL = /^(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|msn|ziggo|kpnmail|planet|home|mailtobasecone)\./i;
    const mailDomains = mail => String(mail || '').split(/[;,\s]+/)
        .map(m => (m.split('@')[1] || '').trim().toLowerCase())
        .filter(d => d.length > 4 && d.includes('.') && !GENERIC_MAIL.test(d));

    /* Who sent this invoice? Longest creditor name that appears in the text wins,
       so "Rhenus Logistics" beats a stray mention of "Rhenus". */
    function detectCreditor(text) {
        const raw = String(text || '');

        /* The creditor's own master data identifies the sender far better than
           any pattern I could write: a VAT number, an IBAN or an e-mail domain
           on the invoice matches exactly one creditor. Import the full list from
           FitOn (Instellingen) and this works for every supplier, including ones
           whose name only appears in a logo. */
        const flat = raw.replace(/[\s.]/g, '').toUpperCase();
        const candidates = CREDITORS.filter(c => !isOwnCompany(c));
        for (const c of candidates) {
            for (const key of ['vat', 'iban', 'bank']) {
                const v = (c[key] || '').replace(/[\s.]/g, '').toUpperCase();
                if (looksLikeTaxOrBankId(v) && flat.includes(v)) return c;
            }
            for (const domain of mailDomains(c.email)) {
                if (raw.toLowerCase().includes(domain)) return c;
            }
        }

        const hay = normalise(raw);

        /* Where a name stands counts as much as how long it is. The sender is in
           the letterhead or the footer, next to its KvK, VAT number and IBAN.
           Other companies turn up in the activity lines as the place goods were
           collected or delivered - "03-8-2026 Lossen BOTLEK - MTC Warehousing
           B.V." - and a longer name there must never beat the sender's own
           ("MTC Transport B.V."). */
        const lines = raw.split(/\r?\n/);
        const normLines = lines.map(normalise);
        const DATED = /^\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/;
        const bodyStart = (i => (i < 0 ? lines.length : i))(lines.findIndex(l =>
            (DATED.test(l) && /[A-Za-z]{3}/.test(l)) || /^\s*(omschrijving|description|beschreibung|d[ée]signation|specificatie)\b/i.test(l)));
        const SENDER_IDS = /\b(kvk|k\.v\.k|btw|vat|iban|bic|swift|tel|telefoon|phone|e-?mail|www|handelsregister|chamber of commerce|ust-?id)\b/i;
        const placeBonus = needle => {
            let bonus = 0;
            normLines.forEach((l, i) => {
                if (!l.includes(needle)) return;
                let b = 0;
                if (i < bodyStart) b += 40;
                if (lines.slice(Math.max(0, i - 1), i + 7).some(x => SENDER_IDS.test(x))) b += 60;
                if (DATED.test(lines[i])) b -= 40;
                bonus = Math.max(bonus, b);
            });
            return bonus;
        };

        let best = null, bestScore = 0;
        const hayCompact = hay.replace(/[^a-z0-9]/g, '');
        for (const c of candidates) {
            const needle = normalise(c.name);
            if (needle.length < 5) continue;

            let score = 0;
            if (hay.includes(needle)) {
                score = needle.length * 2 + placeBonus(needle);   // full name present
            } else {
                // Or every distinctive word of the name, in any order:
                // "LEMM Internationaal Transport BV" still matches "Lemm Int. Transport BV".
                const words = needle.split(' ').filter(w => w.length >= 4);
                const asWord = w => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(hay);
                /* A three-letter word adds to it when it is there: "HMM
                   (Netherlands) Shipping BV" is "HMM Shipping BV", and with
                   "Shipping" the only long word, one word was too little to
                   name anyone - HMM went unrecognised. A short word that is
                   missing costs nothing, so "Lemm Int. Transport BV" still
                   matches "Lemm Internationaal Transport BV". */
                const short = needle.split(' ').filter(w => w.length === 3 && asWord(w));
                // Whole words only. Substring matching turns "Tetracyclines" into
                // a hit for "W.E.C. Lines".
                if (words.length && words.length + short.length >= 2 && words.every(asWord)) score = words.concat(short).join('').length;
            }
            /* Or the name set with letter spacing, as Yang Ming prints its own:
               "Y AN G M I N G  (N ET H ERLAN DS)  BV". With every space and
               dot gone it is the name again; only a long one counts this way. */
            if (!score) {
                const compact = needle.replace(/[^a-z0-9]/g, '');
                if (compact.length >= 10 && hayCompact.includes(compact)) score = compact.length;
            }
            if (score > bestScore) { best = c; bestScore = score; }
        }
        if (best) return best;

        for (const c of candidates) {
            if (c.code && new RegExp(`\\b${c.code}\\b`, 'i').test(raw)) return c;
        }
        return null;
    }


    /* =========================================================================
       CREDITORS FROM FITON
       -------------------------------------------------------------------------
       The creditor field on a cost line (Operations > Import > FCL > Shipment >
       Cost) opens a popup with every creditor, 20 at a time behind "Show More".
       "Crediteuren verversen" opens that popup, presses Show More until nothing
       is left, reads each row by its column heading and stores the lot. It
       only ever clicks the popup button, Show More and the close button - never
       a row, so the cost line itself is not touched.
       ========================================================================= */
    const shown = e => !!(e && (e.offsetWidth || e.offsetHeight || e.getClientRects().length));
    // Through F(), so a road cost line (P3708) finds its own creditor field.
    const creditorFieldId = () => {
        const previous = MODE;
        MODE = 'cost';
        const id = F().creditor;
        MODE = previous;
        return id || 'P673_CREDITOR_RELATION_SEQ';
    };

    function creditorPopup() {
        const all = [...document.querySelectorAll('.ui-dialog, .a-PopupLOV-dialog')]
            .filter(d => shown(d) && d.querySelector('table, [role="option"], li[data-id]'));
        return all[all.length - 1] || null;
    }
    /* Each creditor row carries its seq as data-id (the same thing the manual
       console script read). Fall back to any body row if that ever changes. */
    const popupRows = dlg => {
        const withId = [...dlg.querySelectorAll('tr[data-id]')].filter(tr => tr.querySelector('td'));
        if (withId.length) return withId;
        const body = [...dlg.querySelectorAll('tbody tr')].filter(tr => tr.querySelector('td') && !tr.querySelector('th'));
        if (body.length) return body;
        // a popup with one column (the ledgers) is a list, not a table: one item per row
        return [...dlg.querySelectorAll('[role="option"], li[data-id], li[data-return]')]
            .filter((li, i, all) => !all.some(o => o !== li && o.contains(li)));
    };
    const popupShowMore = dlg => {
        const btn = dlg.querySelector('.a-GV-loadMoreButton, .a-GV-loadMore button');
        return btn && shown(btn) && !btn.disabled ? btn : null;
    };
    const isSelectorCell = c => /selHeader|rowSelector|a-GV-selector/.test(c.className || '');

    /* Column heading -> field. First match wins, so "Search name" is a code
       and "Relation seq" is the id before "name" gets a chance at either. */
    const CREDITOR_COLUMNS = [
        ['seq',     /^(seq|id|relation\s*seq|relatie\s*seq|relation\s*id|nr\.?|number|nummer)$/i],
        ['code',    /code|zoeknaam|search\s*name|short\s*name|afkorting/i],
        ['email',   /mail/i],
        ['iban',    /iban/i],
        ['bank',    /bank|account|rekening/i],
        ['vat',     /\bvat\b|btw|tax/i],
        ['country', /country|land/i],
        ['city',    /city|plaats|place|town|stad/i],
        ['name',    /name|naam|relation|relatie|creditor|crediteur|company|bedrijf|omschrijving/i]
    ];

    function mapCreditorColumns(headers) {
        const map = {}, used = new Set();
        headers.forEach((h, i) => {
            const hit = CREDITOR_COLUMNS.find(([key, re]) => !used.has(key) && re.test(h));
            if (hit) { map[hit[0]] = i; used.add(hit[0]); }
        });
        return map;
    }

    const cellText = c => (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim().replace(/^-$/, '');
    const dataCells = tr => (tr.tagName === 'TR' ? [...tr.children].filter(c => c.tagName === 'TD' && !isSelectorCell(c)) : [tr]);

    /* The APEX grid draws its heading twice - a visible header table and a
       hidden copy that sizes the columns - so the dialog holds 20 headings for
       10 columns. Take one heading row, the one as wide as a data row. */
    function popupHeaders(dlg, width) {
        const byRow = new Map();
        [...dlg.querySelectorAll('th')].filter(th => !isSelectorCell(th)).forEach(th => {
            const key = th.parentElement || 'all';
            if (!byRow.has(key)) byRow.set(key, []);
            byRow.get(key).push(cellText(th));
        });
        const groups = [...byRow.values()];
        const exact = groups.find(g => g.length === width);
        if (exact) return exact;
        const flat = groups.flat();
        return width && flat.length % width === 0 ? flat.slice(0, width) : flat;
    }

    function readCreditorPopup(dlg) {
        const rows = popupRows(dlg);
        const width = rows.length ? dataCells(rows[0]).length : 0;
        const headers = popupHeaders(dlg, width);
        const map = mapCreditorColumns(headers);
        const sample = rows.slice(0, 3).map(tr => ({
            attrs: ['data-return', 'data-value', 'data-id'].map(a => `${a}=${tr.getAttribute(a) || ''}`).join(' '),
            cells: dataCells(tr).map(cellText)
        }));

        const list = [];
        let misaligned = 0;
        rows.forEach(tr => {
            const cells = dataCells(tr).map(cellText);
            if (headers.length && cells.length !== headers.length) { misaligned++; return; }
            const get = key => (map[key] !== undefined ? cells[map[key]] || '' : '');
            /* The popup returns the creditor seq when a row is picked; the grid
               keeps it on the row. A visible seq column wins if there is one. */
            const seq = [get('seq'), tr.getAttribute('data-return'), tr.getAttribute('data-value'), tr.getAttribute('data-id')]
                .map(v => String(v || '').trim()).find(v => /^\d{3,}$/.test(v));
            const name = get('name') || cells.find(c => /[A-Za-z]{3}/.test(c)) || '';
            if (!seq || !name) return;
            list.push({ seq, code: get('code'), name, city: get('city'), country: get('country'),
                        vat: get('vat'), iban: get('iban'), bank: get('bank'), email: get('email') });
        });
        return { headers, map, list, misaligned, sample };
    }

    /* A seq read from the wrong attribute would be a row number, and booking on
       it would put the cost on some random creditor. The built-in creditors
       have known seqs, so those must come back unchanged before anything is
       stored. */
    function checkCreditorSeqs(list) {
        let ok = 0; const bad = [];
        BUILTIN_CREDITORS.forEach(b => {
            const same = list.filter(c => (c.code && c.code.toUpperCase() === b.code) || normalise(c.name) === normalise(b.name));
            if (!same.length) return;
            if (same.some(c => c.seq === b.seq)) ok++;
            else bad.push(`${b.name}: gelezen ${same[0].seq}, verwacht ${b.seq}`);
        });
        return { ok, bad };
    }

    async function saveCreditorList(fresh, extraMeta) {
        const stored = await new Promise(res => chrome.storage.local.get(['creditors'], d =>
            res(d && Array.isArray(d.creditors) ? d.creditors : [])));
        const bySeq = {};
        stored.forEach(c => { if (c && c.seq) bySeq[c.seq] = c; });
        let added = 0, updated = 0;
        fresh.forEach(c => {
            const old = bySeq[c.seq];
            // an empty cell never wipes what an earlier import already knew
            const clean = {};
            Object.entries(c).forEach(([k, v]) => { if (v !== '' && v != null) clean[k] = v; });
            if (!old) added++;
            else if (Object.keys(clean).some(k => String(old[k] || '') !== String(clean[k]))) updated++;
            bySeq[c.seq] = Object.assign({}, old || {}, clean);
        });
        const list = Object.values(bySeq);
        const meta = Object.assign({ at: Date.now(), read: fresh.length, added, updated, total: list.length }, extraMeta || {});
        await new Promise(res => chrome.storage.local.set({ creditors: list, creditorsMeta: meta }, res));

        const merged = {};
        BUILTIN_CREDITORS.forEach(c => { merged[c.seq] = c; });
        list.forEach(c => { merged[c.seq] = c; });
        CREDITORS = Object.values(merged);
        return meta;
    }

    const width0 = read => (read.sample[0] ? read.sample[0].cells.length : 0);

    async function refreshCreditorsFromFitOn(onProgress) {
        const progress = onProgress || (() => {});
        const input = document.getElementById(creditorFieldId());
        if (!input) throw new Error('Geen crediteurveld op deze pagina. Open een kostenregel (Shipment > Cost) en probeer het daar.');
        const before = input.value;

        if (creditorPopup()) throw new Error('Er staat al een venster open. Sluit dat eerst.');
        progress('crediteurvenster openen…');
        const dlg = await openFieldPopup(input);
        if (!dlg) throw new Error('Het crediteurvenster ging niet open of bleef leeg.');

        let partial = false;
        for (let round = 0; round < 400; round++) {
            const more = popupShowMore(dlg);
            if (!more) break;
            const count = popupRows(dlg).length;
            progress(`${count} crediteuren geladen…`);
            more.click();
            const grew = await waitFor(() => popupRows(dlg).length > count || !popupShowMore(dlg), 15000, 250);
            if (!grew) { partial = true; break; }
            await sleep(150);          // let the button settle before looking again
        }
        if (popupShowMore(dlg)) partial = true;

        progress('crediteuren uitlezen…');
        const read = readCreditorPopup(dlg);

        const closeBtn = (dlg.closest('.ui-dialog') || dlg).querySelector('.ui-dialog-titlebar-close');
        if (closeBtn) closeBtn.click();
        else dlg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, which: 27, bubbles: true }));
        await waitFor(() => !creditorPopup(), 3000, 100);
        if (input.value !== before) log('WARNING: creditor field changed while reading the list', { before, after: input.value });

        const check = checkCreditorSeqs(read.list);
        const result = { headers: read.headers, map: read.map, rows: read.list.length, misaligned: read.misaligned,
                         sample: read.sample, check, partial, changedField: input.value !== before };
        if (!read.list.length) {
            result.error = read.misaligned
                ? `Geen crediteuren kunnen lezen: ${read.misaligned} rijen hadden een ander aantal cellen (${width0(read)}) dan kolomkoppen (${read.headers.length}).`
                : 'Geen crediteuren kunnen lezen (geen seq of naam per rij gevonden).';
            return result;
        }
        if (!check.ok || check.bad.length > check.ok) {
            result.error = 'De gelezen nummers kloppen niet met de bekende crediteuren, dus er is niets opgeslagen.';
            return result;
        }
        result.meta = await saveCreditorList(read.list, { partial, columns: read.headers });
        log('Creditors refreshed from FitOn', result.meta);
        return result;
    }

    async function runCreditorRefresh() {
        setStatus('Crediteuren verversen', 'running', 10);
        try {
            const r = await refreshCreditorsFromFitOn(t => setSubStatus(t));
            setSubStatus('');
            if (r.error) {
                setStatus('Crediteuren niet ververst', 'error', 100);
                log('Creditor refresh refused', r);
                await fipTell(`${r.error}\n\nKolommen: ${r.headers.join(' | ') || '(geen)'}\n`
                    + (r.check.bad.length ? `\nAfwijkend: ${r.check.bad.slice(0, 5).join('; ')}\n` : '')
                    + `\nDraai fiton.refreshCreditors() in de console en stuur de uitvoer door.`, 'Crediteuren verversen');
                return;
            }
            const m = r.meta;
            setStatus(`${m.total} crediteuren opgeslagen`, 'done', 100);
            await fipTell(`${m.read} crediteuren gelezen uit FitOn: ${m.added} nieuw, ${m.updated} bijgewerkt. `
                + `Er zijn er nu ${m.total} opgeslagen in deze browser.`
                + (r.partial ? '\n\nLet op: "Show More" bleef hangen, dus mogelijk is niet alles gelezen. Probeer het nog een keer.' : '')
                + (r.misaligned ? `\n\n${r.misaligned} rij(en) overgeslagen omdat de kolommen niet klopten.` : '')
                + (r.check.bad.length ? `\n\nAfwijkend van de ingebouwde lijst: ${r.check.bad.join('; ')}` : ''),
                'Crediteuren verversen');
        } catch (e) {
            setStatus('Crediteuren niet ververst', 'error', 100);
            setSubStatus('');
            await fipTell(e.message, 'Crediteuren verversen');
        }
    }

    /* =========================================================================
       LEDGERS FROM FITON
       -------------------------------------------------------------------------
       The ledger names in this script are FitOn's as they were. FitOn renames
       them now and then - 4962 VET Check is "Veterinarian Inspection Fee" now,
       4961 GGB Entry "CHED Document" - and a cost row under the new name was
       no longer recognised. "Grootboeken verversen" reads the ledger popup of
       an entry form, the same way "Crediteuren verversen" reads the creditor
       one: popup open, Show More until the end, rows read by their headings,
       popup shut. Nothing on the line itself is touched. Known numbers keep
       their place and take FitOn's name (the old one is still recognised);
       ledgers the script did not know join the list to choose from.
       ========================================================================= */
    const ledgerFieldId = () => F().ledger || 'P673_LEDGER_SEQ';
    const LEDGER_POPUP_COLUMNS = [
        ['id',    /^(seq|id|nr\.?|number|nummer|ledger\s*(seq|id|nr|no|code)|code)$/i],
        ['group', /group|groep|category|categorie|soort/i],
        ['name',  /ledger|grootboek|name|naam|omschrijving|description/i]
    ];
    // "Common - Trucking Costs" and "Trucking Costs (Common)" are one ledger; the cost list writes the latter
    function ledgerDisplayName(name, group) {
        const n = String(name || '').replace(/\s+/g, ' ').trim();
        const m = /^(common|duty\s*\/\s*vat)\s*-\s*(.+)$/i.exec(n);
        if (m) return `${m[2].trim()} (${/common/i.test(m[1]) ? 'Common' : 'DUTY/VAT'})`;
        if (group && !/\(.+\)\s*$/.test(n)) return `${n} (${/duty|vat/i.test(group) ? 'DUTY/VAT' : group.trim()})`;
        return n;
    }
    function readLedgerPopup(dlg) {
        const rows = popupRows(dlg);
        const width = rows.length ? dataCells(rows[0]).length : 0;
        const headers = popupHeaders(dlg, width);
        const map = {}, used = new Set();
        headers.forEach((h, i) => {
            const hit = LEDGER_POPUP_COLUMNS.find(([key, re]) => !used.has(key) && re.test(h));
            if (hit) { map[hit[0]] = i; used.add(hit[0]); }
        });
        const sample = rows.slice(0, 3).map(tr => ({
            attrs: ['data-return', 'data-value', 'data-id'].map(a => `${a}=${tr.getAttribute(a) || ''}`).join(' '),
            cells: dataCells(tr).map(cellText)
        }));
        const list = [];
        let misaligned = 0;
        rows.forEach(tr => {
            const cells = dataCells(tr).map(cellText);
            if (headers.length && cells.length !== headers.length) { misaligned++; return; }
            const get = key => (map[key] !== undefined ? cells[map[key]] || '' : '');
            const inner = tr.querySelector('[data-return], [data-value], [data-id]');
            const id = [tr, inner].filter(Boolean).flatMap(e => ['data-return', 'data-value', 'data-id'].map(a => e.getAttribute(a))).concat(get('id'))
                .map(v => String(v || '').trim()).find(v => /^\d{3,6}$/.test(v));
            const name = ledgerDisplayName(get('name') || cells.find(c => /[A-Za-z]{3}/.test(c)) || '', get('group'));
            if (id && name && !list.some(x => x.id === id)) list.push({ id, name });
        });
        return { headers, map, list, misaligned, sample };
    }
    /* A number read from the wrong attribute would put every line on a wrong
       ledger. Most of the ledgers this script knows must be there under their
       own number, and most of those still sharing a word with the name known. */
    function checkLedgerIds(list) {
        const words = n => (ledgerKey(n).match(/[a-z]{4,}/g) || []);
        const known = LEDGER_LIST.filter((l, i, all) => all.findIndex(x => x.id === l.id) === i);
        const present = known.filter(k => list.some(x => x.id === k.id));
        const renamed = [], agree = [];
        present.forEach(k => {
            const fresh = list.find(x => x.id === k.id);
            if (ledgerKey(fresh.name) === ledgerKey(k.name)) { agree.push(k); return; }
            if (words(fresh.name).some(w => words(k.name).includes(w))) agree.push(k);
            renamed.push({ id: k.id, from: k.name, to: fresh.name });
        });
        const ok = present.length >= known.length * 0.5 && agree.length >= present.length * 0.5;
        return { ok, known: known.length, present: present.length, agree: agree.length, renamed };
    }
    function applyFitonLedgers(list) {
        if (!Array.isArray(list)) return;
        list.forEach(f => {
            if (!f || !f.id || !f.name) return;
            const same = Object.values(LEDGER).concat(LEDGER_LIST).filter(l => l.id === f.id);
            if (!same.length) { LEDGER_LIST.push({ id: f.id, name: f.name, fromFitOn: true }); return; }
            same.forEach(l => {
                if (l.name === f.name) return;
                l.aliases = [...new Set([...(l.aliases || []), l.name])];
                l.name = f.name;
            });
        });
    }
    function loadFitonLedgers() {
        return new Promise(resolve => {
            try {
                chrome.storage.local.get(['fitonLedgers'], d => {
                    if (d && Array.isArray(d.fitonLedgers) && d.fitonLedgers.length) {
                        applyFitonLedgers(d.fitonLedgers);
                        log(`Ledgers from FitOn: ${d.fitonLedgers.length}`);
                    }
                    resolve();
                });
            } catch (e) { resolve(); }
        });
    }

    /* FitOn draws the ledger list as a dropdown under the field, not as a
       dialog: any click or focus outside it shuts it. So it is opened only once
       the click on our own button has finished (opened during that click, the
       same click reaches the page next and counts as a click outside), more
       rows come by Show More or by scrolling to the bottom, and should it shut
       anyway, it is opened again and the reading goes on - rows already read
       are kept. */
    const popupScroller = dlg => [dlg, ...dlg.querySelectorAll('*')].find(e => {
        if (e.scrollHeight <= e.clientHeight + 4) return false;
        const oy = getComputedStyle(e).overflowY;
        return oy === 'auto' || oy === 'scroll';
    }) || null;
    // the field names its popup: aria-controls="PopupLov_673_P673_LEDGER_SEQ_dlg"
    function popupOfField(input) {
        const el = document.getElementById(input.getAttribute('aria-controls') || '');
        const dlg = el && (el.closest('.ui-dialog') || el);
        return dlg && shown(dlg) && popupRows(dlg).length ? dlg : null;
    }
    async function openFieldPopup(input) {
        await sleep(300);
        const opener = document.getElementById(input.id + '_lov_btn')
            || (input.parentElement && input.parentElement.querySelector('button'))
            || input;
        opener.click();
        let dlg = null;
        // the empty choice ("-") is there before the rows have come in
        const named = d => popupRows(d).some(r => /[A-Za-z]{3}/.test(cellText(r)));
        const opened = await waitFor(() => { dlg = popupOfField(input) || creditorPopup(); return dlg && named(dlg); }, 10000, 200);
        return opened ? dlg : null;
    }
    function closeFieldPopup(dlg) {
        const closeBtn = (dlg.closest('.ui-dialog') || dlg).querySelector('.ui-dialog-titlebar-close');
        if (closeBtn && shown(closeBtn)) { closeBtn.click(); return; }
        const esc = target => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
        if (document.activeElement && dlg.contains(document.activeElement)) esc(document.activeElement);
        if (dlg.isConnected && shown(dlg)) esc(dlg);
    }

    async function refreshLedgersFromFitOn(onProgress) {
        const progress = onProgress || (() => {});
        const input = document.getElementById(ledgerFieldId());
        if (!input) throw new Error('Geen grootboekveld op deze pagina. Open een kosten- of omzetregel en probeer het daar.');
        const before = input.value;
        if (creditorPopup()) throw new Error('Er staat al een venster open. Sluit dat eerst.');
        progress('grootboekvenster openen…');
        let dlg = await openFieldPopup(input);
        if (!dlg) {
            const el = document.getElementById(input.getAttribute('aria-controls') || '');
            const seen = `aria-expanded=${input.getAttribute('aria-expanded')}, venster ${el ? `#${el.id} gevonden (${el.querySelectorAll('*').length} elementen): ${el.outerHTML.replace(/\s+/g, ' ').slice(0, 400)}` : 'niet gevonden'}`;
            log('Ledger popup not found', seen);
            throw new Error(`Het grootboekvenster ging niet open of bleef leeg.\n\nGezien: ${seen}`);
        }

        const byId = new Map();
        let read = null, reopened = 0, partial = false;
        const take = () => {
            read = readLedgerPopup(dlg);
            read.list.forEach(x => byId.set(x.id, x));
        };
        take();
        for (let round = 0; round < 200; round++) {
            if (!dlg.isConnected || !shown(dlg)) {
                if (reopened >= 2) { partial = true; break; }
                reopened++;
                log(`Ledger popup shut while reading (${byId.size} read); opening it again`);
                progress(`grootboekvenster opnieuw openen… (${byId.size} gelezen)`);
                dlg = await openFieldPopup(input);
                if (!dlg) { partial = true; break; }
                take();
            }
            const count = popupRows(dlg).length;
            const more = popupShowMore(dlg);
            const scroller = more ? null : popupScroller(dlg);
            if (!more && !scroller) break;
            progress(`${byId.size} grootboeken geladen…`);
            if (more) more.click();
            else {
                scroller.scrollTop = scroller.scrollHeight;
                scroller.dispatchEvent(new Event('scroll'));
            }
            // a list that loads on scrolling never says it has reached the end: no new rows in a while is the end
            const grew = await waitFor(() => !dlg.isConnected || popupRows(dlg).length > count || (more && !popupShowMore(dlg)), more ? 15000 : 4000, 250);
            if (!dlg.isConnected || !shown(dlg)) continue;
            if (!grew) { if (more) partial = true; break; }
            await sleep(150);
            take();
        }
        if (dlg.isConnected && popupShowMore(dlg)) partial = true;
        progress('grootboeken uitlezen…');
        if (dlg.isConnected) {
            take();
            closeFieldPopup(dlg);
            await waitFor(() => !creditorPopup(), 3000, 100);
        }
        read.list = [...byId.values()];
        if (input.value !== before) log('WARNING: ledger field changed while reading the list', { before, after: input.value });

        const check = checkLedgerIds(read.list);
        const result = { headers: read.headers, map: read.map, rows: read.list.length, misaligned: read.misaligned, sample: read.sample, check, partial };
        if (!read.list.length) {
            const first = popupRows(dlg)[1] || popupRows(dlg)[0];
            result.error = 'Geen grootboeken kunnen lezen (geen nummer of naam per rij gevonden).'
                + (first ? `\n\nEen rij: ${first.outerHTML.replace(/\s+/g, ' ').slice(0, 400)}` : '');
            return result;
        }
        if (!check.ok) {
            result.error = `De gelezen nummers kloppen niet met de bekende grootboeken (${check.present} van ${check.known} gevonden), dus er is niets opgeslagen.`;
            return result;
        }
        const added = read.list.filter(f => !LEDGER_LIST.some(l => l.id === f.id)).length;
        await new Promise(res => chrome.storage.local.set({ fitonLedgers: read.list,
            fitonLedgersMeta: { at: Date.now(), read: read.list.length, renamed: check.renamed.length, added, partial } }, res));
        applyFitonLedgers(read.list);
        result.meta = { read: read.list.length, added, renamed: check.renamed };
        log('Ledgers refreshed from FitOn', result.meta);
        return result;
    }

    async function runLedgerRefresh() {
        setStatus('Grootboeken verversen', 'running', 10);
        try {
            const r = await refreshLedgersFromFitOn(t => setSubStatus(t));
            setSubStatus('');
            if (r.error) {
                setStatus('Grootboeken niet ververst', 'error', 100);
                log('Ledger refresh refused', r);
                await fipTell(`${r.error}\n\nKolommen: ${r.headers.join(' | ') || '(geen)'}\n\nDraai fiton.refreshLedgers() in de console en stuur de uitvoer door.`, 'Grootboeken verversen');
                return;
            }
            const m = r.meta;
            setStatus(`${m.read} grootboeken opgeslagen`, 'done', 100);
            const renamed = m.renamed.slice(0, 8).map(x => `${x.id}: ${x.from} → ${x.to}`).join('\n');
            await fipTell(`${m.read} grootboeken gelezen uit FitOn: ${m.added} nieuw voor de extensie, ${m.renamed.length} met een nieuwe naam.`
                + (renamed ? `\n\n${renamed}${m.renamed.length > 8 ? `\n… en nog ${m.renamed.length - 8}` : ''}` : '')
                + '\n\nDe oude namen worden ook nog herkend.'
                + (r.partial ? '\n\nLet op: "Show More" bleef hangen, dus mogelijk is niet alles gelezen. Probeer het nog een keer.' : ''),
                'Grootboeken verversen');
        } catch (e) {
            setStatus('Grootboeken niet ververst', 'error', 100);
            setSubStatus('');
            await fipTell(e.message, 'Grootboeken verversen');
        }
    }


    /* APEX puts the submitted page values in p_json:
         {"salt":"…","pageItems":{"itemsToSubmit":[{"n":"P673_PRICE","v":"230"}],
          "protected":"…"},"id":"…","request":"CREATE"}
       Unpacked, it shows plainly which field held which value - and which of
       the remaining fields are only there to protect the submission. */
    function apexItemsIn(value) {
        let data;
        try { data = JSON.parse(value); } catch (e) { return null; }
        const items = data && data.pageItems && data.pageItems.itemsToSubmit;
        if (!Array.isArray(items)) return null;
        const rows = items.map(it => ({ item: it.n, waarde: String(it.v === null || it.v === undefined ? '' : it.v).slice(0, 120) }));
        ['salt', 'id'].forEach(k => { if (data[k]) rows.push({ item: `(${k})`, waarde: String(data[k]).slice(0, 60) + '…' }); });
        if (data.pageItems.protected) rows.push({ item: '(protected)', waarde: String(data.pageItems.protected).slice(0, 60) + '…' });
        if (data.request) rows.push({ item: '(request)', waarde: data.request });
        return rows;
    }

    /* What the last invoice was about, so the report that goes to the dashboard
       says more than "8 lines booked". Kept in memory only. */
    let REPORT_CONTEXT = null;

    function bytesToBase64(buffer) {
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return btoa(binary);
    }

    /* Send the outcome of a run to the shared dashboard, if one is set up. The
       service worker does the sending and keeps anything it could not deliver,
       so a dashboard that is down never costs a report - and never holds up the
       person at the screen either. */
    /* The FitOn user signed in, as the navigation bar shows it ("AVANLENT"). */
    function fitonUser() {
        const icon = document.querySelector('.t-Button--navBar .fa-user');
        const button = icon && icon.closest('.t-Button');
        const label = button && button.querySelector('.t-Button-label');
        return label ? label.textContent.trim() : '';
    }

    // Reports go out when either the Supabase project or an own server is set.
    const DASHBOARD_KEYS = ['supabaseUrl', 'supabaseKey', 'dashboardUrl', 'dashboardSendDocument'];
    const dashboardConfigured = cfg => !!((String(cfg.supabaseUrl || '').trim() && String(cfg.supabaseKey || '').trim())
        || String(cfg.dashboardUrl || '').trim());

    async function reportRun(done, state, tone, message) {
        try {
            const cfg = await new Promise(res => chrome.storage.sync.get(
                DASHBOARD_KEYS, d => res(d || {})));
            if (!dashboardConfigured(cfg)) return;

            const ctx = REPORT_CONTEXT || {};
            const items = (state.items || []).map(i => ({
                desc: i.desc, ledger: i.ledger, ledgerName: i.ledgerName || (LEDGER[i.ledgerKey] || {}).name || '',
                qty: i.qty, price: i.price,
                amount: (Number(i.qty) || 0) * (Number(i.price) || 0)
            }));

            const report = {
                at: done.at, outcome: tone, message, user: fitonUser(),
                invoiceNo: ctx.invoiceNo || '', creditor: ctx.creditor || '', creditorSeq: ctx.creditorSeq || '',
                shipment: state.shipmentRef || '', container: state.container || '',
                lines: done.lines, booked: done.booked, amount: ctx.amount,
                avgMs: done.avgMs, lineTimes: done.lineTimes, items,
                client: state.client || '', mode: state.mode || '',
                version: chrome.runtime.getManifest().version,
                machine: navigator.userAgent.replace(/^.*\((.*?)\).*$/, '$1').slice(0, 60)
            };
            if (cfg.dashboardSendDocument && ctx.document) report.document = ctx.document;

            const res = await chrome.runtime.sendMessage({ type: 'sendReport', report });
            if (res && res.queued) log(`Report queued (${res.queued} waiting): ${res.error || ''}`);
        } catch (e) {
            log('Report not sent', String(e.message || e));   // never block the run over this
        }
    }

    /* A run from an invoice books one container per page load, and every page
       load starts this script over, so REPORT_CONTEXT and the PDF are long gone
       by the last container. The worklist carries what the report needs and the
       PDFs wait in extension storage. One report goes out per invoice, also when
       several were read in at once: the dashboard is searched by invoice number,
       so a row that covered three of them would be findable under none. */
    async function reportWorklist(w, booked, clean) {
        try {
            const cfg = await new Promise(res => chrome.storage.sync.get(
                DASHBOARD_KEYS, d => res(d || {})));
            const stored = await chrome.storage.local.get([REPORT_DOC_KEY]);
            await chrome.storage.local.remove(REPORT_DOC_KEY);
            if (!dashboardConfigured(cfg)) return;

            /* An array since 9.20; a single document before that. */
            const kept = stored[REPORT_DOC_KEY];
            const documents = Array.isArray(kept) ? kept : (kept ? [kept] : []);
            const documentFor = group => {
                const hit = documents.find(d => d && (d.docId || '') === group.docId);
                return hit || (documents.length === 1 && !documents[0].docId ? documents[0] : null);
            };

            const invoices = worklistInvoices(w);
            const groups = invoices.map(inv => Object.assign({}, inv, {
                items: w.items.filter(i => invoiceKey(w, i) === (inv.docId || inv.invoiceNo || ''))
            })).filter(g => g.items.length);

            for (const group of groups) {
                const items = group.items;
                const groupBooked = items.filter(i => i.status === 'done').length;
                const groupClean = groupBooked === items.length;
                const report = {
                    at: Date.now(), outcome: groupClean ? 'done' : 'error',
                    user: w.user || fitonUser(),          // who read the invoice in
                    message: `${groupBooked} van de ${items.length} zendingen geboekt`,
                    invoiceNo: group.invoiceNo || '', creditor: group.creditorName || '',
                    creditorSeq: group.creditorSeq || '',
                    // the dossier it was actually booked on, or the invoice's own
                    // reference while that is all we have
                    shipment: [...new Set(items.map(i => i.shipmentNo || i.ref).filter(Boolean))].join(', ').slice(0, 200),
                    container: [...new Set(items.map(i => i.container || (i.unit && i.unit.value)).filter(Boolean))].join(', ').slice(0, 200),
                    lines: items.length, booked: groupBooked,
                    amount: group.amount != null ? group.amount
                          : groups.length === 1 && w.amount != null ? w.amount
                          : round2(items.reduce((a, i) => a + (Number(i.total) || 0), 0)),
                    items: items.map(i => ({
                        desc: [transportName(i) || '?', transportFacts(i).join(' · ')].filter(Boolean).join(' — ')
                            + (i.status === 'done' && !i.warning ? '' : ` (${reasonIn(i, 'nl') || i.status})`),
                        ledger: '', ledgerName: '', qty: 1, price: i.total, amount: i.total
                    })),
                    // The whole picture per transport, for the dashboard's detail view.
                    transports: items.map(i => ({
                        name: transportName(i), facts: transportFacts(i), status: i.status, reason: reasonIn(i, 'nl'),
                        shipmentNo: i.shipmentNo || '',
                        total: i.total, bookedLines: i.bookedLines || null,
                        lines: (i.lines || []).map(l => {
                            const led = ledgerForSpecLine(l.desc, l);
                            return { desc: l.desc, qty: l.qty, price: l.unitPrice, amount: l.amount, ledger: led.id, ledgerName: led.name };
                        })
                    })),
                    bookedAmount: round2(items.filter(i => i.status === 'done').reduce((a, i) => a + (Number(i.total) || 0), 0)),
                    fileName: group.docName || w.fileName || '',
                    confidence: group.confidence || (groups.length === 1 ? (w.confidence || '') : ''),
                    statedTotal: group.statedTotal != null ? group.statedTotal
                               : (groups.length === 1 && w.statedTotal != null ? w.statedTotal : null),
                    descMode: w.descMode || '', combine: !!w.combine, ignoreExisting: !!w.ignoreExisting,
                    startedAt: w.startedAt || null, durationMs: w.startedAt ? Date.now() - w.startedAt : null,
                    // Only meaningful when more than one invoice went in at once.
                    batchInvoices: groups.length > 1 ? groups.length : null,
                    /* The dossier this invoice was read in with: its id and how
                       many invoices it holds, so the dashboard can show the
                       dossier complete even while its last reports are still
                       on their way. */
                    batchId: w.batchId || null, batchSize: groups.length,
                    mode: 'cost',
                    version: chrome.runtime.getManifest().version,
                    machine: navigator.userAgent.replace(/^.*\((.*?)\).*$/, '$1').slice(0, 60)
                };
                const doc = documentFor(group);
                if (cfg.dashboardSendDocument && doc && doc.base64) report.document = { name: doc.name, base64: doc.base64 };

                const res = await chrome.runtime.sendMessage({ type: 'sendReport', report });
                if (res && res.queued) log(`Report queued (${res.queued} waiting): ${res.error || ''}`);
            }
        } catch (e) {
            log('Report not sent', String(e.message || e));
        }
    }

    /* =========================================================================
       SENDER MARKERS
       -------------------------------------------------------------------------
       Some documents never write their own name: a service specification carries
       our name (we are the addressee), a logo, and nothing else. Recognising the
       sender there means remembering something that stays the same from one of
       their documents to the next. Three such things, in order of how much they
       prove: the bytes of the logo, our account number with them, and the fixed
       part of their invoice numbering.

       Nothing is guessed here. A marker is only ever learned from a creditor
       that was picked by hand, and if the same marker later turns up on a
       document booked on someone else, it is dropped rather than believed.
       ========================================================================= */
    let CREDITOR_MARKS = {};

    /* LEARNED LEDGERS - the other thing a hand correction teaches. A line
       whose ledger is changed in the import review is booked on that ledger,
       and the choice is kept per creditor and per description: the next
       "TSD TERMINAL SECURITY CH" from that creditor goes on that ledger by
       itself, shown as "geleerd". A later correction overwrites it; the
       settings (Geleerd) show the lot and can forget any of it.
       learnedLedgers[creditorSeq][key] = { ledgerId, desc, at, n } */
    let LEARNED_LEDGERS = {};

    function loadCreditorMarks() {
        return new Promise(resolve => {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return resolve();
            chrome.storage.local.get(['creditorMarks', 'learnedLedgers', 'layoutTemplates', 'invoiceSpots'], d => {
                if (d && d.invoiceSpots) INVOICE_SPOTS = d.invoiceSpots;
                if (d && d.creditorMarks) CREDITOR_MARKS = d.creditorMarks;
                if (d && d.learnedLedgers) LEARNED_LEDGERS = d.learnedLedgers;
                if (d && d.layoutTemplates) LAYOUT_TEMPLATES = d.layoutTemplates;
                resolve();
            });
        });
    }

    // The same charge, however it is numbered: "THD THC IN DISCHARGING".
    const learnedKey = desc => String(desc || '').toLowerCase()
        .replace(/\b[a-z]{4}\s?\d{6,7}\b/g, ' ')      // a container number
        .replace(/[\d.,:;()\/#*-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

    function learnedLedgerFor(creditorSeq, desc) {
        const hit = creditorSeq && (LEARNED_LEDGERS[String(creditorSeq)] || {})[learnedKey(desc)];
        return hit && hit.ledgerId && Object.values(LEDGER).some(l => l.id === hit.ledgerId) ? hit.ledgerId : '';
    }
    // The description a person gave this charge before, for this creditor.
    function learnedDescFor(creditorSeq, desc) {
        const hit = creditorSeq && (LEARNED_LEDGERS[String(creditorSeq)] || {})[learnedKey(desc)];
        return (hit && hit.rename) || '';
    }

    /* Every line of a document gets what its creditor taught - ledger and
       description - or loses it when the creditor changes. What a person
       changed on this document stays. */
    function applyLearnedLedgers(doc) {
        (doc.parsed.transports || []).forEach(tr => tr.lines.forEach(l => {
            const read = l.readDesc !== undefined ? l.readDesc : l.desc;
            const learned = learnedLedgerFor(doc.creditorSeq, read);
            if (learned) l.learnedLedgerId = learned; else delete l.learnedLedgerId;
            if (l.descEdited) return;
            const rename = learnedDescFor(doc.creditorSeq, read);
            if (rename) { l.readDesc = read; l.desc = rename; l.learnedDesc = true; }
            else if (l.learnedDesc) { l.desc = read; delete l.learnedDesc; }
        }));
    }

    function learnLedgers(doc) {
        const seq = String(doc.creditorSeq || '');
        if (!seq) return;
        let changed = 0;
        (doc.parsed.transports || []).forEach(tr => tr.lines.forEach(l => {
            // only what a person chose: a ledger picked, a description rewritten
            const read = l.readDesc !== undefined ? l.readDesc : l.desc;
            const rename = l.descEdited && l.desc && l.desc !== read ? l.desc : '';
            if (!l.ledgerId && !rename) return;
            const key = learnedKey(read);
            if (!key) return;
            const book = LEARNED_LEDGERS[seq] = LEARNED_LEDGERS[seq] || {};
            const entry = book[key] = Object.assign({ desc: read, n: 0 }, book[key]);
            if (l.ledgerId) entry.ledgerId = l.ledgerId;
            if (rename) entry.rename = rename;
            entry.name = doc.creditorName || entry.name || '';
            entry.n = (entry.n || 0) + 1;
            entry.at = Date.now();
            changed++;
        }));
        if (!changed) return;
        try { chrome.storage.local.set({ learnedLedgers: LEARNED_LEDGERS }); } catch (e) {}
        log('Ledgers learned', { seq, lines: changed });
    }

    function documentMarks(text, imageHashes) {
        const marks = [];
        (imageHashes || []).forEach(h => marks.push('img:' + h));

        /* Our customer number with this supplier. Their VAT or invoice number
           changes per document; a customer number does not. */
        // deliberately not "account no": that is the supplier's own bank account,
        // which says nothing about which of their documents this is
        /* Letters in front count too: Americold knows us as K240007. Without
           them nothing on that specification was a marker, and it had to be
           matched by hand every time. */
        const cust = /\b(?:klant\s*nr\.?|klantnummer|debiteurennummer|debiteur\s*nr\.?|deb\.?\s*nr\.?|customer(?:\s*(?:code|no\.?|number))?)\s*:?\s*([A-Z]{0,3}\d{4,12})\b/gi;
        for (const m of String(text).matchAll(cust)) marks.push('cust:' + m[1].toUpperCase());

        /* The fixed part of their invoice numbering: 070PSI2603830 -> 070PSI.
           Only when it holds letters, so a plain number is never a marker. */
        const inv = /\b(?:factuur\s*nr\.?|factuurnummer|invoice\s*(?:no\.?|number)|rechnungsnr\.?)\s*:?\s*([0-9]{0,4}[A-Za-z]{2,6})[0-9]{4,}\b/gi;
        for (const m of String(text).matchAll(inv)) marks.push('inv:' + m[1].toUpperCase());

        return [...new Set(marks)];
    }

    /* Markers known before anyone has booked a thing: senders whose documents
       carry no name of their own. What a colleague learns by picking a
       creditor by hand still wins over these. */
    const BUILTIN_MARKS = {
        // Americold's service specification: no name, no logo, only "Klantnr.: K240007"
        'cust:K240007': { seq: '69737', name: 'Americold Maasvlakte B.V.' }
    };

    /* A logo outranks a customer number, which outranks a numbering prefix. */
    const MARK_RANK = { img: 3, cust: 2, inv: 1 };
    const MARK_LABEL = { img: 'het logo', cust: 'het klantnummer', inv: 'het factuurnummer' };

    function creditorByMarks(marks) {
        let best = null;
        (marks || []).forEach(mark => {
            const hit = CREDITOR_MARKS[mark] || BUILTIN_MARKS[mark];
            if (!hit || hit.conflicting) return;
            const rank = MARK_RANK[mark.split(':')[0]] || 0;
            if (!best || rank > best.rank) best = { rank, mark, seq: hit.seq, name: hit.name };
        });
        if (!best) return null;
        const known = CREDITORS.find(c => c.seq === best.seq);
        return Object.assign({ seq: best.seq, name: best.name }, known || {},
                             { viaMark: best.mark, viaKind: best.mark.split(':')[0] });
    }

    function learnCreditorMarks(marks, seq, name) {
        if (!seq || !(marks || []).length) return;
        let changed = false;
        marks.forEach(mark => {
            const old = CREDITOR_MARKS[mark];
            if (old && old.seq !== seq) {
                /* The same marker pointing at two creditors proves nothing - a
                   shared template image, say. Kept, but never trusted again. */
                if (!old.conflicting) { CREDITOR_MARKS[mark] = Object.assign({}, old, { conflicting: true }); changed = true; }
                return;
            }
            if (!old) { CREDITOR_MARKS[mark] = { seq, name: name || '', at: Date.now() }; changed = true; }
        });
        if (!changed) return;
        try { chrome.storage.local.set({ creditorMarks: CREDITOR_MARKS }); } catch (e) {}
        log('Sender markers learned', { seq, name, marks });
    }

    /* =========================================================================
       PDF TEXT EXTRACTION
       -------------------------------------------------------------------------
       These specifications are text PDFs, so the text can be read exactly - no
       OCR, and no bundled library: Chrome's own DecompressionStream handles the
       FlateDecode streams. Each shown string is collected with the position it
       was drawn at, then grouped by line so table rows come back intact.
       If a PDF turns out to be a scan, no text is found and the dialog asks for
       a paste instead rather than guessing.
       ========================================================================= */
    async function inflate(bytes) {
        if (!bytes || bytes.length < 3) return null;

        /* Order matters. Some PDF writers emit a zlib header that declares an
           8 KB window while the data actually uses 32 KB back-references.
           Chrome's DecompressionStream honours that declaration and refuses the
           stream ("invalid distance too far back"); zlib in other tools quietly
           allows it, which is why such a PDF opens fine everywhere else.
           Skipping the 2-byte header and inflating as raw deflate sidesteps the
           declaration entirely, so that is the fallback. */
        const attempts = [
            [bytes, 'deflate'],
            [bytes.subarray(2), 'deflate-raw'],
            [bytes, 'deflate-raw']
        ];

        /* Chrome also refuses a stream with anything after its end ("Junk found
           after end of compressed data"), where other readers ignore it. Some
           writers leave exactly that: CMA CGM invoices are ASCII85-wrapped and
           the ASCII85 carries 1-3 padding zeros after the zlib data, so every
           /ToUnicode table and page 2 failed and the text came out as glyph
           numbers. So when a strategy fails, retry it with the tail trimmed a
           byte at a time; only the exact length inflates cleanly, a shorter one
           is rejected as truncated. Eight bytes covers padding plus the 4-byte
           checksum that deflate-raw sees as junk. */
        const run = async (data, format) => {
            try {
                const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream(format));
                const out = new Uint8Array(await new Response(stream).arrayBuffer());
                return out.length ? out : null;
            } catch (e) { return null; }
        };

        for (const [data, format] of attempts) {
            for (let cut = 0; cut <= 8 && data.length - cut > 2; cut++) {
                const out = await run(cut ? data.subarray(0, data.length - cut) : data, format);
                if (out) return out;
            }
        }
        return null;
    }

    const latin1 = bytes => {
        let out = '';
        for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
        return out;
    };

    function indexOfBytes(haystack, needle, from) {
        const n = [...needle].map(c => c.charCodeAt(0));
        outer: for (let i = from; i <= haystack.length - n.length; i++) {
            for (let j = 0; j < n.length; j++) if (haystack[i + j] !== n[j]) continue outer;
            return i;
        }
        return -1;
    }

    /* The escapes a PDF string can carry: octal, the punctuation, and the
       control letters. Cosco needs the last: with its two-byte font the glyph
       for "%" is 8 and for ")" is 12, written as \b and \f. */
    const PDF_ESCAPE = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
    const unescapePdf = t => t.replace(/\\(\d{1,3})/g, (m, o) => String.fromCharCode(parseInt(o, 8)))
                             .replace(/\\(?:\r\n|\r|\n)/g, '')          // a line broken inside the string
                             .replace(/\\([()\\nrtbf])/g, (m, c) => PDF_ESCAPE[c] || c);

    /* A "( ... )" string of a two-byte font. Cosco writes its Identity-H text
       as plain strings rather than hex: "( 2 5 , * , 1 $ /)Tj" is ORIGINAL,
       every glyph number two bytes with a NUL in front, and the amounts are
       control characters. Without the font's table applied here as well the
       page read as punctuation, and no charge survived. A string is taken as
       glyph numbers only when every pair is in the table: a single-byte font
       that carries a table of its own would otherwise have "Hello" read as the
       one glyph 0x6F. */
    function decodeLiteralString(raw, glyphs) {
        const text = unescapePdf(raw);
        if (!glyphs || !glyphs.size || !text.length) return text;
        // one byte per code: a simple font with its own table (see parseCMap)
        const oneByte = () => {
            let out = '';
            for (let i = 0; i < text.length; i++) {
                const code = text.charCodeAt(i);
                if (!glyphs.has(code)) return null;
                out += glyphs.get(code);
            }
            return out;
        };
        if (glyphs.codeBytes === 1) return oneByte() || text;
        if (text.length % 2) return oneByte() || text;
        let out = '';
        for (let i = 0; i < text.length; i += 2) {
            const code = (text.charCodeAt(i) << 8) | text.charCodeAt(i + 1);
            if (!glyphs.has(code)) return oneByte() || text;
            out += glyphs.get(code);
        }
        return out;
    }

    /* Decodes <00480065> style strings. With an Identity-H font these are glyph
       numbers, two bytes each, and only the font's own table says which letter
       each one is. Without a table we fall back to reading them as plain bytes,
       which is right for the fonts that use single-byte codes. */
    function decodeHexString(hex, glyphs) {
        const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
        let out = '';
        if (glyphs && glyphs.size) {
            const width = glyphs.codeBytes === 1 ? 2 : 4;      // hex digits per code
            for (let i = 0; i + width - 1 < clean.length; i += width) {
                const code = parseInt(clean.substr(i, width), 16);
                if (isNaN(code)) continue;
                out += glyphs.has(code) ? glyphs.get(code) : '';
            }
            if (out.trim()) return out;
        }
        for (let i = 0; i + 1 < clean.length + 1; i += 2) {
            const code = parseInt(clean.substr(i, 2), 16);
            if (!isNaN(code) && code >= 32) out += String.fromCharCode(code);
        }
        return out;
    }

    function pdfFragments(content, fontTables) {
        let glyphs = null;                       // table of the font in use
        let fontSize = 1;                        // as set by Tf; the text matrix scales it
        const frags = [];
        let x = 0, y = 0, lineX = 0, lineY = 0, leading = 0;
        /* Text shown right after other text, with nothing that moves in
           between, carries on where that text stopped. Crystal Reports writes
           "(BRANDS) Tj [(TOF TOESLAG)] TJ": two pieces, one word. Taken as two
           cells at the same spot they came out as "BRANDS TOF TOESLAG" - and
           that is no fuel surcharge to the ledger rules. */
        let carryOn = false;
        const show = text => {
            if (carryOn && frags.length) { frags[frags.length - 1].text += text; return; }
            if (text.trim()) { frags.push({ x, y, text, size: fontSize * Math.hypot(ma, mb) }); carryOn = true; }
        };
        /* Td moves in text space, so it has to go through the scale of the last
           Tm. Maersk writes "6 0 0 6 58 431 Tm" and then "9.9 0 Td": that is
           59 points to the right, not 9.9. Ignoring the scale squeezed every
           row together, so an amount landed on another row than its charge. */
        let ma = 1, mb = 0, mc = 0, md = 1;
        const move = (tx, ty) => { lineX += tx * ma + ty * mc; lineY += tx * mb + ty * md; x = lineX; y = lineY; };
        /* Escapes may hide any character, a bare carriage return included:
           Hapag-Lloyd breaks its lines inside the string with backslash-CR, and
           "\\." did not match that, so every such string - the whole body of
           the invoice - was skipped and only the footer came through.
           The ' and " operators are "next line, then show": Yang Ming writes
           every charge with ', and without them the line position never moved
           and the amounts landed on rows in the header. */
        const tok = /(\/[A-Za-z0-9#+.-]+)\s+[-\d.]+\s+Tf|\[((?:[^\]\\]|\\[\s\S])*)\]\s*TJ|\(((?:[^)\\]|\\[\s\S])*)\)\s*Tj|<([0-9A-Fa-f\s]+)>\s*Tj|BT|ET|([-\d.]+)\s+([-\d.]+)\s+Td|([-\d.]+)\s+([-\d.]+)\s+TD|([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+Tm|T\*|([-\d.]+)\s+TL|(?:[-\d.]+\s+[-\d.]+\s+)?\(((?:[^)\\]|\\[\s\S])*)\)\s*["']|(?:[-\d.]+\s+[-\d.]+\s+)?<([0-9A-Fa-f\s]+)>\s*["']/g;
        let m;
        while ((m = tok.exec(content))) {
            const op = m[0];
            // anything but a font switch or a show moves the pen
            if (m[1] === undefined && m[2] === undefined && m[3] === undefined && m[4] === undefined) carryOn = false;
            if (m[1] !== undefined) {                       // /F1 9 Tf - font switch
                glyphs = fontTables && fontTables.get ? (fontTables.get(m[1]) || null) : null;
                const size = /\s([-\d.]+)\s+Tf$/.exec(op);
                fontSize = size ? Math.abs(parseFloat(size[1])) || 1 : 1;
            }
            else if (op === 'BT') { x = y = lineX = lineY = 0; ma = md = 1; mb = mc = 0; }
            else if (m[5] !== undefined) { move(parseFloat(m[5]), parseFloat(m[6])); }
            else if (m[7] !== undefined) { leading = -parseFloat(m[8]); move(parseFloat(m[7]), parseFloat(m[8])); }
            else if (m[9] !== undefined) {
                ma = parseFloat(m[9]); mb = parseFloat(m[10]); mc = parseFloat(m[11]); md = parseFloat(m[12]);
                lineX = parseFloat(m[13]); lineY = parseFloat(m[14]); x = lineX; y = lineY;
            }
            else if (op === 'T*') { move(0, -leading); }
            else if (m[15] !== undefined) { leading = parseFloat(m[15]); }
            else if (m[2] !== undefined) {                  // [ ... ] TJ
                let text = '';
                for (const part of m[2].matchAll(/\(((?:[^)\\]|\\[\s\S])*)\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g)) {
                    if (part[1] !== undefined) text += decodeLiteralString(part[1], glyphs);
                    else if (part[2] !== undefined) text += decodeHexString(part[2], glyphs);
                    else if (parseFloat(part[3]) < -100) text += ' ';   // wide kern = column gap
                }
                show(text);
            }
            else if (m[3] !== undefined) {                  // ( ... ) Tj
                show(decodeLiteralString(m[3], glyphs));
            }
            else if (m[4] !== undefined) {                  // < ... > Tj
                show(decodeHexString(m[4], glyphs));
            }
            else if (m[16] !== undefined || m[17] !== undefined) {   // ( ... ) ' or "  - next line, then show
                move(0, -leading);
                show(m[16] !== undefined ? decodeLiteralString(m[16], glyphs) : decodeHexString(m[17], glyphs));
            }
        }
        return frags;
    }

    function fragmentsToLines(frags) {
        const rows = new Map();
        frags.forEach(f => {
            const key = Math.round(f.y * 2) / 2;
            if (!rows.has(key)) rows.set(key, []);
            rows.get(key).push(f);
        });
        return [...rows.entries()]
            .sort((a, b) => b[0] - a[0])
            .map(([, list]) => list.sort((a, b) => a.x - b.x).map(f => f.text).join(' ').replace(/\s+/g, ' ').trim())
            .filter(Boolean);
    }

    /* Rows with the x-position of every fragment kept intact. Columns can only
       be found if we know where things sit on the page, so the structural parser
       works from this rather than from flattened text. */
    /* Walks every stream in the file once. Encrypted streams are decrypted
       first, then anything that turns out to be a /ToUnicode table is collected,
       and only after that are the content streams turned into text - because a
       glyph number means nothing until its table has been read. */
    let lastPdfDiagnosis = null;

    let lastImageHashes = [];

    async function sha256Hex(bytes) {
        try {
            const digest = await crypto.subtle.digest('SHA-256', bytes);
            return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
        } catch (e) { return null; }
    }

    async function pdfStreams(arrayBuffer) {
        const bytes = new Uint8Array(arrayBuffer);
        const whole = latin1(bytes);

        const diag = {
            bytes: bytes.length,
            decompressionStream: (typeof DecompressionStream !== 'undefined'),
            cryptoHelpers: (typeof FitonPdf !== 'undefined'),
            streamsFound: 0, decrypted: 0, inflated: 0, withText: 0, images: 0,
            encrypted: false, note: ''
        };
        const imageHashes = [];
        lastPdfDiagnosis = diag;

        if (!diag.decompressionStream) {
            diag.note = 'Deze browser kent DecompressionStream niet — bijwerken is nodig.';
            return { streams: [], whole, diag, imageHashes };
        }

        if (!diag.cryptoHelpers) diag.note = 'pdf-crypto.js is niet geladen — versleutelde PDF\'s kunnen niet gelezen worden.';
        const enc = (typeof FitonPdf !== 'undefined') ? FitonPdf.readEncryption(whole) : null;
        let baseKey = null;
        if (enc) {
            diag.encrypted = true;
            baseKey = FitonPdf.fileKey(enc);
            log(`PDF is encrypted (V${enc.v}/R${enc.r}, ${enc.cfm}) - decrypting with an empty password`);
        }

        const out = [];
        let pos = 0;
        while (true) {
            const s = indexOfBytes(bytes, 'stream', pos);
            if (s === -1) break;
            let start = s + 6;
            if (bytes[start] === 0x0d) start++;
            if (bytes[start] === 0x0a) start++;

            /* Where a stream ends can be said two ways: the /Length in its
               dictionary, or the next "endstream". Neither is reliable on its
               own - binary data can contain the word endstream, and /Length is
               sometimes an indirect reference - so every plausible boundary is
               tried until one of them inflates. Guessing only one way is why a
               file could yield nine blocks and not a single readable one. */
            /* Only this object's own dictionary, and never part of an indirect
               reference: without the (?!\d) guard, "/Length 14 0 R" backtracks
               and is read as a length of 1. */
            const dictWindow = whole.slice(Math.max(0, s - 600), s);
            const ownHeads = [...dictWindow.matchAll(/\d+\s+\d+\s+obj\b/g)];
            const dictText = ownHeads.length ? dictWindow.slice(ownHeads[ownHeads.length - 1].index) : dictWindow;
            const lengthMatch = /\/Length\s+(\d+)(?!\d|\s+\d+\s+R)/.exec(dictText);
            const endAt = indexOfBytes(bytes, 'endstream', start);

            const candidates = [];
            if (lengthMatch) candidates.push(start + parseInt(lengthMatch[1], 10));
            if (endAt !== -1) {
                let trimmed = endAt;
                while (trimmed > start && (bytes[trimmed - 1] === 0x0a || bytes[trimmed - 1] === 0x0d)) trimmed--;
                candidates.push(trimmed, endAt);
            }
            if (!candidates.length) break;

            pos = Math.max(...candidates) + 9;
            diag.streamsFound++;

            const window = whole.slice(Math.max(0, s - 3000), s);
            const headerList = [...window.matchAll(/(\d+)\s+(\d+)\s+obj/g)];
            const head = headerList[headerList.length - 1];
            const objNumber = head ? parseInt(head[1], 10) : 0;
            const genNumber = head ? parseInt(head[2], 10) : 0;

            /* A logo is an embedded image, and the same supplier's template
               embeds the same bytes every time. Hashing it gives a marker that
               identifies the sender of a document that never spells its own name
               out - a service specification with nothing but a logo at the top. */
            const isImage = /\/Subtype\s*\/Image/.test(dictText);

            let data = null, usedObj = objNumber;
            for (const end of candidates) {
                if (end <= start || end > bytes.length) continue;
                let chunk = bytes.slice(start, end);

                if (enc && baseKey) {
                    const plain = await FitonPdf.decryptStream(chunk, enc, baseKey, objNumber, genNumber);
                    if (!plain) continue;
                    chunk = plain;
                    diag.decrypted++;
                }

                if (isImage) {
                    // hash the stored bytes: a JPEG never inflates, and inflating
                    // is pointless anyway - identical images give identical bytes
                    const sha = await sha256Hex(chunk);
                    if (sha) { imageHashes.push(sha); diag.images++; }
                    break;
                }

                data = await inflate(chunk);
                if (data) break;

                /* The stream may be wrapped in ASCII85 or ASCII-hex before it was
                   compressed; undo that and try again. */
                if (typeof FitonPdf !== 'undefined') {
                    if (FitonPdf.looksAscii85(chunk)) {
                        const unwrapped = FitonPdf.ascii85Decode(chunk);
                        data = await inflate(unwrapped);
                        if (data) break;
                        if (/\bBT\b[\s\S]*\bTf\b/.test(latin1(unwrapped))) { data = unwrapped; break; }
                    }
                    const dictBefore = whole.slice(Math.max(0, s - 400), s);
                    if (/ASCIIHexDecode/.test(dictBefore)) {
                        const unwrapped = FitonPdf.asciiHexDecode(chunk);
                        data = await inflate(unwrapped);
                        if (data) break;
                    }
                }

                /* Or stored as-is. Require real text operators, not just the
                   letters "Tj" appearing somewhere in binary noise. */
                const asText = latin1(chunk);
                if (/\bBT\b[\s\S]{0,4000}\bTf\b/.test(asText) || /beginbfchar/.test(asText)) {
                    data = chunk;
                    break;
                }
            }

            if (data) {
                diag.inflated++;
                const content = latin1(data);
                if (/\bTJ\b|\bTj\b/.test(content)) diag.withText++;
                out.push({ obj: usedObj, content });
            }
        }
        log('PDF read', diag);
        return { streams: out, whole, diag, imageHashes };
    }

    async function pdfToRows(arrayBuffer) {
        const { streams, whole, imageHashes } = await pdfStreams(arrayBuffer);
        lastImageHashes = imageHashes || [];

        /* Each font carries its own glyph table, and two fonts in one document
           number their glyphs differently. Merging the tables turns half the
           text into nonsense, so every table is kept against the font that owns
           it: font resource -> /ToUnicode object -> table. */
        const cmapByObject = new Map();
        streams.forEach(({ obj, content }) => {
            if (/beginbfchar|beginbfrange/.test(content)) cmapByObject.set(obj, FitonPdf.parseCMap(content));
        });

        const fontToCmap = new Map();            // resource name (F1) -> table
        const pageFonts = new Map();             // content stream object -> its page's names -> tables
        if (cmapByObject.size) {
            const fontObjToCmap = new Map();
            for (const m of whole.matchAll(/\/ToUnicode\s+(\d+)\s+\d+\s+R/g)) {
                const table = cmapByObject.get(parseInt(m[1], 10));
                if (!table) continue;
                // the font this table belongs to is the object it is written in,
                // so look back for the nearest object header. A font that carries
                // its widths (/W [...]) can run to tens of thousands of characters
                // before its /ToUnicode: Cory's own offers (Word, CID TrueType) lost
                // half their text when the look-back stopped at 2500.
                const before = whole.slice(Math.max(0, m.index - 80000), m.index);
                const heads = [...before.matchAll(/(\d+)\s+\d+\s+obj/g)];
                if (heads.length) fontObjToCmap.set(parseInt(heads[heads.length - 1][1], 10), table);
            }
            for (const res of whole.matchAll(/\/Font\s*<<([^>]*)>>/g)) {
                for (const pair of res[1].matchAll(/\/([A-Za-z0-9#+.-]+)\s+(\d+)\s+\d+\s+R/g)) {
                    const table = fontObjToCmap.get(parseInt(pair[2], 10));
                    if (table) fontToCmap.set('/' + pair[1], table);
                }
            }
            /* Font names are a page's own: Cory's offers call a font /F3 on
               page 1 and another one /F3 on page 3. One list for the whole
               document let the last page decide, and half the text of the first
               pages came out as "PÙî:èj1ô2eÙ". So each page's content gets the
               names its own page gives. */
            const objBody = id => {
                const m = new RegExp(`(?:^|[^0-9])${id}\\s+0\\s+obj\\b`).exec(whole);
                if (!m) return '';
                const end = whole.indexOf('endobj', m.index);
                return whole.slice(m.index, end > 0 ? Math.min(end, m.index + 200000) : m.index + 20000);
            };
            const fontsIn = body => {
                let dict = /\/Font\s*<<([^>]*)>>/.exec(body);
                if (!dict) { const ref = /\/Font\s+(\d+)\s+\d+\s+R/.exec(body); if (ref) dict = /<<([^>]*)>>/.exec(objBody(ref[1])); }
                const names = new Map();
                if (dict) for (const pair of dict[1].matchAll(/\/([A-Za-z0-9#+.-]+)\s+(\d+)\s+\d+\s+R/g)) {
                    const table = fontObjToCmap.get(parseInt(pair[2], 10));
                    if (table) names.set('/' + pair[1], table);
                }
                return names;
            };
            for (const pm of whole.matchAll(/\/Type\s*\/Page(?![a-zA-Z])/g)) {
                const before = whole.slice(Math.max(0, pm.index - 20000), pm.index);
                const heads = [...before.matchAll(/(\d+)\s+\d+\s+obj\b/g)];
                if (!heads.length) continue;
                const body = objBody(heads[heads.length - 1][1]);
                let names = fontsIn(body);
                if (!names.size) { const res = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(body); if (res) names = fontsIn(objBody(res[1])); }
                if (!names.size) continue;
                const contents = /\/Contents\s*\[([^\]]*)\]/.exec(body) || /\/Contents\s+(\d+\s+\d+\s+R)/.exec(body);
                if (!contents) continue;
                for (const c of contents[1].matchAll(/(\d+)\s+\d+\s+R/g)) pageFonts.set(parseInt(c[1], 10), names);
            }
            log(`Glyph tables: ${cmapByObject.size} found, ${fontToCmap.size} linked to a font, ${pageFonts.size} page stream(s) with their own names`);
        }

        const allTables = [...cmapByObject.values()];

        const readability = frags => frags.reduce((n, f) => n + (f.text.match(/[A-Za-z]/g) || []).length, 0);

        const rows = [];
        /* Which sheet a row came off. A carrier often staples a notice or a
           specification behind the invoice that restates the same amounts, and
           those must not be read as more charges - see parseInvoiceRows. */
        let sheet = 0;
        streams.forEach(({ obj, content }) => {
            if (!/\bTJ\b|\bTj\b/.test(content)) return;
            sheet++;

            let frags = pdfFragments(content, pageFonts.get(obj) || fontToCmap);

            /* Linking fonts to their tables relies on the resource dictionary
               being written in a way we can follow, which is not always so. If
               the result reads like nonsense, try each table on its own and keep
               whichever produces the most actual letters - the right table is
               the one that yields words. */
            if (allTables.length && readability(frags) < 20) {
                allTables.forEach(table => {
                    const attempt = pdfFragments(content, { get: () => table });
                    if (readability(attempt) > readability(frags)) frags = attempt;
                });
            }
            const byLine = new Map();
            frags.forEach(f => {
                const key = Math.round(f.y * 2) / 2;
                if (!byLine.has(key)) byLine.set(key, []);
                byLine.get(key).push(f);
            });
            [...byLine.entries()].sort((a, b) => b[0] - a[0]).forEach(([y, list]) => {
                const cells = list.sort((a, b) => a.x - b.x)
                    .flatMap(splitColumns)
                    .filter(c => c.text);
                if (cells.length) rows.push({ y, sheet, cells, raw: cells.map(c => c.text).join(' ').replace(/\s+/g, ' ').trim() });
            });
        });
        return rows;
    }

    /* A line typed out in a monospace font with the columns padded by spaces -
       Hapag-Lloyd writes "ADMIN FEE DEST      65,00 EUR    1 BIL    65,00 EUR"
       as one string - is one fragment, so the amount had nothing to its left
       and the row was no charge. Such a string is cut at every run of spaces
       into cells placed by character offset: in a monospace font that is the
       column, and the same offset on every row keeps the amounts aligned. */
    function splitColumns(f) {
        const text = f.text;
        if (!/\S {3,}\S/.test(text)) return [{ x: f.x, text: text.trim() }];
        const cw = 0.6 * (f.size || 10);          // Courier: six tenths of the size per character
        const out = [];
        const re = /\S+(?: {1,2}\S+)*/g;
        let m;
        while ((m = re.exec(text))) out.push({ x: f.x + m.index * cw, text: m[0] });
        return out;
    }

    /* Pasted text has no coordinates, so approximate them with the character
       offset - good enough to tell a description column from an amount column. */
    function rowsFromText(text) {
        return String(text || '').split(/\r?\n/).map(line => {
            // One cell per word, positioned by character offset. Grouping words
            // into phrases here would hide the column structure the parser needs.
            const cells = [];
            const re = /\S+/g;
            let m;
            while ((m = re.exec(line))) cells.push({ x: m.index, text: m[0] });
            return { y: 0, cells, raw: line.trim() };
        }).filter(r => r.raw);
    }

    async function pdfToText(arrayBuffer) {
        const bytes = new Uint8Array(arrayBuffer);
        const lines = [];
        let pos = 0;
        while (true) {
            const s = indexOfBytes(bytes, 'stream', pos);
            if (s === -1) break;
            let start = s + 6;
            if (bytes[start] === 0x0d) start++;
            if (bytes[start] === 0x0a) start++;
            const e = indexOfBytes(bytes, 'endstream', start);
            if (e === -1) break;
            const chunk = bytes.slice(start, e);
            pos = e + 9;

            const data = await inflate(chunk);
            if (!data) continue;
            const content = latin1(data);
            if (!/\bTJ\b|\bTj\b/.test(content)) continue;
            lines.push(...fragmentsToLines(pdfFragments(content)));
        }
        return lines.join('\n');
    }

    /* Returns the rows with their positions, because the column layout is what
       the parser reads. Plain text files fall back to an approximation. */
    async function readDroppedFile(file) {
        if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
            const buffer = await file.arrayBuffer();
            const rows = await pdfToRows(buffer);
            if (!rows.length) {
                const d = lastPdfDiagnosis || {};
                const detail = d.note ? d.note
                    : `${d.streamsFound || 0} blokken in het bestand, ${d.inflated || 0} uitgepakt, `
                      + `${d.withText || 0} met tekst${d.encrypted ? ', versleuteld' : ''}.`;
                const scanned = (d.images || 0) > 0 && !(d.withText || 0);
                throw new Error(scanned
                    ? 'Deze PDF bevat alleen afbeeldingen en geen tekst — waarschijnlijk een scan. '
                      + 'De extensie leest geen tekst uit afbeeldingen. Vraag de leverancier om een digitale PDF, '
                      + 'of plak de regels hieronder.'
                    : 'Geen leesbare tekst gevonden. ' + detail
                      + ' Kopieer de tekst uit de PDF en plak hem hieronder.');
            }
            return { rows, text: rows.map(r => r.raw).join('\n'), imageHashes: lastImageHashes.slice(), bytes: buffer };
        }
        const text = await file.text();
        return { rows: rowsFromText(text), text };
    }

    /* =========================================================================
       WAITING HOURS ANNOUNCED ("EXTRA KOSTEN")
       -------------------------------------------------------------------------
       Hurkens mails an "EXTRA KOSTEN" sheet before its invoice: per stop the
       times and the free hours, and "WACHTKOSTEN 9,75 x € 70,00 = € 682,50".
       It has no invoice number - the invoice follows - so it is booked as
       VERWACHTE KOSTEN on Waiting Hours, hours x rate. When the invoice is
       booked, that line goes off again like every expected line of the
       trucker. The sheet itself and the CMR that came with it are put in the
       shipment's E-documents.
       ========================================================================= */
    function parseExtraCosts(text) {
        const flat = String(text || '').replace(/\s+/g, ' ');
        if (!/WACHT\s*KOSTEN/i.test(flat)) return null;
        /* Not an invoice: Hurkens' own invoices have a WACHTKOSTEN line too
           ("WACHTKOSTEN EUR 122,50"), under FACTUUR NR. */
        if (/FACTUUR\s*N(?:R|UMMER)|\bINVOICE\b|\bRECHNUNG\b/i.test(flat)) return null;
        if (!/E\s*X\s*T\s*R\s*A\s*K\s*O\s*S\s*T\s*E\s*N|UW\s*REFERENTIE|ONZE\s*REFERENTIE/i.test(flat)) return null;
        /* "WACHTKOSTEN 9,75 x € 70,00 = € 682,50" - the euro sign comes out
           of some PDFs as another character or not at all, and the cells can
           land on two lines: three amounts after the word, whatever is in
           between. */
        const NUM = '(\\d{1,3}(?:\\.\\d{3})*,\\d{1,2}|\\d+)';
        const sum = new RegExp(`WACHT\\s*KOSTEN\\D{0,12}?${NUM}\\D{1,14}?${NUM}\\D{1,14}?${NUM}`, 'i').exec(flat);
        let hours = sum ? nlNum(sum[1]) : 0, rate = sum ? nlNum(sum[2]) : 0, amount = sum ? nlNum(sum[3]) : 0;
        if (!(hours > 0 && rate > 0 && Math.abs(round2(hours * rate) - amount) <= 0.02)) {
            /* The PDF can hand its cells over in another order than they are
               printed - "WACHTKOSTEN" on a row of its own, the hours and the
               rate somewhere else. Then: the total the sheet states, and the
               two amounts on it that multiply to it (a rate of 30 - 200). */
            const all = [...flat.matchAll(/\d{1,3}(?:\.\d{3})*,\d{2}\b/g)].map(m => nlNum(m[0]));
            const tot = /TOTALE\s*\/?\s*EXTRA\s*KOSTEN\D{0,8}(\d{1,3}(?:\.\d{3})*,\d{2})/i.exec(flat);
            amount = tot ? nlNum(tot[1]) : Math.max(0, ...all);
            hours = rate = 0;
            for (const r of all.filter(v => v >= 30 && v <= 200)) {
                const h = all.find(v => v > 0 && v <= 48 && v !== r && Math.abs(round2(v * r) - amount) <= 0.01);
                if (h) { hours = h; rate = r; break; }
            }
            if (!hours) { log('Extra kosten: uren x tarief niet gevonden', flat.slice(0, 400)); return null; }
        }
        const ours = (/ONZE\s+REFERENTIE\s*:?\s*(\d{4,})/i.exec(flat) || /:\s*(?!100\d{7})(\d{5,8})\b/.exec(flat) || [])[1] || '';
        const shipment = (/UW\s+REFERENTIE\s*:?\s*(\d{6,})/i.exec(flat) || /\b(100\d{7})\b/.exec(flat) || [])[1] || '';
        // the labels and their values can come out apart (": 871071" under the labels)
        const box = /CONTAINER(?:NUMMER|NR)?\s*:?\s*([A-Z]{4})\s*(\d{6})\s*[\/-]?\s*(\d)\b/i.exec(flat)
            || /\b([A-Z]{3}[UJZ])\s?(\d{6})\s?[\/-]?\s?(\d)\b/.exec(flat);
        const container = box ? (box[1] + box[2] + box[3]).toUpperCase() : '';
        if (!shipment && !container) return null;

        /* The stops: "… NL 7-12-2026 00:00:00 7:00 16:45 9,75 1,00". The place
           is what stands before the country on that line, or the line above. */
        const body = String(text || '').replace(/[ \t]+/g, ' ');
        const STOP = /(?:^|[ \n])([A-Z]{1,2})\s+(\d{1,2})-(\d{1,2})-\d{4}(?:\s+\d{1,2}:\d{2}:\d{2})?\s+(\d{1,2}):(\d{2})\s+(\d{1,2}):(\d{2})(?:[ \t]+(\d+,\d+)[ \t]+(\d+,\d+))?/g;
        const stops = [];
        let m;
        while ((m = STOP.exec(body))) {
            const lineStart = body.lastIndexOf('\n', m.index + (m[0][0] === '\n' ? 0 : 1) - 1) + 1;
            let place = body.slice(lineStart, m.index + (m[0][0] === ' ' || m[0][0] === '\n' ? 0 : 0)).replace(/#.*$/, '').trim();
            if (!place) {
                const prevStart = body.lastIndexOf('\n', lineStart - 2) + 1;
                place = body.slice(prevStart, Math.max(prevStart, lineStart - 1)).replace(/#.*$/, '').trim();
            }
            const span = round2(((+m[6]) * 60 + (+m[7]) - (+m[4]) * 60 - (+m[5])) / 60);
            const gross = m[8] ? nlNum(m[8]) : span, free = m[9] ? nlNum(m[9]) : null;
            stops.push({ place: place.split(' ').slice(0, 2).join(' '), date: `${m[2]}-${m[3]}`, gross, free,
                         times: `${m[4]}:${m[5]}-${m[6]}:${m[7]}`,
                         charged: free == null ? null : Math.max(0, round2(gross - free)) });
        }
        const fmt = n => String(round2(n)).replace('.', ',');
        const stopText = stops.map(st => `${st.place || 'stop'} ${st.date} ` + (st.charged == null ? st.times : `${fmt(st.charged)}u`)).join(', ');
        const known = stops.length && stops.every(st => st.charged != null);
        const charged = known ? round2(stops.reduce((a, st) => a + st.charged, 0)) : hours;
        const note = known && Math.abs(charged - hours) > 0.01
            ? `Let op: de stops komen op ${fmt(charged)} uur (tijd min vrije uren), het bericht rekent ${fmt(hours)} uur.` : '';

        const desc = `VERWACHTE KOSTEN - WACHTKOSTEN${ours ? ' ' + ours : ''}${stopText ? ': ' + stopText : ''}`.slice(0, 240);
        const line = { desc, qty: hours, unitPrice: rate, amount: round2(hours * rate), ledgerId: LEDGER.waiting.id };
        const creditor = detectCreditor(text) || (/hurkens/i.test(flat) ? { seq: '69701', name: 'HURKENS TRANSPORT & EXPEDITIE BV' } : null);
        const tr = {
            container, ref: shipment, unit: container ? { kind: 'container', value: container } : undefined,
            lines: [line], total: line.amount, expectedOnly: true, extraRef: ours
        };
        return {
            /* No invoice number yet: "VERWACHT 871071" fills the field. It never
               reaches the description (that is the line's own, see
               buildSpecItems), so it cannot match the invoice when it comes. */
            transports: [tr], statedTotal: amount, calcTotal: line.amount, invoiceNo: `VERWACHT${ours ? ' ' + ours : ''}`,
            confidence: 'exact', isCredit: false, skippedVat: 0, marks: [], creditor,
            extraCosts: { hours, rate, ours, shipment, container, stops },
            note: ['Wachturen vooraf gemeld: geboekt als VERWACHTE KOSTEN; de factuur haalt ze weer weg.', note].filter(Boolean).join(' ')
        };
    }

    /* Files for the shipment's E-documents travel with the worklist through
       the page loads in the extension's storage, under a key of their own. */
    const ATTACH_PREFIX = 'fiton_attach_';
    async function stashAttachment(name, mime, bytes, typeSeq, description, kind) {
        const key = ATTACH_PREFIX + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        await chrome.storage.local.set({ [key]: { name, mime, base64: bytesToBase64(bytes) } });
        return { key, name, mime, typeSeq: typeSeq || '', description: description || '', kind: kind || '' };
    }

    /* =========================================================================
       SERVICE SPECIFICATION IMPORT (Lineage and similar)
       -------------------------------------------------------------------------
       A consolidated invoice covers many containers and gives no per-container
       total, so the split has to be done by hand. Paste the text of the PDF and
       this splits it per transport, totals each container, and books the one
       that belongs to the shipment you have open.

       The PDF has a real text layer, so no OCR is involved: select all in the
       PDF viewer, copy, paste.
       ========================================================================= */
    const SPEC_HEAD = /^Transport\s+(\S+):\s*(\S+)\s+Ref\.:\s*(\S+?)(?:\s*-\s*(\S+))?\s+Container:\s*(\S+)/;
    const SPEC_LINE = /^(.+?)\s+([\d.]+,\d+)\s+(\S+)\s+([\d.]+,\d+)\s+(\d+)\s+([\d.]+,\d+)$/;

    const nlNum = str => parseFloat(String(str).replace(/\./g, '').replace(',', '.'));

    /* Which ledger a charge line belongs to, whatever supplier it came from.
       First match wins, so the specific rules sit above the general ones.
       Anything unmatched lands on Miscellaneous and is flagged in the preview,
       where the ledger can be corrected before booking. */
    const SPEC_LEDGER_RULES = [
        // inspection and authorities
        // Americold: "GGB behandeling keuren" is the inspection point's own fee
        { re: /ggb behandeling|behandeling keuren/i,                            led: () => LEDGER.vet },
        { re: /rijkskeurloon|keurloon/i,                                       led: () => LEDGER.nvwa },
        { re: /gasvrij|gas.?free/i,                                            led: () => LEDGER.gasMeasurement },
        { re: /checkpoint|keurpunt|inspection point|gebruik keurpunt/i,        led: () => LEDGER.vet },
        { re: /veterinar|vet check|nvwa|voedsel.?en.?waren/i,                  led: () => LEDGER.nvwa },
        { re: /^lab\b|laborator|salmonella|chloramphenicol|chlooramphenicol|nitrofuran|tetracyclin|screening/i, led: () => LEDGER.nvwa },
        { re: /\bkcb\b|kwaliteits.?controle/i,                                led: () => LEDGER.kcb },
        { re: /gas ?measurement|gasmeting|gasmeet/i,                           led: () => LEDGER.gasMeasurement },
        { re: /fumigat/i,                                                      led: () => LEDGER.fumigation },
        // Cosco abbreviates to "CUSTMS INSP FEE"
        { re: /customs insp|custms insp|x-?ray|scan(ning)? ?fee|physical inspection/i, led: () => LEDGER.customsInsp },
        { re: /customs fine|boete/i,                                           led: () => LEDGER.customsFine },
        { re: /no ?show/i,                                                     led: () => LEDGER.noShow },

        // documents
        { re: /transit document|\bt1\b|closure of transit|afmelden t1/i,       led: () => LEDGER.transit },
        { re: /\bt2l\b/i,                                                      led: () => LEDGER.t2l },
        { re: /import (customs )?(clearance|declaration|entry)|invoeraangifte|aangifte ten invoer/i, led: () => LEDGER.importDoc },
        { re: /export (document|declaration)|uitvoeraangifte|aangifte ten uitvoer/i, led: () => LEDGER.exportDoc },
        { re: /certificate of origin|eur-?1/i,                                 led: () => LEDGER.certOrigin },
        { re: /fiscal represent|fiscaal vertegenw/i,                           led: () => LEDGER.fiscalRep },
        { re: /doc(umentation)? ?fee|i\/b doc|doc fee|documentatie|ched|cved|ggb|seal|zegel|printing|documents to driver|delivery order|bill of lading fee|telex release|secure release/i, led: () => LEDGER.docs },

        // carrier and terminal charges
        { re: /terminal handling|(^|\b)thc\b|dthc|dest trml|terminal handling service/i, led: () => LEDGER.thc },
        { re: /isps|ispc|ship and port facility/i,                             led: () => LEDGER.isps },
        { re: /security (charge|fee)|terminal security|port security|tmnl security|security dest/i, led: () => LEDGER.terminalSecDest },
        { re: /admin(istration)? fee|import handling fee|import service charge/i, led: () => LEDGER.adminFeeDest },
        { re: /equipm\.?\s*(maintenance|mainten|management)|container (management|maintenance)/i, led: () => LEDGER.equipMaintenance },
        { re: /container (inspection|survey)|inspection (&|and) survey|equipment inspection/i, led: () => LEDGER.containerInspect },
        { re: /carrier haulage|haulage fee/i,                                  led: () => LEDGER.trucking },
        { re: /container protect/i,                                            led: () => LEDGER.containerProtect },
        { re: /congestion/i,                                                   led: () => LEDGER.congestion },
        { re: /(delta|ect|rwg|euromax|maasvlakte)[\s\/-]*(toeslag|surcharge|peak)/i, led: () => LEDGER.peak },
        { re: /piek\s?toeslag|peak (season )?surcharge/i,                     led: () => LEDGER.peak },
        { re: /voormeld|pre-?announc|aanmeldkosten/i,                          led: () => LEDGER.docs },
        { re: /climate fee/i,                                                  led: () => LEDGER.terminalClimate },
        { re: /emergency (fuel|bunker)/i,                                      led: () => LEDGER.emergencyFuel },
        { re: /terminal (&|and) transfer|import terminal/i,                    led: () => LEDGER.importTerminal },
        { re: /container handling|shunt|afzetten|opzetten|off chassis|on chassis/i, led: () => LEDGER.containerHandling },
        // OOCL writes "RF PWR AND MONITOR CHRG" for what MSC calls "Plug In"
        { re: /plug.?in|reefer power|reefer mon|rf ?pwr|genset|gen-?set|special equipment/i, led: () => LEDGER.specialEquip },
        { re: /vgm\b|verified gross/i,                                         led: () => LEDGER.vgm },
        { re: /lashing|securing/i,                                             led: () => LEDGER.lashing },
        { re: /imo (surcharge|declaration)|dangerous goods|dgd\b/i,            led: () => LEDGER.imo },

        // money out of pocket
        { re: /demurrage/i,                                                    led: () => LEDGER.demurrage },
        { re: /detention/i,                                                    led: () => LEDGER.detention },
        { re: /warehouse (in|out)|in.?en.?uitslag|in and outtake|outtake/i,    led: () => LEDGER.warehouseInOut },
        { re: /crossdock|overladen/i,                                          led: () => LEDGER.crossdock },
        { re: /storage|opslag|warehouse storage/i,                             led: () => LEDGER.storage },
        { re: /duty|invoerrecht|douanerecht/i,                                 led: () => LEDGER.duty },
        // Lineage: "Energy Surcharge 0% VAT" - booked on Extra Costs, as in FitOn so far
        { re: /energy\s*(surcharge|toeslag|fee|charge)|energie\s*(toeslag|kosten)/i, led: () => LEDGER.extraCosts },
        // a VAT charge, not a line that only states its rate ("0% VAT", "excl. BTW", "VAT exempt")
        { re: /(?<!%\s*|\b(?:excl|incl|ex|zero|no|non|z)\.?\s*-?\s*)\b(?:vat|btw)\b(?!-|\s*(?:excl|incl|free|exempt|vrij|rate|code|%))/i, led: () => LEDGER.vat },
        { re: /anti.?dumping/i,                                                led: () => LEDGER.antiDumping },

        // transport
        { re: /\btol\b|toll|maut|tolheffing/i,                                  led: () => LEDGER.toll },
        { re: /fuel|brandstof|diesel|bunker/i,                                 led: () => LEDGER.fuel },
        { re: /waiting|wachtuur|wachturen|wachtkosten|wachttijd|standing time/i, led: () => LEDGER.waiting },
        { re: /extra stop|multishop|tweede lossing/i,                          led: () => LEDGER.extraStop },
        { re: /chassis|trailer huur/i,                                         led: () => LEDGER.misc },
        { re: /trucking|transport|voorrijkosten|drayage|haulage|cartage|vrachtprijs|\bvracht\b/i, led: () => LEDGER.trucking },
        { re: /ocean freight|seafreight|zeevracht/i,                           led: () => LEDGER.oceanFreight },
        { re: /barge|barging|binnenvaart/i,                                    led: () => LEDGER.barging },
        { re: /airfreight|luchtvracht/i,                                       led: () => LEDGER.airfreight },

        // fallbacks
        { re: /surcharge|toeslag|late notification/i,                          led: () => LEDGER.extraCosts },
        { re: /handling/i,                                                     led: () => LEDGER.handling },
        { re: /courier|postage|porto/i,                                        led: () => LEDGER.postage },
        { re: /commission|commissie/i,                                         led: () => LEDGER.commission },
        { re: /insurance|verzekering/i,                                        led: () => LEDGER.insurance }
    ];

    function ledgerForSpecLine(desc, line) {
        // a ledger picked by hand in the preview wins over every rule
        if (line && line.ledgerId) {
            const chosen = Object.values(LEDGER).find(l => l.id === String(line.ledgerId));
            if (chosen) return chosen;
        }
        // what this creditor's earlier corrections taught (applyLearnedLedgers)
        if (line && line.learnedLedgerId) {
            const learned = Object.values(LEDGER).find(l => l.id === String(line.learnedLedgerId));
            if (learned) return learned;
        }
        const hit = SPEC_LEDGER_RULES.find(r => r.re.test(desc));
        if (hit) return hit.led();
        if (line && line.isTransportRow) return LEDGER.trucking;   // the row with the container
        return LEDGER.misc;
    }
    const ledgerIsGuess = desc => !SPEC_LEDGER_RULES.some(r => r.re.test(desc));
    // a line whose ledger is neither picked by hand nor matched by a rule
    const guessedLine = l => !l.ledgerId && !l.learnedLedgerId && !l.isTransportRow && ledgerIsGuess(l.desc);

    /* =========================================================================
       STRUCTURAL INVOICE READING
       -------------------------------------------------------------------------
       No templates and no per-supplier rules. The invoice is read the way a
       person reads it:

         1. find the column the amounts sit in (the money column)
         2. every row with a value in that column is a charge; what stands left
            of it is the description
         3. rows without an amount that carry a container or reference number
            start a new group, so a specification per container splits itself
         4. the total is found by arithmetic, not by the word "total": a value
            that equals the sum of the charges above it IS the total
         5. the charges are then checked against that total

       Step 4 is what makes this work in any language, and step 5 is what stops
       a misread invoice from ever being booked.
       ========================================================================= */

    /* A credit note writes every amount negative, and some layouts bracket them
       instead: (335,00). Both have to be read as money, or a credit note looks
       like a document without any charges at all. */
    /* Thousands are grouped with a dot, a comma or a space depending on the
       country the invoice was printed in - 1.600,00 and 1,600.00 are the same
       amount. Allowing only one of them made every four-figure line invisible,
       which is how a demurrage invoice ended up showing the day rate instead of
       the amount. parseAmount() decides afterwards which separator was decimal. */
    // A minus may also stand behind the amount, as accounting systems print a credit: "335,00-".
    const MONEY_TOKEN = /(?:^|[^\d.,\-(])(\(?-?\d{1,3}(?:[.,]\d{3})+[.,]\d{2}\)?-?|\(?-?\d+[.,]\d{2}\)?-?)(?![\d.,])/g;

    /* Set only for a second reading of a document whose first found no
       charge at all: then a cell holding nothing but a whole number counts as
       money too. HMM writes "THD THC IN DISCHARGING  BX  EUR  375  1  375  375"
       and "Grand Total 450" - no decimals anywhere. See parseInvoiceRows. */
    let WHOLE_AMOUNTS = false;

    function moneyCellsOf(row) {
        const out = [];
        row.cells.forEach(cell => {
            const re = new RegExp(MONEY_TOKEN.source, 'g');
            let m;
            while ((m = re.exec(cell.text))) {
                const v = parseAmount(m[1]);
                if (!isNaN(v) && v !== 0) out.push({ x: cell.x, value: v, text: m[1] });
            }
            if (WHOLE_AMOUNTS && /^-?\d{1,6}-?$/.test(cell.text.trim())) {
                const v = parseAmount(cell.text.trim());
                if (v) out.push({ x: cell.x, value: v, text: cell.text.trim() });
            }
        });
        return out;
    }

    /* Which x position do the amounts line up on? The rightmost money value of
       each row votes; the position with the most votes wins. */
    function findMoneyColumn(rows) {
        const votes = new Map();
        rows.forEach(row => {
            const money = moneyCellsOf(row);
            if (!money.length) return;
            const last = money[money.length - 1];
            const bucket = Math.round(last.x / 12) * 12;
            votes.set(bucket, (votes.get(bucket) || 0) + 1);
        });
        let best = null, bestCount = 0;
        votes.forEach((count, bucket) => { if (count > bestCount) { best = bucket; bestCount = count; } });
        return { x: best, count: bestCount };
    }

    // CGMU 803082/7, OERU-422507-2 and OERU4225072 are all one way of writing a box
    /* The owner code can come out of a PDF with spaces in it: MSC prints
       SZLU9491905 and the text layer hands us "SZ LU 9491905", which then does
       not read as a container at all - so nothing is looked up and the shipment
       is never found. The letters are allowed to be spaced apart here and the
       spaces are dropped before the number is checked. */
    /* Seven digits, or six and the check digit set apart (CGMU 803082/7).
       Not "six or seven and then maybe one more": Samskip writes "HMMU5493213
       1 x 40ft Reefer Container", and the quantity behind the box was read as
       an eighth digit - so the one container on the invoice was no container,
       and nothing was looked up. */
    // "OERU 411115 /1": a space may stand on either side of the slash before the check digit
    const CONTAINER_ANY = /\b([A-Z](?:[ ]?[A-Z]){3})[- ]?(\d{7}|\d{6} ?[- \/]? ?\d)\b/;
    /* ISO 6346: the fourth letter is the equipment category - U, J or Z. That
       keeps an invoice number such as NLIC0126788 (four letters, seven digits)
       from being taken for a container and opening a group of its own. */
    const isContainerNo = c => /^[A-Z]{3}[UJZ]\d{7}$/.test(c);
    /* The check digit of ISO 6346: letters count from A = 10, skipping the
       multiples of 11, every position weighs 2^i, the sum modulo 11 (a 10
       counts as 0) is the last digit. Not a gate - a carrier can misprint one -
       but where a page offers two numbers that look like a box, the one that
       checks out is the box. */
    function containerCheckDigitOk(c) {
        if (!/^[A-Z]{4}\d{7}$/.test(c)) return false;
        const VALUES = '0123456789A?BCDEFGHIJK?LMNOPQRSTU?VWXYZ';        // A = 10, and 11, 22, 33 are skipped
        let sum = 0;
        for (let i = 0; i < 10; i++) sum += VALUES.indexOf(c[i]) * Math.pow(2, i);
        return (sum % 11) % 10 === Number(c[10]);
    }
    const REF_ANY = /\b(\d{9,11})\b/;

    /* What a charge is about. A container is only one kind of unit: a road
       invoice names a trailer or a licence plate, a rail invoice a wagon, an air
       invoice its waybill, a sea invoice sometimes only its B/L. A container's
       format proves itself; every other unit needs its label in front of it, so
       a phone or order number is never taken for one. */
    const UNIT_KINDS = {
        container: { label: 'Container', modality: '' },   // travels by ship, truck and train alike
        awb:       { label: 'AWB',       modality: 'air' },
        wagon:     { label: 'Wagon',     modality: 'rail' },
        trailer:   { label: 'Trailer',   modality: 'road' },
        plate:     { label: 'Kenteken',  modality: 'road' },
        cmr:       { label: 'CMR',       modality: 'road' },
        bl:        { label: 'B/L',       modality: 'sea' }
    };
    const UNIT_NO = '\\s*(?:n[or]\\.?|nummer|number|nr\\.?)?\\s*[:#]?\\s*';
    const upperWithDigit = v => v === v.toUpperCase() && /\d/.test(v);
    const LABELLED_UNITS = [
        { kind: 'awb', re: new RegExp('\\b(?:[mh]?awb|air\\s*waybill|luchtvrachtbrief)' + UNIT_NO + '(\\d{3}[- ]?\\d{4}[- ]?\\d{4})\\b', 'i'),
          norm: v => v.replace(/\D/g, '').replace(/^(\d{3})(\d{8})$/, '$1-$2') },
        { kind: 'wagon', re: new RegExp('\\b(?:wagon|wagen|waggon|wagonnummer|wagennummer)' + UNIT_NO + '(\\d{2} ?\\d{2} ?\\d{4} ?\\d{3}[- ]?\\d)\\b', 'i'),
          norm: v => v.replace(/\D/g, '') },
        { kind: 'trailer', re: new RegExp('\\b(?:trailer|oplegger|auflieger)' + UNIT_NO + '([A-Z0-9]{1,4}(?:-[A-Z0-9]{1,4}){0,3})\\b', 'i'),
          ok: v => upperWithDigit(v) && v.replace(/-/g, '').length >= 3 },
        { kind: 'plate', re: new RegExp('\\b(?:kenteken|licen[cs]e\\s*plate|kennzeichen|plaque|truck\\s*(?:no|nr))' + UNIT_NO + '([A-Z0-9]{1,3}(?:-[A-Z0-9]{1,4}){1,3}|[A-Z0-9]{5,8})\\b', 'i'),
          ok: v => upperWithDigit(v) && /[A-Z]/.test(v) },
        { kind: 'cmr', re: new RegExp('\\bCMR' + UNIT_NO + '([A-Z0-9][A-Z0-9-]{3,})\\b', 'i'), ok: v => /\d/.test(v) },
        { kind: 'bl', re: new RegExp('\\b(?:B\\/L|bill\\s*of\\s*lading|cognossement|[HM]BL)' + UNIT_NO + '([A-Z]{2,4}\\d{6,}[A-Z0-9]*)\\b', 'i'),
          ok: v => v === v.toUpperCase() }
    ];

    /* The first unit named in a piece of text: { kind, value, text } or null.
       text is what stands on the page, so it can be cut out of a description. */
    function unitIn(text) {
        const s = String(text || '');
        /* Every candidate, not just the first. An invoice number like
           NLIC0129529 is four letters and seven digits too; stopping at it meant
           the container standing further along was never found, and a whole
           block of charges went looking for a shipment with nothing to look it
           up by. */
        const re = new RegExp(CONTAINER_ANY.source, 'g');
        let cm, first = null;
        while ((cm = re.exec(s))) {
            const c = (cm[1] + cm[2]).replace(/[^A-Z0-9]/gi, '').toUpperCase();
            if (!isContainerNo(c)) continue;
            if (containerCheckDigitOk(c)) return { kind: 'container', value: c, text: cm[0] };
            if (!first) first = { kind: 'container', value: c, text: cm[0] };
        }
        if (first) return first;
        for (const u of LABELLED_UNITS) {
            const m = u.re.exec(s);
            if (!m || !(u.ok ? u.ok(m[1]) : /\d/.test(m[1]))) continue;
            return { kind: u.kind, value: (u.norm ? u.norm(m[1]) : m[1]).toUpperCase(), text: m[0] };
        }
        return null;
    }

    /* Units and column leftovers, in the languages these invoices come in. This
       is a vocabulary, not a supplier template - it says nothing about who sent
       the document. */
    const UNIT_WORD = /^(ton|kg|kgs|cbm|inspection|inspectie|document|doc|seal|zegel|container|ctr|cnt|piece|pieces|stuk|stuks|uur|uren|hour|hours|dag|dagen|day|days|unit|uni|pallet|pallets|hc|bl|bil|fix|bx|week|maand|month|sticker|st|x|à|a|per|eur|€|%)$/i;

    const MONTHS = 'jan|feb|mar|mrt|apr|may|mei|jun|jul|aug|sep|oct|okt|nov|dec';
    const DATE_IN_TEXT = new RegExp(
        '\\b\\d{1,2}[-/. ]\\s?(?:' + MONTHS + ')[a-z]*\\.?[-/. ]\\s?\\d{2,4}\\b'      // 10. Sep. 2026, 06-SEP-26
      + '|\\b(?:' + MONTHS + ')[a-z]*\\.? \\d{1,2},? \\d{4}\\b'                       // Sep 11, 2026
      + '|\\b\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}\\b', 'i');                          // 10-09-2026

    const DATE_CELL = new RegExp('^(?:' + DATE_IN_TEXT.source + ')$', 'i');

    function cleanDescription(text, container) {
        let t = String(text || '')
            .replace(new RegExp(MONEY_TOKEN.source, 'g'), ' ')
            .replace(/\(\s*%?\s*\)/g, ' ')                  // "( 13,00 %)" once the figure is gone
            .replace(/\s{2,}/g, ' ')
            .trim();

        /* A charge row runs on into its period and the rate columns:
           "Demurrage Fee 10. Sep. 2026 10. Sep. 2026 1 DAY EUR DK VAT 0%".
           The name of the charge is what stands before the first date. Only cut
           when a real word precedes it (a row that starts with its dates, like
           CMA CGM, is left alone and gets its heading instead), and only when
           currency or VAT columns follow - so "Opslag 01-09-2026 t/m 07-09-2026"
           keeps its period. */
        const firstDate = DATE_IN_TEXT.exec(t);
        if (firstDate && /[A-Za-z]{3}/.test(t.slice(0, firstDate.index))) {
            const after = t.slice(firstDate.index);
            if (/\b(EUR|USD|GBP|DKK|SEK|NOK|CHF|PLN|JPY|CNY|VAT|BTW|TVA|MWST)\b|\d\s?%/i.test(after)) t = t.slice(0, firstDate.index);
        }

        // the unit as it stands on the page: "Kenteken OV-12-AB", "MAWB 176-12345675"
        if (container) t = t.replace(new RegExp(container.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'gi'), ' ');
        t = t.replace(/\b[A-Z]{4}[- ]?(?:\d{7}|\d{6}[- \/]?\d)\b/g, ' ');     // any other container
        t = t.replace(/\s{2,}/g, ' ').trim();

        let tokens = t.split(/\s+/).filter(Boolean);

        // leading noise: dates, our own reference numbers, row numbers
        while (tokens.length && (/^\d{1,4}([-/.]\w+)?$/.test(tokens[0]) || /^\d{5,}$/.test(tokens[0]))) tokens.shift();

        /* Trailing noise is the quantity, unit, currency and VAT columns. Strip
           them, but never two numbers in a row on their own: in "LAB salmonella
           MM 57  2,000 inspection 0" the 57 is part of the name, while in
           "Carrier Haulage Fee 1 USD 0,895365 USD" every trailing token is a
           column. The difference is what stands next to the number. */
        const isNum = t => /^[\d.,]+$/.test(t);
        const isCur = t => /^(eur|usd|gbp|dkk|chf|sek|nok|pln|€|\$)$/i.test(t);
        const isPct = t => /^\d+([.,]\d+)?%$/.test(t) || t === '%';           // "0%", or the % left after its figure
        const isVatWord = t => /^(vat|btw|tax|tva|mwst|ust|iva|moms)\.?$/i.test(t);
        const isCode = t => /^[A-Z]{2}$/.test(t);                                // DK, NL: the tax country column
        const columnish = t => isNum(t) || isCur(t) || isPct(t) || UNIT_WORD.test(t) || isCode(t) || isVatWord(t);
        const last = () => tokens[tokens.length - 1];

        /* Maersk ends every line in its rate columns - "Documentation fee 1 DOC
           EUR DK VAT 0%" - and the 0% stopped the stripping before it began, so
           the columns were booked as part of the description. The VAT word and
           the country code only go when what stands before them is a column
           too: "Import VAT" is a charge and keeps its name. */
        let previous = null;
        for (let i = 0; i < 8 && tokens.length > 1; i++) {
            const t = last();
            const before = tokens[tokens.length - 2];
            if (isCur(t)) { tokens.pop(); previous = 'currency'; continue; }
            if (isPct(t)) { tokens.pop(); previous = 'unit'; continue; }
            // the "x" of "1,00 x 82,50" once its figures are gone: "Keuren x"
            if (/^(x|×|\*|à|@)$/i.test(t)) { tokens.pop(); previous = 'unit'; continue; }
            if (isVatWord(t) && previous !== null && columnish(before)) { tokens.pop(); previous = 'unit'; continue; }
            if (isCode(t) && (previous === 'unit' || previous === 'currency')
                && (isCur(before) || isNum(before) || UNIT_WORD.test(before))) { tokens.pop(); previous = 'unit'; continue; }
            if (UNIT_WORD.test(t) && tokens.length > 2 && isNum(before)) {
                tokens.pop(); previous = 'unit'; continue;
            }
            // or the unit in front of its rate, as ONE writes "BX 370.000"
            if (UNIT_WORD.test(t) && previous === 'number') { tokens.pop(); previous = 'unit'; continue; }
            if (isNum(t) && (previous === null || previous === 'currency' || previous === 'unit')) {
                tokens.pop(); previous = 'number'; continue;
            }
            break;
        }

        return tokens.join(' ')
            .replace(/^[\s.,:;/-]+/, '')
            .replace(/\s*\([^)]*$/, '')          // dangling "(1 à" from a split cell
            .replace(/[\s.,:;(–-]+$/, '')
            .trim();
    }

    const CURRENCY_RE = /\b(EUR|USD|GBP|DKK|SEK|NOK|CHF|PLN|JPY|CNY)\b/g;

    /* An invoice is in one currency; a tax-reporting appendix may restate it in
       another. Rows written only in that other currency are not charges we book,
       so they are left out - otherwise a Danish tax annex doubles the invoice. */
    function dominantCurrency(rows) {
        const count = new Map();
        rows.forEach(row => {
            if (!moneyCellsOf(row).length) return;
            const seen = new Set((row.raw.match(CURRENCY_RE) || []).map(c => c.toUpperCase()));
            seen.forEach(c => count.set(c, (count.get(c) || 0) + 1));
        });
        /* On a tie, the currency named in the headings wins - "Netto bedrag
           (EUR)", "Invoice Currency(EUR)" - rather than whichever table happens
           to come first in the file. */
        const named = new Map();
        rows.forEach(row => {
            if (moneyCellsOf(row).length) return;
            (row.raw.match(CURRENCY_RE) || []).forEach(c => named.set(c.toUpperCase(), (named.get(c.toUpperCase()) || 0) + 1));
        });
        let best = null, bestCount = 0;
        count.forEach((n, c) => {
            if (n > bestCount || (n === bestCount && (named.get(c) || 0) > (named.get(best) || 0))) { best = c; bestCount = n; }
        });
        return bestCount >= 2 ? best : null;
    }

    /* Some PDFs draw the amount column as its own text block, so a charge ends
       up split over two rows: the wording on one, the figures just below it. A
       row without any words is never a charge of its own, so it belongs to the
       row above. */
    function mergeOrphanAmountRows(rows) {
        /* "42.00 EUR 294.00" is still just figures: a currency code on its own
           does not make a row a line of text. */
        const hasWords = r => /[A-Za-z]{3}/.test(r.raw.replace(CURRENCY_RE, ''));
        const merged = [];
        const taken = new Set();

        rows.forEach((row, index) => {
            if (taken.has(index)) return;
            if (hasWords(row) || !moneyCellsOf(row).length) {
                merged.push({ y: row.y, sheet: row.sheet, cells: row.cells.slice(), raw: row.raw });
                return;
            }

            /* Text standing on this very baseline comes first, even when it
               arrives after the figures. ONE writes a charge's description
               beside its figures with the baselines half a point apart, while
               the row above is the PREVIOUS charge's wrapped description - so
               looking only upwards gave "TERMINAL SECURITY CHARGE (D)" the name
               "DISCHARGE", and with it the wrong ledger. */
            let beside = -1;
            for (let k = index + 1; k <= index + 2 && k < rows.length; k++) {
                if (taken.has(k)) continue;
                const other = rows[k];
                if (Math.abs(other.y - row.y) > 2.5) break;          // past this line
                if (hasWords(other) && !moneyCellsOf(other).length) { beside = k; break; }
            }
            if (beside >= 0) {
                taken.add(beside);
                const cells = row.cells.concat(rows[beside].cells).sort((a, b) => a.x - b.x);
                merged.push({ y: row.y, sheet: row.sheet, cells, raw: cells.map(c => c.text).join(' ') });
                return;
            }

            /* Walk back over any wordless rows in between - a lone footnote
               marker often sits between the wording and its amounts - and attach
               to the nearest line of text just above, but only if it is close
               enough on the page to belong to the same line. */
            let target = null;
            for (let i = merged.length - 1; i >= 0 && merged.length - i <= 4; i--) {
                if (!hasWords(merged[i])) continue;
                if (Math.abs(merged[i].y - row.y) <= 20) target = merged[i];
                break;
            }

            if (!target) {
                merged.push({ y: row.y, sheet: row.sheet, cells: row.cells.slice(), raw: row.raw });
                return;
            }
            target.cells = target.cells.concat(row.cells).sort((a, b) => a.x - b.x);
            target.raw = target.cells.map(c => c.text).join(' ');
        });

        return merged;
    }

    /* The ride a trucker lists per transport, named on its freight line so the
       booking says what was driven: "VRACHTPRIJS - Uithalen RWG Maasvlakte
       Terminal Rotterdam, Keuren Kloosterboer Maasvlakte, Lossen Nordfrost
       Herne, Inleveren ECT Delta Terminal Rotterdam". */
    const ROUTE_STOP = /^\s*(uithalen|ophalen|laden|beladen|keuren|lossen|leeg retour|inleveren|afleveren|leveren)\s+([A-Za-z].{2,90})$/i;
    const FREIGHT_LINE = /^(vrachtprijs|vracht|ritprijs|transport(prijs|kosten)?|trucking)\b/i;
    const FUEL_LINE = /^(brandstof\s*toeslag|brandstoftoeslag|fuel\s*surcharge|dieseltoeslag|diesel\s*toeslag)\b/i;
    const ROUTE_LEGAL = /\s*\b(gmbh\s*&\s*co\.?\s*kg|gmbh|b\.\s?v\.?|bv|n\.\s?v\.?|nv|ltd|s\.a\.)(?=\s|$)/gi;
    function routeOfStops(stops) {
        // capitals read as words, short codes stay: "RWG", "ECT", "MV II" - but "Deep Sea", "Herne"
        const cap = w => w[0].toUpperCase() + w.slice(1).toLowerCase();
        const nice = t => t.split(/\s+/).filter(Boolean).map(w => {
            if (/^(sea|the|and|bay|van|der|den|het)$/i.test(w)) return cap(w);
            if (w.length > 3 && (w === w.toUpperCase() || /^[a-z]/.test(w)) && /[A-Za-z]/.test(w)) return cap(w);
            return w;
        }).join(' ');
        return stops.map(({ step, place }) => {
            // "RWG MAASVLAKTE TERMINAL - ROTTERDAM # MAASVLAKTE": the name, then the town
            const cut = place.lastIndexOf(' - ');
            let name = cut > 0 ? place.slice(0, cut) : place;
            const town = cut > 0 ? place.slice(cut + 3).split('#')[0].trim() : '';
            name = name.replace(ROUTE_LEGAL, '').replace(/\s+/g, ' ').trim();
            const where = town && !name.toUpperCase().includes(town.toUpperCase()) ? `${name} ${town}` : name;
            return `${step[0].toUpperCase()}${step.slice(1).toLowerCase()} ${nice(where)}`;
        }).join(', ');
    }

    function structuredParse(allRows) {
        const rows = mergeOrphanAmountRows(allRows);
        /* The charge named once in the header, for a row that names none of
           its own: ONE writes "Charge: DMIF(DEMURRAGE INBOUND LADEN CONTAINER)"
           above a table whose row holds only the container, its dates and the
           day count. */
        const docCharge = (() => {
            const m = /\b(?:charge(?:\s*(?:type|name|description))?|kostensoort)\s*:\s*([^\n]{3,80}?)\s*$/im
                .exec(allRows.map(r => r.raw).join('\n'));
            return m && /[A-Za-z]{3}/.test(m[1]) ? m[1].trim() : '';
        })();
        const mainCurrency = dominantCurrency(rows);
        const col = findMoneyColumn(rows);
        const tolerance = 60;

        /* A PDF has real columns, so the amounts line up and the column is worth
           trusting. Text copied out of a PDF loses that alignment - the amount
           can even come first. When the column gets few votes, fall back to
           "the last amount on the row" instead of throwing the row away. */
        const useColumn = col.x !== null && col.count >= 3;
        const groups = [];
        const labelledTotals = [];
        const skippedVat = [];
        let current = null;

        /* Some carriers put the name of the charge above its block and the
           table row holds only dates, codes and figures:
               (C) Terminal full storage at destination
               Container Number: SEGU9505570 ...
               02-SEP-26  08-SEP-26  C2  7  Calendar  42.00  EUR  294.00
           The row is still read as a charge exactly as before; only when its own
           description has no real word in it is the heading used instead. */
        const MONTH_DATE = /^\d{1,2}[-/. ]?(jan|feb|mar|apr|may|mei|jun|jul|aug|sep|oct|okt|nov|dec)[a-z]*[-/. ]?\d{0,4}$/i;
        const TABLE_WORD = /^(calendar|kalender|type|tax|btw|vat|rate|from|to|date)$/i;
        // dates are not words: "13 Sep 2026 15 Sep 2026" names no charge
        const isWeakDesc = d => !String(d).replace(new RegExp(DATE_IN_TEXT.source, 'gi'), ' ').split(/\s+/).some(t =>
            /[a-z]{3,}/i.test(t) && !MONTH_DATE.test(t) && !UNIT_WORD.test(t)
            && !TABLE_WORD.test(t) && !new RegExp('^' + CURRENCY_RE.source + '$', 'i').test(t));
        const headingOf = row => {
            if (!row || moneyCellsOf(row).length || /:/.test(row.raw)) return '';
            const t = row.raw.replace(/^\([A-Z]\)\s*/, '').trim();
            return (t.match(/[A-Za-z]{3,}/g) || []).length >= 2 ? t : '';
        };

        /* A label and its amount are one line on the page, but they can reach us
           as two rows: MSC writes "Total excl. VAT" and the 600,00 beside it with
           baselines half a point apart, and rows are grouped on the baseline. The
           label then ends up in a row with no amount, and its amount in a row with
           no label - which is read as a charge, so the invoice totals three times
           what it says. Before booking, look at what else is on this line.
           Only a hair of difference counts: lines sit further apart than this. */
        const SAME_LINE_Y = 2.5;
        const sameLineRows = i => {
            const out = [];
            for (let j = Math.max(0, i - 3); j <= Math.min(rows.length - 1, i + 3); j++) {
                if (j !== i && Math.abs(rows[j].y - rows[i].y) <= SAME_LINE_Y) out.push(rows[j]);
            }
            return out;
        };
        const totalLabelBeside = i => sameLineRows(i).some(r =>
            !moneyCellsOf(r).length && TOTAL_DESC.test(r.raw.trim()));

        /* The row of column titles above a charge table is not the name of a
           charge: "CHARGE DESCRIPTION BASIS RATE CUR VAT%" only names a ledger
           because of the word VAT in it. Two such words and it is a header. */
        const COLUMN_WORD = /^(description|desc|omschrijving|basis|rate|tarief|cur|currency|valuta|vat|btw|tax|amount|bedrag|qty|quantity|aantal|unit|price|prijs|total|totaal|value|waarde|exchange|extended|charge|charges|code|item|date|datum|per|no|nr)[.:%]?$/i;
        const isColumnHeader = text =>
            String(text).split(/\s+/).filter(t => COLUMN_WORD.test(t)).length >= 2;

        /* "600,00 EUR @ 0 % VAT   EUR 0,00" states what the VAT was worked out
           over. The 600,00 is the basis, not a charge of its own. */
        const VAT_RATE_ROW = /@\s*\d+(?:[.,]\d+)?\s*%\s*(?:vat|btw|tva|mwst|ust|iva|moms|tax)\b/i;

        const newGroup = (unit, ref, heading) => {
            current = { container: unit && unit.kind === 'container' ? unit.value : '', unit: unit || null,
                        ref: ref || '', heading: heading || '', lines: [], containers: [] };
            groups.push(current);
            return current;
        };

        rows.forEach((row, rowIndex) => {
            /* The amount is the rightmost money on the row. Voting on a column
               sounds cleverer but goes wrong the moment a document holds two
               tables with different layouts (a charge table and a tax
               specification): the vote then lands on the wrong column and every
               line shows the day rate instead of what is owed. */
            const money = moneyCellsOf(row);

            if (mainCurrency) {
                const currencies = new Set((row.raw.match(CURRENCY_RE) || []).map(c => c.toUpperCase()));
                if (currencies.size && !currencies.has(mainCurrency)) return;   // foreign-currency annex
            }

            const inColumn = money.slice(-1);

            // What the row is about: a container, trailer, wagon, waybill...
            const unit = unitIn(row.raw);
            const strip = unit ? unit.text : '';

            // A row that names a unit but carries no amount introduces a new group.
            if (!inColumn.length) {
                /* Hurkens lists the ride under the Ref line, before the
                   charges: "Uithalen RWG MAASVLAKTE TERMINAL - ROTTERDAM",
                   "Keuren ...", "Lossen ...", "Inleveren ...". Kept with the
                   block, to name on its freight line (see routeOfStops). */
                const stop = ROUTE_STOP.exec(row.raw);
                if (stop && current && !current.lines.length && !unit) {
                    (current.route = current.route || []).push({ step: stop[1], place: stop[2].trim() });
                    return;
                }
                if (unit) {
                    const rest = row.raw.replace(unit.text, '');
                    const rm = new RegExp(SHIPMENT_ID_RE.source).exec(rest) || REF_ANY.exec(rest);
                    newGroup(unit, rm ? rm[1] : '', headingOf(rows[rowIndex - 1])).listed = true;
                    return;
                }
                /* A road shipment on a specification carries a trailer number
                   where a sea one carries a container - "Ref.: 2002003905
                   Container: 21026" - and 21026 proves nothing by its shape, so
                   no unit was recognised and no block was opened. Its charges
                   then fell to the block above it and a whole road shipment was
                   booked onto the sea shipment before it. A row with no amount
                   that quotes one of our own shipment numbers opens a block. */
                const shipment = new RegExp(SHIPMENT_ID_RE.source).exec(row.raw);
                if (shipment) {
                    /* The container can wrap: Hurkens ends the heading on
                       "/ HLBU" and puts "919461/6" on the next line. Put
                       together they are the box; apart neither is. */
                    const prefix = /\b([A-Z]{4})\s*$/.exec(row.raw);
                    // the digits on the next line, or the one after when the date sits in between
                    const digits = prefix && rows.slice(rowIndex + 1, rowIndex + 3)
                        .map(r => /^\s*(\d{6} ?[\/ -]? ?\d)\b/.exec(r.raw)).find(Boolean);
                    const wrapped = digits ? unitIn(`${prefix[1]} ${digits[1]}`) : null;
                    newGroup(wrapped, shipment[1], headingOf(rows[rowIndex - 1]));
                }
                return;
            }

            const amount = inColumn[inColumn.length - 1].value;
            const amountX = inColumn[inColumn.length - 1].x;
            if (!amount) return;                    // zero says nothing; negative is a credit

            /* A block heading that states the block's own total: Americold
               writes "Zending T26009894: 21-09-26 Ref.: 1002002183 Container
               No.: HLBU9549629 - Totaal € 464,36" above each shipment. Read as
               a total, it was skipped, no block was opened, and all eight
               shipments of one specification landed on the first container. A
               row naming a container or one of our shipment numbers and ending
               on "Totaal <amount>" opens a block and keeps that amount to check
               the block against. The same unit and reference as the block
               already open is that block's footer: it only gets the total. */
            if (BLOCK_TOTAL_TAIL.test(row.raw)) {
                const rest = strip ? row.raw.replace(strip, '') : row.raw;
                const shipmentRef = (new RegExp(SHIPMENT_ID_RE.source).exec(rest) || [])[1] || '';
                if (unit || shipmentRef) {
                    const sameUnit = unit ? !!(current && current.unit && current.unit.value === unit.value)
                                          : !!(current && !current.unit);
                    const same = current && sameUnit && (!shipmentRef || !current.ref || current.ref === shipmentRef);
                    if (same) { if (current.blockTotal === undefined) current.blockTotal = round2(amount); }
                    else newGroup(unit, shipmentRef, '').blockTotal = round2(amount);
                    return;
                }
            }

            // Description: the text to the left of the amount, minus pure numbers.
            /* The description is the wordy part of the row. In a PDF it sits to
               the left of the amount; in text copied out of a PDF the amount often
               comes first ("53,50 0 Delta-toeslag"). So look at both sides and
               take whichever actually reads like words. */
            const left = row.cells.filter(c => c.x < amountX - 1);
            const right = row.cells.filter(c => c.x > amountX + 1);

            const leadingCells = cells => {
                const out = [];
                for (const c of cells) {
                    const t = c.text.trim();
                    // a cell that is only a date is a date column, like a number
                    if (/^[\d.,]+$/.test(t) || UNIT_WORD.test(t) || DATE_CELL.test(t)) { if (out.length) break; else continue; }
                    out.push(t);
                }
                return out;
            };

            /* A currency code is not wording. With it counted, "Port Security
               Charge 1 8.5000 EUR 1.00000 0%" beat "Port Security Charge" by
               the three letters of EUR, and Cosco's column values were booked
               as part of every description. */
            const letters = t => String(t).split(/\s+/)
                .filter(tok => !UNIT_WORD.test(tok) && !new RegExp('^' + CURRENCY_RE.source + '$', 'i').test(tok))
                .join('').replace(/[^a-z]/gi, '').length;
            const candidates = [
                cleanDescription(leadingCells(left).join(' '), strip),
                cleanDescription(leadingCells(right).join(' '), strip),
                cleanDescription(left.map(c => c.text).join(' '), strip),
                cleanDescription(right.map(c => c.text).join(' '), strip)
            ];
            let desc = candidates.reduce((best, c) => (letters(c) > letters(best) ? c : best), '');

            const restated = RESTATED_TOTAL.exec(row.raw);
            const restatesLine = !!restated && Math.abs(parseAmount(restated[1]) - amount) < 0.005
                && (!!unit || money.length >= 3);
            if (restatesLine) desc = chargeNameAbove(rows, rowIndex, isColumnHeader) || 'Total charge';

            /* A heading above the figures could serve as the description when the
               row itself says only "EUR" or a date. Tried, and reverted: it also
               let footer and total rows through as charges, and a wrong total is
               worse than a thin description. The description can be edited in the
               review screen; the amount has to be right. */
            if (desc.length < 3) return;

            /* A total that equals the only charge cannot be told apart by
               arithmetic: 230 + 230 + 230 has no line that is the sum of the
               others. So a row whose description starts with a total word is
               never booked; its amount is kept to check the charges against. */
            if (!restatesLine && isTotalDesc(desc)) { labelledTotals.push({ value: round2(amount), sheet: row.sheet }); return; }

            /* The same total, with its label in a row of its own: the amount is
               that label's, not of whatever text happened to land beside it. */
            if (!restatesLine && totalLabelBeside(rowIndex)) { labelledTotals.push({ value: round2(amount), sheet: row.sheet }); return; }

            // A row stating a VAT rate is the tax specification, never a charge.
            if (VAT_RATE_ROW.test(row.raw) || VAT_SPEC_ROW.test(row.raw)) return;

            /* We book everything at 0% VAT, so a VAT line on the invoice is never
               a cost for us. It is remembered, so the charges can still be checked
               against a total that includes it, and shown as skipped. */
            /* "BTW 0 tarief EUR 10.325,39 0,00": the basis and a VAT of
               nothing. The basis is not VAT, or a 0% invoice says that all of
               it went unbooked as VAT. */
            if (VAT_DESC.test(desc) && /(?:^|\s)0[.,]00\s*$/.test(row.raw.trim())) return;
            if (VAT_DESC.test(desc)) {
                // "VAT applied as indicated on charges ... Total Excluding Tax" is a total
                if (/\b(?:totaal|total|totale)\b/i.test(desc)) labelledTotals.push({ value: round2(amount), sheet: row.sheet });
                else skippedVat.push(round2(amount));
                return;
            }

            if (current && current.heading && isWeakDesc(desc)) desc = current.heading;
            else if (docCharge && isWeakDesc(desc)) desc = docCharge;

            /* Some invoices print what the charge IS as a heading above the
               block and leave the row itself to the container and the dates:
               MSC puts "Plug In" or "Storage" a couple of rows up and the line
               reads "[40' HIGH CUBE REEFER] from 18/08 to 27/08". Nothing in
               that names a ledger, so every one of them booked on the fallback -
               reefer power and quay storage alike ended up on Trucking Costs.
               When the row itself says nothing a ledger can be read from, the
               nearest heading above it that does is put in front. A row that
               already names its own charge is never touched. */
            /* CMA CGM goes one further: the name stands on a line of its own
               above the columns - "Container maintenance Fee at destination"
               over "40RH C C2 1 UNI" - so the row itself says nothing at all.
               Then the nearest line of words above is the name, whether or not
               it names a ledger, and it replaces the row rather than prefixing
               it. A name cut off at "at" carries on below the figures with a
               word in lower case ("destination"); that word is taken along. */
            const wordy = t => /[A-Za-z]{3}/.test(String(t).replace(CURRENCY_RE, ''));
            const weak = isWeakDesc(desc);
            if (ledgerIsGuess(desc) || weak) {
                for (let j = rowIndex - 1; j >= 0 && rowIndex - j <= 4; j--) {
                    const above = rows[j];
                    if (moneyCellsOf(above).length) break;      // another charge, not a heading
                    const heading = above.raw.trim();
                    if (heading.length > 60 || isColumnHeader(heading)) continue;
                    if (weak ? !wordy(heading) : ledgerIsGuess(heading)) continue;
                    desc = weak ? heading : `${heading} - ${desc}`;
                    break;
                }
            }
            /* A name cut off mid-sentence carries on below the figures: CMA CGM
               ends on "at" and puts "destination" under the amount, ONE ends on
               "FOR" and puts "DISCHARGE" there. A word in lower case, or a name
               that stops on a preposition, takes the short line below along. */
            for (let k = rowIndex + 1; k <= rowIndex + 2 && k < rows.length; k++) {
                const below = rows[k];
                if (moneyCellsOf(below).length) break;
                /* ...the line right under it, not a scrap from the foot of the
                   page: Hurkens' last charge (VRACHTPRIJS) took "rgp" along, a
                   piece of the stamp 200 points lower. */
                if (row.y !== undefined && below.y !== undefined && Math.abs(below.y - row.y) > 24) break;
                const tail = below.raw.trim();
                if (!wordy(tail)) continue;                     // "C2 EUR" between the figures and the wrap
                const cutOff = /\b(?:at|for|of|to|in|on|per|and|&|-)$/i.test(desc);
                if ((/^[a-z]/.test(tail) || cutOff) && !/\d/.test(tail) && tail.length <= 40
                    && tail.split(/\s+/).length <= 3 && !isColumnHeader(tail) && !isTotalDesc(tail)) desc += ' ' + tail;
                break;
            }

            // quantity x unit price = amount, when the row shows both
            /* If the row shows a quantity and a unit price, keep them: reading
               "17,82 ton x 13,77" beats a flat 245,38 on the booking. They are
               taken in the order they appear, so the quantity stays the quantity. */
            let qty = 1, unitPrice = amount;
            const numbersInRow = [];
            /* A date is not a number the row is counting with. MSC writes
               "from 18/08/2026 to 27/08/2026" on a storage line, and 18 x 27 is
               486,00 - exactly the amount - so the line booked 18 pieces at
               27,00 instead of one at 486,00. Dates come out before anything is
               read as a quantity or a price. */
            const DATES_RE = new RegExp(DATE_IN_TEXT.source, 'gi');
            row.cells.filter(c => c.x < amountX - 1).forEach(c => {
                const re = /\d[\d.,]*/g;
                let m;
                const text = c.text.replace(DATES_RE, ' ');
                while ((m = re.exec(text))) {
                    const v = parseAmount(m[0]);
                    if (!isNaN(v) && v > 0) numbersInRow.push({ value: v, x: c.x, at: m.index });
                }
            });
            /* Only accept a quantity x unit price pair when it reads like one:
               a countable quantity and a price in cents. An exchange rate also
               multiplies out to the amount (620,00 USD x 0,895365 = 555,13 EUR)
               but is neither - taking it would book 620 units at 90 cents. */
            const plausibleQty = v => Math.abs(v) > 0 && Math.abs(v) <= 100000
                && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6;
            const plausiblePrice = v => Math.abs(v) > 0 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
            outer:
            for (let i = 0; i < numbersInRow.length; i++) {
                for (let j = i + 1; j < numbersInRow.length; j++) {
                    const a = numbersInRow[i].value, b = numbersInRow[j].value;
                    if (a === amount || b === amount) continue;
                    if (!plausibleQty(a) || !plausiblePrice(b)) continue;
                    if (Math.abs(a * b - amount) < 0.02) { qty = a; unitPrice = b; break outer; }
                    // a credit note shows the quantity positive and the amount negative
                    if (Math.abs(a * b + amount) < 0.02) { qty = Math.abs(a); unitPrice = -Math.abs(b); break outer; }
                }
            }

            /* A charge row naming another unit of the same kind is another
               transport: a trucker lists one trailer or container per row, each
               for its own shipment. A unit of a different kind (a container under
               a B/L heading) only adds to the group it stands in. */
            if (!current) newGroup(unit, '');
            else if (unit && current.unit && current.unit.kind === unit.kind && current.unit.value !== unit.value) newGroup(unit, '');
            else if (unit && !current.unit) current.unit = unit;
            if (unit && unit.kind === 'container' && !current.container) current.container = unit.value;
            current.lines.push({
                desc, qty: round3(qty), unitPrice: round2(unitPrice), amount: round2(amount),
                row: row.raw, sheet: row.sheet,
                // A charge row that carries the unit is the transport line itself,
                // which is worth knowing when nothing in its wording says so
                // ("ECT Delta - Nijkerk").
                isTransportRow: !!unit
            });
        });

        groups.forEach(g => {
            const freight = g.lines.find(l => FREIGHT_LINE.test(l.desc)) || (g.route && g.lines.find(l => l.isTransportRow));
            if (!freight) return;
            if (g.route && g.route.length) freight.route = routeOfStops(g.route);
            /* The fuel surcharge is a share of the freight: 236,25 on 675,00
               is 35%. Said on the line, the rate can be checked against the
               trucker's agreed percentage at a glance. One fuel line only, and
               a share that can be one. */
            const fuel = g.lines.filter(l => l !== freight && FUEL_LINE.test(l.desc));
            if (fuel.length === 1 && freight.amount > 0) {
                const pct = Math.round(fuel[0].amount / freight.amount * 1000) / 10;
                if (pct > 0 && pct <= 100) fuel[0].share = `${String(pct).replace('.', ',')}% van vrachtprijs ${freight.amount.toFixed(2).replace(".", ",")}`;
            }
        });
        const result = groups.filter(g => g.lines.length);
        result.labelledTotals = labelledTotals;
        result.skippedVat = skippedVat;
        /* Every unit named on a row of its own, charges or not, in page order:
           a block that turns out to belong to several boxes needs the list. */
        result.listedUnits = groups.filter(g => g.listed && g.unit).map(g => g.unit);
        return result;
    }

    /* The VAT charged over this invoice's own services. Import VAT that an agent
       paid to customs on our behalf ("Import VAT", "BTW bij invoer") is money we
       owe them and is booked like any disbursement, at 0% - so it is not here. */
    const VAT_DESC = /^(?:btw|b\.t\.w\.?|vat|tva|mwst|ust|iva|moms|omzetbelasting|belasting|sales tax)\b(?!.*\b(?:invoer|import|douane|customs)\b)/i;
    const TOTAL_DESC = /^(?:sub-?\s?)?(?:totaal|total|totale|summe|gesamt|sum)\b|^(?:te betalen|amount due|balance due|grand total|net amount|invoice total|nettobetrag|montant total)\b/i;
    /* A total label at the END of what was read as a description. ONE prints
       "Ex.Rate: 1.00000   Sub Total:   190.00" on one line, and the exchange
       rate in front hid the word that says it is a total - so a 190,00 invoice
       booked 570,00. "Lump sum" is a charge, not a sum. */
    const TOTAL_TAIL = /\b(?:sub-?\s?total|total|totaal|(?<!lump\s?)sum|summe|net amount|amount due)\s*:?\s*$/i;
    const isTotalDesc = d => TOTAL_DESC.test(d) || TOTAL_TAIL.test(d);
    /* "Total charge = 432,00 EUR" in front of a charge row's own figures:
       Cosco restates every line's amount that way, and puts what the charge
       is - "STORAGE CHARGE at RTM 10/08 - 10/13" - on the line above. It
       starts with "Total", but it is the line, not a total: it equals the
       row's own amount, and the row goes on with the container, the days and
       the tariff. */
    const RESTATED_TOTAL = /^\s*total\s+(?:charges?|amount)\s*[=:]\s*(-?\d[\d.,]*)/i;
    /* The tax specification at the foot: "CCLN NL827630360B03 VAT CHARGED
       684,00 NL 0,00% 684,00" restates the basis, after a VAT number. */
    const VAT_SPEC_ROW = /\bvat\s+(?:charged|summary|application)\b|\blevied\s+on\b|\b[A-Z]{2}\d{9}B\d{2}\b/i;
    /* The words above a charge row that say what it is: the nearest line
       without an amount, within two. Not a column header, not a label with
       its value ("Batch No:2026101506"). */
    function chargeNameAbove(rows, i, isColumnHeader) {
        for (let j = i - 1; j >= 0 && i - j <= 2; j--) {
            const r = rows[j];
            if (moneyCellsOf(r).length) return '';
            const t = r.raw.replace(/\s+/g, ' ').trim();
            if (!/[A-Za-z]{3}/.test(t) || /:/.test(t) || t.length > 80 || isColumnHeader(t) || isTotalDesc(t)) continue;
            return t;
        }
        return '';
    }
    /* "... - Totaal € 464,36" at the end of a block heading. Any sign may
       stand for the euro: Americold's font has no € that comes out as one. */
    const BLOCK_TOTAL_TAIL = /\b(?:sub-?\s?)?(?:totaal|total)\s*:?\s*(?:eur\b)?[^\dA-Za-z-]{0,6}-?\d[\d.,]*[.,]\d{2}\s*$/i;

    /* A row whose amount equals the sum of the rows above it is a total, not a
       charge. Peel those off - that is how the totals are found without relying
       on the word for "total" in any particular language. */
    function peelTotals(group) {
        const totals = [];
        for (let guard = 0; guard < 6; guard++) {
            if (group.lines.length < 2) break;
            const last = group.lines[group.lines.length - 1];
            const rest = group.lines.slice(0, -1).reduce((s, l) => s + l.amount, 0);
            if (Math.abs(last.amount - rest) < 0.02) {
                totals.push(group.lines.pop().amount);
                continue;
            }
            break;
        }
        return totals;
    }

    /* -------------------------------------------------------------------------
       Number formats: Dutch invoices write 1.234,56 and English ones 1,234.56.
       Decide per string which separator is the decimal one.
       ------------------------------------------------------------------------- */
    function parseAmount(str) {
        const raw = String(str).trim();
        const bracketed = /^\(.*\)$/.test(raw);           // (335,00) means -335,00
        let t = raw.replace(/[^\d.,-]/g, '');
        if (!t) return NaN;
        // -335,00, (335,00) and 335,00- are all a credit of 335,00
        const negative = bracketed || /^-/.test(t) || /\d-$/.test(t);
        t = t.replace(/-/g, '');
        const lastComma = t.lastIndexOf(','), lastDot = t.lastIndexOf('.');
        if (lastComma > lastDot) t = t.replace(/\./g, '').replace(',', '.');       // 1.234,56
        else if (lastDot > lastComma) t = t.replace(/,/g, '');                      // 1,234.56
        else t = t.replace(',', '.');
        const n = parseFloat(t);
        if (isNaN(n)) return NaN;
        return negative ? -n : n;
    }

    const MONEY = '[\\d][\\d.,]*';
    // OERU-422507-2 and OERU4225072 are the same box
    const CONTAINER_RE = /\b([A-Z]{4})[- ]?(\d{7}|\d{6}[- \/]?\d)\b/g;
    /* FitOn shipment ids: ten digits, the first one says what kind of file it
       is - 1002... sea freight, 2002... road, 3002... air. All three are found
       under "Shipment id" on the Search page. 4003... is an invoice file and is
       not a shipment, so it is not taken. */
    /* A cost is always booked on a shipment whose number starts 1002 (sea and
       air), 2002 (road) or 3002. Accepting 100 followed by anything took MSC's
       customer number 1001467713 for a shipment id on every one of their
       invoices, so every one of them was looked up under a number FitOn does
       not have. */
    const SHIPMENT_ID_RE = /\b([123]002\d{6})\b/g;
    const isShipmentId = v => /^[123]002\d{6}$/.test(String(v || ''));
    const SHIPMENT_MODALITY = { 1: 'sea', 2: 'road', 3: 'air' };
    const MODALITY = { sea: 'Zeevracht', road: 'Wegtransport', rail: 'Spoortransport', air: 'Luchtvracht' };

    /* The words on a document, as a last resort for how it travelled. Counted,
       not first-found: a sea invoice also mentions trucking, just less often. */
    const MODALITY_WORDS = [
        ['air',  /\b(?:air\s*freight|airfreight|luchtvracht|[mh]?awb|air\s*waybill|airport|luchthaven|flight)\b/gi],
        ['rail', /\b(?:rail|railway|spoor|spoorvervoer|spoortransport|trein|train|bahn|schiene\w*|wagon|wagen|waggon)\b/gi],
        ['sea',  /\b(?:ocean\s*freight|sea\s*freight|zeevracht|vessel|voyage|bill\s*of\s*lading|b\/l|rederij)\b/gi],
        ['road', /\b(?:wegtransport|road\s*freight|trucking|truck|vrachtwagen|oplegger|trailer|cmr|chauffeur|kenteken|maut|tol|lkw)\b/gi]
    ];
    function modalityFromWords(text) {
        let best = '', bestCount = 0, tie = false;
        MODALITY_WORDS.forEach(([mode, re]) => {
            const n = (String(text || '').match(re) || []).length;
            if (n > bestCount) { best = mode; bestCount = n; tie = false; }
            else if (n && n === bestCount) tie = true;
        });
        return tie ? '' : best;
    }

    /* Our shipment id says it for certain, then the unit, then the words. */
    function modalityOf(t, fallback) {
        if (isShipmentId(t.ref)) return SHIPMENT_MODALITY[t.ref[0]];
        const kind = t.unit && UNIT_KINDS[t.unit.kind];
        return (kind && kind.modality) || fallback || '';
    }

    /* A transport by the name FitOn and the reader know it: the container, else
       the unit, else the shipment or dossier number. Worklists saved before
       units existed carry only a container and a reference; this reads both. */
    const transportName = t => (t && (t.container || (t.unit && t.unit.value) || t.ref)) || '';
    const unitKey = t => t.container ? 'container:' + t.container : t.unit ? `${t.unit.kind}:${t.unit.value}` : '';

    /* Everything else known about it, for the review screen and the report:
       ["Kenteken", "shipment 2002004059", "Wegtransport"]. */
    /* The same facts in Dutch or English - the end report can be copied in
       either, and a half-translated line is worse than none. */
    const UNIT_LABEL_EN = { plate: 'Licence plate' };

    function transportFacts(t, lang) {
        const en = lang === 'en';
        const name = transportName(t);
        const facts = [];
        if (t.container) facts.push('Container');
        if (t.unit && t.unit.kind !== 'container' && UNIT_KINDS[t.unit.kind]) {
            const label = (en && UNIT_LABEL_EN[t.unit.kind]) || UNIT_KINDS[t.unit.kind].label;
            facts.push(t.unit.value === name ? label : `${label} ${t.unit.value}`);
        }
        if (t.ref) {
            const kind = isShipmentId(t.ref) ? 'shipment' : (en ? 'file' : 'dossier');
            facts.push(t.ref === name ? (isShipmentId(t.ref) ? 'shipment id' : kind) : `${kind} ${t.ref}`);
        }
        const modality = modalityOf(t, t.modality);
        if (modality) facts.push((en ? MODALITY_EN : MODALITY)[modality]);
        return facts;
    }
    const normaliseContainer = m => (m[1] + m[2] + (m[3] || '')).toUpperCase();

    // Lines that are never a charge.
    const SKIP_LINE = new RegExp([
        'totaal', 'total', 'subtotaal', 'subtotal', 'sub-total', '\\bnet\\b', '\\bgross\\b',
        'amount due', 'te betalen', 'btw-?(nummer|bedrag|percentage)', 'vat (no|reg|amount|specification)',
        'iban', 'swift', '\\bbank\\b', 'payment', 'betaling', 'invoice no', 'factuurnr', 'factuurnummer',
        'dossiernummer', 'kvk', 'telefoon', 'e-?mail', 'customer', 'klantnr', 'page ', 'pagina',
        'due date', 'vervaldatum', 'vervaldag', 'address', 'tel:', 'www\\.', 'report \\d',
        'straat \\d', 'weg \\d', 'laan \\d', '\\bplein \\d'
    ].join('|'), 'i');

    /* One charge line: a description followed by numbers, the last of which is
       the amount. If the line also carries a quantity and a unit price we keep
       those, so 17,82 ton x 13,77 stays visible on the booking instead of being
       flattened into one figure. */
    function parseChargeLine(line) {
        if (line.length < 6 || SKIP_LINE.test(line)) return null;

        const numbers = [...line.matchAll(new RegExp(MONEY, 'g'))]
            .map(m => ({ raw: m[0], value: parseAmount(m[0]), index: m.index }))
            .filter(n => !isNaN(n.value));
        if (!numbers.length) return null;

        /* An amount is written as money: it has two decimals. Requiring that is
           what separates a charge from a phone number, a postcode, a KvK number
           or a year - all of which sit in the header of a typical invoice. */
        const moneyMatches = [...line.matchAll(/\d[\d.]*[.,]\d{2}(?!\d)/g)]
            .map(m => ({ value: parseAmount(m[0]), index: m.index }))
            .filter(n => !isNaN(n.value) && n.value !== 0);
        if (!moneyMatches.length) return null;

        const amount = moneyMatches[moneyMatches.length - 1].value;
        if (!(amount > 0)) return null;

        const firstNum = Math.min(numbers[0].index, moneyMatches[0].index);
        let desc = line.slice(0, firstNum).trim()
            .replace(/[\s:;,\-–(]+$/, '')            // trailing punctuation from split cells
            .replace(/\s+(à|a|x)$/i, '')             // "Wachturen lossen (1 à"
            .trim();

        // A transport row starts with a date and carries the container; build a
        // readable description from what sits between them and the amounts.
        if (/^\d{1,2}[-/ ](?:\w{3,}|\d{1,2})/.test(line)) {
            const c = CONTAINER_RE.exec(line);
            CONTAINER_RE.lastIndex = 0;
            const tail = c ? line.slice(c.index + c[0].length, moneyMatches[moneyMatches.length - 1].index) : '';
            const route = tail.replace(/\b\d+\b/g, ' ').replace(/\s{2,}/g, ' ').trim();
            desc = route ? `Transport ${route}` : 'Transport';
        }
        if (desc.length < 3) return null;

        // qty x unitPrice == amount somewhere in the line?
        let qty = 1, unitPrice = amount;
        const usable = numbers.filter(n => n.value !== 0);
        for (let i = 0; i < usable.length - 1; i++) {
            for (let j = i + 1; j < usable.length; j++) {
                const a = usable[i].value, b = usable[j].value;
                if (a > 0 && b > 0 && Math.abs(a * b - amount) < 0.02 && a !== amount && b !== amount) {
                    qty = a; unitPrice = b;
                }
            }
        }
        return { desc, qty: round3(qty), unitPrice: round2(unitPrice), amount: round2(amount) };
    }

    function firstMatch(text, patterns) {
        for (const re of patterns) {
            const m = re.exec(text);
            if (m && m[1]) return m[1].trim();
        }
        return '';
    }

    /* Labels and their values often sit in a grid: the label on one line, the
       value on the line below it in the same column. Reading that needs the
       positions, not another regular expression - so look one row up and one row
       down and take the cell that stands in the same column as the label. */
    /* The label of an invoice number, however it is spaced: "Factuurnr.",
       "Factuur nr.", Hurkens' column heading "FACTUUR NR .", "Invoice No:",
       "Rechnungsnummer", "Facture n°". */
    const INVOICE_LABEL = /^(?:invoice\s*(?:no|nr|number|num)|factuur\s*(?:nummer|nr|no)|factuurnr|document\s*n[°o]?|rechnungs?\s*-?\s*(?:nummer|nr)|facture\s*n[°o])\s*\.?\s*:?\s*\.?\s*:?$/i;

    function valueNearLabel(rows, labelRe, valueRe, reach = 1) {
        for (let i = 0; i < rows.length; i++) {
            const labelCell = rows[i].cells.find(c => labelRe.test(c.text));
            if (!labelCell) continue;

            /* The line below, in the same column, is the most reliable: a header
               row often carries several labels, so the value standing next to one
               of them may belong to the label after it. */
            const below = [];
            for (let k = 1; k <= reach; k++) below.push(rows[i + k]);
            for (const neighbour of [...below, rows[i - 1]]) {
                if (!neighbour) continue;
                const aligned = neighbour.cells
                    .filter(c => valueRe.test(c.text))
                    .filter(c => Math.abs(c.x - labelCell.x) < 90)
                    .sort((a, b) => Math.abs(a.x - labelCell.x) - Math.abs(b.x - labelCell.x))[0];
                if (aligned) return aligned.text.trim();
            }

            // Only then the cell immediately after the label on the same line.
            const after = rows[i].cells.filter(c => c.x > labelCell.x)
                .sort((a, b) => a.x - b.x)[0];
            if (after && valueRe.test(after.text)) return after.text.trim();
        }
        return '';
    }

    /* =========================================================================
       TAUGHT LAYOUTS - "Opmaak aanwijzen"
       -------------------------------------------------------------------------
       The structural reading above knows no supplier and needs no template,
       which is why it reads most invoices without anyone telling it how. When
       it gets one wrong, or reads nothing, a person can point out the layout
       once in the import window: the heading row of the charge table, a
       charge's amount, its description, the row after the last charge, and
       the total. That is kept per creditor and from then on every document of
       that creditor is read that way - checked against its total like any
       other reading, and set aside for the ordinary one when it does not add
       up. No code changes for a new supplier.

       layoutTemplates[creditorSeq] = {
         startKey,           words of the heading row ('' = from the top)
         amountX, descX,     where the amount and the description stand
         endKey,             words of the row after the charges ('' = the
                             first row without an amount after a charge)
         totalKey, totalX,   the total's label and where its amount stands
         name, at, sample }
       ========================================================================= */
    let LAYOUT_TEMPLATES = {};

    /* Words only: what a heading or a label says, whatever the numbers in it.
       A token with a digit in it is a number or a code - the container in
       "Container No : HMMU5427443" - and differs on the next invoice, so it
       is left out whole, not cut down to its letters. */
    const layoutWords = text => String(text || '').toLowerCase().split(/\s+/)
        .filter(t => !/\d/.test(t)).join(' ').replace(/[^a-zà-ÿ]+/g, ' ').trim();
    const layoutKey = text => layoutWords(text).split(' ').filter(w => w.length >= 2).slice(0, 12).join(' ');
    // A row is the row of a key when it holds (nearly) all the key's words.
    function rowHasKey(row, key) {
        if (!key) return false;
        const want = key.split(' ');
        const have = new Set(layoutWords(row.raw).split(' '));
        return want.filter(w => have.has(w)).length >= Math.max(1, Math.ceil(want.length * 0.8));
    }

    // A cell that is a number, with or without decimals: "375", "1.234,56", "(335,00)".
    function cellNumber(cell) {
        const t = String(cell.text || '').trim().replace(/^(?:€|eur)\s*/i, '').replace(/\s*(?:€|eur)$/i, '');
        if (!/^\(?-?[\d.,]+\)?-?$/.test(t) || !/\d/.test(t)) return null;
        const v = parseAmount(t);
        return isNaN(v) ? null : v;
    }
    const nearest = (cells, x, reach, test) => cells
        .filter(c => Math.abs(c.x - x) <= reach && test(c))
        .sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0] || null;

    /* The charges of a document read with a taught layout, as groups shaped
       like the structural reading's, or null when the layout finds nothing. */
    function readWithLayout(rows, tpl) {
        const AMOUNT_REACH = 40, DESC_REACH = 80;
        const blocks = [];
        let current = null, seenCharge = false;
        const close = () => { if (current && current.lines.length) blocks.push(current); current = null; seenCharge = false; };
        const open = at => { close(); current = { from: at, lines: [] }; };
        if (!tpl.startKey) open(0);

        const read = row => {
            const amountCell = nearest(row.cells, tpl.amountX, AMOUNT_REACH, c => cellNumber(c) !== null);
            const amount = amountCell ? cellNumber(amountCell) : null;
            const descCell = nearest(row.cells, tpl.descX, DESC_REACH, c => /[a-zà-ÿ]{2}/i.test(c.text) && c !== amountCell);
            const desc = descCell ? descCell.text.trim() : '';
            // "EUR" in a currency summary is not a charge's name
            const wordy = desc.replace(new RegExp(CURRENCY_RE.source, 'gi'), '').replace(/[^a-zà-ÿ]/gi, '').length >= 3;
            /* Cosco: "Total charge = 432,00 EUR" on the row, the charge's name
               on the line above it. */
            const restated = RESTATED_TOTAL.exec(row.raw);
            const restates = !!amount && !!restated && Math.abs(parseAmount(restated[1]) - amount) < 0.005;
            return { amountCell, amount, desc, wordy, restates };
        };
        // A charge whose name is on the line(s) above it comes next: then a row
        // without an amount is that name, not the end of the table.
        const nameRowFor = i => [1, 2].some(d => {
            const r = rows[i + d];
            if (!r) return false;
            const x = read(r);
            return x.amount && (x.restates || !x.wordy);
        });
        let nameAbove = '';

        rows.forEach((row, i) => {
            if (tpl.startKey && rowHasKey(row, tpl.startKey)) { open(i + 1); return; }
            if (!current) return;
            if (tpl.endKey && rowHasKey(row, tpl.endKey)) { close(); return; }
            if (tpl.totalKey && rowHasKey(row, tpl.totalKey)) { close(); return; }
            if (VAT_SPEC_ROW.test(row.raw)) return;               // the tax specification
            const { amountCell, amount, wordy, restates } = read(row);
            let desc = read(row).desc;
            if (!amount) {
                const t = row.raw.replace(/\s+/g, ' ').trim();
                if (nameRowFor(i)) {
                    if (/[A-Za-z]{3}/.test(t) && !/:/.test(t) && t.length <= 80 && !isTotalDesc(t)) nameAbove = t;
                    return;
                }
                /* the first row without an amount after a charge ends the table, unless taught
                   otherwise - a row of figures only (OOCL's "0.00", the VAT % on its own
                   baseline between two charges) is not the end of anything */
                if (!/[a-z]{3}/i.test(t)) return;
                if (!tpl.endKey && seenCharge) close();
                nameAbove = '';
                return;
            }
            if ((restates || !wordy) && nameAbove) desc = nameAbove;
            else if (restates) desc = 'Total charge';
            nameAbove = '';
            if (!wordy && desc === read(row).desc) return;
            if (!restates && isTotalDesc(desc)) return;
            // quantity x unit price, when two numbers left of the amount multiply out to it
            const nums = row.cells.filter(c => c !== amountCell && c.x < amountCell.x).map(cellNumber).filter(v => v !== null && v > 0);
            let qty = 1, unitPrice = amount;
            outer: for (let a = 0; a < nums.length; a++) for (let b = 0; b < nums.length; b++) {
                if (a === b || nums[a] === amount) continue;
                if (Math.abs(nums[a] * 1000 - Math.round(nums[a] * 1000)) < 1e-6 && Math.abs(nums[a] * nums[b] - amount) < 0.02 && nums[a] <= 100000) {
                    qty = nums[a]; unitPrice = nums[b]; break outer;
                }
            }
            current.lines.push({ desc, qty: round3(qty), unitPrice: round2(unitPrice), amount: round2(amount),
                                 row: row.raw, sheet: row.sheet, isTransportRow: false });
            seenCharge = true;
        });
        close();
        if (!blocks.length) return null;

        /* What each block is for: the container or our shipment number in it,
           or in the rows up to the next block (HMM puts "Container No" under
           the charges); else the one the document names. */
        const allText = rows.map(r => r.raw).join('\n');
        const docUnit = unitIn(allText);
        const docRef = (new RegExp(SHIPMENT_ID_RE.source).exec(allText) || [])[1] || '';
        return blocks.map((b, k) => {
            const until = k + 1 < blocks.length ? blocks[k + 1].from : rows.length;
            const span = rows.slice(Math.max(0, b.from - 1), until).map(r => r.raw).join('\n');
            const unit = unitIn(span) || docUnit;
            const ref = (new RegExp(SHIPMENT_ID_RE.source).exec(span) || [])[1] || docRef;
            const total = round2(b.lines.reduce((s, l) => s + l.amount, 0));
            return { container: unit && unit.kind === 'container' ? unit.value : '', unit: unit || null,
                     ref, heading: '', lines: b.lines, containers: [], total, subtotal: null };
        });
    }

    // The total the taught label points at, or what the ordinary reading found.
    function layoutTotal(rows, tpl, fallback) {
        if (!tpl.totalKey) return fallback;
        const hits = rows.filter(r => rowHasKey(r, tpl.totalKey));
        for (let i = hits.length - 1; i >= 0; i--) {
            const cell = tpl.totalX !== undefined
                ? nearest(hits[i].cells, tpl.totalX, 60, c => cellNumber(c) !== null)
                : hits[i].cells.filter(c => cellNumber(c) !== null).pop();
            if (cell) return round2(cellNumber(cell));
        }
        return fallback;
    }

    /* The ordinary reading's result, its charges replaced by what the taught
       layout reads; the invoice number, creditor and markers stay. */
    function parseWithLayout(rows, tpl, base) {
        const groups = readWithLayout(rows, tpl);
        if (!groups) return null;
        const calcTotal = round2(groups.reduce((s, g) => s + g.total, 0));
        const statedTotal = layoutTotal(rows, tpl, base.statedTotal);
        const exact = statedTotal !== null && statedTotal !== undefined && Math.abs(calcTotal - statedTotal) < 0.02;
        return Object.assign({}, base, {
            transports: groups, calcTotal, statedTotal,
            confidence: exact ? 'exact' : (statedTotal === null || statedTotal === undefined ? 'unverified' : 'mismatch'),
            note: exact ? '' : (statedTotal === null || statedTotal === undefined
                ? 'Gelezen met de aangeleerde opmaak; geen totaal gevonden om tegen te controleren.'
                : `Met de aangeleerde opmaak tellen de regels op tot ${money(calcTotal)}, het document noemt ${money(statedTotal)}.`),
            isCredit: groups.every(g => g.lines.every(l => l.amount < 0)),
            viaLayout: true
        });
    }

    /* A document with no charge in it at all is read once more, with whole
       numbers as amounts. That reading only counts when it adds up exactly to
       a total the document states: 55 + 20 + 375 = 450, "Grand Total 450".
       Anything less and the first reading stands - no lines, and the reason. */
    /* =========================================================================
       LEARNED INVOICE NUMBER SPOT
       -------------------------------------------------------------------------
       Where a creditor prints its invoice number: next to which label, or
       under it. Learned when someone types the number in the import window
       and books, or points at it in "Opmaak aanwijzen"; from then on that
       creditor's number is read from there, before any general rule.
       invoiceSpots[creditorSeq] = { key, dir: 'right' | 'below', x, name, at }
       ========================================================================= */
    let INVOICE_SPOTS = {};
    const hasDigits = t => /\d{3}/.test(String(t || ''));

    // The label beside or above the cell holding the number, as a spot.
    /* An invoice number as printed, put together: OOCL prints "513 26425LK"
       for 51326425LK. The pieces at the end that carry a digit belong to the
       number; a word in front ("Nr. 5047969") does not. */
    function invoiceValue(text) {
        const tokens = String(text || '').trim().replace(/^[:#.\s]+/, '').split(/\s+/).filter(Boolean);
        const out = [];
        for (let i = tokens.length - 1; i >= 0 && out.length < 3; i--) {
            if (!/^[A-Z0-9][A-Z0-9\/-]*$/i.test(tokens[i]) || !/\d/.test(tokens[i])) break;
            out.unshift(tokens[i]);
        }
        return out.length ? out.join('') : (tokens.pop() || '');
    }

    /* Rows that stand on the same line of the page as row ri: OOCL and Cosco
       print "INVOICE NO." a point and a half below its number, which makes it
       another row to us. Pasted text has no positions, so there only ri. */
    function sameLineRows(rows, ri) {
        const out = [rows[ri]];
        for (let k = ri - 2; k <= ri + 2; k++) {
            if (k === ri || !rows[k] || !rows[ri].y || !rows[k].y) continue;
            if (Math.abs(rows[k].y - rows[ri].y) <= 2.5) out.push(rows[k]);
        }
        return out;
    }

    function spotOfCell(rows, ri, cell) {
        const wordy = c => /[a-zà-ÿ]{2}/i.test(c.text) && layoutKey(c.text);
        const left = sameLineRows(rows, ri).flatMap(r => r.cells).filter(c => c.x < cell.x - 1 && wordy(c)).sort((a, b) => b.x - a.x)[0];
        if (left) return { key: layoutKey(left.text), dir: 'right', x: left.x };
        for (let k = 1; k <= 2; k++) {
            const up = rows[ri - k];
            if (!up) break;
            const above = up.cells.filter(c => wordy(c) && Math.abs(c.x - cell.x) < 60)
                .sort((a, b) => Math.abs(a.x - cell.x) - Math.abs(b.x - cell.x))[0];
            if (above) return { key: layoutKey(above.text), dir: 'below', x: above.x, rowsDown: k };
        }
        return null;
    }

    // Find the typed number on the document, and the spot it stands at.
    function spotOfValue(rows, value) {
        const want = String(value || '').replace(/\s+/g, '').toUpperCase();
        if (!want) return null;
        for (let ri = 0; ri < rows.length; ri++) {
            const exact = rows[ri].cells.find(c => c.text.replace(/\s+/g, '').toUpperCase() === want);
            /* "Factuurnr.: 26731403324" - label and number in one cell: the
               cell's own words are the label. */
            const within = !exact && rows[ri].cells.find(c => c.text.replace(/\s+/g, '').toUpperCase().endsWith(want) && layoutKey(c.text));
            if (within) return { key: layoutKey(within.text), dir: 'inside', x: within.x };
            const cell = exact;
            if (cell) {
                const spot = spotOfCell(rows, ri, cell);
                if (spot) return spot;
            }
        }
        return null;
    }

    // The number at a learned spot, or ''.
    function readSpot(rows, spot) {
        if (!spot || !spot.key) return '';
        const isLabel = c => layoutKey(c.text) === spot.key;
        const clean = invoiceValue;
        for (let ri = 0; ri < rows.length; ri++) {
            const label = rows[ri].cells.filter(isLabel).sort((a, b) => Math.abs(a.x - spot.x) - Math.abs(b.x - spot.x))[0];
            if (!label) continue;
            if (spot.dir === 'inside') {
                const inCell = /([A-Z0-9][A-Z0-9\/-]{3,})\s*$/i.exec(label.text.trim());
                if (inCell && hasDigits(inCell[1])) return inCell[1];
            } else if (spot.dir === 'right') {
                // on its own row first, then on the rows of the same line
                const next = rows[ri].cells.filter(c => c.x > label.x + 1 && hasDigits(c.text)).sort((a, b) => a.x - b.x)[0]
                    || sameLineRows(rows, ri).slice(1).flatMap(r => r.cells).filter(c => c.x > label.x + 1 && hasDigits(c.text)).sort((a, b) => a.x - b.x)[0];
                if (next) return clean(next.text);
                // "Factuurnr.: 5047969" in one cell
                const inCell = /[:\s]\s*([A-Z0-9][A-Z0-9\/-]{3,})\s*$/i.exec(label.text);
                if (inCell && hasDigits(inCell[1])) return inCell[1];
            } else {
                for (let k = 1; k <= (spot.rowsDown || 1) + 1; k++) {
                    const down = rows[ri + k];
                    if (!down) break;
                    const v = down.cells.filter(c => hasDigits(c.text) && Math.abs(c.x - label.x) < 70)
                        .sort((a, b) => Math.abs(a.x - label.x) - Math.abs(b.x - label.x))[0];
                    if (v) return clean(v.text);
                }
            }
        }
        return '';
    }

    function saveInvoiceSpot(seq, spot, name) {
        if (!seq || !spot) return;
        INVOICE_SPOTS[String(seq)] = Object.assign({}, spot, { name: name || '', at: Date.now() });
        try { chrome.storage.local.set({ invoiceSpots: INVOICE_SPOTS }); } catch (e) {}
        log('Invoice number spot learned', { seq, spot });
    }

    /* A credit note that says so in its title, or as its document type, but
       prints the amounts positive - "CREDIT NOTE ... THC destination 335,00".
       Read as it stands it books 335,00 of cost where 335,00 comes back. Only
       a title or a label counts: a footer line "credit notes must be requested
       within 7 days" is no reason to turn an invoice round. */
    const CREDIT_WORDS = '(?:credit\\s*note|credit\\s*nota|creditnota|creditfactuur|credit\\s*invoice|credit\\s*memo|gutschrift|avoir|nota\\s*de\\s*cr[ée]dito)';
    const CREDIT_TITLE = new RegExp(`^\\s*${CREDIT_WORDS}\\b(?:\\s*(?:no|nr|number|nummer|n°)?\\.?\\s*:?\\s*[A-Z0-9-/]*)?\\s*$`, 'i');
    const CREDIT_LABEL = new RegExp(`^\\s*(?:document\\s*type|soort|type|documentsoort)\\s*:?\\s*${CREDIT_WORDS}\\b`, 'i');
    function saysCreditNote(rows) {
        return rows.some(r => r.cells.some(c => CREDIT_TITLE.test(c.text) || CREDIT_LABEL.test(c.text))
            || CREDIT_TITLE.test(r.raw) || CREDIT_LABEL.test(r.raw));
    }

    function asCreditNote(result) {
        const lines = (result.transports || []).flatMap(t => t.lines);
        if (!lines.length || lines.some(l => l.amount < 0)) return result;    // already negative, or mixed
        lines.forEach(l => { l.amount = -Math.abs(l.amount); l.unitPrice = -Math.abs(l.unitPrice); });
        (result.transports || []).forEach(t => {
            t.total = round2(t.lines.reduce((sum, l) => sum + l.amount, 0));
            if (t.subtotal) t.subtotal = -Math.abs(t.subtotal);
            if (t.blockTotal !== undefined) t.blockTotal = -Math.abs(t.blockTotal);
        });
        result.calcTotal = -Math.abs(result.calcTotal || 0);
        if (result.statedTotal) result.statedTotal = -Math.abs(result.statedTotal);
        result.isCredit = true;
        result.creditByTitle = true;
        log('Credit note by its title: amounts turned negative');
        return result;
    }

    function parseInvoiceRows(rows, imageHashes, opts) {
        const result = readInvoiceRows(rows, imageHashes, opts);
        // where this creditor was shown to print its number goes before the general rules
        const seq = String((opts && opts.creditorSeq) || (result.creditor && result.creditor.seq) || '');
        const learned = seq && INVOICE_SPOTS[seq] ? readSpot(rows, INVOICE_SPOTS[seq]) : '';
        if (learned) { result.invoiceNo = learned; result.invoiceNoLearned = true; }
        return saysCreditNote(rows) ? asCreditNote(result) : result;
    }

    function readInvoiceRows(rows, imageHashes, opts) {
        const generic = readGeneric(rows, imageHashes);
        /* A layout taught for this creditor goes first when it adds up, or
           when the ordinary reading does not either. The creditor is the one
           recognised, or the one picked in the import window. */
        const seq = String((opts && opts.creditorSeq) || (generic.creditor && generic.creditor.seq) || '');
        const tpl = seq && LAYOUT_TEMPLATES[seq];
        if (!tpl || (opts && opts.noLayout)) return generic;
        let taught = null;
        try { taught = parseWithLayout(rows, tpl, generic); } catch (e) { log('Taught layout failed: ' + e.message); }
        if (taught && (taught.confidence === 'exact' || generic.confidence !== 'exact')) return taught;
        if (taught) generic.layoutNote = 'De aangeleerde opmaak van deze crediteur klopte hier niet met het totaal; de factuur is op de gewone manier gelezen.';
        return generic;
    }

    function readGeneric(rows, imageHashes) {
        const first = parseInvoiceRowsOnce(rows, imageHashes);
        if ((first.transports || []).some(t => t.lines.length)) return first;
        let second;
        WHOLE_AMOUNTS = true;
        try { second = parseInvoiceRowsOnce(rows, imageHashes); }
        catch (e) { log('Whole-amount reading failed: ' + e.message); }
        finally { WHOLE_AMOUNTS = false; }
        if (second && second.confidence === 'exact' && second.transports.some(t => t.lines.length)) {
            second.wholeAmounts = true;
            log('Read with whole amounts (no decimals on the document)');
            return second;
        }
        return first;
    }

    function parseInvoiceRowsOnce(rows, imageHashes) {
        const text = rows.map(r => r.raw).join('\n');
        const marks = documentMarks(text, imageHashes);

        const groups = [];
        const parsedGroups = structuredParse(rows);
        const labelledTotals = parsedGroups.labelledTotals || [];
        const skippedVat = parsedGroups.skippedVat || [];
        /* VAT is a share of the charges, so a "VAT" amount larger than all the
           charges together is something else; it is left out of the VAT sum. */
        const netOfCharges = parsedGroups.reduce((a, g) => a + g.lines.reduce((b, l) => b + l.amount, 0), 0);
        const vatSum = round2(skippedVat.filter(v => Math.abs(v) <= Math.abs(netOfCharges) + 0.01).reduce((a, v) => a + v, 0));
        parsedGroups.forEach(g => {
            /* A carrier invoice repeats the container above every charge block;
               that is still one container, not three. Two different references
               keep them apart - those are two transports of one box - but a
               block that quotes no reference at all is no reason to split: its
               charges were then booked on their own, and the second half was
               turned away as a duplicate of the first. */
            const key = unitKey(g);
            const same = key && groups.find(x => unitKey(x) === key && (!x.ref || !g.ref || x.ref === g.ref));
            if (same) {
                same.lines.push(...g.lines);
                if (!same.ref && g.ref) same.ref = g.ref;
                if (g.blockTotal !== undefined) same.blockTotal = round2((same.blockTotal || 0) + g.blockTotal);
            } else groups.push(g);
        });

        let statedTotal = null;

        /* A carrier often staples a notice or a specification behind the invoice
           that restates the same amounts - an OOCL reefer power notice repeats
           its 60,00 four times, on its own rows, and the invoice came to 180,00.
           When the charges together match no total the document states, but the
           charges off one sheet do match a total printed on that same sheet,
           that sheet is the invoice and the rest is the annex. Nothing happens
           unless the document is already not adding up, so a genuine second page
           of charges is never thrown away over this. */
        const totalStated = v => labelledTotals.some(t => Math.abs(t.value - v) < 0.02);
        const sheetsInPlay = [...new Set(groups.flatMap(g => g.lines.map(l => l.sheet)).filter(Boolean))];
        if (labelledTotals.length && sheetsInPlay.length > 1) {
            const sumOf = sheet => round2(groups.reduce((a, g) =>
                a + g.lines.filter(l => l.sheet === sheet).reduce((b, l) => b + l.amount, 0), 0));
            const everything = round2(groups.reduce((a, g) => a + g.lines.reduce((b, l) => b + l.amount, 0), 0));
            if (!totalStated(everything)) {
                const invoiceSheet = sheetsInPlay.find(sheet => {
                    const sum = sumOf(sheet);
                    return sum !== 0 && labelledTotals.some(t => t.sheet === sheet && Math.abs(t.value - sum) < 0.02);
                });
                if (invoiceSheet !== undefined) {
                    log(`Charges taken from sheet ${invoiceSheet} only; ${sheetsInPlay.length - 1} more sheet(s) restate them`);
                    groups.forEach(g => { g.lines = g.lines.filter(l => l.sheet === invoiceSheet); });
                }
            }
        }

        /* A grand total often sits at the bottom of the last block and gets read
           as one more charge. It gives itself away: it equals everything else
           added together, so the sum including it is exactly twice its value. */
        const allLines = () => groups.flatMap(g => g.lines);
        const distinct = [...new Set(allLines().map(l => l.amount))].sort((a, b) => b - a);
        for (const v of distinct) {
            const rest = round2(allLines().filter(l => Math.abs(l.amount - v) > 0.001)
                                          .reduce((s, l) => s + l.amount, 0));
            if (Math.abs(rest) > 0 && Math.abs(rest - v) < 0.02) {
                // v equals everything else together, so every line showing v is a
                // total line - invoices often print it twice (net and payable).
                statedTotal = v;
                groups.forEach(g => { g.lines = g.lines.filter(l => Math.abs(l.amount - v) > 0.001); });
                break;
            }
        }
        groups.forEach(g => {
            const t = peelTotals(g);
            g.subtotal = t.length ? t[t.length - 1] : null;
            g.total = round2(g.lines.reduce((sum, l) => sum + l.amount, 0));
        });

        let calcTotal = round2(groups.reduce((sum, g) => sum + g.total, 0));
        /* The tax annex in another currency (Maersk: DKK) is left out of the
           charges already; leave it out here too, or its total becomes "the
           amount the document names" and the check fails on a correct read. */
        const mainCurrency = dominantCurrency(rows);
        const inMainCurrency = row => {
            if (!mainCurrency) return true;
            const cs = new Set((row.raw.match(CURRENCY_RE) || []).map(c => c.toUpperCase()));
            return !cs.size || cs.has(mainCurrency);
        };
        const moneyOnPage = rows.filter(inMainCurrency).flatMap(moneyCellsOf).map(m => m.value);
        const matches = v => moneyOnPage.some(x => Math.abs(x - v) < 0.02);

        /* Multi-page invoices repeat their lines - a summary page, a copy, a tax
           specification. If the total we read is not on the page but the total
           after removing repeats is, the repeats were duplicates. Only then do we
           drop them, so a genuine twice-charged line is never silently removed. */
        if (!matches(calcTotal)) {
            const deduped = groups.map(g => {
                const seen = new Set();
                const lines = g.lines.filter(l => {
                    const key = l.desc + '|' + l.amount;
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                });
                return Object.assign({}, g, { lines, total: round2(lines.reduce((s, l) => s + l.amount, 0)) });
            });
            const dedupTotal = round2(deduped.reduce((sum, g) => sum + g.total, 0));
            if (dedupTotal !== calcTotal && matches(dedupTotal)) {
                log(`Repeated lines removed: ${money(calcTotal)} -> ${money(dedupTotal)}`);
                groups.length = 0;
                deduped.forEach(g => groups.push(g));
                calcTotal = dedupTotal;
            }
        }

        /* A transport can be left with nothing: its only charge turns out to be
           the invoice total, or a repeat of a line already counted. What remains
           is a container with no charges, and booking that wrote an empty line
           of 0,00 onto a real shipment. */
        for (let i = groups.length - 1; i >= 0; i--) {
            if (!groups[i].lines.length) {
                log(`Dropping ${unitKey(groups[i]) || groups[i].ref || 'a transport'}: no charges left on it`);
                groups.splice(i, 1);
            }
        }

        /* One block of charges, and a list of boxes: Maersk bills a B/L with two
           containers as one table - "Container Protect Essential 2 CNT 28.00",
           "Terminal Handling Service 2 CNT 385.00" - and names the containers
           underneath, on rows of their own without an amount. The block then
           opened without a container, and the first container on the page was
           handed the whole invoice. Every container is its own shipment in
           FitOn, so the block is dealt out over all of them: a quantity that is
           a multiple of the number of boxes is divided (two at 385,00 is one
           each), and any other line - the one documentation fee - is shared in
           equal parts, marked (1/2) on its description. The parts still add up
           to the invoice. A block whose own rows name a container is that
           container's and is left alone. */
        const listedBoxes = [...new Set((parsedGroups.listedUnits || [])
            .filter(u => u.kind === 'container').map(u => u.value))];
        if (groups.length === 1 && listedBoxes.length >= 2
            && (!groups[0].container || listedBoxes.includes(groups[0].container))
            && !groups[0].lines.some(l => l.isTransportRow)) {
            const block = groups[0];
            const n = listedBoxes.length;
            const parts = listedBoxes.map(box => Object.assign({}, block, {
                container: box, unit: { kind: 'container', value: box }, lines: [], sharedWith: listedBoxes.filter(b => b !== box)
            }));
            block.lines.forEach(l => {
                const wholeQty = Math.abs(l.qty * 1000 - Math.round(l.qty * 1000)) < 1e-6 && l.qty >= n && Math.round(l.qty) % n === 0;
                if (wholeQty) {
                    const qty = l.qty / n;
                    parts.forEach(p => p.lines.push(Object.assign({}, l, { qty: round3(qty), amount: round2(qty * l.unitPrice) })));
                    return;
                }
                const share = round2(l.amount / n);
                parts.forEach((p, i) => {
                    // the last part takes the rounding, so the shares add up to the line
                    const amount = i === n - 1 ? round2(l.amount - share * (n - 1)) : share;
                    p.lines.push(Object.assign({}, l, { desc: `${l.desc} (${i + 1}/${n})`, qty: 1, unitPrice: amount, amount }));
                });
            });
            parts.forEach(p => { p.total = round2(p.lines.reduce((sum, l) => sum + l.amount, 0)); p.subtotal = null; });
            log(`One block of charges for ${n} containers: divided over ${listedBoxes.join(', ')}`);
            groups.length = 0;
            parts.forEach(p => groups.push(p));
        }

        // Any money value anywhere that equals the sum of everything we read is
        // the invoice total, whatever it is called on the page.
        const allMoney = moneyOnPage;
        const matchTotal = allMoney.find(v => Math.abs(v - calcTotal) < 0.02);
        /* No subtotal printed, only the total including VAT: the charges plus
           the VAT we skipped must then add up to it. */
        const matchGross = vatSum ? allMoney.find(v => Math.abs(v - (calcTotal + vatSum)) < 0.02) : undefined;
        if (matchTotal !== undefined) statedTotal = round2(matchTotal);
        else if (matchGross !== undefined) statedTotal = calcTotal;
        else {
            // Otherwise the largest value that is not one of the charges is the
            // most likely total - reported, never silently trusted.
            const charges = new Set(groups.flatMap(g => g.lines.map(l => l.amount)));
            const candidates = allMoney.filter(v => !charges.has(v));
            if (candidates.length) statedTotal = round2(Math.max(...candidates));
        }

        /* The number standing beside its label. Cosco boxes "INVOICE NO." in
           the header with the number to its right, on a baseline a point and a
           half higher - another row to us - while the cargo description further
           down quotes the shipper's own "INVOICE NO: 912601382" inline. Read as
           flat text, that inline one was found first. A cell that is exactly
           the label, with an invoice number as the next cell on the same line
           of the page, is what the document itself calls its invoice number,
           so it comes before any pattern in the text. Pasted text has no
           positions (every row at y 0), so there only the row itself counts. */
        const besideLabel = (labelRe, valueRe) => {
            for (let i = 0; i < rows.length; i++) {
                const label = rows[i].cells.find(c => labelRe.test(c.text.trim()));
                if (!label) continue;
                const beside = [];
                for (let k = i - 2; k <= i + 2; k++) {
                    const r = rows[k];
                    if (!r) continue;
                    if (k !== i && (!r.y || Math.abs(r.y - rows[i].y) > 2.5)) continue;
                    r.cells.forEach(c => { if (c.x > label.x + 1) beside.push(c); });
                }
                // Yang Ming sets "Invoice No.   :   1420429B" with the colon in a cell of its own
                const next = beside.sort((a, b) => a.x - b.x).find(c => !/^[:\-–.]+$/.test(c.text.trim()));
                const value = next ? invoiceValue(next.text) : '';
                if (value && valueRe.test(value)) return value;
            }
            return '';
        };
        let invoiceNo = besideLabel(INVOICE_LABEL, /^[A-Z0-9][A-Z0-9\/-]{4,}$/);
        if (invoiceNo && (!/\d{3}/.test(invoiceNo) || /^[A-Z]{2}\d{9}B\d{2}$/i.test(invoiceNo))) invoiceNo = '';

        /* Hapag-Lloyd sets its title as spaced capitals: "I N V O I C E  NO.:".
           Spaced words are closed up for this search only. */
        const flatText = text.replace(/\b(?:[A-Z] ){3,}[A-Z]\b/g, w => w.replace(/ /g, ''));
        if (!invoiceNo) invoiceNo = String(firstMatch(flatText, [
            /Factuurnr\.?:?\s*([A-Z0-9\/-]{4,})/i,
            /Factuurnummer\s*:?\s*([A-Z0-9\/-]{4,})/i,
            /Invoice\s*(?:no|nr|number)\.?\s*:?\s*([A-Z0-9\/-]{4,})/i,
            /Document\s*N[°o]\s*:?\s*([A-Z0-9\/-]{4,})/i,
            /\bRechnungs?-?(?:nummer|nr\.?)\s*:?\s*([A-Z0-9\/-]{4,})/i,
            /\bRechnung\s+Nr\.?\s*:?\s*([A-Z0-9\/-]{4,})/i,
            /\bFacture\s*n[°o]\.?\s*:?\s*([A-Z0-9\/-]{4,})/i,
            /\bINVOICE\b[^\n]{0,20}?\b([A-Z]{2}\d{6,}[A-Z]?)\b/,
            /\bINVOICE\b\s*(?:ORIGINAL|COPY|DUPLICATE)?\s*\n?\s*([A-Z]{2,4}\d{6,}[A-Z]?)\b/i,
            // value printed before its label
            /\b((?!NL\d{9}B\d{2})[A-Z0-9][A-Z0-9\/-]{4,})\s*\n?\s*Factuurnummer\b/i,
            /\b((?!NL\d{9}B\d{2})[A-Z0-9][A-Z0-9\/-]{4,})\s*\n?\s*Invoice\s*(?:no|number)\b/i,
            /\b((?!NL\d{9}B\d{2})[A-Z0-9][A-Z0-9\/-]{4,})\s*\n?\s*Document\s*N[°o]/i,
            // "Please quote on payment: NL260917824I 1001467713"
            /quote on payment\s*:?\s*([A-Z0-9][A-Z0-9\/-]{4,})/i,
            /(?:vermeld|quote|reference)\D{0,18}([A-Z]{2}\d{6,}[A-Z]?)\b/i
        ]) || '').trim();

        // Whatever matched has to look like an invoice number: it carries digits
        // and is not a VAT number or a stray word from the layout.
        if (invoiceNo && (!/\d{3}/.test(invoiceNo) || /^[A-Z]{2}\d{9}B\d{2}$/i.test(invoiceNo))) invoiceNo = '';

        if (!invoiceNo) {
            /* Two rows down as well: ONE prints "INVOICE NUMBER", then the
               addressee's line from the column beside it, then the number. */
            invoiceNo = valueNearLabel(rows, INVOICE_LABEL, /^[A-Z0-9][A-Z0-9\/-]{4,}$/, 2);
            if (invoiceNo && (!/\d{3}/.test(invoiceNo) || /^[A-Z]{2}\d{9}B\d{2}$/i.test(invoiceNo))) invoiceNo = '';
        }

        if (!invoiceNo) {
            /* The word INVOICE as a title, with the number printed a few lines
               lower in the same column (CMA CGM puts the B/L line in between). */
            invoiceNo = valueNearLabel(rows, /^(invoice|factuur|facture|rechnung)$/i,
                                       /^[A-Z]{2,4}\d{6,}[A-Z]?$/, 3);
            if (invoiceNo && /^[A-Z]{2}\d{9}B\d{2}$/i.test(invoiceNo)) invoiceNo = '';
        }

        if (!invoiceNo) {
            // Some layouts put the word "Factuur" on one line and the number on
            // the next, with no label at all.
            const near = /^\s*(?:factuur|invoice)\s*$[\r\n]+\s*([A-Z0-9][A-Z0-9\/-]{4,})\s*$/im.exec(text);
            if (near) invoiceNo = near[1];
        }

        /* Whatever route found it, an invoice number contains digits and is not
           our own VAT number or a word from the layout such as "ORIGINAL". */
        if (invoiceNo && (!/\d{3}/.test(invoiceNo) || /^[A-Z]{2}\d{9}B\d{2}$/i.test(invoiceNo))) invoiceNo = '';

        // A labelled reference beats a loose number anywhere on the page.
        /* A payment reference is the invoice number again (Maersk: "PAYMENT
           REFERENCE 7556428189"), so it is never the dossier. */
        // 4003... is a FitOn invoice file, not a shipment: nothing to search on
        const notInvoice = v => v && v !== invoiceNo && !(invoiceNo && invoiceNo.includes(v)) && !/^400\d{7}$/.test(v);
        let labelledRef = [...text.matchAll(/(payment\s+)?(?:Dossiernummer|Dossier|Referentie|Our ref|Your ref|Reference|Shipment)\D{0,14}(\d{9,11})/gi)]
                .filter(m => !m[1] && notInvoice(m[2])).map(m => [m[0], m[2]])[0]
            || [...text.matchAll(/\b(\d{9,11})\s*\n?\s*(?:Dossiernummer|Dossier|Referentie)\b/gi)]
                .filter(m => notInvoice(m[1]))[0];
        if (!labelledRef) {
            const near = valueNearLabel(rows, /^(dossiernummer|dossier|referentie|your ref\.?|reference)\s*:?$/i, /^\d{9,11}$/);
            if (near && notInvoice(near)) labelledRef = [near, near];
        }
        /* Our own shipment id beats any other reference: it is exactly what the
           Search page looks up. Only used when the document names one shipment -
           with several, each group keeps what stands on its own rows. */
        const shipmentIds = [...new Set([...text.matchAll(SHIPMENT_ID_RE)].map(m => m[1]).filter(notInvoice))];
        const pageShipment = shipmentIds.length === 1 ? shipmentIds[0] : '';

        /* A unit named once in the header covers the document when it holds a
           single transport - the waybill of an air invoice, the trailer of a road
           one. A container keeps its old reach: every group without one. */
        const docUnit = unitIn(text);
        const docModality = modalityFromWords(text);
        /* A container named once in the header stands for the whole document -
           but only where no block named one of its own. On a specification where
           every block carries its own container, the block that carries a
           trailer instead would otherwise be handed the first container on the
           page and looked up as that shipment. */
        /* One container on the whole document, and a block of charges above
           the line that names it: Hapag-Lloyd puts "ADMIN FEE DEST" before
           "HLBU 9066045" and the rest of the charges after it. With a single
           box there is nothing else the first block could belong to. */
        const distinctContainers = new Set(groups.map(g => g.container).filter(Boolean));
        const mayInherit = groups.length === 1 || !groups.some(g => g.container)
            || (docUnit && docUnit.kind === 'container' && distinctContainers.size === 1 && distinctContainers.has(docUnit.value));
        groups.forEach(g => {
            if (!g.ref && pageShipment) g.ref = pageShipment;
            if (!g.ref && labelledRef) g.ref = labelledRef[1];
            if (docUnit && docUnit.kind === 'container' && !g.container && mayInherit) g.container = docUnit.value;
            if (docUnit && !g.unit && mayInherit && (docUnit.kind === 'container' || groups.length === 1)) g.unit = docUnit;
            g.modality = modalityOf(g, docModality);
        });
        /* Handed the same container, two blocks are one transport - the merge
           above ran before the container was handed down. */
        for (let i = groups.length - 1; i > 0; i--) {
            const key = unitKey(groups[i]);
            const first = key && groups.slice(0, i).find(x => unitKey(x) === key && (!x.ref || !groups[i].ref || x.ref === groups[i].ref));
            if (first) {
                first.lines.push(...groups[i].lines);
                if (!first.ref) first.ref = groups[i].ref;
                // the totals were struck before this merge; the joined block gets its own
                first.total = round2(first.lines.reduce((sum, l) => sum + l.amount, 0));
                groups.splice(i, 1);
            }
        }

        const isCredit = groups.length > 0 && groups.every(g => g.lines.every(l => l.amount < 0)) ;
        /* A block whose heading states its own total must add up to it, or a
           line has gone to the wrong shipment - which the grand total alone
           would never show. */
        const blockMismatch = groups
            .filter(g => g.blockTotal !== undefined && Math.abs(g.total - g.blockTotal) >= 0.02)
            .map(g => ({ label: g.container || (g.unit && g.unit.value) || g.ref || 'Een zending', total: g.total, blockTotal: g.blockTotal }))[0] || null;
        let confidence = 'none', note = '';
        if (!groups.length) {
            note = 'Geen kostenregels herkend in dit document.';
        } else if (statedTotal === null) {
            confidence = 'unverified';
            note = 'Geen totaal gevonden om tegen te controleren.';
        } else if (Math.abs(calcTotal - statedTotal) < 0.02 && blockMismatch) {
            confidence = 'mismatch';
            note = `${blockMismatch.label}: de regels tellen op tot ${money(blockMismatch.total)}, de kop van die zending noemt `
                 + `${money(blockMismatch.blockTotal)}. Controleer welke regels bij welke zending horen.`;
        } else if (Math.abs(calcTotal - statedTotal) < 0.02) {
            const lineCount = groups.reduce((n, g) => n + g.lines.length, 0);
            const totalRowAgrees = labelledTotals.some(t => Math.abs(t.value - statedTotal) < 0.02);
            if (lineCount === 1 && Math.abs(groups[0].lines[0].amount - statedTotal) < 0.02 && !totalRowAgrees) {
                // Could be a one-charge invoice, or the total read as a charge.
                // Nothing in the document distinguishes the two, so do not claim
                // it is verified.
                confidence = 'unverified';
                note = 'Er is één bedrag herkend en dat is meteen het totaal — controleer of dit klopt.';
            } else {
                confidence = 'exact';
            }
        } else {
            confidence = 'mismatch';
            note = `De herkende regels tellen op tot ${money(calcTotal)}, het document noemt ${money(statedTotal)} `
                 + `(verschil ${money(round2(calcTotal - statedTotal))}).`;
        }

        return {
            transports: groups, statedTotal, calcTotal, invoiceNo,
            confidence, note, isCredit, skippedVat: vatSum, marks,
            creditor: detectCreditor(text) || creditorByMarks(marks)
        };
    }

    /* =========================================================================
       GEMINI READS ALONG
       -------------------------------------------------------------------------
       With Gemini switched on (Instellingen > Gemini), every document read in
       also goes to Gemini, through the service worker, which holds the key.
       Its answer is put in the same shape as our own reading, checked the same
       way, and compared with it per transport:
         - the same          -> our reading stays, "Gemini leest hetzelfde"
         - different, and Gemini's reading holds (adds up to the total that is
           printed, every amount and every container on the document)
                             -> Gemini's reading is used, the differences shown
         - different, and it does not hold -> our reading stays, and why
       A scanned PDF, without text for our parser, is read by Gemini alone and
       can only be checked for adding up. Either reading can be chosen by hand.
       ========================================================================= */
    let GEMINI_ON = false;
    /* Reading along always, or only when there is reason to doubt our own
       reading (Instellingen > Gemini > Facturen meelezen, "doubt" by default):
       the free allowance does not stretch to every invoice. */
    let GEMINI_ALWAYS = false;
    /* Creditors for which Gemini has once read exactly what we read: a later
       invoice of theirs that adds up needs no second reader. */
    let GEMINI_TRUSTED = {};
    function watchGeminiSetting() {
        const apply = g => { GEMINI_ON = !!(g && g.enabled && g.apiKey); GEMINI_ALWAYS = !!(g && g.alongside === 'always'); };
        try {
            chrome.storage.local.get(['gemini', 'geminiTrusted'], d => { apply(d && d.gemini); GEMINI_TRUSTED = (d && d.geminiTrusted) || {}; });
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area === 'local' && changes.gemini) apply(changes.gemini.newValue);
                if (area === 'local' && changes.geminiTrusted) GEMINI_TRUSTED = changes.geminiTrusted.newValue || {};
            });
        } catch (e) { log('Gemini setting unavailable', String(e.message || e)); }
    }

    function geminiAsk(doc) {
        return new Promise((resolve, reject) => {
            try {
                chrome.runtime.sendMessage({ type: 'geminiRead', doc }, res => {
                    const err = chrome.runtime.lastError;
                    if (err) return reject(new Error(err.message));
                    if (!res || !res.ok) return reject(new Error((res && res.error) || 'geen antwoord'));
                    resolve(res.data);
                });
            } catch (e) { reject(e); }
        });
    }

    const aiNumber = v => (v === null || v === undefined || v === '' || !isFinite(Number(v))) ? null : Number(v);
    const squashId = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

    /* Gemini's answer in the shape of parseInvoiceRows' result. base is our
       own reading of the same document, for what Gemini does not give: the
       marks the sender is recognised by, and the creditor found. */
    function fromGemini(ai, text, base) {
        const docModality = modalityFromWords(text || '');
        const groups = [];
        (ai && ai.transports || []).forEach(t => {
            const cn = squashId(t.containerNumber);
            const unitC = cn ? (unitIn(cn) || (isContainerNo(cn) ? { kind: 'container', value: cn, text: cn } : null)) : null;
            const bl = squashId(t.billOfLading);
            const unit = unitC || (bl ? { kind: 'bl', value: bl, text: bl } : null);
            const ref = (String(t.shipmentNumber || '').match(/[123]002\d{6}/) || [])[0] || '';
            const lines = (t.lines || []).map(l => {
                const amount = round2(aiNumber(l.amount) || 0);
                let qty = aiNumber(l.quantity), price = aiNumber(l.unitPrice);
                if (!(qty && price !== null && Math.abs(qty * price - amount) < 0.02)) { qty = 1; price = amount; }
                return { desc: String(l.description || '').replace(/\s+/g, ' ').trim() || 'Kosten volgens factuur',
                         qty: round3(qty), unitPrice: round2(price), amount, row: '', sheet: 0, isTransportRow: false, fromGemini: true };
            }).filter(l => l.amount);
            if (!lines.length) return;
            const g = { container: unit && unit.kind === 'container' ? unit.value : '', unit, ref, heading: '', lines, containers: [] };
            const key = unitKey(g) || g.ref;
            const same = key && groups.find(x => (unitKey(x) || x.ref) === key);
            if (same) same.lines.push(...lines); else groups.push(g);
        });
        groups.forEach(g => {
            g.total = round2(g.lines.reduce((sum, l) => sum + l.amount, 0));
            g.subtotal = null;
            g.modality = modalityOf(g, docModality);
        });
        const supplier = (ai && ai.supplier) || {};
        let result = {
            transports: groups,
            calcTotal: round2(groups.reduce((sum, g) => sum + g.total, 0)),
            statedTotal: aiNumber(ai && ai.totalExclVat) !== null ? round2(aiNumber(ai.totalExclVat)) : null,
            invoiceNo: String((ai && ai.invoiceNumber) || '').trim(),
            isCredit: false, skippedVat: round2(aiNumber(ai && ai.vatAmount) || 0),
            marks: (base && base.marks) || [],
            creditor: (base && base.creditor)
                || detectCreditor([supplier.name, supplier.vatNumber, supplier.iban].filter(Boolean).join('\n')) || null,
            currency: String((ai && ai.currency) || '').toUpperCase().trim(),
            supplierName: String(supplier.name || ''),
            viaGemini: true
        };
        if (ai && ai.isCreditNote) {
            result = asCreditNote(result);
            result.isCredit = true;
            // printed as a negative total, or as a positive one on a credit note
            if (result.calcTotal < 0 && result.statedTotal > 0) result.statedTotal = -result.statedTotal;
        } else {
            result.isCredit = groups.length > 0 && groups.every(g => g.lines.every(l => l.amount < 0));
        }
        const st = result.statedTotal;
        result.confidence = !groups.length ? 'none' : st === null ? 'unverified'
            : Math.abs(result.calcTotal - st) < 0.02 ? 'exact' : 'mismatch';
        result.note = result.confidence === 'mismatch'
            ? `Gemini's regels tellen op tot ${money(result.calcTotal)}, het totaal is ${money(st)}.` : '';
        return result;
    }

    /* What makes Gemini's reading not good enough to take over. A language
       model can invent a line or misread a digit; with the document's text to
       hand, every amount it names must be printed there, and every container. */
    function checkGemini(p, text, own) {
        const problems = [];
        const raw = String(text || '');
        const hasText = /\d[.,]\d{2}\b/.test(raw);
        if (!p.transports.length) problems.push('Gemini vond geen kostenregels');
        if (p.currency && p.currency !== 'EUR') problems.push(`bedragen in ${p.currency}, niet in EUR`);
        if (p.statedTotal === null) problems.push('Gemini noemt geen factuurtotaal');
        else if (p.confidence !== 'exact') problems.push(`de regels tellen op tot ${money(p.calcTotal)}, het totaal is ${money(p.statedTotal)}`);
        if (hasText) {
            const printed = new Set((raw.match(/\d[\d.,]*/g) || []).map(t => parseAmount(t))
                .filter(v => isFinite(v)).map(v => Math.abs(v).toFixed(2)));
            const onPage = v => printed.has(Math.abs(v).toFixed(2));
            if (p.statedTotal !== null && !onPage(p.statedTotal)) problems.push(`het totaal ${money(p.statedTotal)} staat niet op het document`);
            const missing = p.transports.flatMap(t => t.lines).filter(l => !onPage(l.amount));
            if (missing.length) problems.push(`${missing.length === 1 ? 'een bedrag staat' : missing.length + ' bedragen staan'} niet op het document (${missing.slice(0, 3).map(l => money(l.amount)).join(', ')})`);
            /* On the document: in one piece, or found there by our own parser,
               or - a container wrapped over two lines, Hurkens' "/ MSGU" and
               "917592/6" - its letters and its digits each. */
            const flat = squashId(raw);
            const ownIds = new Set(((own && own.transports) || []).flatMap(t => [t.container, t.ref]).filter(Boolean).map(squashId));
            const printedId = id => {
                const v = squashId(id);
                if (flat.includes(v) || ownIds.has(v)) return true;
                const m = /^([A-Z]{4})(\d{7})$/.exec(v);
                return !!m && flat.includes(m[1]) && raw.replace(/\D/g, ' ').replace(/\s+/g, '').includes(m[2]);
            };
            p.transports.forEach(t => {
                [t.container, t.ref].filter(Boolean).forEach(id => {
                    if (!printedId(id)) problems.push(`${id} staat niet op het document`);
                });
            });
        } else {
            // a scan: the check digit is the only proof the container was read right
            p.transports.forEach(t => {
                if (t.container && !containerCheckDigitOk(t.container)) problems.push(`containernummer ${t.container} klopt niet (controlecijfer)`);
            });
        }
        return problems;
    }

    /* Where the two readings part, per transport. Two transports are the same
       when they share a container, unit or shipment number. */
    function compareReadings(own, ai) {
        const diffs = [];
        const ids = t => [t.container, t.unit && t.unit.value, t.ref].filter(Boolean).map(squashId);
        const label = t => transportName(t) || t.ref || 'zonder container of zending';
        const amounts = t => t.lines.map(l => round2(l.amount).toFixed(2)).sort().join('|');
        const left = (own.transports || []).slice();
        (ai.transports || []).forEach(t => {
            const mine = ids(t);
            let k = left.findIndex(o => { const theirs = ids(o); return mine.length ? mine.some(x => theirs.includes(x)) : !theirs.length; });
            if (k < 0) { diffs.push(`${label(t)} (${money(t.total)}) staat alleen in Gemini's lezing`); return; }
            const o = left.splice(k, 1)[0];
            if (Math.abs(o.total - t.total) >= 0.02) diffs.push(`${label(t)}: eigen lezing ${money(o.total)}, Gemini ${money(t.total)}`);
            else if (amounts(o) !== amounts(t)) diffs.push(`${label(t)}: zelfde totaal, andere regels (${o.lines.length} tegen ${t.lines.length})`);
        });
        left.forEach(o => diffs.push(`${label(o)} (${money(o.total)}) staat alleen in de eigen lezing`));
        // the invoice number is offered on its own, for approval (see settleGemini)
        return diffs;
    }

    function parseServiceSpec(text) {
        return parseInvoiceRows(rowsFromText(text));
    }

    // The ride (freight line) or the share of the freight (fuel line) goes
    // behind the line's own name - after the ledger is chosen, so a place on it
    // ("Delta", "Container Services") never picks one.
    const DESC_MAX = 256;
    function withRoute(desc, line) {
        const detail = line && (line.route || line.share);
        if (!detail || !desc.includes(line.desc)) return desc;
        const full = `${desc} - ${detail}`;
        return full.length <= DESC_MAX ? full : full.slice(0, DESC_MAX - 3).replace(/[\s,]+\S*$/, '') + '...';
    }

    function buildSpecItems(transport, o) {
        /* Waiting hours announced ahead: hours x rate, its own description
           (VERWACHTE KOSTEN - ...), whatever the description setting or "one
           line" says - those are for invoices. */
        if (transport.expectedOnly) {
            return transport.lines.map(l => {
                const led = ledgerForSpecLine(l.desc, l);
                return { ledgerId: led.id, ledgerName: led.name, desc: l.desc, qty: l.qty, price: l.unitPrice,
                         group: 'Specificatie', creditorSeq: o.creditorSeq || null, creditorName: o.creditorName || '' };
            });
        }
        const items = [];
        const who = transportName(transport);
        const ref = [o.invoiceNo, who].filter(Boolean).join(' ').trim();
        const describe = base => (o.descMode === 'invoiceOnly' ? (o.invoiceNo || base)
                                : o.descMode === 'invoice' ? ref
                                : o.descMode === 'both' ? `${ref} - ${base}` : base);

        if (o.combine) {
            /* One line for the lot, on the ledger all its charges share - the
               miscellaneous ledger only when they differ. */
            const ledgers = transport.lines.map(l => ledgerForSpecLine(l.desc, l));
            const shared = ledgers.length && ledgers.every(l => l.id === ledgers[0].id) ? ledgers[0] : LEDGER.misc;
            items.push({
                ledgerId: shared.id, ledgerName: shared.name,
                desc: describe(transport.lines.length === 1 ? transport.lines[0].desc : 'Kosten volgens factuur'),
                qty: 1.000, price: transport.total,
                group: 'Specificatie', creditorSeq: o.creditorSeq || null, creditorName: o.creditorName || ''
            });
        } else {
            transport.lines.forEach(l => {
                const led = ledgerForSpecLine(l.desc, l);
                items.push({
                    ledgerId: led.id, ledgerName: led.name,
                    desc: withRoute(describe(l.desc), l), qty: l.qty, price: l.unitPrice,
                    group: 'Specificatie', guessedLedger: guessedLine(l),
                    creditorSeq: o.creditorSeq || null, creditorName: o.creditorName || ''
                });
            });
        }
        return items;
    }

    /* =========================================================================
       COST DIALOG - carrier template + invoice number
       ========================================================================= */
    function buildCostItems(o) {
        const items = [];
        const ctr = Math.max(1, Math.round(o.containers || 1));
        const carrier = CARRIERS.find(c => c.key === o.carrier);
        const type = CONTAINER_TYPES.find(t => t.key === o.containerType);
        const label = `${carrier ? carrier.name : ''} ${type ? type.label : ''}`.trim();

        const describe = base => {
            if (o.descMode === 'invoice') return o.invoiceNo || base;
            if (o.descMode === 'both') return o.invoiceNo ? `${o.invoiceNo} - ${base}` : base;
            return base;
        };

        const creditorSeq = (o.setCreditor !== false && carrier && carrier.creditorSeq) ? carrier.creditorSeq : null;
        const creditorName = carrier ? carrier.name : '';

        const chosen = CARRIER_CHARGES
            .map(ch => ({ ch, amount: (o.amounts && o.amounts[ch.key]) || 0 }))
            .filter(x => x.amount > 0);

        if (o.combine) {
            const total = chosen.reduce((sum, x) => sum + x.amount, 0);
            if (total > 0) {
                items.push({
                    ledgerId: LEDGER.thc.id, ledgerName: LEDGER.thc.name,
                    desc: describe(`THC ${label}`), qty: ctr, price: round2(total),
                    group: 'Carrier', creditorSeq, creditorName
                });
            }
        } else {
            chosen.forEach(x => items.push({
                ledgerId: x.ch.ledger.id, ledgerName: x.ch.ledger.name,
                desc: describe(x.ch.desc), qty: ctr, price: round2(x.amount),
                group: 'Carrier', creditorSeq, creditorName
            }));
        }

        (o.extraLines || []).forEach(line => {
            if (!line.amount) return;
            items.push({
                ledgerId: LEDGER.misc.id, ledgerName: LEDGER.misc.name,
                desc: describe(line.desc || 'Overige kosten'), qty: 1.000,
                price: round2(line.amount), group: 'Overig'
            });
        });

        return items;
    }

    /* Several invoices at once: a stack of container notes from the same carrier
       is the normal case, and reading them in one at a time means retyping the
       booking settings for every one. Each document keeps its own invoice
       number, creditor and totals check - they are never shared - and the
       shipments of all of them are booked in a single run. */
    function showSpecImportModal(callback) {
        if (document.querySelector('.fip-overlay')) return;

        let prefs = {};
        try { prefs = JSON.parse(localStorage.getItem('fiton_spec_prefs') || '{}'); } catch (e) {}

        const CREDITOR_OPTIONS = CREDITORS.slice().sort((a, b) => a.name.localeCompare(b.name))
            .map(c => `<option value="${esc(c.seq)}" data-name="${esc(c.name)}">${esc(c.name)} (${esc(c.seq)})</option>`).join('');

        const overlay = document.createElement('div');
        overlay.className = 'fip-overlay fip-root';
        overlay.innerHTML = `
        <div class="fip-modal">
            <div class="fip-modal-head">
                <div>
                    <h3>Facturen inlezen</h3>
                    <p>Sleep er één of meer PDF's in — de extensie leest per factuur wie hem stuurde, welke kosten erop staan en bij welke zending ze horen</p>
                </div>
                <button class="fip-modal-close" id="spec-cancel" title="Sluiten (Esc)">&times;</button>
            </div>

            <div class="fip-modal-body">
                <div class="fip-card">
                    <div class="fip-card-title">Documenten <span class="fip-count" id="spec-doccount">0</span></div>
                    <div class="fip-drop" id="spec-drop">
                        <div class="fip-drop-icon">📄</div>
                        <div><b>Sleep hier je facturen</b> of <label class="fip-drop-link">kies bestanden<input type="file" id="spec-file" accept=".pdf,.txt,.msg" multiple hidden></label></div>
                        <div class="fip-hint">Meerdere tegelijk mag: een stapel containernota's van dezelfde rederij gaat in één keer. Elke leverancier en elke vervoerswijze — rederij, transporteur, spoor, luchtvracht, koelhuis, keurpunt. PDF wordt direct gelezen, geen OCR en geen upload.</div>
                    </div>
                    <div id="spec-docs"></div>
                    <details class="fip-details">
                        <summary>of tekst plakken</summary>
                        <textarea id="spec-text" class="fip-textarea" rows="4"
                            placeholder="Plak hier de tekst van de factuur…"></textarea>
                    </details>
                    <div class="fip-hint" id="spec-status">Nog geen factuur ingelezen.</div>
                </div>

                <div class="fip-banner" id="spec-confidence" style="display:none;"></div>

                <div class="fip-card" id="spec-result-card" style="display:none;">
                    <div class="fip-card-title">Gevonden kosten <span class="fip-count" id="spec-count">0</span></div>
                    <div class="fip-scroll"><table class="fip-table" id="spec-table"></table></div>
                    <div class="fip-hint">Klopt een regel niet? Klik ✎ om de omschrijving, het grootboek of het bedrag aan te passen, of verwijder de regel. Het totaal wordt daarna opnieuw tegen de factuur gecontroleerd.</div>
                </div>

                <div class="fip-card">
                    <div class="fip-card-title">Boeken</div>
                    <div class="fip-grid">
                        <div class="fip-field">
                            <label>Omschrijving</label>
                            <select id="spec-descmode">
                                <option value="both" ${(prefs.descMode || 'both') === 'both' ? 'selected' : ''}>Factuur + zending + kostensoort</option>
                                <option value="invoice" ${prefs.descMode === 'invoice' ? 'selected' : ''}>Alleen factuur + zending</option>
                                <option value="invoiceOnly" ${prefs.descMode === 'invoiceOnly' ? 'selected' : ''}>Alleen factuurnummer</option>
                                <option value="name" ${prefs.descMode === 'name' ? 'selected' : ''}>Alleen kostensoort</option>
                            </select>
                            <div class="fip-hint">Factuurnummer en crediteur staan per document hierboven.</div>
                        </div>
                    </div>
                    <div class="fip-checklist" style="margin-top:10px;">
                        <label class="fip-check"><input type="radio" name="spec-combine" value="split" ${prefs.combine ? '' : 'checked'}>
                            <span>Aparte regel per kostensoort</span></label>
                        <label class="fip-check"><input type="radio" name="spec-combine" value="combine" ${prefs.combine ? 'checked' : ''}>
                            <span>Eén totaalregel per zending</span></label>
                    </div>
                    <div class="fip-checklist" style="margin-top:8px;">
                        <label class="fip-check"><input type="checkbox" id="spec-ignore-existing">
                            <span>Ook boeken als dezelfde bedragen al op de zending staan</span></label>
                    </div>
                    <div class="fip-hint">Uit (standaard): een zending waar het factuurnummer, het factuurtotaal of alle bedragen al op staan, wordt overgeslagen en in het eindrapport gemeld.</div>
                </div>
            </div>

            <div class="fip-modal-foot">
                <label class="fip-check" id="spec-override-wrap" style="display:none; margin:0 8px 0 0;">
                    <input type="checkbox" id="spec-override"><span style="font-size:11.5px;">Toch boeken</span>
                </label>
                <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" id="spec-copy">Overzicht kopiëren</button>
                <div class="fip-foot-total">
                    <span id="spec-sel-label">Geen zending gekozen</span>
                    <strong id="spec-sel-total">${money(0)}</strong>
                </div>
                <button type="button" class="fip-btn fip-btn-primary" id="spec-submit" disabled>Boek selectie</button>
            </div>
        </div>`;

        document.body.appendChild(overlay);
        enableModalResize(overlay, 'fiton_modal_size_spec');

        const $ = id => document.getElementById(id);

        /* One entry per document read in. Nothing here is shared between them:
           two invoices from the same carrier still each carry their own number. */
        let docs = [];
        let docSeq = 0;
        /* Dropping a second stack while the first is still being read must not
           throw it away, so reads queue behind each other. */
        let reading = Promise.resolve();

        // The shipment reference on the page tells us which container to pick.
        const pageText = (document.body && document.body.innerText) || '';

        const docTransports = () => docs.reduce((all, d) => all.concat(
            (d.parsed.transports || []).map(tr => ({ doc: d, tr }))), []);
        const chosenPairs = () => docTransports().filter(p => p.tr.pick);
        const docTotal = d => (d.parsed.transports || []).reduce((a, tr) => a + tr.total, 0);

        /* ---------- reading documents ---------- */

        function makeDoc(name, kind, parsed, file) {
            docSeq++;
            const d = {
                id: 'd' + docSeq, name, kind, parsed, file: file || null,
                invoiceNo: parsed.invoiceNo || '',
                creditorSeq: parsed.creditor ? parsed.creditor.seq : '',
                creditorName: parsed.creditor ? parsed.creditor.name : '',
                creditorHint: parsed.creditor
                    ? (parsed.creditor.viaKind
                        ? `Herkend aan ${MARK_LABEL[parsed.creditor.viaKind]}: ${parsed.creditor.name}`
                        : `Herkend: ${parsed.creditor.name}`)
                    : ((parsed.marks && parsed.marks.length)
                        ? 'Niet herkend — kies de crediteur zelf; dezelfde afzender wordt daarna vanzelf herkend'
                        : 'Niet herkend — kies de crediteur zelf')
            };
            applyLearnedLedgers(d);
            /* Is one of these the shipment already open? Then tick just that one;
               otherwise tick the lot, which is what a stack of notes is for. */
            const onThisPage = tr => [tr.ref, transportName(tr)].some(v => v && pageText.includes(v));
            const anyOnPage = (parsed.transports || []).some(onThisPage);
            (parsed.transports || []).forEach(tr => {
                tr.onPage = onThisPage(tr);
                tr.pick = anyOnPage ? tr.onPage : true;
            });
            return d;
        }

        function addFiles(fileList) {
            const files = [...(fileList || [])];
            if (!files.length) return;
            reading = reading.then(() => readFiles(files)).catch(e => log('Reading failed', String(e.message || e)));
        }

        async function readFiles(files) {
            let failed = 0;
            for (let i = 0; i < files.length; i++) {
                const file = files[i];
                /* An Outlook mail: its attachments take its place. PDFs are
                   read as documents; the rest (a CMR as a photo or scan)
                   travels along with them, for the E-documents. */
                if (/\.msg$/i.test(file.name)) {
                    try {
                        const mail = window.FitOnMsg.read(await file.arrayBuffer());
                        const pdfs = mail.attachments.filter(a => /\.pdf$/i.test(a.name) || a.mime === 'application/pdf');
                        const others = mail.attachments.filter(a => !pdfs.includes(a));
                        const unpacked = pdfs.map(a => {
                            const f = new File([a.bytes], a.name, { type: 'application/pdf' });
                            f.fromMail = { subject: mail.subject, others, pdfs };
                            return f;
                        });
                        log(`${file.name}: ${mail.attachments.length} bijlage(n), ${pdfs.length} PDF`);
                        if (!unpacked.length) {
                            docs.push(Object.assign(makeDoc(file.name, 'file', { transports: [] }, null),
                                { size: file.size, error: 'Geen PDF in deze mail.' }));
                            failed++;
                        }
                        files.splice(i + 1, 0, ...unpacked);
                    } catch (err) {
                        docs.push(Object.assign(makeDoc(file.name, 'file', { transports: [] }, null),
                            { size: file.size, error: 'Mail lezen mislukt: ' + err.message }));
                        failed++;
                    }
                    renderDocs();
                    continue;
                }
                $('spec-status').textContent = files.length > 1
                    ? `${file.name} inlezen… (${i + 1} van ${files.length})`
                    : `${file.name} inlezen…`;
                // Same file twice in a stack of drops is a slip, not an intent.
                if (docs.some(d => d.kind === 'file' && d.name === file.name && d.size === file.size)) continue;
                try {
                    const read = await readDroppedFile(file);
                    const extraCosts = parseExtraCosts(read.text);
                    const parsed = extraCosts || parseInvoiceRows(read.rows, read.imageHashes || []);
                    if (extraCosts && read.bytes) {
                        /* The sheet goes into the E-documents, and a CMR that
                           came in the same mail goes with it as CMR. */
                        const ec = extraCosts.extraCosts;
                        const tag = [ec.ours, ec.container].filter(Boolean).join(' ');
                        const attach = [await stashAttachment(file.name, 'application/pdf', read.bytes, '',
                            `Wachturen ${tag}`.trim(), 'wachturen')];
                        const mates = (file.fromMail && file.fromMail.others) || [];
                        const cmrs = mates.filter(a => /^image\//i.test(a.mime) || /cmr/i.test(a.name));
                        for (let k = 0; k < cmrs.length; k++) {
                            const a = cmrs[k];
                            const ext = (/\.([a-z0-9]+)$/i.exec(a.name) || [])[1] || 'pdf';
                            const name = `CMR-${ec.shipment || ''}[${ec.container || ''}]${cmrs.length > 1 ? '-' + (k + 1) : ''}.${ext.toLowerCase()}`;
                            attach.push(await stashAttachment(name, a.mime, a.bytes, '470', `CMR ${tag}`.trim(), 'cmr'));
                        }
                        attach.forEach(a => { a.container = ec.container; a.ref = ec.ours; a.shipment = ec.shipment; });
                        parsed.transports.forEach(tr => { tr.attachDocs = attach; });
                    }
                    const keep = read.bytes && read.bytes.byteLength <= MAX_REPORT_DOC_BYTES
                        ? { name: file.name, base64: bytesToBase64(read.bytes) } : null;
                    // the rows stay with the document: to read again, or to teach its layout
                    const extra = { size: file.size, rows: read.rows, imageHashes: read.imageHashes || [] };
                    const geminiDoc = read.bytes ? { base64: (keep && keep.base64) || bytesToBase64(read.bytes), mimeType: 'application/pdf' }
                                                 : { text: read.text };
                    if (!parsed.transports.length) {
                        const doc = Object.assign(makeDoc(file.name, 'file', parsed, keep), extra,
                            { error: 'Geen kostenregels herkend in dit document. Wijs de opmaak aan, dan leert de extensie deze afzender.' });
                        docs.push(doc);
                        startGemini(doc, geminiDoc, read.text);
                        failed++;
                    } else {
                        const doc = Object.assign(makeDoc(file.name, 'file', parsed, keep), extra);
                        /* The same invoice under another file name - a download
                           saved twice - would book once and then skip itself as
                           "already on this shipment". Same number, same total:
                           it is left unticked, and says why. */
                        const twin = docs.find(d => !d.error && d.invoiceNo && d.invoiceNo === doc.invoiceNo
                            && Math.abs((d.parsed.calcTotal || 0) - (parsed.calcTotal || 0)) < 0.02);
                        if (twin) {
                            doc.duplicateOf = twin.name;
                            parsed.transports.forEach(tr => { tr.pick = false; });
                        }
                        docs.push(doc);
                        // a waiting-hours sheet is read by its own rule; Gemini would make an invoice of it
                        if (!extraCosts) startGemini(doc, geminiDoc, read.text);
                    }
                } catch (err) {
                    log('PDF read failed', { file: file.name, error: err.message });
                    /* A scan has no text for our parser, but Gemini reads the
                       page itself. */
                    let bytes = null;
                    if (GEMINI_ON && /\.pdf$/i.test(file.name)) { try { bytes = await file.arrayBuffer(); } catch (e) { bytes = null; } }
                    const keep = bytes && bytes.byteLength <= MAX_REPORT_DOC_BYTES ? { name: file.name, base64: bytesToBase64(bytes) } : null;
                    const doc = Object.assign(makeDoc(file.name, 'file', { transports: [] }, keep),
                        { size: file.size, error: 'Lezen mislukt: ' + err.message });
                    docs.push(doc);
                    if (bytes) startGemini(doc, { base64: (keep && keep.base64) || bytesToBase64(bytes), mimeType: 'application/pdf' }, '');
                    failed++;
                }
                renderDocs();
                renderResults();
            }
            if (failed) {
                const details = overlay.querySelector('.fip-details');
                if (details) details.open = true;      // open the paste box as a fallback
            }
            renderStatus(failed);
        }

        // Pasted text has no images to go on, and there is only ever one of it.
        function handleText(text) {
            const existing = docs.findIndex(d => d.kind === 'text');
            if (existing >= 0) docs.splice(existing, 1);
            const typed = String(text || '').trim();
            if (typed) {
                const rows = rowsFromText(text);
                const parsed = parseInvoiceRows(rows, []);
                if (parsed.transports.length) docs.push(Object.assign(makeDoc('geplakte tekst', 'text', parsed, null), { rows, imageHashes: [] }));
            }
            renderDocs();
            renderResults();
            renderStatus(0, !!typed);
        }

        function removeDoc(id) {
            const i = docs.findIndex(d => d.id === id);
            if (i < 0) return;
            if (docs[i].kind === 'text') $('spec-text').value = '';
            docs.splice(i, 1);
            renderDocs();
            renderResults();
            renderStatus();
        }

        /* ---------- painting ---------- */

        function renderStatus(failed, pasted) {
            const good = docs.filter(d => !d.error);
            if (!docs.length) {
                $('spec-status').textContent = pasted
                    ? 'Geen kostenregels herkend in de geplakte tekst.'
                    : 'Nog geen factuur ingelezen.';
                return;
            }
            const nLines = good.reduce((n, d) => n + d.parsed.transports.reduce((m, t) => m + t.lines.length, 0), 0);
            const nTrans = good.reduce((n, d) => n + d.parsed.transports.length, 0);
            const sum = good.reduce((a, d) => a + docTotal(d), 0);
            const allExact = good.length && good.every(d => d.parsed.confidence === 'exact');
            $('spec-status').textContent = good.length
                ? `${good.length} factu${good.length === 1 ? 'ur' : 'ren'}: ${nLines} kostenregel${nLines === 1 ? '' : 's'}`
                  + ` over ${nTrans} zending${nTrans === 1 ? '' : 'en'}, samen ${money(sum)}`
                  + (allExact ? ' — elk totaal klopt met de factuur ✓' : '')
                  + (failed ? ` · ${failed} niet gelukt` : '')
                : 'Geen kostenregels herkend.';
        }

        function docSummary(d) {
            if (d.error) return `<span class="fip-badge is-bad">niet gelezen</span>`;
            const n = d.parsed.transports.length;
            const guessed = d.parsed.transports.reduce((m, t) =>
                m + t.lines.filter(guessedLine).length, 0);
            const bits = [`${n} zending${n === 1 ? '' : 'en'}`, money(docTotal(d))];
            if (d.parsed.isCredit) bits.push(d.parsed.creditByTitle ? 'creditnota — bedragen als negatief geboekt' : 'creditnota');
            if (d.parsed.skippedVat) bits.push(`btw ${money(d.parsed.skippedVat)} niet geboekt`);
            if (d.parsed.edited) bits.push('handmatig aangepast');
            if (d.parsed.viaGemini) bits.push('gelezen door Gemini');
            if (d.duplicateOf) bits.push('dubbel ingelezen');
            if (guessed) bits.push(`${guessed} regel(s) zonder zeker grootboek`);
            return esc(bits.join(' · ')) + (d.parsed.confidence === 'exact'
                ? ' <span class="fip-badge is-ok">totaal klopt</span>'
                : ' <span class="fip-badge is-warn">niet geverifieerd</span>');
        }

        function renderDocs() {
            $('spec-doccount').textContent = docs.length;
            $('spec-docs').innerHTML = docs.map(d => `
                <div class="fip-doc${d.error ? ' is-bad' : ''}" data-doc="${d.id}">
                    <div class="fip-doc-head">
                        <span class="fip-doc-name" title="${esc(d.name)}">${esc(d.name)}</span>
                        <span class="fip-doc-meta">${docSummary(d)}</span>
                        ${d.rows ? `<button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" data-teach="${d.id}" title="Wijs aan waar de kosten staan; de extensie onthoudt het voor deze crediteur">${d.parsed.viaLayout ? 'Opmaak aanpassen' : 'Opmaak aanwijzen'}</button>` : ''}
                        <button type="button" class="fip-doc-del" data-del="${d.id}" title="Verwijderen">&times;</button>
                    </div>
                    ${d.error ? `<div class="fip-hint">${esc(d.error)}</div>` : ''}
                    ${geminiHint(d)}
                    ${d.parsed.viaLayout ? `<div class="fip-hint">Gelezen met de aangeleerde opmaak van deze crediteur.</div>` : ''}
                    ${d.parsed.invoiceNoLearned ? `<div class="fip-hint">Factuurnummer gelezen op de plek die deze crediteur eerder liet zien.</div>` : ''}
                    ${d.parsed && d.parsed.extraCosts ? `<div class="fip-hint">Wachturen vooraf gemeld (${esc(String(d.parsed.extraCosts.hours).replace('.', ','))} uur × ${money(d.parsed.extraCosts.rate)}): geboekt als VERWACHTE KOSTEN op Waiting Hours${(d.parsed.transports[0] && d.parsed.transports[0].attachDocs || []).length ? ', met ' + d.parsed.transports[0].attachDocs.map(x => x.kind === 'cmr' ? 'CMR' : 'het bericht').join(' en ') + ' naar E-documents' : ''}.${d.parsed.note && /Let op/.test(d.parsed.note) ? ' ' + esc(d.parsed.note.slice(d.parsed.note.indexOf('Let op'))) : ''}</div>` : ''}
                    ${!d.error && !d.invoiceNo && !(d.parsed && d.parsed.extraCosts) ? `<div class="fip-hint" style="color:var(--fip-warn-text)">Geen factuurnummer gevonden. Typ het in: bij het boeken onthoudt de extensie waar het stond.</div>` : ''}
                    ${d.parsed.layoutNote ? `<div class="fip-hint" style="color:var(--fip-warn-text)">${esc(d.parsed.layoutNote)}</div>` : ''}
                    ${d.error && !d.rows ? '' : `
                    <div class="fip-doc-fields">
                        <div class="fip-field">
                            <label>Factuurnummer</label>
                            <input type="text" data-inv="${d.id}" value="${esc(d.invoiceNo)}">
                        </div>
                        <div class="fip-field">
                            <label>Crediteur</label>
                            <select data-cred="${d.id}">
                                <option value="">— kies crediteur —</option>
                                ${CREDITOR_OPTIONS}
                            </select>
                        </div>
                        <div class="fip-field">
                            <label>Of handmatig nummer</label>
                            <input type="text" data-credseq="${d.id}" value="${esc(d.creditorSeq)}" placeholder="bijv. 71587">
                        </div>
                    </div>
                    <div class="fip-hint" data-credhint="${d.id}">${esc(d.creditorHint)}</div>
                    ${d.duplicateOf ? `<div class="fip-hint" style="color:var(--fip-warn-text)">Zelfde factuurnummer en totaal als ${esc(d.duplicateOf)} — dit is dezelfde factuur nog een keer. Staat uit; vink hem aan als hij toch apart geboekt moet worden.</div>` : ''}`}
                </div>`).join('');
            docs.forEach(d => {
                const sel = overlay.querySelector(`[data-cred="${d.id}"]`);
                if (sel) sel.value = d.creditorSeq || '';
            });
        }

        /* ---------- Gemini reads along (see GEMINI READS ALONG) ----------
           A few documents at a time: a stack of thirty would otherwise hit
           the per-minute limit of a key all at once. */
        let geminiBusy = 0;
        const geminiLine = [];
        const geminiNext = () => {
            while (geminiBusy < 3 && geminiLine.length) {
                const job = geminiLine.shift();
                geminiBusy++;
                job().finally(() => { geminiBusy--; geminiNext(); });
            }
        };
        /* Why our own reading needs a second reader, or '' when it does not:
           a scan, lines that do not add up, no invoice number, more than one
           shipment (the total can agree while a line sits on the wrong one),
           or a creditor Gemini has not confirmed before. */
        function geminiDoubt(d, text) {
            const p = d.parsed || {};
            if (!/\d[.,]\d{2}\b/.test(text || '')) return 'scan';
            if (d.error || !(p.transports || []).length) return 'geen regels gevonden';
            if (p.confidence !== 'exact') return 'telt niet op tot het totaal';
            if (!d.invoiceNo) return 'geen factuurnummer';
            if (p.transports.length > 1) return 'meer dan één zending';
            if (!d.creditorSeq) return 'crediteur niet herkend';
            if (!GEMINI_TRUSTED[d.creditorSeq]) return 'eerste factuur van deze crediteur met Gemini';
            return '';
        }
        function trustCreditor(seq) {
            if (!seq || GEMINI_TRUSTED[seq]) return;
            GEMINI_TRUSTED = Object.assign({}, GEMINI_TRUSTED, { [seq]: Date.now() });
            try { chrome.storage.local.set({ geminiTrusted: GEMINI_TRUSTED }); } catch (e) { /* remembered for this page only */ }
        }
        function startGemini(d, payload, text, force) {
            if (!GEMINI_ON || !payload) return;
            d.aiPayload = payload;
            d.aiText = String(text || '');
            if (!force && !GEMINI_ALWAYS && !geminiDoubt(d, text)) { d.ai = { status: 'skipped' }; return; }
            d.ai = { status: 'pending' };
            geminiLine.push(async () => {
                try {
                    settleGemini(d, await geminiAsk(payload));
                } catch (e) {
                    log('Gemini read failed', { file: d.name, error: String(e.message || e) });
                    d.ai = { status: 'error', error: String(e.message || e) };
                }
                if (!docs.includes(d) || !overlay.isConnected) return;
                renderDocs(); renderResults(); renderStatus();
            });
            geminiNext();
        }
        function settleGemini(d, answer) {
            const own = d.parsed;
            d.ownParsed = own;
            d.ownError = d.error || null;
            d.ownInvoiceNo = d.invoiceNo;
            const ai = fromGemini(answer, d.aiText, own);
            const problems = checkGemini(ai, d.aiText, own);
            const diffs = compareReadings(own, ai);
            d.aiParsed = ai;
            /* The invoice number Gemini read, where ours is missing or differs:
               offered with a button, never put in by itself. Only a number that
               is printed on the document (spaces aside), unless it is a scan. */
            const aiNo = String(ai.invoiceNo || '').trim();
            const printed = !/\d[.,]\d{2}\b/.test(d.aiText) || squashId(d.aiText).includes(squashId(aiNo));
            d.aiInvoice = aiNo && printed && squashId(aiNo).length >= 4 && squashId(aiNo) !== squashId(d.invoiceNo) ? aiNo : '';
            const ownHas = (own.transports || []).length > 0;
            if (ownHas && !diffs.length) { d.ai = { status: 'agree' }; if (own.confidence === 'exact') trustCreditor(d.creditorSeq); return; }
            if (!problems.length) {
                d.ai = { status: ownHas ? 'replaced' : 'only', diffs, ownExact: own.confidence === 'exact', scan: !/\d[.,]\d{2}\b/.test(d.aiText) };
                useReading(d, 'ai');
                return;
            }
            d.ai = { status: ownHas ? 'kept' : 'failed', diffs, problems };
        }
        /* Either reading, chosen by the comparison or by hand. */
        function useReading(d, which) {
            const p = which === 'ai' ? d.aiParsed : d.ownParsed;
            if (!p) return;
            d.parsed = p;
            d.reading = which;
            d.error = p.transports.length ? null : (which === 'ai' ? 'Gemini vond geen kostenregels' : d.ownError);
            if (which === 'ai') {
                if (!d.creditorSeq && p.creditor) {
                    d.creditorSeq = p.creditor.seq || '';
                    d.creditorName = p.creditor.name || '';
                    d.creditorHint = `Herkend via Gemini: ${p.creditor.name}`;
                }
            }
            const onThisPage = tr => [tr.ref, transportName(tr)].some(v => v && pageText.includes(v));
            const anyOnPage = p.transports.some(onThisPage);
            p.transports.forEach(tr => {
                tr.onPage = onThisPage(tr);
                tr.pick = d.duplicateOf ? false : (anyOnPage ? tr.onPage : true);
            });
            applyLearnedLedgers(d);
        }
        function geminiHint(d) {
            const a = d.ai;
            if (!a) return '';
            const list = xs => xs && xs.length ? ' ' + xs.slice(0, 4).map(esc).join('; ') + (xs.length > 4 ? ` (en nog ${xs.length - 4})` : '') + '.' : '';
            const btn = (which, label) => ` <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" data-reading="${d.id}|${which}">${label}</button>`;
            const line = (tone, html) => `<div class="fip-hint fip-gemini"${tone ? ` style="color:var(--fip-${tone}-text)"` : ''}>✧ ${html}</div>`;
            const manual = d.reading && d.readingByHand ? ' (zelf gekozen)' : '';
            const invoiceLine = d.aiInvoice && squashId(d.aiInvoice) !== squashId(d.invoiceNo)
                ? line('warn', d.invoiceNo
                    ? `Gemini leest factuurnummer <b>${esc(d.aiInvoice)}</b>, de eigen lezing ${esc(d.invoiceNo)}.`
                      + ` <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" data-aiinv="${d.id}">Nummer van Gemini gebruiken</button>`
                    : `Gemini vond factuurnummer <b>${esc(d.aiInvoice)}</b>.`
                      + ` <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" data-aiinv="${d.id}">Overnemen</button>`)
                : d.aiInvoiceTaken ? line('', `Factuurnummer van Gemini overgenomen; bij het boeken onthoudt de extensie waar het staat.`) : '';
            return statusLine() + invoiceLine;
            function statusLine() {
            switch (a.status) {
                case 'pending': return line('', 'Gemini leest mee…');
                case 'skipped': return line('', 'Gemini niet gevraagd: de eigen lezing klopt (totaal, factuurnummer, één zending, bekende crediteur).'
                    + ` <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" data-aiask="${d.id}">Toch laten meelezen</button>`);
                case 'agree':   return line('', 'Gemini leest hetzelfde ✓');
                case 'error':   return line('warn', `Gemini kon niet meelezen: ${esc(a.error)}. De eigen lezing staat.`);
                case 'only':    return line('warn', (a.scan ? 'Gescande PDF: gelezen door Gemini. ' : 'Alleen Gemini vond kostenregels. ')
                    + 'De regels tellen op tot het totaal. ' + (a.scan ? 'Zonder tekst kon niet worden nagekeken of elk bedrag op de factuur staat — controleer de regels.' : ''));
                case 'replaced': return d.reading === 'ai'
                    ? line('warn', `Gemini las het anders en dat klopt met de factuur: Gemini's lezing staat${manual}.${list(a.diffs)}`
                        + (a.ownExact ? ' Ook de eigen lezing klopte met een totaal — kijk na welke juist is.' : '') + btn('own', 'Eigen lezing gebruiken'))
                    : line('warn', `Eigen lezing staat${manual}; Gemini las het anders.${list(a.diffs)}` + btn('ai', "Gemini's lezing gebruiken"));
                case 'kept': return d.reading === 'ai'
                    ? line('warn', `Gemini's lezing staat${manual}, al klopt die niet:${list(a.problems)}` + btn('own', 'Eigen lezing gebruiken'))
                    : line('', `Gemini las het anders, maar die lezing klopt niet:${list(a.problems)} De eigen lezing staat.` + btn('ai', "Gemini's lezing gebruiken"));
                case 'failed': return d.reading === 'ai'
                    ? line('warn', `Gemini's lezing staat${manual}, al klopt die niet:${list(a.problems)}` + btn('own', 'Eigen lezing gebruiken'))
                    : line('warn', `Ook Gemini kwam er niet uit:${list(a.problems)}` + (d.aiParsed && d.aiParsed.transports.length ? btn('ai', "Gemini's lezing toch gebruiken") : ''));
                default: return '';
            }
            }
        }

        /* ---------- reading again for another creditor ----------
           A creditor picked by hand may have a taught layout; then the
           document is read with it, as it would have been had the sender been
           recognised. */
        function reReadForCreditor(d, taught) {
            if (!d.rows) return;
            const seq = String(d.creditorSeq || '');
            const tpl = seq && LAYOUT_TEMPLATES[seq];
            if (!tpl && !(d.ownParsed || d.parsed).viaLayout && !INVOICE_SPOTS[seq]) return;
            const parsed = parseInvoiceRows(d.rows, d.imageHashes || [], { creditorSeq: seq });
            // Gemini's reading in use stays in use; a layout just taught is the person's own choice
            if (d.reading === 'ai' && !taught) { d.ownParsed = parsed; return; }
            if (d.reading === 'ai') { d.reading = 'own'; d.ownParsed = parsed; }
            if (parsed.invoiceNoLearned) d.invoiceNo = parsed.invoiceNo;
            parsed.transports.forEach(tr => { tr.pick = !d.duplicateOf; });
            d.parsed = parsed;
            if (!d.invoiceNo && parsed.invoiceNo) d.invoiceNo = parsed.invoiceNo;
            d.error = parsed.transports.length ? null : 'Geen kostenregels herkend in dit document. Wijs de opmaak aan, dan leert de extensie deze afzender.';
            applyLearnedLedgers(d);
        }

        /* ---------- "Opmaak aanwijzen" ----------
           The document's rows as they were read, every cell clickable. Five
           steps, the last two optional; after each one the charges the layout
           reads so far are shown, with whether they add up. Saved per creditor. */
        function teachLayout(d) {
            if (!d.rows || document.getElementById('fip-teach')) return;
            const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
            const rows = d.rows;
            const base = parseInvoiceRows(rows, d.imageHashes || [], { noLayout: true });
            const old = LAYOUT_TEMPLATES[String(d.creditorSeq || '')];
            const tpl = old ? Object.assign({}, old) : {};
            const STEPS = [
                { key: 'start', title: 'Klik op de kopregel van de kostentabel',
                  help: 'De regel met de kolomnamen, zoals "Description of Charges … Amount". Geen kopregel? Kies "Geen kopregel".', skip: 'Geen kopregel' },
                { key: 'amount', title: 'Klik in een kostenregel op het bedrag',
                  help: 'Het bedrag dat geboekt moet worden: de kolom met het totaal van de regel, in euro.' },
                { key: 'desc', title: 'Klik in dezelfde regel op de omschrijving',
                  help: 'De tekst die zegt wat de kosten zijn, zoals "THC IN DISCHARGING".' },
                { key: 'end', title: 'Klik op de eerste regel ná de kosten',
                  help: 'Bijvoorbeeld "Container No" of "Summary". Overslaan = de tabel eindigt bij de eerste regel zonder bedrag.', skip: 'Overslaan' },
                { key: 'total', title: 'Klik op het totaalbedrag van de factuur',
                  help: 'Daartegen worden de regels gecontroleerd, elke keer dat deze opmaak wordt gebruikt.', skip: 'Overslaan' },
                { key: 'invoice', title: 'Klik op het factuurnummer',
                  help: 'Het nummer zelf, niet het label ervoor. De extensie onthoudt naast of onder welk label het staat.', skip: 'Overslaan' }
            ];
            let invoiceSpot = INVOICE_SPOTS[String(d.creditorSeq || '')] || null;
            let step = old ? STEPS.length : 0;

            const box = document.createElement('div');
            box.id = 'fip-teach';
            box.className = 'fip-overlay fip-root';
            box.style.zIndex = '2147483646';
            box.innerHTML = `
                <div class="fip-modal fip-teach-modal" role="dialog" aria-modal="true">
                    <div class="fip-modal-head">
                        <div><h3>Opmaak aanwijzen</h3><p>${esc(d.name)} — de extensie onthoudt dit voor de crediteur en leest diens volgende facturen zo</p></div>
                        <button class="fip-modal-close" data-t="close" title="Sluiten">&times;</button>
                    </div>
                    <div class="fip-teach-step" id="fip-teach-step"></div>
                    <div class="fip-modal-body fip-teach-body"><div class="fip-teach-rows" id="fip-teach-rows"></div></div>
                    <div class="fip-teach-result" id="fip-teach-result"></div>
                    <div class="fip-modal-foot">
                        <div class="fip-field" style="flex:1; max-width:340px;">
                            <select id="fip-teach-cred"><option value="">— crediteur van deze factuur —</option>${CREDITOR_OPTIONS}</select>
                        </div>
                        <button type="button" class="fip-btn fip-btn-ghost" data-t="restart">Opnieuw</button>
                        <button type="button" class="fip-btn fip-btn-primary" data-t="save">Opslaan en gebruiken</button>
                    </div>
                </div>`;
            document.body.appendChild(box);
            const credSel = box.querySelector('#fip-teach-cred');
            credSel.value = d.creditorSeq || '';

            const startRow = () => tpl.startKey ? rows.findIndex(r => rowHasKey(r, tpl.startKey)) : -1;
            function paintRows() {
                const s = startRow();
                const parsed = tpl.amountX !== undefined && tpl.descX !== undefined ? readWithLayout(rows, tpl) : null;
                const chargeRows = new Set((parsed || []).flatMap(g => g.lines.map(l => l.row)));
                box.querySelector('#fip-teach-rows').innerHTML = rows.map((r, i) => {
                    const cls = [i === s ? 'is-start' : '', chargeRows.has(r.raw) ? 'is-charge' : '',
                        tpl.endKey && rowHasKey(r, tpl.endKey) ? 'is-end' : '', tpl.totalKey && rowHasKey(r, tpl.totalKey) ? 'is-total' : ''].join(' ');
                    return `<div class="fip-trow ${cls}" data-r="${i}">${r.cells.map((c, j) => {
                        const isAmt = chargeRows.has(r.raw) && tpl.amountX !== undefined && Math.abs(c.x - tpl.amountX) <= 40 && cellNumber(c) !== null;
                        const isDesc = chargeRows.has(r.raw) && tpl.descX !== undefined && Math.abs(c.x - tpl.descX) <= 80 && /[a-z]{2}/i.test(c.text);
                        return `<span class="fip-tcell${cellNumber(c) !== null ? ' is-num' : ''}${isAmt ? ' is-amt' : ''}${isDesc ? ' is-desc' : ''}" data-r="${i}" data-c="${j}">${esc(c.text)}</span>`;
                    }).join('')}</div>`;
                }).join('');
            }
            function paintStep() {
                const st = STEPS[step];
                box.querySelector('#fip-teach-step').innerHTML = st
                    ? `<div class="fip-teach-n">Stap ${step + 1} van ${STEPS.length}</div><div><b>${esc(st.title)}</b><div class="fip-hint">${esc(st.help)}</div></div>
                       ${st.skip ? `<button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" data-t="skip">${esc(st.skip)}</button>` : ''}`
                    : `<div class="fip-teach-n">Klaar</div><div><b>Controleer de regels hieronder</b><div class="fip-hint">Klopt het? Kies de crediteur en klik op Opslaan. Anders: Opnieuw.${invoiceSpot ? ` Factuurnummer: <b>${esc(readSpot(rows, invoiceSpot) || '—')}</b>.` : ''}</div></div>`;
            }
            function paintResult() {
                const out = box.querySelector('#fip-teach-result');
                if (tpl.amountX === undefined || tpl.descX === undefined) { out.innerHTML = ''; return; }
                const res = parseWithLayout(rows, tpl, base);
                if (!res) { out.innerHTML = '<div class="fip-banner"><span>⚠</span><div>Met deze aanwijzingen wordt nog geen kostenregel gevonden.</div></div>'; return; }
                const lines = res.transports.flatMap(g => g.lines.map(l => ({ g, l })));
                out.innerHTML = `<div class="fip-teach-sum ${res.confidence === 'exact' ? 'is-ok' : 'is-bad'}">
                    ${plural(lines.length, 'kostenregel', 'kostenregels')} over ${plural(res.transports.length, 'zending', 'zendingen')}, samen <b>${money(res.calcTotal)}</b>
                    ${res.confidence === 'exact' ? ` — klopt met het totaal ${money(res.statedTotal)} ✓`
                      : res.statedTotal != null ? ` — het totaal op de factuur is ${money(res.statedTotal)} ✗` : ' — geen totaal om tegen te controleren'}</div>
                    <div class="fip-teach-lines">${lines.map(({ g, l }) => `<div><span>${esc(transportName(g) || '—')}</span><span>${esc(l.desc)}</span><span>${money(l.amount)}</span></div>`).join('')}</div>`;
            }
            const paint = () => { paintRows(); paintStep(); paintResult(); };

            box.addEventListener('click', e => {
                const t = e.target.closest('[data-t]');
                if (t) {
                    const what = t.getAttribute('data-t');
                    if (what === 'close') return done();
                    if (what === 'restart') { Object.keys(tpl).forEach(k => delete tpl[k]); step = 0; return paint(); }
                    if (what === 'skip') {
                        const key = STEPS[step].key;
                        if (key === 'start') tpl.startKey = '';
                        if (key === 'end') delete tpl.endKey;
                        if (key === 'total') { delete tpl.totalKey; delete tpl.totalX; }
                        step++;
                        return paint();
                    }
                    if (what === 'save') return save();
                }
                const cellEl = e.target.closest('.fip-tcell');
                const rowEl = e.target.closest('.fip-trow');
                if (!rowEl || step >= STEPS.length) return;
                const r = rows[+rowEl.getAttribute('data-r')];
                const cell = cellEl ? r.cells[+cellEl.getAttribute('data-c')] : null;
                const key = STEPS[step].key;
                if (key === 'start') {
                    if (!layoutKey(r.raw)) return fipTell('Deze regel heeft geen woorden om hem aan te herkennen. Kies een regel met kolomnamen.');
                    tpl.startKey = layoutKey(r.raw);
                } else if (key === 'amount') {
                    if (!cell || cellNumber(cell) === null) return fipTell('Klik op het bedrag zelf, een getal.');
                    tpl.amountX = cell.x;
                } else if (key === 'desc') {
                    if (!cell || !/[a-z]{2}/i.test(cell.text)) return fipTell('Klik op de tekst van de omschrijving.');
                    tpl.descX = cell.x;
                } else if (key === 'end') {
                    if (!layoutKey(r.raw)) return fipTell('Deze regel heeft geen woorden om hem aan te herkennen. Kies een andere, of Overslaan.');
                    tpl.endKey = layoutKey(r.raw);
                } else if (key === 'total') {
                    if (!cell || cellNumber(cell) === null) return fipTell('Klik op het totaalbedrag zelf, een getal.');
                    const label = layoutKey(r.cells.filter(c => c !== cell && /[a-z]{2}/i.test(c.text)).map(c => c.text).join(' '));
                    if (!label) return fipTell('Naast dit bedrag staat geen tekst om het totaal aan te herkennen. Kies een ander, of Overslaan.');
                    tpl.totalKey = label;
                    tpl.totalX = cell.x;
                } else if (key === 'invoice') {
                    if (!cell || !hasDigits(cell.text)) return fipTell('Klik op het factuurnummer zelf, met de cijfers.');
                    const spot = spotOfCell(rows, +rowEl.getAttribute('data-r'), cell);
                    if (!spot) return fipTell('Naast of boven dit nummer staat geen label om het aan te herkennen. Overslaan kan ook.');
                    invoiceSpot = spot;
                    d.invoiceNo = readSpot(rows, spot) || invoiceValue(cell.text);
                }
                step++;
                paint();
            });

            function save() {
                const seq = credSel.value;
                if (!seq) return fipTell('Kies eerst de crediteur van deze factuur: de opmaak wordt voor die crediteur onthouden.');
                if (tpl.amountX === undefined || tpl.descX === undefined) return fipTell('Wijs eerst het bedrag en de omschrijving aan.');
                const opt = credSel.selectedOptions[0];
                const name = (opt && opt.getAttribute('data-name')) || '';
                const res = parseWithLayout(rows, tpl, base);
                if (!res) return fipTell('Met deze aanwijzingen wordt geen kostenregel gevonden. Klik op Opnieuw.');
                LAYOUT_TEMPLATES[seq] = Object.assign({}, tpl, { name, at: Date.now(), sample: d.name });
                if (invoiceSpot) saveInvoiceSpot(seq, invoiceSpot, name);
                try { chrome.storage.local.set({ layoutTemplates: LAYOUT_TEMPLATES }); } catch (err) {}
                learnCreditorMarks(d.parsed.marks || base.marks, seq, name);   // so the sender is known next time
                d.creditorSeq = seq;
                d.creditorName = name;
                d.creditorHint = `Gekozen: ${name} · gelezen met de aangeleerde opmaak`;
                reReadForCreditor(d, true);
                log('Layout taught', { seq, tpl: LAYOUT_TEMPLATES[seq] });
                done();
                renderDocs(); renderResults(); renderStatus();
            }

            // Esc closes this window only, not the import window under it
            const onEsc = e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); done(); } };
            document.addEventListener('keydown', onEsc, true);
            function done() {
                document.removeEventListener('keydown', onEsc, true);
                if (box.parentNode) box.parentNode.removeChild(box);
            }
            paint();
        }

        /* ---------- correcting a line ----------
           What the parser read is not always what should be booked: a subtotal
           read as a charge, a ledger guessed wrong, a description that says
           nothing. The two ways out used to be booking the wrong thing or
           booking nothing; a line can now be corrected here first. */
        let editing = null;                              // 'docId|i|j' of the line being edited
        const lineKey = (d, i, j) => `${d.id}|${i}|${j}`;
        const lineAt = key => {
            const [docId, i, j] = String(key).split('|');
            const d = docs.find(x => x.id === docId);
            const tr = d && d.parsed.transports[parseInt(i, 10)];
            return tr ? { d, i: parseInt(i, 10), j: parseInt(j, 10), tr, line: tr.lines[parseInt(j, 10)] } : null;
        };
        const LEDGER_CHOICES = [...new Map(LEDGER_LIST.map(l => [l.id, l])).values()]
            .sort((a, b) => a.name.localeCompare(b.name, 'nl'));
        const ledgerOptions = chosen => LEDGER_CHOICES.map(l =>
            `<option value="${l.id}" ${l.id === chosen ? 'selected' : ''}>${esc(l.id)} · ${esc(l.name)}</option>`).join('');

        function lineRow(d, i, j, l) {
            const key = lineKey(d, i, j);
            const led = ledgerForSpecLine(l.desc, l);
            if (editing === key) {
                return `<div class="fip-linerow is-editing" data-linekey="${key}">
                    <input type="text" class="fip-lineinput" data-edit="desc" value="${esc(l.desc)}" placeholder="Omschrijving">
                    <select class="fip-lineselect" data-edit="ledger" title="Grootboek">${ledgerOptions(led.id)}</select>
                    <input type="text" class="fip-lineinput fip-lineinput-amt" data-edit="amount" value="${esc(Number(l.amount).toFixed(2).replace('.', ','))}" title="Bedrag">
                    <button type="button" class="fip-linebtn is-ok" data-linesave="${key}" title="Opslaan (Enter)">✓</button>
                    <button type="button" class="fip-linebtn is-del" data-linedel="${key}" title="Regel verwijderen">🗑</button>
                </div>`;
            }
            return `<div class="fip-linerow" data-linekey="${key}">
                <span class="fip-linedesc" title="${esc(l.desc)}${l.learnedDesc ? ' — op de factuur: ' + esc(l.readDesc) : ''}">${esc(l.desc)}${l.edited ? ' <span class="fip-tag">aangepast</span>' : l.learnedDesc ? ' <span class="fip-tag">geleerd</span>' : ''}</span>
                <span class="fip-lineledger${guessedLine(l) ? ' is-guess' : ''}" title="${esc(led.name)}${!l.ledgerId && l.learnedLedgerId ? ' — geleerd van een eerdere correctie' : ''}">${led.id}${!l.ledgerId && l.learnedLedgerId ? ' · geleerd' : ''}</span>
                <span class="fip-lineamt">${money(l.amount)}</span>
                <button type="button" class="fip-linebtn" data-lineedit="${key}" title="Regel aanpassen">✎</button>
            </div>`;
        }

        /* Totals follow the lines, and the check against the invoice is done
           again: a corrected invoice that now adds up is verified, one that
           does not still asks for "Toch boeken". */
        function recount(d) {
            const p = d.parsed;
            p.transports.forEach(tr => { tr.total = round2(tr.lines.reduce((a, l) => a + (Number(l.amount) || 0), 0)); });
            p.calcTotal = round2(p.transports.reduce((a, tr) => a + tr.total, 0));
            p.edited = true;
            if (p.statedTotal != null) {
                const ok = Math.abs(p.calcTotal - p.statedTotal) < 0.02;
                p.confidence = ok ? 'exact' : 'mismatch';
                p.note = ok ? '' : `Handmatig aangepast: de regels komen op ${money(p.calcTotal)}, de factuur noemt ${money(p.statedTotal)}.`;
            } else {
                p.confidence = 'unverified';
                p.note = 'Handmatig aangepast; de factuur noemt geen totaal om tegen te controleren.';
            }
        }

        function startEdit(key) {
            editing = key;
            renderResults();
            const first = overlay.querySelector('.fip-linerow.is-editing input');
            if (first) { first.focus(); first.select(); }
        }

        function saveLine(key) {
            const at = lineAt(key);
            const row = overlay.querySelector(`.fip-linerow.is-editing[data-linekey="${key}"]`);
            if (!at || !at.line || !row) { editing = null; renderResults(); return; }
            const value = field => (row.querySelector(`[data-edit="${field}"]`) || {}).value || '';
            const amount = parseAmount(value('amount'));
            if (isNaN(amount)) { fipTell('Het bedrag is niet leesbaar. Schrijf het als 190,00.'); return; }
            const l = at.line;
            const desc = value('desc').trim();
            if (l.readDesc === undefined) l.readDesc = l.desc;
            if (desc && desc !== l.desc) { l.desc = desc; l.descEdited = true; delete l.learnedDesc; }
            // the ledger only counts as chosen when it differs from what it already showed
            const picked = value('ledger') || '';
            const shown = ledgerForSpecLine(l.readDesc, Object.assign({}, l, { ledgerId: '' })).id;
            l.ledgerId = picked && picked !== shown ? picked : '';
            if (Math.abs(amount - Number(l.amount)) > 0.001) {
                l.amount = round2(amount); l.qty = 1; l.unitPrice = round2(amount);
            }
            l.edited = true;
            delete l.added;
            editing = null;
            recount(at.d);
            renderDocs();
            renderResults();
            renderStatus();
        }

        function cancelEdit() {
            const at = editing && lineAt(editing);
            // a line added and then abandoned goes away again
            if (at && at.line && at.line.added) at.tr.lines.splice(at.j, 1);
            editing = null;
            renderResults();
        }

        function deleteLine(key) {
            const at = lineAt(key);
            if (!at || !at.line) return;
            at.tr.lines.splice(at.j, 1);
            /* Nothing left on a transport: it is dropped, or the run would write
               an empty line of 0,00 onto a real shipment. */
            if (!at.tr.lines.length) at.d.parsed.transports.splice(at.i, 1);
            editing = null;
            recount(at.d);
            renderDocs();
            renderResults();
            renderStatus();
        }

        function addLine(docId, i) {
            const d = docs.find(x => x.id === docId);
            const tr = d && d.parsed.transports[i];
            if (!tr) return;
            if (editing) cancelEdit();
            tr.lines.push({ desc: '', qty: 1, unitPrice: 0, amount: 0, row: '', added: true });
            startEdit(lineKey(d, i, tr.lines.length - 1));
        }

        function renderResults() {
            const pairs = docTransports();
            const t = $('spec-table');
            if (!pairs.length) {
                $('spec-result-card').style.display = 'none';
                $('spec-submit').disabled = true;
                $('spec-sel-label').textContent = 'Geen zending gekozen';
                $('spec-sel-total').textContent = money(0);
                paintConfidence();
                return;
            }
            $('spec-result-card').style.display = 'block';
            $('spec-count').textContent = pairs.length;

            const many = docs.filter(d => !d.error).length > 1;
            const body = docs.filter(d => !d.error && d.parsed.transports.length).map(d => {
                const head = many ? `
                    <tr class="fip-docgroup">
                        <td><input type="checkbox" class="spec-doc-check" data-doccheck="${d.id}"
                            ${d.parsed.transports.every(x => x.pick) ? 'checked' : ''} title="Hele factuur aan/uit"></td>
                        <td colspan="2"><b>${esc(d.name)}</b>${d.invoiceNo ? ` · factuur ${esc(d.invoiceNo)}` : ''}${d.creditorName ? ` · ${esc(d.creditorName)}` : ''}</td>
                        <td class="num">${money(docTotal(d))}</td>
                    </tr>` : '';
                return head + d.parsed.transports.map((tr, i) => `
                    <tr data-doc="${d.id}" data-i="${i}" class="fip-spec-row ${tr.pick ? 'is-chosen' : ''}">
                        <td><input type="checkbox" class="spec-pick" data-doc="${d.id}" data-i="${i}" ${tr.pick ? 'checked' : ''}></td>
                        <td>
                            <div><b>${esc(transportName(tr) || 'onbekend')}</b>${tr.onPage ? ' <span class="fip-tag">deze zending</span>' : ''}${tr.sharedWith && tr.sharedWith.length ? ` <span class="fip-tag">factuur gedeeld met ${esc(tr.sharedWith.join(', '))}</span>` : ''}</div>
                            ${transportFacts(tr).length ? `<div class="fip-ledger">${esc(transportFacts(tr).join(' · '))}</div>` : ''}
                            ${transportName(tr) ? '' : '<div class="fip-ledger">geen container, eenheid of referentie herkend — kan niet worden opgezocht</div>'}
                        </td>
                        <td class="fip-lines">
                            ${tr.lines.map((l, j) => lineRow(d, i, j, l)).join('')}
                            <button type="button" class="fip-addline" data-addline="${d.id}|${i}">+ regel toevoegen</button>
                        </td>
                        <td class="num">${money(tr.total)}</td>
                    </tr>`).join('');
            }).join('');

            const grandTotal = docs.filter(d => !d.error).reduce((a, d) => a + docTotal(d), 0);
            t.innerHTML = `
                <thead><tr>
                    <th style="width:30px;"><input type="checkbox" id="spec-all-check"
                        ${pairs.every(p => p.tr.pick) ? 'checked' : ''} title="Alles aan/uit"></th>
                    <th>Zending</th>
                    <th>Kosten</th>
                    <th class="num">Totaal</th>
                </tr></thead>
                <tbody>${body}
                    <tr class="fip-total"><td colspan="3">Totaal ${many ? 'alle facturen' : 'factuur'}</td><td class="num">${money(grandTotal)}</td></tr>
                </tbody>`;

            refreshFooter();
            paintConfidence();
        }

        /* Which chosen documents did not add up to their own stated total. */
        const unverified = () => [...new Set(chosenPairs().map(p => p.doc))]
            .filter(d => d.parsed.confidence !== 'exact');

        function refreshFooter() {
            const chosen = chosenPairs();
            const pairs = docTransports();
            const sum = chosen.reduce((a, p) => a + p.tr.total, 0);
            const nDocs = new Set(chosen.map(p => p.doc.id)).size;
            $('spec-sel-label').textContent = chosen.length
                ? `${chosen.length} van ${pairs.length} zendingen gekozen`
                  + (nDocs > 1 ? `, uit ${nDocs} facturen` : '')
                : 'Niets geselecteerd';
            $('spec-sel-total').textContent = money(sum);
            $('spec-submit').textContent = chosen.length
                ? `Boek ${chosen.length} zending${chosen.length === 1 ? '' : 'en'}`
                : 'Boek selectie';
            const blocked = unverified().length && !($('spec-override') && $('spec-override').checked);
            const waiting = docs.some(d => d.ai && d.ai.status === 'pending');
            $('spec-submit').disabled = !chosen.length || !!blocked || waiting;
            if (blocked && chosen.length) $('spec-submit').textContent = 'Controle vereist';
            if (waiting) $('spec-submit').textContent = 'Wachten op Gemini…';
        }

        function paintConfidence() {
            const box = $('spec-confidence');
            if (!box) return;
            const bad = unverified();
            if (!bad.length) {
                box.style.display = 'none';
                $('spec-override-wrap').style.display = 'none';
                return;
            }
            box.style.display = 'flex';
            const which = bad.length === 1
                ? esc(bad[0].parsed.note || '')
                : bad.map(d => `${esc(d.name)}: ${esc(d.parsed.note || '')}`).join('<br>');
            box.innerHTML = `<span>⚠</span><div><b>Bedragen niet geverifieerd${bad.length > 1 ? ` (${bad.length} facturen)` : ''}</b><br>${which}<br>
                Controleer elke regel, of gebruik voor rederijfacturen het carriertemplate.</div>`;
            $('spec-override-wrap').style.display = 'block';
        }

        /* ---------- wiring ---------- */

        const drop = $('spec-drop');
        ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => {
            e.preventDefault(); e.stopPropagation(); drop.classList.add('is-over');
        }));
        ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => {
            e.preventDefault(); e.stopPropagation(); drop.classList.remove('is-over');
        }));
        drop.addEventListener('drop', e => addFiles(e.dataTransfer.files));
        $('spec-file').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });

        // Per-document fields: typed into, never re-rendered under the cursor.
        overlay.addEventListener('input', e => {
            const inv = e.target.getAttribute && e.target.getAttribute('data-inv');
            if (inv) {
                const d = docs.find(x => x.id === inv);
                if (d) { d.invoiceNo = e.target.value.trim(); renderResults(); }
                return;
            }
            const seq = e.target.getAttribute && e.target.getAttribute('data-credseq');
            if (seq) {
                const d = docs.find(x => x.id === seq);
                if (!d) return;
                d.creditorSeq = e.target.value.trim();
                const known = CREDITORS.find(c => String(c.seq) === d.creditorSeq);
                d.creditorName = known ? known.name : '';
                applyLearnedLedgers(d);
                if (d.rows && (LAYOUT_TEMPLATES[d.creditorSeq] || INVOICE_SPOTS[d.creditorSeq] || d.parsed.viaLayout)) { reReadForCreditor(d); renderDocs(); renderStatus(); }
                const sel = overlay.querySelector(`[data-cred="${d.id}"]`);
                if (sel) sel.value = known ? String(known.seq) : '';
                renderResults();
            }
        });

        overlay.addEventListener('change', e => {
            const cred = e.target.getAttribute && e.target.getAttribute('data-cred');
            if (!cred) return;
            const d = docs.find(x => x.id === cred);
            if (!d) return;
            const opt = e.target.selectedOptions[0];
            d.creditorSeq = e.target.value || '';
            d.creditorName = (opt && opt.getAttribute('data-name')) || '';
            applyLearnedLedgers(d);
            if (d.rows && (LAYOUT_TEMPLATES[d.creditorSeq] || INVOICE_SPOTS[d.creditorSeq] || d.parsed.viaLayout)) { reReadForCreditor(d); renderDocs(); renderStatus(); }
            const manual = overlay.querySelector(`[data-credseq="${d.id}"]`);
            if (manual) manual.value = d.creditorSeq;
            const hint = overlay.querySelector(`[data-credhint="${d.id}"]`);
            if (hint && d.creditorName) hint.textContent = `Gekozen: ${d.creditorName}`;
            renderResults();
        });

        $('spec-text').addEventListener('input', e => handleText(e.target.value));
        $('spec-text').addEventListener('paste', () => setTimeout(() => handleText($('spec-text').value), 0));

        overlay.addEventListener('click', e => {
            const del = e.target.getAttribute && e.target.getAttribute('data-del');
            if (del) { removeDoc(del); return; }
            const teach = e.target.getAttribute && e.target.getAttribute('data-teach');
            if (teach) { const d = docs.find(x => x.id === teach); if (d) teachLayout(d); return; }
            const aiAsk = e.target.getAttribute && e.target.getAttribute('data-aiask');
            if (aiAsk) {
                const d = docs.find(x => x.id === aiAsk);
                if (d && d.aiPayload) { startGemini(d, d.aiPayload, d.aiText, true); renderDocs(); renderStatus(); }
                return;
            }
            const aiInv = e.target.getAttribute && e.target.getAttribute('data-aiinv');
            if (aiInv) {
                const d = docs.find(x => x.id === aiInv);
                if (d && d.aiInvoice) { d.invoiceNo = d.aiInvoice; d.aiInvoice = ''; d.aiInvoiceTaken = true; renderDocs(); renderResults(); }
                return;
            }
            const reading = e.target.getAttribute && e.target.getAttribute('data-reading');
            if (reading) {
                const [id, which] = reading.split('|');
                const d = docs.find(x => x.id === id);
                if (d) { useReading(d, which); d.readingByHand = true; renderDocs(); renderResults(); renderStatus(); }
                return;
            }
            if (e.target.id === 'spec-override') { refreshFooter(); return; }
            if (e.target.id === 'spec-all-check') {
                const on = e.target.checked;
                docTransports().forEach(p => { p.tr.pick = on; });
                renderResults();
                return;
            }
            const attr = name => e.target.getAttribute && e.target.getAttribute(name);
            if (attr('data-lineedit')) { startEdit(attr('data-lineedit')); return; }
            if (attr('data-linesave')) { saveLine(attr('data-linesave')); return; }
            if (attr('data-linedel')) { deleteLine(attr('data-linedel')); return; }
            if (attr('data-addline')) {
                const [docId, i] = attr('data-addline').split('|');
                addLine(docId, parseInt(i, 10));
                return;
            }
            // typing in a line is not choosing or unchoosing its transport
            if (e.target.closest('.fip-linerow.is-editing')) return;
            const docCheck = e.target.getAttribute && e.target.getAttribute('data-doccheck');
            if (docCheck) {
                const d = docs.find(x => x.id === docCheck);
                if (d) d.parsed.transports.forEach(tr => { tr.pick = e.target.checked; });
                renderResults();
                return;
            }
            const row = e.target.closest('.fip-spec-row');
            if (!row) return;
            const d = docs.find(x => x.id === row.getAttribute('data-doc'));
            const tr = d && d.parsed.transports[parseInt(row.getAttribute('data-i'), 10)];
            if (!tr) return;
            // a click anywhere on the row toggles it; the checkbox handles itself
            tr.pick = e.target.classList && e.target.classList.contains('spec-pick')
                ? e.target.checked : !tr.pick;
            renderResults();
        });

        overlay.addEventListener('keydown', e => {
            const row = e.target.closest && e.target.closest('.fip-linerow.is-editing');
            if (!row) return;
            if (e.key === 'Enter') { e.preventDefault(); saveLine(row.getAttribute('data-linekey')); }
            else if (e.key === 'Escape') { e.stopPropagation(); cancelEdit(); }
        });

        $('spec-copy').addEventListener('click', () => {
            const many = docs.filter(d => !d.error).length > 1;
            const head = (many ? 'Factuur\tBestand\t' : '') + 'Zending\tDetails\tRegels\tBedrag';
            const tsv = [head].concat(docTransports().map(({ doc, tr }) =>
                (many ? [doc.invoiceNo, doc.name] : []).concat([
                    transportName(tr), transportFacts(tr).join(' · '), tr.lines.length,
                    tr.total.toFixed(2).replace('.', ',')]).join('\t'))).join('\n');
            navigator.clipboard.writeText(tsv).then(() => {
                $('spec-copy').textContent = 'Gekopieerd ✓';
                setTimeout(() => { $('spec-copy').textContent = 'Overzicht kopiëren'; }, 1600);
            }).catch(() => fipTell('Kopiëren naar het klembord is mislukt.'));
        });

        const close = () => {
            overlay.dispatchEvent(new Event('fip-close'));
            if (overlay.parentNode) document.body.removeChild(overlay);
            document.removeEventListener('keydown', onKey);
        };
        function onKey(e) { if (e.key === 'Escape') close(); }
        document.addEventListener('keydown', onKey);
        $('spec-cancel').addEventListener('click', close);

        function collectOptions() {
            const combineEl = overlay.querySelector('input[name="spec-combine"]:checked');
            return {
                descMode: $('spec-descmode').value,
                combine: combineEl && combineEl.value === 'combine',
                ignoreExisting: !!($('spec-ignore-existing') && $('spec-ignore-existing').checked)
            };
        }

        async function startWorklist(pairs, opts) {
            const used = [...new Set(pairs.map(p => p.doc))];
            // Learn only from a creditor that was actually booked on.
            used.forEach(d => learnCreditorMarks(d.parsed.marks, d.creditorSeq, d.creditorName));
            used.forEach(learnLedgers);
            // an invoice number typed by hand: remember where it stood
            used.forEach(d => {
                if (!d.rows || !d.creditorSeq || !d.invoiceNo || d.invoiceNo === (d.ownParsed || d.parsed).invoiceNo) return;
                const spot = spotOfValue(d.rows, d.invoiceNo);
                if (spot) saveInvoiceSpot(d.creditorSeq, spot, d.creditorName);
            });

            const first = used[0];
            REPORT_CONTEXT = {
                invoiceNo: first ? first.invoiceNo : '',
                creditor: first ? first.creditorName : '',
                creditorSeq: first ? first.creditorSeq : '',
                amount: pairs.reduce((a, p) => a + p.tr.total, 0),
                document: first ? first.file : null
            };
            const without = used.filter(d => !d.creditorSeq);
            if (without.length) {
                const go = await fipAsk({
                    title: 'Geen crediteur',
                    message: (without.length === used.length
                        ? 'Er is geen crediteurnummer ingevuld, dus de crediteur wordt niet automatisch gezet.'
                        : `Bij ${without.length} van de ${used.length} facturen is geen crediteurnummer ingevuld`
                          + ` (${without.map(d => d.name).join(', ')}), dus daar wordt de crediteur niet automatisch gezet.`)
                        + '\n\nToch doorgaan?',
                    okLabel: 'Doorgaan', cancelLabel: 'Terug'
                });
                if (!go) return false;
            }
            localStorage.setItem('fiton_spec_prefs', JSON.stringify({
                descMode: opts.descMode, combine: opts.combine
            }));
            saveWorklist({
                running: true, index: 0, attempts: 0,
                // Kept for a report or a resume that still reads the old fields.
                invoiceNo: first ? first.invoiceNo : '',
                creditorSeq: first ? first.creditorSeq : '',
                creditorName: first ? first.creditorName : '',
                creditor: first ? first.creditorName : '',
                fileName: first ? first.name : '',
                confidence: first ? first.parsed.confidence : '',
                statedTotal: first ? first.parsed.statedTotal : null,
                amount: used.length === 1 ? (first ? first.parsed.calcTotal : null) : REPORT_CONTEXT.amount,
                descMode: opts.descMode, combine: opts.combine,
                searchUrl: location.href,
                user: fitonUser(), startedAt: Date.now(),
                /* One id for everything read in together, so the dashboard can
                   fold the 34 invoices of one afternoon into one dossier. */
                batchId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
                ignoreExisting: !!opts.ignoreExisting,
                /* What was read per document, so the end report can go out one
                   row per invoice however many went in at once. */
                docs: used.map(d => ({
                    docId: d.id, docName: d.name, invoiceNo: d.invoiceNo,
                    creditorSeq: d.creditorSeq, creditorName: d.creditorName,
                    amount: d.parsed.calcTotal, statedTotal: d.parsed.statedTotal != null ? d.parsed.statedTotal : null,
                    confidence: d.parsed.confidence || '',
                    readBy: d.parsed.viaGemini ? 'gemini' : 'parser',
                    gemini: d.ai ? d.ai.status : ''
                })),
                items: pairs.map(({ doc, tr }) => Object.assign({}, tr, {
                    status: 'pending',
                    docId: doc.id, docName: doc.name,
                    invoiceNo: doc.invoiceNo, creditorSeq: doc.creditorSeq, creditorName: doc.creditorName
                }))
            });
            /* The PDFs do not survive the page loads ahead; keep them for the
               reports at the end, largest first out if it gets out of hand. */
            let budget = MAX_REPORT_DOC_TOTAL;
            const keep = [];
            used.forEach(d => {
                if (!d.file) return;
                const size = d.file.base64.length;
                if (size > budget) return;
                budget -= size;
                keep.push({ docId: d.id, name: d.file.name, base64: d.file.base64 });
            });
            chrome.storage.local.set({ [REPORT_DOC_KEY]: keep }).catch(() => {});
            close();
            runWorklist();
            return true;
        }

        $('spec-submit').addEventListener('click', async () => {
            const chosen = chosenPairs();
            if (!chosen.length) return;
            const opts = collectOptions();
            const used = [...new Set(chosen.map(p => p.doc))];
            const totalLines = chosen.reduce((n, p) => n + (opts.combine ? 1 : p.tr.lines.length), 0);
            const sum = chosen.reduce((a, p) => a + p.tr.total, 0);

            const noNumber = used.filter(d => !d.invoiceNo).length;
            const descNote = opts.descMode === 'invoiceOnly' && noNumber
                ? `Let op: ${noNumber === used.length ? 'geen factuurnummer' : `${noNumber} factu${noNumber === 1 ? 'ur' : 'ren'} zonder nummer`}`
                  + ' — de omschrijving wordt dan de kostensoort.\n\n' : '';
            const unnamed = chosen.filter(p => !transportName(p.tr)).length;
            const unnamedNote = unnamed
                ? `Let op: ${unnamed} zending${unnamed === 1 ? '' : 'en'} zonder container, eenheid of referentie kan niet worden opgezocht en wordt als niet gevonden gemeld.\n\n` : '';
            /* With one invoice the containers themselves are the useful list;
               with a stack of them it is the invoices. */
            const what = used.length === 1
                ? chosen.map(p => transportName(p.tr) || '?').join(', ')
                : used.map(d => `${d.invoiceNo || d.name}: ${chosen.filter(p => p.doc === d).length} zending(en)`).join('\n');
            const go = await fipAsk({
                title: used.length > 1
                    ? `${chosen.length} zendingen uit ${used.length} facturen boeken`
                    : chosen.length === 1 ? 'Eén zending boeken' : `${chosen.length} zendingen boeken`,
                message: `${what}\n\n`
                       + `Samen ${money(sum)} in ${totalLines} regel${totalLines === 1 ? '' : 's'}.\n\n`
                       + descNote + unnamedNote
                       + 'Elke zending wordt apart opgezocht en op het eigen dossier geboekt, met het factuurnummer en de crediteur van de factuur waar hij op stond. '
                       + 'Laat dit tabblad open staan.\n\nStarten?',
                okLabel: 'Starten', cancelLabel: 'Annuleren'
            });
            if (!go) return;
            startWorklist(chosen, opts);
        });

        renderDocs();
        $('spec-text').focus();
    }

    function showCostModal(callback, restore) {
        if (document.querySelector('.fip-overlay')) return;

        let prefs = {};
        try { prefs = JSON.parse(localStorage.getItem('fiton_cost_prefs') || '{}'); } catch (e) {}

        const carrierKey = prefs.carrier || CARRIERS[0].key;
        const typeKey = prefs.containerType || '40RF';

        const overlay = document.createElement('div');
        overlay.className = 'fip-overlay fip-root';
        overlay.innerHTML = `
        <div class="fip-modal">
            <div class="fip-modal-head">
                <div>
                    ${stepsHtml(0, true)}
                    <h3>Kosten boeken — carriertemplate</h3>
                    <p>Bedragen per carrier en containertype · bron: <span id="rates-source">${esc(RATES_META.source)}</span>${RATES_META.version ? ' v' + esc(String(RATES_META.version)) : ''}</p>
                </div>
                <button class="fip-modal-close" id="cost-cancel" title="Sluiten — je invoer blijft bewaard (Esc)">&times;</button>
            </div>

            <div class="fip-modal-body">
                <div class="fip-draft" id="cost-draft" data-nosnap style="display:none;"></div>
                <div class="fip-card">
                    <div class="fip-card-title">Zending</div>
                    <div class="fip-grid">
                        <div class="fip-field">
                            <label>Carrier</label>
                            <select id="cost-carrier">
                                ${CARRIERS.map(c => `<option value="${c.key}" ${c.key === carrierKey ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
                            </select>
                        </div>
                        <div class="fip-field">
                            <div class="fip-hint" id="cost-account" style="display:none; margin-bottom:6px;"></div>
                            <label>Tarievenpagina carrier</label>
                            <a id="cost-tariff-link" class="fip-tarifflink" target="_blank" rel="noopener">openen</a>
                            <div class="fip-hint">Controleer of bewerk de bedragen hieronder</div>
                        </div>
                        <div class="fip-field">
                            <label>Containertype</label>
                            <select id="cost-type">
                                ${CONTAINER_TYPES.map(tp => `<option value="${tp.key}" ${tp.key === typeKey ? 'selected' : ''}>${esc(tp.label)}</option>`).join('')}
                            </select>
                        </div>
                        <div class="fip-field">
                            <label>Aantal containers</label>
                            <input type="number" id="cost-containers" min="1" step="1" value="${prefs.containers || 1}">
                        </div>
                        <div class="fip-field">
                            <label>Factuurnummer carrier</label>
                            <input type="text" id="cost-invoice" placeholder="bijv. NL260817541I" value="">
                            <div class="fip-hint">Komt in de omschrijving van elke regel</div>
                        </div>
                    </div>
                </div>

                <div class="fip-card">
                    <div class="fip-card-title">Kosten van de carrierfactuur <span class="fip-count" id="cost-count">0</span></div>
                    <div class="fip-hint" style="margin:-4px 0 10px;">Leeg of 0 = niet boeken. Bedragen worden onthouden per carrier en containertype.</div>
                    <div class="fip-grid" id="cost-charges"></div>
                </div>

                <div class="fip-card">
                    <div class="fip-card-title">Crediteur</div>
                    <div class="fip-checklist">
                        <label class="fip-check">
                            <input type="checkbox" id="cost-setcreditor" ${prefs.setCreditor === false ? '' : 'checked'}>
                            <span>Crediteur automatisch instellen</span>
                        </label>
                    </div>
                    <div class="fip-hint" id="cost-creditor-note" style="margin-top:6px;"></div>
                </div>

                <div class="fip-card">
                    <div class="fip-card-title">Boekwijze</div>
                    <div class="fip-checklist">
                        <label class="fip-check"><input type="radio" name="cost-combine" value="split" ${prefs.combine ? '' : 'checked'}>
                            <span>Aparte regels per kostensoort</span></label>
                        <label class="fip-check"><input type="radio" name="cost-combine" value="combine" ${prefs.combine ? 'checked' : ''}>
                            <span>Alles samen op één THC-regel</span></label>
                    </div>
                    <div class="fip-field" style="margin-top:10px; max-width:280px;">
                        <label>Omschrijving</label>
                        <select id="cost-descmode">
                            <option value="invoice" ${(prefs.descMode || 'invoice') === 'invoice' ? 'selected' : ''}>Alleen factuurnummer</option>
                            <option value="both" ${prefs.descMode === 'both' ? 'selected' : ''}>Factuurnummer + kostensoort</option>
                            <option value="name" ${prefs.descMode === 'name' ? 'selected' : ''}>Alleen kostensoort</option>
                        </select>
                    </div>
                </div>
            </div>

            <div class="fip-modal-foot">
                <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" id="cost-save-rates">Tarieven bewaren</button>
                <div class="fip-foot-total">
                    <span id="cost-lines">0 regels</span>
                    <strong id="cost-total">${money(0)}</strong>
                </div>
                <button type="button" class="fip-btn fip-btn-primary" id="cost-submit">Controleer regels</button>
            </div>
        </div>`;

        document.body.appendChild(overlay);
        enableModalResize(overlay, 'fiton_modal_size_cost');

        const $ = id => document.getElementById(id);

        function paintCharges() {
            const carrier = $('cost-carrier').value;
            const type = $('cost-type').value;

            const meta = CARRIERS.find(c => c.key === carrier);
            const noteBox = $('cost-creditor-note');
            if (noteBox) {
                const on = $('cost-setcreditor') && $('cost-setcreditor').checked;
                noteBox.textContent = (meta && meta.creditorSeq)
                    ? (on ? `Wordt geboekt op crediteur ${meta.name} (${meta.creditorSeq}).`
                          : `Crediteur wordt niet gewijzigd; ${meta.name} is ${meta.creditorSeq}.`)
                    : 'Voor deze carrier is geen crediteurnummer bekend — stel de crediteur zelf in.';
            }

            const accBox = $('cost-account');
            if (accBox) {
                accBox.textContent = (meta && meta.account) ? ('Ons klantnummer bij ' + meta.name + ': ' + meta.account) : '';
                accBox.style.display = (meta && meta.account) ? 'block' : 'none';
            }
            const link = $('cost-tariff-link');
            if (meta && meta.tariff) {
                link.href = meta.tariff;
                link.textContent = meta.name + ' tarieven';
                link.classList.remove('is-off');
            } else {
                link.removeAttribute('href');
                link.textContent = 'geen link bekend';
                link.classList.add('is-off');
            }
            $('cost-charges').innerHTML = CARRIER_CHARGES.map(ch => {
                const stored = carrierRate(carrier, type, ch.key);
                return `
                <div class="fip-field">
                    <label>${esc(ch.desc)}</label>
                    <input type="number" class="cost-amount" data-key="${ch.key}" min="0" step="0.01"
                           placeholder="0,00" value="${stored !== null ? stored : ''}">
                </div>`;
            }).join('');
            refresh();
        }

        function collect() {
            const amounts = {};
            overlay.querySelectorAll('.cost-amount').forEach(inp => {
                const v = parseFloat(inp.value);
                if (!isNaN(v) && v > 0) amounts[inp.getAttribute('data-key')] = round2(v);
            });
            const combineEl = overlay.querySelector('input[name="cost-combine"]:checked');
            return {
                carrier: $('cost-carrier').value,
                containerType: $('cost-type').value,
                containers: Math.max(1, Math.round(parseFloat($('cost-containers').value) || 1)),
                invoiceNo: $('cost-invoice').value.trim(),
                amounts,
                combine: combineEl && combineEl.value === 'combine',
                descMode: $('cost-descmode').value,
                setCreditor: $('cost-setcreditor') ? $('cost-setcreditor').checked : true
            };
        }

        function refresh() {
            const o = collect();
            const items = buildCostItems(o);
            const total = items.reduce((sum, i) => sum + i.qty * i.price, 0);
            $('cost-total').textContent = money(total);
            $('cost-lines').textContent = `${items.length} regel${items.length === 1 ? '' : 's'}`;
            $('cost-count').textContent = Object.keys(o.amounts).length;
            $('cost-submit').disabled = items.length === 0;
        }

        overlay.addEventListener('input', refresh);
        overlay.addEventListener('change', e => {
            if (e.target.id === 'cost-carrier' || e.target.id === 'cost-type') paintCharges();
            else if (e.target.id === 'cost-setcreditor') paintCharges();
            else refresh();
        });

        $('cost-save-rates').addEventListener('click', () => {
            const o = collect();
            setCarrierRates(o.carrier, o.containerType, o.amounts);
            const b = $('cost-save-rates');
            b.textContent = 'Bewaard ✓';
            setTimeout(() => { b.textContent = 'Tarieven bewaren'; }, 1600);
        });

        const close = () => {
            overlay.dispatchEvent(new Event('fip-close'));
            if (overlay.parentNode) document.body.removeChild(overlay);
            document.removeEventListener('keydown', onKey);
        };
        function onKey(e) { if (e.key === 'Escape') close(); }
        document.addEventListener('keydown', onKey);
        $('cost-cancel').addEventListener('click', close);
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });

        $('cost-submit').addEventListener('click', async () => {
            const o = collect();
            const items = buildCostItems(o);
            if (!items.length) return;

            if (!o.invoiceNo && o.descMode !== 'name') {
                const go = await fipAsk({
                    title: 'Geen factuurnummer',
                    message: 'Er is geen factuurnummer van de carrier ingevuld. De omschrijving valt dan terug op de kostensoort.\n\nToch doorgaan?',
                    okLabel: 'Doorgaan', cancelLabel: 'Terug'
                });
                if (!go) return;
            }

            localStorage.setItem('fiton_cost_prefs', JSON.stringify({
                carrier: o.carrier, containerType: o.containerType, containers: o.containers,
                combine: o.combine, descMode: o.descMode, setCreditor: o.setCreditor
            }));
            const fields = modalSnapshot(costBody);
            saveDraft('cost', fields);
            close();
            callback(o, items, fields);
        });

        paintCharges();
        // as on the template window: carrier and type draw the amounts, so they go back first
        const costBody = overlay.querySelector('.fip-modal-body');
        const kept = restore || loadDraft('cost');
        if (kept && kept.fields) {
            modalRestore(costBody, kept.fields, e => e.id === 'cost-carrier' || e.id === 'cost-type' || e.id === 'cost-setcreditor');
            paintCharges();
            modalRestore(costBody, kept.fields);
            refresh();
            const note = $('cost-draft');
            note.innerHTML = `<span>↺</span><div>${restore ? 'Terug uit het overzicht — je invoer staat er nog.'
                : `Je invoer van ${timeOf(kept.at)} voor deze zending is teruggezet.`}</div>
                <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" id="cost-draft-reset">Opnieuw beginnen</button>`;
            note.style.display = '';
            $('cost-draft-reset').addEventListener('click', () => {
                discardDraft = true;
                clearDraft('cost');
                close();
                showCostModal(callback);
            });
        }
        let draftTimer = null, discardDraft = false;
        const keepDraft = () => {
            clearTimeout(draftTimer);
            draftTimer = setTimeout(() => saveDraft('cost', modalSnapshot(costBody)), 300);
        };
        overlay.addEventListener('input', keepDraft);
        overlay.addEventListener('change', keepDraft);
        overlay.addEventListener('fip-close', () => {
            clearTimeout(draftTimer);
            if (!discardDraft && overlay.isConnected) saveDraft('cost', modalSnapshot(costBody));
        });
        $('cost-invoice').focus();
    }

    /* =========================================================================
       CLIENT TEMPLATES FROM AN OFFER
       -------------------------------------------------------------------------
       A new client no longer needs a new version of the extension. Gemini
       reads the offer (PDF) into the parts a template is made of - transport
       per destination, documentation, fixed lines, options, coldstore and
       terminal rates per unit, diesel - and the editor shows it all, every
       price marked by whether it is printed in the offer's own text. Nothing
       is kept until Opslaan. The template then sits in the client list like
       the built-in ones, per person in chrome.storage.local; Exporteren and
       Importeren pass it to a colleague. Without Gemini the same editor starts
       empty, to fill in by hand.
       ========================================================================= */
    const CUSTOM_KEY = 'customClients';
    let CUSTOM_CLIENTS = {};
    const ledgerById = id => Object.values(LEDGER).find(l => l.id === String(id))
        || LEDGER_LIST.find(l => l.id === String(id)) || LEDGER.misc;

    /* Which ledger a rate in an offer books on. Offers word things the way
       templates do, not the way invoices do, so these come first; the invoice
       rules after them. */
    const OFFER_LEDGER_RULES = [
        [/uitvoer|export/i,                                                   'exportDoc'],
        [/t1 closure|closure|afmelden t1|afmelden/i,                          'closureTransit'],
        [/\bt1\b|transit|opslagdocument|re-?export/i,                         'transit'],
        // "Import direct representation (incl 3 HS codes)" is the declaration, not the extra codes
        [/direct(e)? (representation|vertegenwoordiging)|invoeraangifte|import (declaration|clearance|customs)|aangifte ten invoer/i, 'importDoc'],
        [/hs.?code/i,                                                         'extraHsCodes'],
        [/courier|koerier/i,                                                  'courier'],
        [/no.?show/i,                                                         'noShow'],
        [/cancel|annuler/i,                                                   'cancellation'],
        [/extra stop|multishop|multi.?stop/i,                                 'extraStop'],
        [/maasvlakte|terminal (surcharge|toeslag)|terminaltoeslag|delta|euromax|\brwg\b/i, 'trucking'],
        [/customs inspection|douane.?inspectie|intervention customs|scan/i,   'customsInsp'],
        // "Printing documents at the inspection point" is documentation, wherever it is done
        [/print|documentat|license|licentie|seal|zegel|verzegel|kopie|copy/i, 'docs'],
        [/intervention nvwa|inspection appointment|aanmelden|inspectie|keurpunt|inspection point|checkpoint/i, 'vet'],
        [/plug.?in/i,                                                         'plugIn'],
        [/in.?(en|and|\/|-).?(uit|out)|in- en uitslag|outtake|intake/i,       'warehouseInOut'],
        [/overladen|crossdock|cross.?dock/i,                                  'crossdock'],
        [/storage|opslag/i,                                                   'warehouseStorage'],
        [/shunt|afzetten|opzetten|off and on chassis|container handling/i,    'containerHandling'],
        [/handling/i,                                                         'handling']
    ];
    function offerLedger(desc) {
        const hit = OFFER_LEDGER_RULES.find(([re, key]) => re.test(desc) && LEDGER[key]);
        if (hit) return LEDGER[hit[1]];
        const rule = SPEC_LEDGER_RULES.find(r => r.re.test(desc));
        return rule ? rule.led() : LEDGER.misc;
    }

    // Every amount in a text, read the Dutch way and the English way ("12.50,-", "1.269,75", "€85", "35,-")
    function amountsInText(text) {
        const out = new Set();
        (String(text || '').match(/\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,5})?/g) || []).forEach(tok => {
            const nl = parseFloat(tok.replace(/\./g, '').replace(',', '.'));
            const en = parseFloat(tok.replace(/,/g, ''));
            const plain = parseFloat(tok.replace(',', '.'));
            [nl, en, plain].forEach(v => { if (isFinite(v)) out.add(Math.round(v * 100) / 100); });
        });
        return out;
    }

    /* How much of a PDF's text came out as words. Some offers (Word exports
       with subset fonts) read as "PÙî:èj1ô2eÙÙÙ" on most lines: then a price
       not found in the text says nothing about the offer. Share of the lines
       with text that read as words and figures. */
    function textQuality(text) {
        // a space some fonts leave out of their table comes through as Ù or ß
        const lines = String(text || '').split('\n').map(l => l.replace(/[Ùß]/g, ' ').trim()).filter(l => l.length >= 3);
        if (!lines.length) return 0;
        const wordy = w => /^[A-Za-z0-9€$£%&()'’"“”.,:;\/+\-–—#@*!?]+$/.test(w) && (/\d/.test(w) || /[aeiouy]/i.test(w) || w.length <= 3);
        const good = lines.filter(l => {
            const words = l.split(/\s+/).filter(Boolean);
            return words.filter(wordy).length >= words.length * 0.8;
        });
        return Math.round(good.length / lines.length * 100) / 100;
    }

    function clientFromStore(rec) {
        const c = rec.cfg || {};
        const nl = c.lang === 'nl';
        const priced = (x, extra) => (x && isFinite(Number(x.price)) && x.desc ? Object.assign({ desc: x.desc, price: Number(x.price) }, extra || {}) : null);
        return {
            name: c.name, subtitle: c.subtitle || '', lang: nl ? 'nl' : 'en', custom: true,
            ggb: priced(c.ggb) || { price: 0, desc: 'CHED / CVED' },
            inspectionPoint: priced(c.inspectionPoint) || { price: 0, desc: nl ? 'Gebruik keurpunt' : 'Use of inspection point' },
            copyChed: priced(c.copyChed, { defaultQty: 0 }),
            afterHours: priced(c.afterHours),
            catchCerts: false,
            genset: priced(c.genset, { defaultChecked: false }),
            plugin: c.plugin && priced(c.plugin) ? Object.assign(priced(c.plugin), { label: c.plugin.desc }) : null,
            chassis: priced(c.chassis),
            waiting: priced(c.waiting) || { price: 0, desc: nl ? 'Wachturen' : 'Waiting hours' },
            dieselDefault: c.dieselDefault || '0%',
            dieselIncluded: 0,
            fixedFuelBase: 0,
            nvwaPerKgLine: false,
            nvwaDesc: kg => (nl ? `Netto gewicht: ${kg} kg` : `Net weight: ${kg} kg`),
            options: (c.options || []).map(o => {
                const ledger = ledgerById(o.ledgerId);
                return { key: o.key, ledger, desc: o.desc, price: Number(o.price) || 0, perCtr: !!o.perCtr,
                         fuelBase: ledger.id === LEDGER.trucking.id };
            }),
            debtorHints: (c.debtorHints || []).filter(Boolean),
            extras: (c.extras || []).map(x => ({ group: x.group || (nl ? 'Overig' : 'Other'), key: x.key, ledger: ledgerById(x.ledgerId),
                                                 desc: x.desc, price: Number(x.price) || 0, unit: x.unit || (nl ? 'stuk' : 'unit') })),
            base: (c.base || []).map(b => ({ ledger: ledgerById(b.ledgerId), desc: b.desc, qty: 1.000, price: Number(b.price) || 0, perCtr: !!b.perCtr }))
        };
    }
    function installCustomClients(map) {
        Object.keys(CUSTOM_CLIENTS).forEach(k => { delete CLIENTS[k]; delete DESTINATIONS[k]; });
        CUSTOM_CLIENTS = {};
        Object.entries(map || {}).forEach(([key, rec]) => {
            if (!rec || !rec.cfg || !rec.cfg.name || (CLIENTS[key] && !CLIENTS[key].custom)) return;
            try {
                CLIENTS[key] = clientFromStore(rec);
                DESTINATIONS[key] = (rec.destinations || []).map((d, i) => ({
                    id: d.id || `${key}_${i + 1}`, price: Number(d.price) || 0, label: d.label, desc: d.desc || d.label,
                    foreign: !!d.foreign, fuelIncluded: !!d.fuelIncluded,
                    maut: Number(d.maut) || 0, toll: Number(d.toll) || 0
                }));
                CUSTOM_CLIENTS[key] = rec;
            } catch (e) { log('Custom client unreadable', key, e); }
        });
    }
    function loadCustomClients() {
        return new Promise(resolve => {
            try {
                chrome.storage.local.get([CUSTOM_KEY], d => {
                    installCustomClients(d && d[CUSTOM_KEY]);
                    if (Object.keys(CUSTOM_CLIENTS).length) log(`Own client templates: ${Object.keys(CUSTOM_CLIENTS).length}`);
                    resolve();
                });
            } catch (e) { resolve(); }
        });
    }
    function storeCustomClients() {
        return new Promise(res => chrome.storage.local.set({ [CUSTOM_KEY]: CUSTOM_CLIENTS }, res));
    }
    async function saveCustomClient(key, rec) {
        const all = Object.assign({}, CUSTOM_CLIENTS, { [key]: rec });
        installCustomClients(all);
        await storeCustomClients();
        refreshClientSelector(key);
    }
    async function deleteCustomClient(key) {
        const all = Object.assign({}, CUSTOM_CLIENTS);
        delete all[key];
        installCustomClients(all);
        await storeCustomClients();
        refreshClientSelector();
    }
    function refreshClientSelector(select) {
        const sel = document.getElementById('template-selector');
        if (!sel) return;
        const keep = select || sel.value;
        sel.innerHTML = `<option value="">Selecteer klant…</option>`
            + Object.keys(CLIENTS).map(k => `<option value="${k}">${esc(CLIENTS[k].name)}${CLIENTS[k].custom ? ' · eigen' : ''}</option>`).join('');
        if (CLIENTS[keep]) sel.value = keep;
        sel.dispatchEvent(new Event('change'));
    }
    const slugOf = name => normalise(String(name || '')).replace(/\b(gmbh|co|kg|bv|b v|nv|ag|ltd|sa|srl|spa|inc)\b/g, ' ')
        .replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'klant';
    function newClientKey(name) {
        const base = `c_${slugOf(name)}`;
        let key = base, n = 2;
        while (CLIENTS[key]) key = `${base}${n++}`;
        return key;
    }

    /* Gemini's reading as a template to edit. Nothing in it is trusted yet:
       the editor marks every price against the offer's own text. */
    function templateFromOffer(ai, fileName) {
        const a = ai || {};
        const nl = /^(nl|dutch|nederlands)/i.test(a.language || '');
        const num = v => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v));
        const pr = x => (x && x.description && num(x.price) !== null ? { desc: String(x.description).trim(), price: num(x.price) } : null);
        const where = [a.clientCity, a.clientCountry].filter(Boolean).join(', ');
        const subtitle = [where, a.offerDate ? `${nl ? 'offerte' : 'offer'} ${a.offerDate}` : '',
                          num(a.paymentDays) ? (nl ? `betaling ${num(a.paymentDays)} dagen` : `payment ${num(a.paymentDays)} days`) : '']
            .filter(Boolean).join(' · ');
        const charges = (a.charges || []).filter(c => c && c.description && num(c.price) !== null);
        const line = (c, i, prefix) => ({ key: `${prefix}${i + 1}`, desc: String(c.description).trim(), price: num(c.price),
                                         perCtr: !!c.perContainer, ledgerId: offerLedger(c.description).id });
        const legal = /\s*\b(gmbh\s*&\s*co\.?\s*kg|gmbh|b\.?v\.?|n\.?v\.?|ag|ltd|s\.a\.|srl|spa)\.?\s*$/i;
        return {
            cfg: {
                name: String(a.clientName || '').trim(),
                subtitle,
                lang: nl ? 'nl' : 'en',
                debtorHints: a.clientName ? [String(a.clientName).replace(legal, '').trim()] : [],
                dieselDefault: num(a.dieselPercent) !== null ? `${num(a.dieselPercent)}%` : '',
                ggb: pr(a.ched), inspectionPoint: pr(a.inspectionPoint), copyChed: pr(a.copyChed), afterHours: pr(a.afterHours),
                waiting: pr(a.waitingHour), genset: pr(a.genset), chassis: pr(a.chassisDay), plugin: pr(a.pluginDay),
                base: charges.filter(c => c.always).map((c, i) => line(c, i, 'b')),
                options: charges.filter(c => !c.always).map((c, i) => line(c, i, 'o')),
                extras: (a.perUnit || []).filter(x => x && x.description && num(x.price) !== null).map((x, i) => ({
                    key: `x${i + 1}`, group: x.group || '', desc: String(x.description).trim(), price: num(x.price),
                    unit: x.unit || '', ledgerId: offerLedger(x.description).id }))
            },
            destinations: (a.transport || []).filter(t => t && t.destination && num(t.price) !== null).map(t => ({
                label: String(t.destination).trim(),
                desc: (nl ? 'Transport Rotterdam terminal – ' : 'Trucking Rotterdam terminal – ') + String(t.destination).trim()
                      + (t.condition ? ` (${t.condition})` : ''),
                // a "TOL" for a German destination is the Maut the template bills as such
                price: num(t.price), maut: num(t.maut) || (t.abroad ? num(t.toll) || 0 : 0), toll: t.abroad && !num(t.maut) ? 0 : num(t.toll) || 0,
                foreign: !!t.abroad, fuelIncluded: !!t.includesFuel })),
            netNet: (a.netNetItems || []).filter(Boolean),
            source: { file: fileName || '', at: Date.now(), model: a._model || '' }
        };
    }

    function geminiReadOffer(doc) {
        return new Promise((resolve, reject) => {
            try {
                chrome.runtime.sendMessage({ type: 'geminiReadOffer', doc }, res => {
                    const err = chrome.runtime.lastError;
                    if (err) return reject(new Error(err.message));
                    if (!res || !res.ok) return reject(new Error((res && res.error) || 'geen antwoord'));
                    resolve(res.data);
                });
            } catch (e) { reject(e); }
        });
    }

    function downloadJson(name, data) {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }

    /* The first window: an offer to read, or a template of your own to edit,
       pass on or remove. */
    function showOfferImport() {
        if (document.querySelector('.fip-overlay')) return;
        const overlay = document.createElement('div');
        overlay.className = 'fip-overlay fip-root';
        const own = () => Object.entries(CUSTOM_CLIENTS).sort((a, b) => a[1].cfg.name.localeCompare(b[1].cfg.name, 'nl'));
        const ownList = () => own().length ? own().map(([key, rec]) => `
            <div class="fip-ownclient" data-key="${esc(key)}">
                <div><b>${esc(rec.cfg.name)}</b><span>${esc(rec.cfg.subtitle || '')}${rec.source && rec.source.file ? ` · ${esc(rec.source.file)}` : ''}</span></div>
                <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" data-act="edit">Bewerken</button>
                <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" data-act="export" title="Als bestand, om aan een collega te geven">Exporteren</button>
                <button type="button" class="fip-btn fip-btn-danger fip-btn-sm" data-act="delete" title="Verwijderen">&times;</button>
            </div>`).join('') : '<div class="fip-empty">Nog geen eigen klanttemplates.</div>';
        overlay.innerHTML = `
        <div class="fip-modal" role="dialog" aria-modal="true" style="max-width:680px;">
            <div class="fip-modal-head">
                <div>
                    <h3>Klanttemplate uit offerte</h3>
                    <p>Gemini leest de offerte; jij controleert en slaat op. Daarna staat de klant in de lijst zoals de ingebouwde.</p>
                </div>
                <button class="fip-modal-close" id="offer-close" title="Sluiten (Esc)">&times;</button>
            </div>
            <div class="fip-modal-body">
                <div class="fip-card">
                    <div class="fip-card-title">Offerte inlezen</div>
                    <label class="fip-drop" id="offer-drop" style="display:block; cursor:pointer;">
                        <input type="file" id="offer-file" accept="application/pdf,.pdf" style="display:none;">
                        <div style="font-size:22px;">📄</div>
                        <b>Sleep hier de offerte</b> of <span class="fip-drop-link">kies een PDF</span>
                        <div class="fip-hint" id="offer-gemini-state"></div>
                    </label>
                    <div class="fip-hint" id="offer-status" style="margin-top:8px;"></div>
                    <div style="display:flex; gap:8px; margin-top:10px;">
                        <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" id="offer-empty">Leeg beginnen</button>
                        <label class="fip-btn fip-btn-ghost fip-btn-sm" style="cursor:pointer;">Importeren…
                            <input type="file" id="offer-import" accept="application/json,.json" style="display:none;"></label>
                    </div>
                </div>
                <div class="fip-card">
                    <div class="fip-card-title">Eigen klanttemplates <span class="fip-count" id="own-count">${own().length}</span></div>
                    <div id="own-list">${ownList()}</div>
                </div>
            </div>
        </div>`;
        document.body.appendChild(overlay);
        const $ = id => overlay.querySelector('#' + id);
        const close = () => {
            overlay.dispatchEvent(new Event('fip-close'));
            if (overlay.parentNode) overlay.remove();
            document.removeEventListener('keydown', onKey);
        };
        function onKey(e) { if (e.key === 'Escape') close(); }
        document.addEventListener('keydown', onKey);
        $('offer-close').addEventListener('click', close);
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
        $('offer-gemini-state').textContent = GEMINI_ON
            ? 'Gemini staat aan: de offerte wordt meteen gelezen.'
            : 'Gemini staat uit (Instellingen → Gemini). Je kunt wel leeg beginnen en zelf invullen.';
        const say = (text, tone) => { const s = $('offer-status'); s.textContent = text || ''; s.style.color = tone === 'err' ? 'var(--fip-danger)' : ''; };
        const repaint = () => { $('own-list').innerHTML = ownList(); $('own-count').textContent = own().length; };

        async function readOffer(file) {
            if (!file) return;
            if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) { say('Dat is geen PDF.', 'err'); return; }
            if (!GEMINI_ON) { say('Gemini staat uit. Zet hem aan onder Instellingen → Gemini, of begin leeg.', 'err'); return; }
            say(`${file.name} lezen…`);
            try {
                const buffer = await file.arrayBuffer();
                let text = '';
                try { const r = await pdfToRows(buffer.slice(0)); text = ((r.rows || r) || []).map(x => x.raw).join('\n'); } catch (e) { log('Offer text unreadable', e); }
                const quality = textQuality(text);
                say('✧ Gemini leest de offerte… (dat duurt meestal 10 tot 40 seconden)');
                const ai = await geminiReadOffer({ base64: bytesToBase64(buffer), mimeType: 'application/pdf' });
                const draft = templateFromOffer(ai, file.name);
                if (!draft.cfg.name && !draft.destinations.length && !draft.cfg.base.length) {
                    say('Gemini vond in dit document geen tarieven. Is het wel een offerte?', 'err');
                    return;
                }
                close();
                showClientEditor(draft, { text: quality > 0.1 ? text : '', quality, fromGemini: true });
            } catch (e) {
                say(`Gemini kon de offerte niet lezen: ${e.message}`, 'err');
            }
        }
        $('offer-file').addEventListener('change', e => readOffer(e.target.files[0]));
        const drop = $('offer-drop');
        drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('is-over'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
        drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('is-over'); readOffer(e.dataTransfer.files[0]); });
        $('offer-empty').addEventListener('click', () => {
            close();
            showClientEditor({ cfg: { name: '', subtitle: '', lang: 'nl', debtorHints: [], base: [], options: [], extras: [] },
                               destinations: [], source: { file: '', at: Date.now() } }, {});
        });
        $('offer-import').addEventListener('change', async e => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const data = JSON.parse(await file.text());
                const list = data && data.type === 'fiton-client-template' ? (data.templates || []) : [];
                if (!list.length || list.some(t => !t.record || !t.record.cfg || !t.record.cfg.name)) throw new Error('geen klanttemplate van deze extensie');
                for (const t of list) {
                    let key = t.key && /^c_[a-z0-9]+$/.test(t.key) ? t.key : newClientKey(t.record.cfg.name);
                    if (CLIENTS[key] && !CLIENTS[key].custom) key = newClientKey(t.record.cfg.name);
                    if (CUSTOM_CLIENTS[key]) {
                        const go = await fipAsk({ title: 'Bestaat al', message: `${t.record.cfg.name} staat al bij je eigen templates. Vervangen door die uit het bestand?`, okLabel: 'Vervangen', cancelLabel: 'Overslaan' });
                        if (!go) continue;
                    }
                    await saveCustomClient(key, t.record);
                }
                repaint();
                say(`${list.length} template(s) uit ${file.name} gelezen.`);
            } catch (err) { say(`Niet geïmporteerd: ${err.message}`, 'err'); }
            e.target.value = '';
        });
        $('own-list').addEventListener('click', async e => {
            const btn = e.target.closest('[data-act]');
            if (!btn) return;
            const key = btn.closest('[data-key]').dataset.key;
            const rec = CUSTOM_CLIENTS[key];
            if (!rec) return;
            if (btn.dataset.act === 'edit') { close(); showClientEditor(JSON.parse(JSON.stringify(rec)), { key }); }
            if (btn.dataset.act === 'export') {
                downloadJson(`klanttemplate-${slugOf(rec.cfg.name)}.json`, { type: 'fiton-client-template', version: 1, templates: [{ key, record: rec }] });
            }
            if (btn.dataset.act === 'delete') {
                const go = await fipAsk({ title: 'Template verwijderen?', message: `${rec.cfg.name} verdwijnt uit de klantenlijst. Exporteer hem eerst als je hem wilt bewaren.`, okLabel: 'Verwijderen', cancelLabel: 'Annuleren', tone: 'danger' });
                if (!go) return;
                await deleteCustomClient(key);
                repaint();
            }
        });
    }

    /* The editor: everything a template is made of, each price checked against
       the offer when there is one. */
    function showClientEditor(draft, opts) {
        if (document.querySelector('.fip-overlay')) return;
        const o = opts || {};
        const c = draft.cfg;
        const printed = o.text ? amountsInText(o.text) : null;
        // with only part of the text readable, a price not found in it is unknown, not wrong
        const partial = printed && (o.quality === undefined ? false : o.quality < 0.85);
        const ledgerChoices = [...new Map(LEDGER_LIST.map(l => [l.id, l])).values()].sort((a, b) => a.name.localeCompare(b.name, 'nl'));
        const ledgerSel = id => `<select data-f="ledgerId">${ledgerChoices.map(l => `<option value="${l.id}" ${l.id === String(id) ? 'selected' : ''}>${esc(l.name)} · ${l.id}</option>`).join('')}</select>`;
        const v = x => (x === null || x === undefined ? '' : esc(String(x)));
        const price = (val, extra) => `<span class="fip-pricecell"><input type="number" step="0.01" min="0" data-f="price" value="${v(val)}" ${extra || ''}><i class="fip-printed"></i></span>`;
        const del = '<button type="button" class="fip-row-del" data-del title="Regel verwijderen">&times;</button>';
        const destRow = d => `<tr data-row="dest">
            <td><input data-f="label" value="${v(d.label)}" placeholder="Bijv. Venlo"></td>
            <td><input data-f="desc" value="${v(d.desc)}"></td>
            <td class="num">${price(d.price)}</td>
            <td class="num"><input type="number" step="0.01" min="0" data-f="maut" value="${d.maut ? v(d.maut) : ''}" placeholder="0"></td>
            <td class="num"><input type="number" step="0.01" min="0" data-f="toll" value="${d.toll ? v(d.toll) : ''}" placeholder="0"></td>
            <td class="ctr"><input type="checkbox" data-f="foreign" ${d.foreign ? 'checked' : ''} title="Buitenland"></td>
            <td class="ctr"><input type="checkbox" data-f="fuelIncluded" ${d.fuelIncluded ? 'checked' : ''} title="Diesel zit in de prijs"></td>
            <td>${del}</td></tr>`;
        const lineRow = (kind, l) => `<tr data-row="${kind}">
            <td><input data-f="desc" value="${v(l.desc)}"></td>
            <td class="num">${price(l.price)}</td>
            <td class="ctr"><input type="checkbox" data-f="perCtr" ${l.perCtr ? 'checked' : ''} title="Per container"></td>
            <td>${ledgerSel(l.ledgerId || offerLedger(l.desc || '').id)}</td>
            <td>${del}</td></tr>`;
        const unitRow = x => `<tr data-row="extra">
            <td><input data-f="group" value="${v(x.group)}" placeholder="Bijv. Frigocare"></td>
            <td><input data-f="desc" value="${v(x.desc)}"></td>
            <td class="num">${price(x.price)}</td>
            <td><input data-f="unit" value="${v(x.unit)}" placeholder="pallet, dag…" style="width:80px;"></td>
            <td>${ledgerSel(x.ledgerId || offerLedger(x.desc || '').id)}</td>
            <td>${del}</td></tr>`;
        const DOC_FIELDS = [
            ['ggb', 'GGB / CHED per certificaat', 'CHED / CVED'],
            ['inspectionPoint', 'Gebruik keurpunt', c.lang === 'nl' ? 'Gebruik keurpunt' : 'Use of inspection point'],
            ['copyChed', 'Kopie CHED (optioneel)', c.lang === 'nl' ? 'Kopie GGB / CVED' : 'Copy CHED / CVED'],
            ['afterHours', 'Keurpunt na 17:00 (optioneel)', c.lang === 'nl' ? 'Toeslag keurpunt na 17:00 uur' : 'Inspection point after 17:00 hrs'],
            ['waiting', 'Wachtuur', c.lang === 'nl' ? 'Wachturen' : 'Waiting hours'],
            ['genset', 'Gen-set (optioneel)', 'Gen-Set'],
            ['chassis', 'Chassishuur per dag (optioneel)', c.lang === 'nl' ? 'Chassishuur per dag' : 'Chassis rental per day'],
            ['plugin', 'Plug-in per dag coldstore (optioneel)', 'Plug-in']
        ];
        const docRow = ([key, label, fallback]) => {
            const x = c[key] || {};
            return `<div class="fip-field fip-docfield" data-doc="${key}">
                <label>${esc(label)}</label>
                <div class="fip-docpair"><input type="text" data-f="desc" value="${v(x.desc)}" placeholder="${esc(fallback)}">${price(x.price, 'placeholder="—"')}</div>
            </div>`;
        };
        const table = (id, heads, rows, addLabel) => `
            <table class="fip-table fip-ed-table" id="${id}"><thead><tr>${heads.map(h => `<th class="${h[1] || ''}">${h[0]}</th>`).join('')}</tr></thead>
            <tbody>${rows}</tbody></table>
            <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" data-add="${id}">+ ${addLabel}</button>`;

        const overlay = document.createElement('div');
        overlay.className = 'fip-overlay fip-root';
        overlay.innerHTML = `
        <div class="fip-modal fip-modal-wide" role="dialog" aria-modal="true">
            <div class="fip-modal-head">
                <div>
                    <h3>${o.key ? 'Klanttemplate bewerken' : 'Nieuwe klanttemplate'}</h3>
                    <p>${o.fromGemini ? `✧ Gelezen door Gemini${draft.source && draft.source.file ? ` uit ${esc(draft.source.file)}` : ''} — controleer alles, vooral wat met ⚠ gemarkeerd is.` : 'Vul de tarieven uit de offerte in.'}</p>
                </div>
                <button class="fip-modal-close" id="ed-cancel" title="Sluiten (Esc)">&times;</button>
            </div>
            <div class="fip-modal-body">
                ${printed ? `<div class="fip-banner fip-banner-quiet"><span>✓</span><div>Elke prijs is vergeleken met de tekst van de offerte: <b>✓</b> staat erin, ${partial
                    ? `<b>?</b> niet gevonden — de tekst van deze PDF is maar voor ${Math.round(o.quality * 100)}% leesbaar, dus die zelf nakijken.`
                    : '<b>⚠</b> niet gevonden — die zelf nakijken.'}</div></div>` : o.fromGemini ? `<div class="fip-banner"><span>⚠</span><div>De offerte heeft geen leesbare tekst (scan?): de prijzen konden niet worden nagekeken. Controleer ze allemaal met de offerte ernaast.</div></div>` : ''}
                ${draft.netNet && draft.netNet.length ? `<div class="fip-banner fip-banner-quiet"><span>ⓘ</span><div>Volgens nacalculatie (geen vast bedrag, zit al in het template als "net net per outlay"): ${draft.netNet.map(esc).join(', ')}</div></div>` : ''}
                <div class="fip-card">
                    <div class="fip-card-title">Klant</div>
                    <div class="fip-grid">
                        <div class="fip-field"><label>Naam (zoals debiteur in FitOn)</label><input type="text" id="ed-name" value="${v(c.name)}" placeholder="Bijv. Vossko GmbH & Co. KG"></div>
                        <div class="fip-field"><label>Onderschrift</label><input type="text" id="ed-subtitle" value="${v(c.subtitle)}" placeholder="Plaats, land · offerte datum · betaling"></div>
                        <div class="fip-field"><label>Taal van de regels</label><select id="ed-lang"><option value="nl" ${c.lang === 'nl' ? 'selected' : ''}>Nederlands</option><option value="en" ${c.lang !== 'nl' ? 'selected' : ''}>Engels</option></select></div>
                        <div class="fip-field"><label>Dieseltoeslag</label><input type="text" id="ed-diesel" value="${v(c.dieselDefault)}" placeholder="bijv. 20%"><div class="fip-hint">Over de transportprijs, aan te passen per rit</div></div>
                        <div class="fip-field" style="grid-column:1/-1;"><label>Herkennen aan (debiteur op de pagina, komma's ertussen)</label><input type="text" id="ed-hints" value="${v((c.debtorHints || []).join(', '))}"></div>
                    </div>
                </div>
                <div class="fip-card">
                    <div class="fip-card-title">Transport per bestemming <span class="fip-count" data-count="ed-dest"></span></div>
                    ${table('ed-dest', [['Bestemming'], ['Omschrijving op de factuur'], ['Prijs', 'num'], ['Maut', 'num'], ['Tol', 'num'], ['Buitenl.', 'ctr'], ['Incl. diesel', 'ctr'], ['']],
                            (draft.destinations || []).map(destRow).join(''), 'bestemming')}
                </div>
                <div class="fip-card">
                    <div class="fip-card-title">Documentatie, keurpunt &amp; uren</div>
                    <div class="fip-docgrid">${DOC_FIELDS.map(docRow).join('')}</div>
                    <div class="fip-hint">Leeg = staat niet in de offerte. NVWA (per kg, min/max) rekent de extensie zelf.</div>
                </div>
                <div class="fip-card">
                    <div class="fip-card-title">Vaste regels — op elke zending <span class="fip-count" data-count="ed-base"></span></div>
                    ${table('ed-base', [['Omschrijving'], ['Prijs', 'num'], ['Per ctr', 'ctr'], ['Grootboek'], ['']], (c.base || []).map(l => lineRow('base', l)).join(''), 'vaste regel')}
                </div>
                <div class="fip-card">
                    <div class="fip-card-title">Opties — alleen als van toepassing <span class="fip-count" data-count="ed-opt"></span></div>
                    ${table('ed-opt', [['Omschrijving'], ['Prijs', 'num'], ['Per ctr', 'ctr'], ['Grootboek'], ['']], (c.options || []).map(l => lineRow('opt', l)).join(''), 'optie')}
                </div>
                <div class="fip-card">
                    <div class="fip-card-title">Coldstore &amp; terminal — per eenheid <span class="fip-count" data-count="ed-extra"></span></div>
                    ${table('ed-extra', [['Groep'], ['Omschrijving'], ['Prijs', 'num'], ['Per'], ['Grootboek'], ['']], (c.extras || []).map(unitRow).join(''), 'tarief per eenheid')}
                </div>
            </div>
            <div class="fip-modal-foot">
                <div class="fip-foot-total"><span id="ed-summary"></span><strong id="ed-check"></strong></div>
                <button type="button" class="fip-btn fip-btn-ghost" id="ed-back">${o.key ? 'Annuleren' : '← Andere offerte'}</button>
                <button type="button" class="fip-btn fip-btn-primary" id="ed-save">Opslaan</button>
            </div>
        </div>`;
        document.body.appendChild(overlay);
        enableModalResize(overlay, 'fiton_modal_size_offer');
        const $ = id => overlay.querySelector('#' + id);
        let dirty = false;

        const close = () => {
            overlay.dispatchEvent(new Event('fip-close'));
            if (overlay.parentNode) overlay.remove();
            document.removeEventListener('keydown', onKey);
        };
        const leave = async () => {
            if (dirty || (o.fromGemini && !o.key)) {
                document.removeEventListener('keydown', onKey);
                const go = await fipAsk({ title: 'Niet opgeslagen', message: 'Deze template is nog niet opgeslagen. Weggooien?', okLabel: 'Weggooien', cancelLabel: 'Terug', tone: 'danger' });
                document.addEventListener('keydown', onKey);
                if (!go) return false;
            }
            close();
            return true;
        };
        function onKey(e) { if (e.key === 'Escape') leave(); }
        document.addEventListener('keydown', onKey);
        $('ed-cancel').addEventListener('click', leave);
        $('ed-back').addEventListener('click', async () => { if (await leave() && !o.key) showOfferImport(); });

        // ✓ printed in the offer, ⚠ not found in it
        function mark() {
            let found = 0, missing = 0;
            overlay.querySelectorAll('.fip-pricecell').forEach(cell => {
                const inp = cell.querySelector('input'); const i = cell.querySelector('.fip-printed');
                const val = parseFloat(inp.value);
                if (!printed || inp.value === '' || !isFinite(val)) { i.textContent = ''; i.className = 'fip-printed'; i.title = ''; return; }
                const ok = printed.has(Math.round(val * 100) / 100);
                ok ? found++ : missing++;
                i.textContent = ok ? '✓' : partial ? '?' : '⚠';
                i.className = 'fip-printed ' + (ok ? 'is-ok' : partial ? 'is-unknown' : 'is-warn');
                i.title = ok ? 'Staat in de offerte' : partial ? 'Niet gevonden in het leesbare deel van de offerte - nakijken'
                             : 'Dit bedrag staat niet in de tekst van de offerte - nakijken';
            });
            overlay.querySelectorAll('[data-count]').forEach(n => { n.textContent = overlay.querySelectorAll(`#${n.dataset.count} tbody tr`).length; });
            const dests = overlay.querySelectorAll('#ed-dest tbody tr').length;
            $('ed-summary').textContent = `${dests} bestemming(en) · ${overlay.querySelectorAll('#ed-base tbody tr, #ed-opt tbody tr, #ed-extra tbody tr').length} tarieven`;
            $('ed-check').textContent = !printed ? '' : !missing ? `✓ alle ${found} prijzen staan in de offerte`
                : partial ? `✓ ${found} gevonden · ? ${missing} niet na te kijken` : `⚠ ${missing} prijs/prijzen niet in de offerte`;
            $('ed-check').style.color = missing ? 'var(--fip-warn-text)' : 'var(--fip-ok)';
        }
        overlay.addEventListener('input', () => { dirty = true; mark(); });
        overlay.addEventListener('change', () => { dirty = true; });
        overlay.addEventListener('click', e => {
            const d = e.target.closest('[data-del]');
            if (d) { d.closest('tr').remove(); dirty = true; mark(); return; }
            const add = e.target.closest('[data-add]');
            if (!add) return;
            const tb = overlay.querySelector(`#${add.dataset.add} tbody`);
            const html = add.dataset.add === 'ed-dest' ? destRow({}) : add.dataset.add === 'ed-extra' ? unitRow({}) : lineRow(add.dataset.add === 'ed-base' ? 'base' : 'opt', {});
            tb.insertAdjacentHTML('beforeend', html);
            const first = tb.lastElementChild.querySelector('input');
            if (first) first.focus();
            dirty = true; mark();
        });

        function collect() {
            const rows = id => [...overlay.querySelectorAll(`#${id} tbody tr`)].map(tr => {
                const r = {};
                tr.querySelectorAll('[data-f]').forEach(f => { r[f.dataset.f] = f.type === 'checkbox' ? f.checked : f.value.trim(); });
                return r;
            });
            const n = x => (x === '' || x === undefined || !isFinite(parseFloat(x)) ? null : Math.round(parseFloat(x) * 100) / 100);
            const lang = $('ed-lang').value;
            const cfg = { name: $('ed-name').value.trim(), subtitle: $('ed-subtitle').value.trim(), lang,
                          debtorHints: $('ed-hints').value.split(',').map(s => s.trim()).filter(Boolean),
                          dieselDefault: (() => { const d = $('ed-diesel').value.trim(); return d ? (/%$/.test(d) ? d : `${d}%`) : '0%'; })() };
            overlay.querySelectorAll('[data-doc]').forEach(f => {
                const desc = f.querySelector('[data-f="desc"]').value.trim() || f.querySelector('[data-f="desc"]').placeholder;
                const p = n(f.querySelector('[data-f="price"]').value);
                cfg[f.dataset.doc] = p === null ? null : { desc, price: p };
            });
            cfg.base = rows('ed-base').filter(r => r.desc && n(r.price) !== null).map((r, i) => ({ key: `b${i + 1}`, desc: r.desc, price: n(r.price), perCtr: !!r.perCtr, ledgerId: r.ledgerId }));
            cfg.options = rows('ed-opt').filter(r => r.desc && n(r.price) !== null).map((r, i) => ({ key: `o${i + 1}`, desc: r.desc, price: n(r.price), perCtr: !!r.perCtr, ledgerId: r.ledgerId }));
            cfg.extras = rows('ed-extra').filter(r => r.desc && n(r.price) !== null).map((r, i) => ({ key: `x${i + 1}`, group: r.group, desc: r.desc, price: n(r.price), unit: r.unit, ledgerId: r.ledgerId }));
            const destinations = rows('ed-dest').filter(r => r.label && n(r.price) !== null).map((r, i) => ({
                id: `d${i + 1}`, label: r.label, desc: r.desc || r.label, price: n(r.price), maut: n(r.maut) || 0, toll: n(r.toll) || 0,
                foreign: !!r.foreign, fuelIncluded: !!r.fuelIncluded }));
            return { cfg, destinations, source: draft.source || { at: Date.now() } };
        }

        $('ed-save').addEventListener('click', async () => {
            const rec = collect();
            const problems = [];
            if (!rec.cfg.name) problems.push('een naam');
            if (!rec.destinations.length) problems.push('minstens één bestemming met prijs (het template begint bij de rit)');
            if (problems.length) { await fipTell(`Nog nodig: ${problems.join(' en ')}.`, 'Opslaan'); return; }
            const warn = [];
            if (!rec.cfg.ggb) warn.push('geen prijs voor GGB / CHED');
            if (!rec.cfg.inspectionPoint) warn.push('geen prijs voor gebruik keurpunt');
            const missing = overlay.querySelectorAll('.fip-printed.is-warn').length;
            if (missing) warn.push(`${missing} prijs/prijzen staan niet in de tekst van de offerte`);
            const unknown = overlay.querySelectorAll('.fip-printed.is-unknown').length;
            if (unknown) warn.push(`${unknown} prijs/prijzen konden niet worden nagekeken`);
            if (warn.length) {
                document.removeEventListener('keydown', onKey);
                const go = await fipAsk({ title: 'Toch opslaan?', message: `Let op: ${warn.join('; ')}.\n\nJe kunt de template later nog bewerken.`, okLabel: 'Opslaan', cancelLabel: 'Terug' });
                document.addEventListener('keydown', onKey);
                if (!go) return;
            }
            rec.source = Object.assign({}, rec.source, { savedAt: Date.now() });
            const key = o.key || newClientKey(rec.cfg.name);
            await saveCustomClient(key, rec);
            close();
            panelMessage(`Klanttemplate "${rec.cfg.name}" opgeslagen — hij staat in de klantenlijst. Start template om hem te gebruiken.`, 'ok');
        });
        mark();
        addSectionNav(overlay);
        const first = $('ed-name');
        if (first && !first.value) first.focus();
    }

    /* =========================================================================
       PREVIEW MODAL
       ========================================================================= */

    function showPreview(templateType, items, warnings, onConfirm, opts) {
        if (document.querySelector('.fip-overlay')) return;
        const onBack = opts && opts.onBack;
        let edited = false;
        // cost lines need no client: then the screen is in Dutch and names none
        const cfg = CLIENTS[templateType] || { lang: 'nl', name: MODE === 'cost' ? 'Kosten' : '' };
        const nl = cfg.lang === 'nl';
        const t = (a, b) => (nl ? a : b);

        // Work on a copy: quantities and prices can be edited here before booking.
        const rows = items.map(i => Object.assign({}, i));
        const groups = [...new Set(rows.map(r => r.group))];

        const lineTotal = r => r.qty * r.price;
        const grandTotal = () => rows.reduce((sum, r) => sum + lineTotal(r), 0);

        /* The ledger can be changed here, from FitOn's list as the extension
           knows it (Grootboeken verversen keeps that list current). */
        const ledgerChoices = [...new Map(LEDGER_LIST.map(l => [l.id, l])).values()]
            .sort((a, b) => a.name.localeCompare(b.name, 'nl'));
        const ledgerSelect = r => {
            const known = ledgerChoices.some(l => l.id === String(r.ledgerId));
            return `<select class="fip-cell fip-cell-ledger" data-field="ledger" title="${t('Grootboek', 'Ledger')}">
                ${known ? '' : `<option value="${esc(String(r.ledgerId))}" selected>${esc(r.ledgerName)}</option>`}
                ${ledgerChoices.map(l => `<option value="${l.id}" ${l.id === String(r.ledgerId) ? 'selected' : ''}>${esc(l.name)} · ${l.id}</option>`).join('')}
            </select>`;
        };

        function rowHtml(r, idx) {
            return `
            <tr data-idx="${idx}" class="${r.price < 0 ? 'fip-credit' : ''}">
                <td class="fip-rownum">${idx + 1}</td>
                <td>
                    <textarea class="fip-cell fip-cell-desc" data-field="desc" rows="1" maxlength="256">${esc(r.desc || '')}</textarea>
                    <div class="fip-ledger">${ledgerSelect(r)}${r.isOutlay ? ' <span class="fip-tag">outlay</span>' : ''}</div>
                </td>
                <td class="num"><input class="fip-cell fip-cell-num" data-field="qty" type="number" step="0.001" value="${r.qty}"></td>
                <td class="num"><input class="fip-cell fip-cell-num" data-field="price" type="number" step="0.01" value="${r.price}"></td>
                <td class="num fip-line-total">${money(lineTotal(r))}</td>
                <td class="num"><button class="fip-row-del" title="${t('Regel verwijderen', 'Remove line')}">&times;</button></td>
            </tr>`;
        }

        const bodyHtml = groups.map(g => {
            const idxs = rows.map((r, i) => [r, i]).filter(([r]) => r.group === g);
            const sub = idxs.reduce((sum, [r]) => sum + lineTotal(r), 0);
            return `
                <tbody class="fip-group" data-group="${esc(g)}">
                    <tr class="fip-group-head">
                        <td colspan="4">${esc(g)}</td>
                        <td class="num fip-group-total">${money(sub)}</td>
                        <td></td>
                    </tr>
                    ${idxs.map(([r, i]) => rowHtml(r, i)).join('')}
                </tbody>`;
        }).join('');

        const overlay = document.createElement('div');
        overlay.className = 'fip-overlay fip-root';
        overlay.innerHTML = `
        <div class="fip-modal">
            <div class="fip-modal-head">
                <div>
                    ${stepsHtml(1, nl)}
                    <h3>${MODE === 'cost' ? t('Controleer kostenregels', 'Review cost lines') : t('Controleer factuurregels', 'Review invoice lines')}</h3>
                    <p>${esc(cfg.name)} · <span id="preview-count">${rows.length}</span> ${t('regels', 'lines')} · ${CURRENCY_CODE} ·
                       ${t('velden zijn aanpasbaar', 'fields are editable')}</p>
                </div>
                <button class="fip-modal-close" id="preview-close" title="Esc">&times;</button>
            </div>
            <div class="fip-modal-body">
                ${warnings.length ? `<div class="fip-banner"><span>⚠</span><div><b>${warnings.length} ${t('aandachtspunt(en)', 'point(s) to check')}</b><ul style="margin:5px 0 0 16px; padding:0;">${warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div></div>` : ''}
                <div class="fip-card" style="padding:6px 12px;">
                    <table class="fip-table fip-table-edit">
                        <thead><tr>
                            <th style="width:26px;">#</th>
                            <th>${t('Omschrijving / grootboek', 'Description / ledger')}</th>
                            <th class="num" style="width:80px;">${t('Aantal', 'Qty')}</th>
                            <th class="num" style="width:90px;">${t('Prijs', 'Price')}</th>
                            <th class="num" style="width:95px;">${t('Bedrag', 'Amount')}</th>
                            <th style="width:28px;"></th>
                        </tr></thead>
                        ${bodyHtml}
                    </table>
                </div>
            </div>
            <div class="fip-modal-foot">
                <div class="fip-foot-total">
                    <span>${t('Totaal excl. btw', 'Total excl. VAT')} (${CURRENCY_CODE})</span>
                    <strong id="preview-total">${money(grandTotal())}</strong>
                </div>
                ${MODE === 'cost' ? `<button type="button" class="fip-btn fip-btn-ghost" id="preview-zero">${t('Prijzen leegmaken', 'Clear prices')}</button>` : ''}
                <button type="button" class="fip-btn fip-btn-ghost" id="preview-copy">${t('Kopieer', 'Copy')}</button>
                <button type="button" class="fip-btn fip-btn-ghost" id="preview-back" title="${onBack ? t('Terug naar het invulscherm, met je invoer', 'Back to the form, with your input') : ''}">${onBack ? '← ' : ''}${t('Terug', 'Back')}</button>
                <button type="button" class="fip-btn fip-btn-primary" id="preview-confirm">${t('Boek regels', 'Book lines')}</button>
            </div>
        </div>`;
        document.body.appendChild(overlay);
        enableModalResize(overlay, 'fiton_modal_size_preview');

        const live = () => rows.filter(r => !r.removed);

        function refresh() {
            overlay.querySelectorAll('tr[data-idx]').forEach(tr => {
                const r = rows[parseInt(tr.getAttribute('data-idx'), 10)];
                tr.querySelector('.fip-line-total').textContent = money(lineTotal(r));
                tr.classList.toggle('fip-removed', !!r.removed);
            });
            overlay.querySelectorAll('.fip-group').forEach(tb => {
                const g = tb.getAttribute('data-group');
                const sub = live().filter(r => r.group === g).reduce((sum, r) => sum + lineTotal(r), 0);
                tb.querySelector('.fip-group-total').textContent = money(sub);
            });
            overlay.querySelector('#preview-total').textContent =
                money(live().reduce((sum, r) => sum + lineTotal(r), 0));
            overlay.querySelector('#preview-count').textContent = live().length;
        }

        // a description shows whole: the box grows with its text
        const fit = ta => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + 2}px`; };
        overlay.querySelectorAll('.fip-cell-desc').forEach(fit);
        overlay.addEventListener('change', e => {
            const sel = e.target.closest('.fip-cell-ledger');
            if (!sel) return;
            const r = rows[parseInt(sel.closest('tr[data-idx]').getAttribute('data-idx'), 10)];
            const l = ledgerChoices.find(x => x.id === sel.value);
            if (l) { r.ledgerId = l.id; r.ledgerName = l.name; edited = true; }
        });
        overlay.addEventListener('input', e => {
            const cell = e.target.closest('.fip-cell');
            if (!cell || cell.classList.contains('fip-cell-ledger')) return;
            edited = true;
            const tr = cell.closest('tr[data-idx]');
            const r = rows[parseInt(tr.getAttribute('data-idx'), 10)];
            const field = cell.getAttribute('data-field');
            if (field === 'desc') { r.desc = cell.value; fit(cell); }
            else {
                const v = parseFloat(cell.value);
                r[field] = isNaN(v) ? 0 : v;
            }
            refresh();
        });

        overlay.addEventListener('click', e => {
            const del = e.target.closest('.fip-row-del');
            if (!del) return;
            const tr = del.closest('tr[data-idx]');
            const r = rows[parseInt(tr.getAttribute('data-idx'), 10)];
            r.removed = !r.removed;
            edited = true;
            del.innerHTML = r.removed ? '&#8630;' : '&times;';
            del.title = r.removed ? t('Regel terugzetten', 'Put the line back') : t('Regel verwijderen', 'Remove line');
            refresh();
        });

        const close = () => {
            overlay.dispatchEvent(new Event('fip-close'));
            if (overlay.parentNode) document.body.removeChild(overlay);
            document.removeEventListener('keydown', onKey);
        };
        function onKey(e) { if (e.key === 'Escape') close(); }
        document.addEventListener('keydown', onKey);

        const zeroBtn = overlay.querySelector('#preview-zero');
        if (zeroBtn) {
            zeroBtn.addEventListener('click', () => {
                rows.forEach(r => { if (!r.isOutlay) r.price = 0; });
                overlay.querySelectorAll('tr[data-idx]').forEach(tr => {
                    const r = rows[parseInt(tr.getAttribute('data-idx'), 10)];
                    tr.querySelector('[data-field="price"]').value = r.price;
                });
                refresh();
            });
        }

        overlay.querySelector('#preview-close').addEventListener('click', close);
        overlay.querySelector('#preview-back').addEventListener('click', async () => {
            if (!onBack) { close(); return; }
            /* The lines are made again from the window, so what was changed here
               goes. Said before it happens, not after. */
            if (edited) {
                document.removeEventListener('keydown', onKey);
                const go = await fipAsk({
                    title: t('Terug naar het invulscherm?', 'Back to the form?'),
                    message: t('Wat je hier in de regels hebt aangepast (omschrijving, aantal, prijs, grootboek, verwijderd) gaat verloren: de regels worden opnieuw gemaakt uit het invulscherm. Je invoer daar blijft staan.',
                               'What you changed in these lines here (description, quantity, price, ledger, removed) is lost: the lines are made again from the form. Your input there stays.'),
                    okLabel: t('Terug', 'Back'), cancelLabel: t('Blijven', 'Stay')
                });
                document.addEventListener('keydown', onKey);
                if (!go) return;
            }
            close();
            onBack();
        });
        overlay.querySelector('#preview-confirm').addEventListener('click', () => {
            const final = live().map(r => ({
                ledgerId: r.ledgerId, ledgerName: r.ledgerName, desc: r.desc,
                qty: r.qty, price: r.price, vatSeq: r.vatSeq,
                creditorSeq: r.creditorSeq, creditorName: r.creditorName
            }));
            if (!final.length) return;
            close();
            onConfirm(final);
        });
        overlay.querySelector('#preview-copy').addEventListener('click', () => {
            const tsv = live().map(r => [r.group, r.ledgerName, r.desc, r.qty,
                String(r.price).replace('.', ','), lineTotal(r).toFixed(2).replace('.', ',')].join('\t')).join('\n');
            navigator.clipboard.writeText(tsv).then(() => {
                const b = overlay.querySelector('#preview-copy');
                b.textContent = t('Gekopieerd ✓', 'Copied ✓');
                setTimeout(() => { b.textContent = t('Kopieer', 'Copy'); }, 1600);
            }).catch(() => fipTell(t('Kopiëren naar het klembord is mislukt.', 'Copying to the clipboard failed.')));
        });
    }

    /* =========================================================================
       FORM AUTOMATION
       ========================================================================= */

    function setCreditor(seq, displayName) {
        const hidden = el('creditorHidden');
        const visible = el('creditor');
        if (!hidden && !visible) { log('No creditor field on this page - skipped'); return false; }

        if (hidden) {
            hidden.value = seq;
            hidden.dispatchEvent(new Event('input', { bubbles: true }));
            hidden.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (visible && displayName) {
            visible.value = displayName;
            visible.dispatchEvent(new Event('input', { bubbles: true }));
            visible.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (window.apex && window.apex.item && F().creditor) {
            try { window.apex.item(F().creditor).setValue(seq, displayName || ''); } catch (e) {}
        }
        log(`Creditor set to ${seq}${displayName ? ' (' + displayName + ')' : ''}`);
        return true;
    }

    function forceEuroCurrency() {
        // Prefer this page's own currency field; only consult the legacy list
        // when the map has none, so we can never write to another page's item.
        const mapped = F().currency;
        const candidates = mapped ? [mapped] : CURRENCY_FIELD_IDS.slice();
        for (const id of candidates) {
            const field = document.getElementById(id);
            if (!field) continue;
            let value = CURRENCY_CODE;
            if (field.tagName === 'SELECT') {
                const opt = Array.from(field.options).find(o =>
                    o.value === CURRENCY_CODE ||
                    /^eur$/i.test((o.text || '').trim()) ||
                    /\beur\b/i.test(o.text || ''));
                if (!opt) { log(`Currency field ${id} has no EUR option`); continue; }
                value = opt.value;
            }
            field.value = value;
            if (window.apex && window.apex.item) {
                try { window.apex.item(id).setValue(value); } catch (e) {}
            }
            field.dispatchEvent(new Event('input', { bubbles: true }));
            field.dispatchEvent(new Event('change', { bubbles: true }));
            log(`Currency field ${id} set to EUR`);
            return true;
        }
        return false;
    }

    async function fillSingleItem(item) {
        const tp = TIMING;
        log(`Filling ledger ${item.ledgerId} (${item.ledgerName})`, item);

        // A real entry form has the fields AND a Create button. The saved-record
        // view shows the same fields, so checking the fields alone is not enough.
        await waitFor(() => el('ledger') && el('qty') && el('price') && getCreateButton(),
                      tp.formWait, tp.fieldWait);

        const hiddenField = el('ledgerHidden');
        if (hiddenField) {
            hiddenField.value = item.ledgerId;
            hiddenField.dispatchEvent(new Event('input', { bubbles: true }));
            hiddenField.dispatchEvent(new Event('change', { bubbles: true }));
        }

        const textDisplayField = el('ledger');
        if (textDisplayField) {
            textDisplayField.value = item.ledgerName;
            textDisplayField.dispatchEvent(new Event('input', { bubbles: true }));
            textDisplayField.dispatchEvent(new Event('change', { bubbles: true }));
        }

        if (window.apex && window.apex.item) {
            try { window.apex.item(F().ledger).setValue(item.ledgerId, item.ledgerName); } catch (e) {}
        }
        if (typeof window.getLedgerVat === 'function') {
            try { window.getLedgerVat(); } catch (e) {}
        }

        /* Changing the ledger fires getVatSeq. Waiting for that answer beats
           waiting a fixed 200 ms: usually quicker, and never too short. */
        await waitForAjaxIdle(tp.ajaxIdle || 4000);

        // Cost lines carry their carrier's creditor, so a Hapag invoice can never
        // be booked against MSC by accident.
        if (item.creditorSeq) setCreditor(item.creditorSeq, item.creditorName);

        // Every rate in this script is EUR - make sure the line is booked in EUR.
        forceEuroCurrency();

        const qtyField = el('qty');
        if (qtyField) setNativeValue(qtyField, item.qty);

        const priceField = el('price');
        if (priceField) setNativeValue(priceField, item.price);

        const descField = el('desc');
        if (descField) setNativeValue(descField, item.desc);

        /* The page works out the VAT code itself: changing the creditor, the
           ledger or the date fires the application process getVatSeq, whose
           answer lands in the VAT field. That answer can arrive after we have
           set the field, quietly replacing our value - so wait for the page to
           go quiet first, and set the code after that. */
        await waitForAjaxIdle(tp.ajaxIdle || 4000);

        const vatSeq = item.vatSeq || DEFAULT_VAT_SEQ;
        for (let i = 0; i < 2; i++) {
            const vatField = el('vat');
            if (vatField) {
                vatField.value = vatSeq;
                if (window.apex && window.apex.item) {
                    try { window.apex.item(F().vat).setValue(vatSeq); } catch (e) {}
                }
                if (typeof window.setVatAmount === 'function' && F().amount) {
                    try { window.setVatAmount(vatField, F().amount, F().vatAmount); } catch (e) {}
                }
                vatField.dispatchEvent(new Event('input', { bubbles: true }));
                vatField.dispatchEvent(new Event('change', { bubbles: true }));
                if (typeof jQuery !== 'undefined') {
                    try { jQuery('#' + F().vat).val(vatSeq).trigger('change').trigger('select2:select'); } catch (e) {}
                }
            }
            await sleep(tp.vatStep);
            if (String((el('vat') || {}).value) === String(vatSeq)) break;   // took on the first pass
        }

        /* And once more after it has gone quiet: if a late answer still put
           something else there, the line is wrong in a way nobody sees on the
           overview. Better to stop than to book it. */
        await waitForAjaxIdle(tp.ajaxIdle || 4000);
        const vatNow = (el('vat') || {}).value;
        if (vatNow && String(vatNow) !== String(vatSeq)) {
            const again = el('vat');
            if (again) {
                again.value = vatSeq;
                if (window.apex && window.apex.item) { try { window.apex.item(F().vat).setValue(vatSeq); } catch (e) {} }
                again.dispatchEvent(new Event('change', { bubbles: true }));
            }
            await waitForAjaxIdle(tp.ajaxIdle || 4000);
            const after = (el('vat') || {}).value;
            log(`VAT code was ${vatNow}, wanted ${vatSeq}, now ${after}`);
            if (after && String(after) !== String(vatSeq)) {
                throw new Error(`De pagina zet de btw-code op ${after} en houdt die vast, terwijl ${vatSeq} (0%) verwacht wordt. `
                              + 'Regel niet geboekt — controleer deze zelf.');
            }
        }

        /* The VAT amount is the page's to work out from the code, but when that
           did not happen the form refuses to save ("VAT amount" required). The
           default code is 0%, so an amount left empty is 0. */
        const vatAmountField = el('vatAmount');
        if (vatAmountField && String(vatAmountField.value || '').trim() === '' && String(vatSeq) === String(DEFAULT_VAT_SEQ)) {
            setNativeValue(vatAmountField, '0');
            log('VAT amount was empty - set to 0');
        }
    }

    /* Wait until nothing is on the way to the server any more. The counter comes
       from the injected bridge; without it, fall back to waiting a moment. */
    async function waitForAjaxIdle(timeout) {
        const root = document.documentElement;
        if (!root.hasAttribute('data-fiton-ajax')) { await sleep(400); return false; }
        const deadline = Date.now() + (timeout || 4000);
        let quietSince = 0;
        while (Date.now() < deadline) {
            const busy = parseInt(root.getAttribute('data-fiton-ajax') || '0', 10) > 0;
            if (busy) quietSince = 0;
            else if (!quietSince) quietSince = Date.now();
            /* 200 ms of quiet, not less: an APEX dynamic action can fire its
               request a moment after the change event, and returning too early
               is exactly the race this wait exists to avoid. */
            else if (Date.now() - quietSince >= 200) return true;
            await sleep(40);
        }
        log('Page still busy after waiting for the server');
        return false;
    }

    /* ---------------------------------------------------------------------
       Panel messaging - replaces blocking alert() dialogs.
       --------------------------------------------------------------------- */
    function panelMessage(text, tone) {
        const box = document.getElementById('fip-message');
        if (!box) { if (tone === 'error') console.warn('[InvoiceBot]', text); return; }
        box.textContent = text;
        box.className = 'fip-message is-' + (tone || 'info');
        box.style.display = 'block';
    }
    function clearPanelMessage() {
        const box = document.getElementById('fip-message');
        if (box) { box.style.display = 'none'; box.textContent = ''; }
    }

    function setStatus(text, tone, pct) {
        const panel = document.getElementById('fiton-invoice-helper');
        const head = document.querySelector('.fip-panel-head');
        const statusBox = document.querySelector('.fip-status');
        const statusText = document.getElementById('fip-status-text');
        const bar = document.getElementById('fip-progress-bar');

        if (statusText && statusText.textContent !== text) {
            statusText.textContent = text;
            statusText.classList.remove('fip-tick');
            void statusText.offsetWidth;
            statusText.classList.add('fip-tick');
        }
        if (head) {
            head.classList.toggle('is-running', tone === 'running');
            head.classList.toggle('is-done', tone === 'done');
        }
        if (panel) panel.classList.toggle('is-busy', tone === 'running');
        if (statusBox) {
            statusBox.classList.remove('is-done');
            if (tone === 'done') { void statusBox.offsetWidth; statusBox.classList.add('is-done'); }
        }
        if (bar) {
            bar.classList.toggle('is-running', tone === 'running');
            bar.classList.toggle('is-done', tone === 'done');
            bar.classList.toggle('is-error', tone === 'error');
            if (typeof pct === 'number') bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
        }
    }

    function setSubStatus(text) {
        const el = document.getElementById('fip-substatus');
        if (el) el.textContent = text || '';
    }

    function animateNumber(el, from, to, format) {
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            el.textContent = format(to); return;
        }
        const start = performance.now(), dur = 260;
        function frame(now) {
            const p = Math.min(1, (now - start) / dur);
            const eased = 1 - Math.pow(1 - p, 3);
            el.textContent = format(from + (to - from) * eased);
            if (p < 1) requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
    }

    function setRunButton(busy, label) {
        const btn = document.getElementById('apply-template-btn');
        const lbl = document.getElementById('apply-template-label');
        if (!btn) return;
        btn.disabled = busy;
        btn.classList.toggle('is-working', busy);
        if (lbl && label) lbl.textContent = label;
    }

    function finishRun(state, tone, message) {
        if (state && tone !== 'done') state.failReason = message;
        localStorage.removeItem('fiton_automation_queue');
        if (state && state.fromWorklist && worklistLineFinished(state, tone === 'done')) {
            setRunButton(false, 'Start template');
            panelMessage(message, tone === 'done' ? 'ok' : 'error');
            return;
        }
        if (state) {
            const times = state.lineTimes || [];
            const done = {
                key: state.shipmentKey, client: state.client, lines: state.items.length,
                booked: state.currentIndex, at: Date.now(),
                /* How long a line really took. Worth keeping: it is the only way
                   to tell whether a change made things quicker, or only felt
                   quicker. */
                lineTimes: times,
                avgMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null
            };
            try { localStorage.setItem('fiton_last_run', JSON.stringify(done)); } catch (e) {}
            reportRun(done, state, tone, message);
        }
        setRunButton(false, 'Start template');
        setSubStatus('');
        panelMessage(message, tone === 'done' ? 'ok' : 'error');
    }

    async function processQueue() {
        if (isProcessing) return;
        if (pageIsLeaving()) return;        // Create was pressed; the next page carries on
        const queueData = localStorage.getItem('fiton_automation_queue');
        if (!queueData) return;

        let state;
        try { state = JSON.parse(queueData); }
        catch (e) { localStorage.removeItem('fiton_automation_queue'); return; }
        if (!state.running) return;

        if (state.mode && SETTINGS.maps[state.mode]) MODE = state.mode;   // resume on the right page

        isProcessing = true;
        createUI();
        const panelEl = document.getElementById('fiton-invoice-helper');
        if (panelEl && panelEl.classList.contains('is-collapsed')) {
            panelEl.classList.remove('is-collapsed');
            const cb = document.getElementById('fip-collapse');
            if (cb) cb.textContent = '−';
        }
        setRunButton(true, 'Bezig…');

        const tp = TIMING;
        const pct = (state.currentIndex / state.items.length) * 100;
        if (!state.waitingForCreateNext && !state.lineStartedAt) state.lineStartedAt = Date.now();

        /* Back on the shipment's cost list rather than on a form: a road
           shipment can answer Create with Financials (3706). The page came
           back, so the line was posted. Open the next one from the list -
           never type a line into a page that has no form, which used to "book"
           it into nothing and press the list's Create. When all are posted,
           the check below reads the list itself. */
        if ((state.mode || MODE) === 'cost' && pageKind() === 'shipment' && !sentOnThisPage('create')) {
            if (state.waitingForCreateNext) {
                state.waitingForCreateNext = false;
                state.rowsBefore = null;
                state.saveRetries = 0;
                localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
            }
            if (state.currentIndex < state.items.length) {
                const create = findRegionCreateButton('cost');
                if (create && !pressedJustNow('createCost')) {
                    setStatus(`Regel ${state.currentIndex + 1} van ${state.items.length}: nieuwe kostenregel openen`, 'running', pct);
                    noteSent('createCost');
                    create.click();
                }
                isProcessing = false;
                return;
            }
        }

        if (state.waitingForCreateNext) {
            setStatus(`Volgende regel openen (${state.currentIndex}/${state.items.length})`, 'running', pct);

            /* --- Create was pressed on this very page: wait for FitOn's answer ---
               The page that was posted is still on screen until the next one
               arrives, Create and all. Taken for a fresh form, it got the next
               line and a second Create: "already submitted". So until the
               page goes, or plainly saved without going (the list grew, the
               saved record or an emptied form is shown), nothing is touched. */
            if (sentOnThisPage('create')) {
                const answered = () => {
                    if (pageShowsError()) return true;
                    const c = getSavedRowCount();
                    if (state.rowsBefore !== null && state.rowsBefore !== undefined && c !== null && c > state.rowsBefore) return true;
                    return !!getCreateNextButton() || isEditForm() || !formStillHolds(sentHere.values);
                };
                setSubStatus('wachten op FitOn…');
                const back = await waitFor(() => pageIsLeaving() || answered(), tp.submitWait, 150);
                if (pageIsLeaving()) { isProcessing = false; return; }
                if (pageShowsError()) {
                    /* FitOn refused the line before sending it (a required
                       field): nothing was posted, so this one line goes again. */
                    state.saveRetries = (state.saveRetries || 0) + 1;
                    if (state.saveRetries > 3) {
                        isProcessing = false;
                        setStatus('Gestopt: FitOn weigerde de regel', 'error', pct);
                        finishRun(state, 'error',
                            `Gestopt bij regel ${state.currentIndex}: FitOn gaf een foutmelding en de regel is niet opgeslagen.`);
                        return;
                    }
                    log('FitOn showed an error on the form - booking this line again');
                    state.currentIndex = Math.max(0, state.currentIndex - 1);
                    state.waitingForCreateNext = false;
                    state.rowsBefore = null;
                    sentHere = null;
                    localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
                    await sleep(tp.retry * 2);
                    isProcessing = false;
                    processQueue();
                    return;
                }
                if (!back) {
                    isProcessing = false;
                    setStatus('Gestopt: FitOn antwoordde niet', 'error', pct);
                    finishRun(state, 'error',
                        `Gestopt bij regel ${state.currentIndex}: na Create kwam FitOn niet terug. `
                        + 'Er is niet nog eens op Create gedrukt, om dubbel boeken te voorkomen. Vernieuw de pagina en controleer de laatste regel.');
                    return;
                }
                setSubStatus('');
            }

            // --- confirm the line we just clicked Create on actually saved ---
            if (state.rowsBefore !== null && state.rowsBefore !== undefined) {
                const saved = await waitFor(() => {
                    const c = getSavedRowCount();
                    return c !== null && c > state.rowsBefore;
                }, tp.saveWait, 120);

                if (!saved && pageIsLeaving()) { isProcessing = false; return; }
                /* FitOn answering Create with the saved record (Apply Changes,
                   Create Next) has saved it, whatever a count says. And a list
                   that holds fewer rows after Create than before is not this
                   run's list: booking the line again on its word would book it
                   twice. From here on the count is not trusted. */
                const countNow = getSavedRowCount();
                const onSavedRecord = !getCreateButton() && !!getCreateNextButton() && isEditForm();
                if (!saved && (onSavedRecord || (countNow !== null && countNow < state.rowsBefore))) {
                    log(`Count did not rise (${state.rowsBefore} -> ${countNow}) but ${onSavedRecord ? 'the saved record is shown' : 'the count went down'} - taken as saved, count no longer used`);
                    state.countUnsure = true;
                } else if (!saved && countNow !== null) {
                    state.saveRetries = (state.saveRetries || 0) + 1;
                    log(`Line did not save (list still at ${getSavedRowCount()} rows) - retrying`);

                    if (state.saveRetries > 3) {
                        isProcessing = false;
                        setStatus('Gestopt: regel werd niet opgeslagen', 'error', pct);
                        finishRun(state, 'error',
                            `Gestopt bij regel ${state.currentIndex}: niet opgeslagen. Volgens de lijst zijn er ${getSavedRowCount()} regel(s). Controleer of een regel is overschreven.`);
                        return;
                    }

                    const onRecord = !getCreateButton() && !!getCreateNextButton();
                    state.currentIndex = Math.max(0, state.currentIndex - 1);
                    state.waitingForCreateNext = onRecord;
                    state.rowsBefore = null;
                    localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
                    await sleep(tp.retry * 2);
                    isProcessing = false;
                    processQueue();
                    return;
                }
                state.rowsBefore = null;
                state.saveRetries = 0;
                if (state.lineStartedAt) {
                    state.lineTimes = (state.lineTimes || []).concat(Date.now() - state.lineStartedAt);
                    state.lineStartedAt = null;
                }
                localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
            }

            // --- drift guard: the queue must never run ahead of the list ---
            const rowsNow = state.countUnsure ? null : getSavedRowCount();
            if (rowsNow !== null && state.rowsAtStart !== null && state.rowsAtStart !== undefined) {
                const booked = rowsNow - state.rowsAtStart;
                if (booked < 0) {
                    // fewer rows than at the start: this count is some other list's
                    log(`Row count below the start (${rowsNow} < ${state.rowsAtStart}) - count no longer used`);
                    state.countUnsure = true;
                    localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
                } else if (state.currentIndex - booked > 1) {
                    isProcessing = false;
                    setStatus('Gestopt: teller liep vooruit op de lijst', 'error', pct);
                    finishRun(state, 'error',
                        `Gestopt: teller stond op regel ${state.currentIndex + 1} maar er zijn ${booked} regel(s) geboekt.`);
                    return;
                }
            }

            /* Not every FitOn page works the same way. On the revenue page a saved
               line is shown in edit mode and you press "Create Next" to open a new
               one. On the cost page the form comes back blank and ready straight
               after Create, so there is no Create Next button to wait for - and
               waiting for one stalls the run. If a usable entry form is already
               open, just carry on. */
            if (!getCreateNextButton() && getCreateButton() && !isEditForm() && el('ledger')) {
                log('Fresh entry form already open - no Create Next needed');
                state.waitingForCreateNext = false;
                state.createNextRetries = 0;
                localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
                await sleep(tp.afterCreateNext);
                isProcessing = false;
                processQueue();
                return;
            }

            await waitFor(getCreateNextButton, tp.btnWait, tp.beforeCreateNext);
            const createNextBtn = getCreateNextButton();
            if (createNextBtn) {
                if (pressedJustNow('createNext')) { isProcessing = false; return; }
                noteSent('createNext');
                createNextBtn.click();
                // Proof the click landed: a fresh entry form has a Create button.
                const formIsUp = await waitFor(() => pageIsLeaving() || getCreateButton(), tp.formWait, 60);
                if (pageIsLeaving()) { isProcessing = false; return; }   // the new line is on its way
                if (formIsUp) {
                    state.waitingForCreateNext = false;
                    state.createNextRetries = 0;
                    localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
                    await sleep(tp.afterCreateNext);
                    isProcessing = false;
                    processQueue();
                    return;
                }
                log('Create Next click did not open a new line - will click again');
            }

            state.createNextRetries = (state.createNextRetries || 0) + 1;
            setStatus(`Wachten op nieuw formulier (poging ${state.createNextRetries})`, 'running', pct);
            if (state.createNextRetries > 10) {
                isProcessing = false;
                setStatus("Gestopt: 'Create Next' niet gevonden", 'error', pct);
                finishRun(state, 'error',
                    "Gestopt: er kwam geen nieuw invoerformulier terug na het opslaan. "
                    + `Regel ${state.currentIndex} van ${state.items.length} is wel geboekt.`);
                return;
            }
            localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
            await sleep(tp.retry);
            isProcessing = false;
            processQueue();
            return;
        }

        // --- run complete: verify against the list before declaring success ---
        if (state.currentIndex >= state.items.length) {
            const rowsNow = state.countUnsure ? null : getSavedRowCount();
            const booked = (rowsNow !== null && state.rowsAtStart !== null && state.rowsAtStart !== undefined)
                ? rowsNow - state.rowsAtStart : null;
            /* Beyond the counter: which lines are there. A line FitOn refused
               (VAT amount empty) and a next line typed over it leave the count
               short by one and the wrong line on the shipment - and on a fresh
               shipment the count was not even readable. The list itself says. */
            const check = verifyBookedLines(state, listRowsOnPage());
            state.verified = check;
            isProcessing = false;
            if (check && check.missing.length) {
                const list = check.missing.map(m => `${m.desc} (${money(m.amount)})`).join(', ');
                setStatus(`Klaar met verschil: ${check.found}/${check.total}`, 'error', 100);
                finishRun(state, 'error', `Let op: ${check.found} van de ${check.total} regels staan op de zending. Ontbreekt: ${list}`);
            } else if (check) {
                setStatus(`Klaar — ${check.found}/${check.total} geboekt`, 'done', 100);
                finishRun(state, 'done', `Klaar: alle ${check.found} regels staan op de zending, nagelezen in de lijst.`);
            } else if (booked === null) {
                setStatus(`Klaar — ${state.items.length} regels`, 'done', 100);
                finishRun(state, 'done', `Klaar: ${state.items.length} regels verwerkt (lijst niet leesbaar om te controleren).`);
            } else if (booked === state.items.length) {
                setStatus(`Klaar — ${booked}/${state.items.length} geboekt`, 'done', 100);
                finishRun(state, 'done', `Klaar: alle ${booked} regels staan in de lijst.`);
            } else {
                setStatus(`Klaar met verschil: ${booked}/${state.items.length}`, 'error', 100);
                finishRun(state, 'error', `Let op: ${booked} van de ${state.items.length} regels staan in de lijst. Controleer de zending.`);
            }
            return;
        }

        // --- baseline: rows already on the shipment before this run started ---
        if (state.rowsAtStart === null || state.rowsAtStart === undefined) {
            const base = getSavedRowCount();
            if (base !== null) {
                state.rowsAtStart = base - state.currentIndex;
                localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
                log(`Baseline: ${base} row(s) on the shipment before this run`);
            }
        }
        // ...and the rows themselves, for the read-back at the end
        if (state.rowTextsAtStart === undefined && state.currentIndex === 0) {
            state.rowTextsAtStart = listRowsOnPage().map(t => t.slice(0, 200)).slice(0, 200);
            localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
        }

        /* Only into a form: without a ledger field there is nothing to type the
           line into, and a Create found elsewhere on the page is not this
           line's. Wait for the form; the worklist watchdog gives up on a page
           that never becomes one. */
        if (!(await waitFor(() => el('ledger'), tp.formWait, tp.fieldWait))) {
            setStatus('Wachten op het invoerformulier…', 'running', pct);
            isProcessing = false;
            return;
        }

        const currentItem = state.items[state.currentIndex];
        setStatus(`Regel ${state.currentIndex + 1} van ${state.items.length}`, 'running', pct);
        setSubStatus(currentItem.desc || currentItem.ledgerName);

        await fillSingleItem(currentItem);

        // Locate Create BEFORE advancing: if the click never happens, the next
        // line would otherwise be typed over this unsaved one.
        await waitFor(getCreateButton, tp.btnWait, 60);
        const createBtn = getCreateButton();

        if (!createBtn) {
            state.createRetries = (state.createRetries || 0) + 1;

            if (getCreateNextButton()) {
                log('On a saved record, not an entry form - re-opening a new line');
                state.waitingForCreateNext = true;
                state.createNextRetries = 0;
                localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
                await sleep(tp.retry);
                isProcessing = false;
                processQueue();
                return;
            }

            if (state.createRetries > 12) {
                isProcessing = false;
                setStatus('Gestopt: Create knop niet gevonden', 'error', pct);
                finishRun(state, 'error',
                    `Gestopt: Create knop onvindbaar. De regel "${currentItem.desc || currentItem.ledgerName}" is niet geboekt.`);
                return;
            }

            setStatus(`Wachten op Create knop (poging ${state.createRetries})`, 'running', pct);
            localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
            await sleep(tp.retry * 2);
            isProcessing = false;
            processQueue();
            return;
        }

        const rowsBefore = state.countUnsure ? null : getSavedRowCount();
        state.currentIndex++;
        state.waitingForCreateNext = true;
        state.createNextRetries = 0;
        state.createRetries = 0;
        state.rowsBefore = rowsBefore;
        localStorage.setItem('fiton_automation_queue', JSON.stringify(state));

        if (typeof createBtn.click !== 'function') {
            log('Create button found but not clickable - retrying');
            state.currentIndex--;                       // roll the line back
            state.waitingForCreateNext = false;
            localStorage.setItem('fiton_automation_queue', JSON.stringify(state));
            isProcessing = false;
            return;
        }
        noteSent('create', { values: formSnapshot() });
        createBtn.click();

        if (rowsBefore !== null) {
            await waitFor(() => {
                const c = getSavedRowCount();
                return c !== null && c > rowsBefore;
            }, tp.afterCreate, 80);
        } else {
            await sleep(tp.afterCreate);
        }
        isProcessing = false;
    }

    function detectClient() {
        const text = (document.body && document.body.innerText) || '';
        const hits = Object.keys(CLIENTS).filter(key =>
            (CLIENTS[key].debtorHints || []).some(h => text.toLowerCase().includes(h.toLowerCase())));
        return hits.length === 1 ? hits[0] : null;   // only act when it is unambiguous
    }

    /* Auto-updates only happen when the extension came from the Web Store or
       from an update_url. Without that a colleague can sit on a version from
       months ago and never know, which on a shared install means booking with
       rules the rest of the department has already moved past. The service
       worker asks the shared project every few hours which version is current;
       this only shows the answer. */
    function paintUpdateNotice(info) {
        const box = document.getElementById('fip-update');
        const ver = document.getElementById('fip-ver');
        if (!box) return;
        if (!info || !info.outdated) {
            box.style.display = 'none';
            if (ver) ver.classList.remove('is-old');
            return;
        }
        box.innerHTML = `<b>Versie ${esc(info.latest)} is er — jij hebt ${esc(info.current || VERSION)}</b>`
            + (info.notes ? `${esc(info.notes)}<br>` : '')
            + 'Werk bij via het icoon van de extensie → Instellingen.';
        box.style.display = 'block';
        if (ver) ver.classList.add('is-old');
    }

    let updateNoticeWatched = false;

    function watchUpdateNotice() {
        try {
            // The panel is rebuilt more than once, so repaint every time...
            chrome.storage.local.get(['versionCheck'], d => paintUpdateNotice(d && d.versionCheck));
            if (updateNoticeWatched) return;      // ...but listen only once
            updateNoticeWatched = true;
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area === 'local' && changes.versionCheck) paintUpdateNotice(changes.versionCheck.newValue);
            });
        } catch (e) { log('Version check unavailable', String(e.message || e)); }
    }

    function createUI() {
        try { buildPanel(); }
        catch (e) {
            // The panel must appear even if one piece of wiring fails.
            console.error('[InvoiceBot] Panel wiring failed:', e);
        }
    }

    function buildPanel() {
        if (document.getElementById('fiton-invoice-helper')) return;

        const container = document.createElement('div');
        container.id = 'fiton-invoice-helper';
        container.className = 'fip-root';
        container.innerHTML = `
            <div class="fip-panel-head" id="fip-drag-handle">
                <span class="fip-dot"></span>
                <span class="fip-panel-title">Factuurregels</span>
                <span class="fip-ver" id="fip-ver">v${VERSION} · ${CURRENCY_CODE}</span>
                <button class="fip-collapse" id="fip-theme" title="Thema">◐</button>
                <button class="fip-collapse" id="fip-collapse" title="In-/uitklappen">−</button>
            </div>
            <div class="fip-panel-body">
                <div class="fip-modes">
                    <button type="button" class="fip-mode" data-mode="revenue">Omzet</button>
                    <button type="button" class="fip-mode" data-mode="cost">Kosten</button>
                </div>
                <span class="fip-label">Klant</span>
                <select id="template-selector">
                    <option value="">Selecteer klant…</option>
                    ${Object.keys(CLIENTS).map(k => `<option value="${k}">${esc(CLIENTS[k].name)}${CLIENTS[k].custom ? ' · eigen' : ''}</option>`).join('')}
                </select>
                <button type="button" class="fip-linkbtn" id="offer-client-btn" title="Een klanttemplate maken uit een offerte (met Gemini) of zelf invullen">+ Nieuwe klant uit offerte</button>
                <div class="fip-detected is-quiet fip-draft-hint" id="fip-draft-hint" style="display:none;"></div>
                <div class="fip-update" id="fip-update" style="display:none;"></div>
                <div class="fip-detected" id="fip-detected" style="display:none;"></div>
                <div class="fip-detected is-quiet" id="fip-pagehint" style="display:none;"></div>
                <div class="fip-detected is-warn" id="fip-automap" style="display:none;">
                    <span id="fip-automap-text"></span>
                </div>
                <button class="fip-btn fip-btn-primary fip-btn-block" id="apply-template-btn" style="margin-top:11px;">
                    <span class="fip-spinner"></span><span id="apply-template-label">Start template</span>
                </button>
                <button class="fip-btn fip-btn-ghost fip-btn-block fip-btn-sm" id="resume-btn" style="margin-top:6px; display:none;">Hervatten</button>
                <button class="fip-btn fip-btn-ghost fip-btn-block fip-btn-sm" id="expected-btn" style="margin-top:6px; display:none;">Verwachte kosten</button>
                <button class="fip-btn fip-btn-ghost fip-btn-block fip-btn-sm" id="expected-rates-btn" style="margin-top:6px; display:none;">Tarieven voor deze zending</button>
                <button class="fip-btn fip-btn-danger fip-btn-block fip-btn-sm" id="stop-template-btn" style="margin-top:6px;">Stop &amp; herlaad</button>
                <button class="fip-btn fip-btn-ghost fip-btn-block fip-btn-sm" id="spec-import-btn" style="margin-top:6px; display:none;">Facturen inlezen</button>
                <button class="fip-btn fip-btn-ghost fip-btn-block fip-btn-sm" id="report-btn" style="margin-top:6px; display:none;">Laatste rapport</button>
                <button class="fip-btn fip-btn-ghost fip-btn-block fip-btn-sm" id="cred-refresh-btn" style="margin-top:6px; display:none;">Crediteuren verversen</button>
                <button class="fip-btn fip-btn-ghost fip-btn-block fip-btn-sm" id="ledger-refresh-btn" style="margin-top:6px; display:none;">Grootboeken verversen</button>
                <button class="fip-btn fip-btn-ghost fip-btn-block fip-btn-sm" id="learn-fields-btn" style="margin-top:6px;">Velden leren</button>
                <div class="fip-message" id="fip-message" style="display:none;"></div>
                <div class="fip-status">
                    <div class="fip-status-line"><span id="fip-status-text">Gereed</span></div>
                    <div class="fip-substatus" id="fip-substatus"></div>
                    <div class="fip-progress-track"><div class="fip-progress-bar" id="fip-progress-bar"></div></div>
                </div>
            </div>`;
        document.body.appendChild(container);

        /* ---- drag the panel by its header, position remembered ---- */
        try {
            const pos = JSON.parse(localStorage.getItem('fiton_panel_pos') || 'null');
            if (pos) {
                container.style.left = Math.min(pos.left, window.innerWidth - 60) + 'px';
                container.style.top = Math.min(pos.top, window.innerHeight - 40) + 'px';
                container.style.right = 'auto';
                container.style.bottom = 'auto';
            }
        } catch (e) { log('Stored panel position unreadable'); }

        const handle = document.getElementById('fip-drag-handle');
        let dragState = null;
        if (handle) {
        handle.addEventListener('pointerdown', e => {
            if (e.target.closest('.fip-collapse')) return;
            const r = container.getBoundingClientRect();
            dragState = { dx: e.clientX - r.left, dy: e.clientY - r.top };
            container.classList.add('is-dragging');
            try { handle.setPointerCapture(e.pointerId); } catch (err) {}
        });
        handle.addEventListener('pointermove', e => {
            if (!dragState) return;
            const left = Math.max(4, Math.min(window.innerWidth - 80, e.clientX - dragState.dx));
            const top = Math.max(4, Math.min(window.innerHeight - 40, e.clientY - dragState.dy));
            container.style.left = left + 'px';
            container.style.top = top + 'px';
            container.style.right = 'auto';
            container.style.bottom = 'auto';
        });
        function endPanelDrag(e) {
            if (!dragState) return;
            dragState = null;
            container.classList.remove('is-dragging');
            try { handle.releasePointerCapture(e.pointerId); } catch (err) {}
            const r = container.getBoundingClientRect();
            localStorage.setItem('fiton_panel_pos', JSON.stringify({ left: Math.round(r.left), top: Math.round(r.top) }));
        }
        handle.addEventListener('pointerup', endPanelDrag);
        handle.addEventListener('pointercancel', endPanelDrag);
        handle.addEventListener('dblclick', () => {
            container.style.left = ''; container.style.top = '';
            container.style.right = ''; container.style.bottom = '';
            localStorage.removeItem('fiton_panel_pos');
        });
        }

        const collapseBtn = document.getElementById('fip-collapse');
        if (collapseBtn && localStorage.getItem('fiton_panel_collapsed') === '1') {
            container.classList.add('is-collapsed');
            collapseBtn.textContent = '+';
        }
        if (collapseBtn) collapseBtn.addEventListener('click', () => {
            const collapsed = container.classList.toggle('is-collapsed');
            collapseBtn.textContent = collapsed ? '+' : '−';
            localStorage.setItem('fiton_panel_collapsed', collapsed ? '1' : '0');
        });

        const selector = document.getElementById('template-selector');
        const detectedBox = document.getElementById('fip-detected');
        const detected = detectClient();
        const lastClient = localStorage.getItem('fiton_last_client');

        if (!selector) { log('Panel markup incomplete - aborting wiring'); return; }
        if (detected) {
            selector.value = detected;
            if (detectedBox) {
                detectedBox.textContent = 'Herkend: ' + CLIENTS[detected].name;
                detectedBox.style.display = 'flex';
                setTimeout(() => { detectedBox.style.display = 'none'; }, 6000);
            }
        } else if (lastClient && CLIENTS[lastClient]) {
            selector.value = lastClient;
        }
        selector.addEventListener('change', clearPanelMessage);

        /* ---- input kept on this shipment, waiting for the template window ---- */
        function refreshDraftHint() {
            const hint = document.getElementById('fip-draft-hint');
            if (!hint) return;
            const name = MODE === 'cost' ? 'cost' : selector.value;
            const d = name && pageKind() === 'entry' ? loadDraft(name) : null;
            hint.textContent = d ? `↺ Bewaarde invoer van ${timeOf(d.at)} voor deze zending — Start template zet hem terug` : '';
            hint.style.display = d ? 'flex' : 'none';
        }
        selector.addEventListener('change', refreshDraftHint);
        container.addEventListener('mouseenter', refreshDraftHint);
        setInterval(refreshDraftHint, 2000);
        refreshDraftHint();

        const offerBtn = document.getElementById('offer-client-btn');
        if (offerBtn) offerBtn.addEventListener('click', () => { clearPanelMessage(); showOfferImport(); });

        const themeBtn = document.getElementById('fip-theme');
        if (themeBtn) themeBtn.addEventListener('click', () => {
            const next = THEMES[(THEMES.indexOf(themePref()) + 1) % THEMES.length];
            try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
            applyTheme();
        });
        applyTheme();
        setTimeout(applyTheme, 1500);       // FitOn may paint its theme after we are in

        /* ---- resume an interrupted run ---- */
        function refreshResume() {
            const btn = document.getElementById('resume-btn');
            if (!btn) return;
            const raw = localStorage.getItem('fiton_automation_queue');
            if (!raw) { btn.style.display = 'none'; return; }
            let st;
            try { st = JSON.parse(raw); } catch (e) { btn.style.display = 'none'; return; }
            if (!st.items || st.currentIndex >= st.items.length) { btn.style.display = 'none'; return; }
            btn.style.display = 'block';
            btn.textContent = `Hervat vanaf regel ${st.currentIndex + 1} van ${st.items.length}`;
        }
        refreshResume();

        const _btn_resume_btn = document.getElementById('resume-btn');
        if (_btn_resume_btn) _btn_resume_btn.addEventListener('click', () => {
            const raw = localStorage.getItem('fiton_automation_queue');
            if (!raw) return;
            let st;
            try { st = JSON.parse(raw); } catch (e) { return; }
            st.running = true;
            localStorage.setItem('fiton_automation_queue', JSON.stringify(st));
            clearPanelMessage();
            processQueue();
        });

        const _btn_apply_template_btn = document.getElementById('apply-template-btn');
        if (_btn_apply_template_btn) _btn_apply_template_btn.addEventListener('click', async () => {
            const selected = selector.value;
            if (MODE !== 'cost' && !CLIENTS[selected]) { panelMessage('Selecteer eerst een klant.', 'error'); return; }
            clearPanelMessage();
            localStorage.setItem('fiton_last_client', selected);

            // duplicate-run protection
            let duplicate = null;
            try {
                const last = JSON.parse(localStorage.getItem('fiton_last_run') || 'null');
                if (last && last.key === shipmentKey() && Date.now() - last.at < 6 * 3600 * 1000) duplicate = last;
            } catch (e) {}

            if (duplicate) {
                const when = new Date(duplicate.at).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
                const who = CLIENTS[duplicate.client] ? CLIENTS[duplicate.client].name : duplicate.client;
                const go = await fipAsk({
                    title: 'Al eerder geboekt op deze zending',
                    message: `Om ${when} is hier al een template gedraaid: ${duplicate.booked} van ${duplicate.lines} regels (${who}).\n\nWeet je zeker dat je opnieuw wilt starten?`,
                    okLabel: 'Toch starten', cancelLabel: 'Annuleren', tone: 'danger'
                });
                if (!go) return;
            }

            const startRun = finalItems => {
                localStorage.setItem('fiton_automation_queue', JSON.stringify({
                    running: true, client: selected, mode: MODE, shipmentKey: shipmentKey(),
                    currentIndex: 0, waitingForCreateNext: false, createNextRetries: 0,
                    createRetries: 0, saveRetries: 0, rowsBefore: null, rowsAtStart: null,
                    items: finalItems
                }));
                processQueue();
            };

            // the review screen leads back to the window, with everything still filled in
            if (MODE === 'cost') {
                const openCost = restore => showCostModal((opts, items, fields) => {
                    const warnings = [];
                    if (!opts.invoiceNo) warnings.push('Geen factuurnummer ingevuld — de omschrijving valt terug op de kostensoort.');
                    if (opts.combine) warnings.push('Alle kosten staan op één THC-regel; controleer of dat klopt met de carrierfactuur.');
                    if (!items.some(i => i.creditorSeq)) warnings.push('De crediteur wordt niet automatisch ingesteld — controleer dat de juiste crediteur openstaat.');
                    showPreview(selected, items, warnings, finalItems => { clearDraft('cost'); startRun(finalItems); },
                                { onBack: () => openCost({ fields }) });
                }, restore);
                openCost();
                return;
            }

            const openTemplate = restore => showConfigModal(selected, (opts, fields) => {
                const items = buildItemsList(selected, opts);
                const warnings = validate(selected, opts, items);
                showPreview(selected, items, warnings, finalItems => { clearDraft(selected); startRun(finalItems); },
                            { onBack: () => openTemplate({ fields }) });
            }, restore);
            openTemplate();
        });

        /* ---- expected costs: reserved from what the shipment says ---- */
        const expBtnEl = document.getElementById('expected-btn');
        if (expBtnEl) expBtnEl.addEventListener('click', async () => {
            clearPanelMessage();
            const facts = shipmentFactsHere();
            if (!facts) {
                panelMessage('Nog niets van deze zending gelezen. Open eerst de zending, de containerpagina en de booking, en kom dan via Create bij Costs hier terug.', 'error');
                return;
            }
            const rates = await FitonExpectedRates.load();
            const { items, warnings } = buildExpectedCosts(facts, rates);
            if (!items.length) {
                panelMessage('Geen verwachte kosten gevonden voor deze zending. ' + warnings.join(' '), 'error');
                return;
            }
            /* What the shipment already has is left out: a creditor that has
               invoiced, and expected lines that are on it already. Without the
               shipment's cost lines, ask, as before. */
            const onShipment = carrierCostsForRevenue();
            const known = (onShipment.how === 'live' || onShipment.how === 'matched') && Array.isArray(onShipment.lines);
            if (known) {
                const { keep, invoiced, twice } = dropExpectedAlreadyThere(items, onShipment);
                const names = list => [...new Set(list.map(i => i.creditorName).filter(Boolean))].join(', ');
                if (invoiced.length) warnings.unshift(`${invoiced.length} regel(s) niet geboekt: ${names(invoiced)} heeft al gefactureerd, die kosten staan al op de zending.`);
                if (twice.length) warnings.unshift(`${twice.length} regel(s) niet geboekt: staan al als VERWACHTE KOSTEN op de zending (${names(twice)}).`);
                if (onShipment.partial) warnings.unshift('De Costs-lijst van de zending toonde niet alle regels; controleer zelf of er niets dubbel staat.');
                if (!keep.length) {
                    panelMessage('Alle verwachte kosten staan al op deze zending, of de crediteur heeft al gefactureerd. Er is niets te boeken.', 'info');
                    return;
                }
                items.splice(0, items.length, ...keep);
            }
            const already = known ? 0 : listRowsOnPage().filter(isExpectedCost).length;
            if (already) {
                const go = await fipAsk({
                    title: 'Er staan al verwachte kosten op deze zending',
                    message: `${already} regel(s) met "${EXPECTED_PREFIX}" staan al op deze zending.\n\nToch nog een keer boeken?`,
                    okLabel: 'Toch boeken', cancelLabel: 'Annuleren', tone: 'danger'
                });
                if (!go) return;
            }
            warnings.unshift(`Zending ${facts.shipmentNo || facts.bookingId}: ${(facts.containers || []).length || 'geen'} container(s)`
                + `${facts.client ? ', klant ' + facts.client : ''}. Elke regel krijgt "${EXPECTED_PREFIX}" in de omschrijving.`);
            const previewClient = CLIENTS[selector.value] ? selector.value : 'kuhneheitz';   // a Dutch review screen
            showPreview(previewClient, items, warnings, finalItems => {
                localStorage.setItem('fiton_automation_queue', JSON.stringify({
                    running: true, client: selector.value || '', mode: MODE, shipmentKey: shipmentKey(),
                    currentIndex: 0, waitingForCreateNext: false, createNextRetries: 0,
                    createRetries: 0, saveRetries: 0, rowsBefore: null, rowsAtStart: null,
                    items: finalItems
                }));
                processQueue();
            });
        });

        /* ---- the rates table, with this shipment's conditions filled in ---- */
        const expRatesBtnEl = document.getElementById('expected-rates-btn');
        if (expRatesBtnEl) expRatesBtnEl.addEventListener('click', () => {
            clearPanelMessage();
            const facts = shipmentFactsHere();
            const box = facts && ((facts.containers || []).find(c => c.terminal || c.checkpoint || c.unload) || (facts.containers || [])[0]);
            const prefill = box ? {
                shipment: facts.shipmentNo, terminal: box.terminal || facts.terminal,
                checkpoint: box.checkpoint || facts.checkpoint, unload: box.unload || facts.unload
            } : {};
            try {
                chrome.runtime.sendMessage({ type: 'openExpectedRates', prefill }, () => { void chrome.runtime.lastError; });
                panelMessage(box ? 'De tarieven staan open in een nieuw tabblad, met twee tarieven voor deze zending klaargezet.'
                                 : 'De tarieven staan open in een nieuw tabblad. Open eerst de containerpagina, dan worden terminal, checkpoint en losadres alvast ingevuld.', 'info');
            } catch (e) {
                panelMessage('Open de tarieven via het extensie-icoon > Instellingen > Verwachte kosten.', 'error');
            }
        });

        const _btn_stop_template_btn = document.getElementById('stop-template-btn');
        if (_btn_stop_template_btn) _btn_stop_template_btn.addEventListener('click', () => {
            localStorage.removeItem('fiton_automation_queue');
            /* A specification run is its own list: without clearing it the
               next page just carried on. What was done so far stays in the
               report. */
            const w = loadWorklist();
            if (w) {
                try { localStorage.setItem(REPORT_KEY, JSON.stringify({ at: Date.now(), worklist: w, stopped: true })); } catch (e) {}
                clearWorklist();
            }
            location.reload();
        });

        /* ---- omzet / kosten ----
           The page decides which side you are booking: a Cost breadcrumb cannot
           take revenue lines and vice versa. So only the tab that matches the
           open page is shown; both appear only when the page is ambiguous. */
        const pageMode = detectMode();
        if (pageMode) MODE = pageMode;

        function paintMode() {
            const kind = pageKind();
            const isEntry = kind === 'entry';
            refreshDraftHint();

            // On Search or a shipment there is no line form, so only the parts
            // that make sense there are shown.
            const modeBar = container.querySelector('.fip-modes');
            if (modeBar) modeBar.style.display = isEntry ? '' : 'none';

            const runBtn2 = document.getElementById('apply-template-btn');
            if (runBtn2) runBtn2.style.display = isEntry ? '' : 'none';

            // Expected costs are cost lines: only on a cost form.
            const expBtn = document.getElementById('expected-btn');
            if (expBtn) expBtn.style.display = (isEntry && MODE === 'cost') ? 'block' : 'none';
            const expRatesBtn = document.getElementById('expected-rates-btn');
            if (expRatesBtn) expRatesBtn.style.display = (isEntry && MODE === 'cost') ? 'block' : 'none';

            const learnBtn2 = document.getElementById('learn-fields-btn');
            if (learnBtn2 && !isEntry) learnBtn2.style.display = 'none';

            // The specification import only runs from Forwarding > Search, because
            // that is where each container gets looked up.
            const specBtn2 = document.getElementById('spec-import-btn');
            if (specBtn2) specBtn2.style.display = (kind === 'search') ? 'block' : 'none';

            // Only where the creditor popup is: a cost line.
            const credBtn = document.getElementById('cred-refresh-btn');
            if (credBtn) credBtn.style.display = document.getElementById(creditorFieldId()) ? 'block' : 'none';
            // wherever the ledger popup is: a cost or a revenue line
            const ledgerBtn = document.getElementById('ledger-refresh-btn');
            if (ledgerBtn) ledgerBtn.style.display = document.getElementById(ledgerFieldId()) ? 'block' : 'none';
            refreshReportButton();

            const stopBtn = document.getElementById('stop-template-btn');
            if (stopBtn) {
                const busy = !!localStorage.getItem('fiton_automation_queue') || !!loadWorklist();
                stopBtn.style.display = (isEntry || busy) ? '' : 'none';
            }

            const hint = document.getElementById('fip-pagehint');
            if (hint) {
                hint.textContent = kind === 'search'
                    ? 'Zoekpagina — sleep hier een factuur in om kosten te boeken.'
                    : kind === 'shipment'
                        ? 'Zending geopend.'
                        : '';
                hint.style.display = isEntry ? 'none' : 'block';
            }

            if (!isEntry) {
                const clientLabel0 = container.querySelector('.fip-label');
                const clientSelect0 = document.getElementById('template-selector');
                if (clientLabel0) clientLabel0.style.display = 'none';
                if (clientSelect0) clientSelect0.style.display = 'none';
                return;   // nothing else on this page needs painting
            }

            const auto = currentAutoMap();
            const autoBox = document.getElementById('fip-automap');
            const autoText = document.getElementById('fip-automap-text');
            if (auto && auto.page) log(`Page P${auto.page} recognised, fields mapped automatically`);   // console only
            if (autoBox) {
                // Only worth saying when something is wrong; a working page is silent.
                if (!auto || !auto.page) {
                    if (autoText) autoText.textContent = 'Pagina niet herkend — controleer de veldnamen in de instellingen';
                    autoBox.style.display = 'flex';
                } else {
                    autoBox.style.display = 'none';
                }
            }
            container.querySelectorAll('.fip-mode').forEach(b => {
                const mode = b.getAttribute('data-mode');
                b.classList.toggle('is-active', mode === MODE);
                // hide the side this page cannot book
                b.style.display = (pageMode && mode !== pageMode) ? 'none' : '';
            });
            const modeBarEl = container.querySelector('.fip-modes');
            if (modeBarEl) modeBarEl.classList.toggle('is-single', !!pageMode);
            container.classList.toggle('is-cost', MODE === 'cost');
            const clientLabel = container.querySelector('.fip-label');
            const clientSelect = document.getElementById('template-selector');
            if (clientLabel && clientSelect) {
                clientLabel.style.display = MODE === 'cost' ? 'none' : 'block';
                clientSelect.style.display = MODE === 'cost' ? 'none' : 'block';
            }

            const learnBtn = document.getElementById('learn-fields-btn');
            const ready = mapIsConfigured(MODE);
            if (learnBtn) learnBtn.style.display = ready ? 'none' : 'block';   // only needed when auto-mapping fails
            setRunButton(false, MODE === 'cost' ? 'Start kostentemplate' : 'Start template');
            const runBtn = document.getElementById('apply-template-btn');
            if (runBtn) runBtn.disabled = !ready;
            if (!ready) {
                panelMessage(`Deze pagina wordt nog niet herkend. Open de ${SETTINGS.maps[MODE].label.toLowerCase()}pagina in FitOn, of klik "Velden leren" als dat niet helpt.`, 'info');
            } else {
                clearPanelMessage();
            }
        }
        container.querySelectorAll('.fip-mode').forEach(btn => {
            btn.addEventListener('click', () => {
                MODE = btn.getAttribute('data-mode');
                paintMode();
            });
        });
        paintMode();

        const _btn_learn_fields_btn = document.getElementById('learn-fields-btn');
        if (_btn_learn_fields_btn) _btn_learn_fields_btn.addEventListener('click', () => startLearnMode(paintMode));

        const credBtnEl = document.getElementById('cred-refresh-btn');
        if (credBtnEl) credBtnEl.addEventListener('click', async () => {
            if (credBtnEl.disabled) return;
            credBtnEl.disabled = true;
            try { await runCreditorRefresh(); } finally { credBtnEl.disabled = false; }
        });

        const ledgerBtnEl = document.getElementById('ledger-refresh-btn');
        if (ledgerBtnEl) ledgerBtnEl.addEventListener('click', async () => {
            if (ledgerBtnEl.disabled) return;
            ledgerBtnEl.disabled = true;
            try { await runLedgerRefresh(); } finally { ledgerBtnEl.disabled = false; }
        });

        const reportBtnEl = document.getElementById('report-btn');
        if (reportBtnEl) reportBtnEl.addEventListener('click', () => {
            const rep = loadLastReport();
            if (rep && rep.worklist) showWorklistReport(rep.worklist);
        });
        refreshReportButton();
        watchUpdateNotice();

        const specBtnEl = document.getElementById('spec-import-btn');
        if (specBtnEl) specBtnEl.addEventListener('click', () => {
            clearPanelMessage();
            showSpecImportModal((transport, items) => {
                const warnings = [];
                if (!items.some(i => i.creditorSeq)) warnings.push('De crediteur wordt niet automatisch ingesteld — controleer dat de juiste crediteur openstaat.');
                if (!transport.onPage) warnings.push(`Referentie ${transport.ref} staat niet op deze pagina — controleer of dit de juiste zending is.`);
                showPreview(selector.value || 'vbfood', items, warnings, finalItems => {
                    localStorage.setItem('fiton_automation_queue', JSON.stringify({
                        running: true, client: selector.value || '', mode: MODE, shipmentKey: shipmentKey(),
                        currentIndex: 0, waitingForCreateNext: false, createNextRetries: 0,
                        createRetries: 0, saveRetries: 0, rowsBefore: null, rowsAtStart: null,
                        items: finalItems
                    }));
                    processQueue();
                });
            });
        });
    }

    /* =========================================================================
       LEARN MODE - click each field on the page once and the extension records
       its id. This is how the cost page gets mapped without anyone reading HTML.
       ========================================================================= */
    function startLearnMode(onDone) {
        if (document.getElementById('fip-learn')) return;
        let step = 0;
        const learnKey = mapKey(MODE);    // a road form learns into costRoad, not cost
        const learned = Object.assign({}, SETTINGS.maps[learnKey]);

        const bar = document.createElement('div');
        bar.id = 'fip-learn';
        bar.className = 'fip-root fip-learn';
        document.body.appendChild(bar);

        function paint() {
            const f = FIELD_KEYS[step];
            bar.innerHTML = `
                <div class="fip-learn-inner">
                    <span class="fip-learn-step">${step + 1}/${FIELD_KEYS.length}</span>
                    <span class="fip-learn-text">Klik op: <b>${esc(f.label)}</b>${f.optional ? ' <i>(optioneel)</i>' : ''}</span>
                    <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" id="fip-learn-skip">Overslaan</button>
                    <button type="button" class="fip-btn fip-btn-ghost fip-btn-sm" id="fip-learn-cancel">Stoppen</button>
                </div>`;
            bar.querySelector('#fip-learn-skip').addEventListener('click', () => { learned[FIELD_KEYS[step].key] = ''; next(); });
            bar.querySelector('#fip-learn-cancel').addEventListener('click', stop);
        }

        function next() {
            step++;
            if (step >= FIELD_KEYS.length) {
                SETTINGS.maps[learnKey] = learned;
                persistMaps();
                stop();
                panelMessage('Velden opgeslagen. Deze instelling geldt op al je apparaten.', 'ok');
                if (onDone) onDone();
                return;
            }
            paint();
        }

        function onClick(e) {
            if (e.target.closest('#fip-learn') || e.target.closest('#fiton-invoice-helper')) return;
            e.preventDefault();
            e.stopPropagation();
            const node = e.target.closest('[id]');
            if (!node) return;
            learned[FIELD_KEYS[step].key] = node.id;
            log(`Learned ${FIELD_KEYS[step].key} = ${node.id}`);
            next();
        }

        function stop() {
            document.removeEventListener('click', onClick, true);
            document.body.classList.remove('fip-learning');
            if (bar.parentNode) document.body.removeChild(bar);
        }

        document.addEventListener('click', onClick, true);
        document.body.classList.add('fip-learning');
        paint();
    }



    /* =========================================================================
       DEBUG CONSOLE
       -------------------------------------------------------------------------
       Open F12 on a FitOn page and type:  fiton.help()
       Everything the extension knows and does can be inspected from there, so a
       problem can be diagnosed without guessing at what version is running.
       ========================================================================= */
    function installDebugApi() {
        const out = () => ({ logs: [], tables: [], value: undefined });

        const describe = p => {
            const r = out();
            r.logs.push(`crediteur : ${p.creditor ? p.creditor.name + ' (' + p.creditor.seq + ')' : 'niet herkend'}`);
            r.logs.push(`factuur   : ${p.invoiceNo || '-'}`);
            r.logs.push(`controle  : ${p.confidence}${p.note ? ' — ' + p.note : ''}`);
            r.logs.push(`totaal    : ${money(p.calcTotal)}${p.statedTotal !== null ? '  (document: ' + money(p.statedTotal) + ')' : ''}`);
            p.transports.forEach(g => {
                r.tables.push({
                    title: `[${transportName(g) || '-'}${transportFacts(g).length ? ' · ' + transportFacts(g).join(' · ') : ''}]  ${money(g.total)}`,
                    rows: g.lines.map(l => ({
                        omschrijving: l.desc,
                        aantal: l.qty,
                        prijs: l.unitPrice,
                        bedrag: l.amount,
                        grootboek: ledgerForSpecLine(l.desc, l).id,
                        geraden: guessedLine(l) ? 'ja' : ''
                    }))
                });
            });
            return r;
        };

        let lastRows = null, lastParsed = null;

        const handlers = {
            /* Wat hier draait, en wat de versiecontrole laatst zei. Vraagt het
               meteen opnieuw, zodat je niet op de zesuurscyclus hoeft te wachten. */
            version: () => new Promise(resolve => {
                const r = out();
                r.value = VERSION;
                r.logs.push(`FitOn Invoice Automation v${VERSION}`);
                try {
                    chrome.runtime.sendMessage({ type: 'checkVersion' }, info => {
                        if (chrome.runtime.lastError || !info) {
                            r.logs.push('Versiecontrole gaf geen antwoord.');
                            return resolve(r);
                        }
                        r.tables.push({ title: 'versiecontrole', rows: [{
                            hier: info.current || VERSION,
                            nieuwste: info.latest || '-',
                            verouderd: info.outdated ? 'ja' : 'nee',
                            bron: info.source || (info.configured ? '-' : 'niets ingesteld'),
                            gecontroleerd: info.checkedAt ? new Date(info.checkedAt).toLocaleString('nl-NL') : '-',
                            fout: info.error || '-'
                        }] });
                        resolve(r);
                    });
                } catch (e) {
                    r.logs.push('Versiecontrole niet bereikbaar: ' + e.message);
                    resolve(r);
                }
            }),

            help: () => {
                const r = out();
                r.logs.push([
                    `FitOn Invoice Automation v${VERSION}`,
                    '',
                    '  fiton.info()          welke pagina, welke velden, welke knoppen',
                    '  fiton.version()       draai je de nieuwste versie?',
                    '  fiton.readFile()      kies één of meer facturen en zie wat eruit komt',
                    '  fiton.readText(`…`)   idem voor geplakte tekst',
                    '  fiton.rows()          de gelezen regels met posities',
                    '  fiton.parsed()        het laatste leesresultaat',
                    '  fiton.creditors()     hoeveel crediteuren bekend zijn',
                    '  fiton.marks()         geleerde kenmerken (logo, klantnr) en grootboeken per crediteur',
                    '  fiton.capture(true)   POST-verzoeken opnemen (overleeft de refresh van APEX)',
                    '  fiton.requests()      opgenomen verzoeken tonen; ("clear") wist ze',
                    '  fiton.refreshCreditors()  crediteuren opnieuw uit FitOn lezen (op een kostenregel)',
                    '  fiton.refreshLedgers()    grootboeken opnieuw uit FitOn lezen (op een kosten- of omzetregel)',
                    '  fiton.ledger("Tol")   welk grootboek een omschrijving krijgt',
                    '  fiton.state()         lopende boekrun en werklijst',
                    '  fiton.timing()        hoe lang elke regel duurde in de laatste run',
                    '  fiton.costs()         rederijkosten die het omzetformulier overneemt',
                    '  fiton.facts()         wat er per zending gelezen is voor de verwachte kosten',
                    '  fiton.diagnose()      waarom een PDF niet gelezen werd'
                ].join('\n'));
                return r;
            },

            info: () => {
                const r = out();
                const map = F();
                r.tables.push({ title: 'status', rows: [{
                    versie: VERSION,
                    pagina: pageKind() || 'niet herkend',
                    modus: MODE,
                    apexPagina: apexPageId() || '-',
                    grootboekveld: map.ledger || '-',
                    createKnop: getCreateButton() ? 'gevonden' : 'niet gevonden',
                    createNextKnop: getCreateNextButton() ? 'gevonden' : 'niet gevonden',
                    crediteuren: CREDITORS.length,
                    zoekveldShipmentId: onSearchPage() ? ((shipmentIdField() || {}).id || 'niet gevonden') : '-',
                    regelsInLijst: getSavedRowCount()
                }] });
                return r;
            },

            readText: text => {
                if (!text) { const r = out(); r.logs.push('Geef tekst mee: fiton.readText(`…`)'); return r; }
                lastRows = rowsFromText(text);
                lastParsed = parseInvoiceRows(lastRows);
                return describe(lastParsed);
            },

            diagnose: () => {
                const r = out();
                const d = lastPdfDiagnosis;
                if (!d) { r.logs.push('Nog geen PDF gelezen — gebruik eerst fiton.readFile()'); return r; }
                r.tables.push({ title: 'laatste PDF-lezing', rows: [d] });
                return r;
            },

            /* One file, or a stack of them: with several, each gets a line of
               its own and the last one stays loaded for fiton.rows(). */
            readFile: () => new Promise(resolve => {
                const input = document.createElement('input');
                input.type = 'file';
                input.accept = '.pdf,.txt';
                input.multiple = true;
                input.onchange = async () => {
                    const files = [...input.files];
                    if (!files.length) { const r = out(); r.logs.push('Geen bestand gekozen.'); return resolve(r); }
                    if (files.length === 1) {
                        const file = files[0];
                        try {
                            const doc = await readDroppedFile(file);
                            lastRows = doc.rows;
                            lastParsed = parseInvoiceRows(doc.rows, doc.imageHashes || []);
                            const r = describe(lastParsed);
                            r.logs.unshift(`${file.name}: ${doc.rows.length} regels gelezen`);
                            return resolve(r);
                        } catch (e) {
                            const r = out();
                            r.logs.push(`Lezen mislukt: ${e.message}`);
                            return resolve(r);
                        }
                    }
                    const r = out();
                    r.logs.push(`${files.length} bestanden:`);
                    for (const file of files) {
                        try {
                            const doc = await readDroppedFile(file);
                            const parsed = parseInvoiceRows(doc.rows, doc.imageHashes || []);
                            lastRows = doc.rows;
                            lastParsed = parsed;
                            r.logs.push(`  ${file.name}: ${parsed.transports.length} zending(en), `
                                + `${parsed.transports.reduce((n, t) => n + t.lines.length, 0)} regels, `
                                + `${money(parsed.calcTotal)}, factuur ${parsed.invoiceNo || '-'}, `
                                + `${parsed.creditor ? parsed.creditor.name : 'crediteur onbekend'}`
                                + `${parsed.confidence === 'exact' ? ' ✓' : ' (totaal niet geverifieerd)'}`);
                        } catch (e) {
                            r.logs.push(`  ${file.name}: lezen mislukt — ${e.message}`);
                        }
                    }
                    resolve(r);
                };
                input.click();
                const r = out();
                r.logs.push('Kies één of meer bestanden in het venster…');
                // the picker resolves later; this keeps the console responsive
            }),

            rows: () => {
                const r = out();
                if (!lastRows) { r.logs.push('Nog niets gelezen — gebruik fiton.readFile()'); return r; }
                r.tables.push({ title: `${lastRows.length} regels`, rows: lastRows.map(x => ({
                    tekst: x.raw.slice(0, 90), cellen: x.cells.length
                })) });
                return r;
            },

            parsed: () => (lastParsed ? describe(lastParsed) : (() => { const r = out(); r.logs.push('Nog niets gelezen.'); return r; })()),

            refreshLedgers: async () => {
                const r = out();
                const res = await refreshLedgersFromFitOn(t => r.logs.push(t));
                r.logs.push(res.error ? `NIET opgeslagen: ${res.error}` : `${res.meta.read} gelezen, ${res.meta.added} nieuw, ${res.meta.renamed.length} hernoemd`);
                r.tables.push({ title: 'kolommen', rows: res.headers.map((h, i) => ({ kolom: h, veld: Object.keys(res.map).find(k => res.map[k] === i) || '-' })) });
                r.tables.push({ title: 'eerste rijen zoals gelezen', rows: res.sample });
                r.tables.push({ title: 'hernoemd', rows: res.check.renamed });
                r.value = res.meta ? res.meta.read : 0;
                return r;
            },

            refreshCreditors: async () => {
                const r = out();
                const res = await refreshCreditorsFromFitOn(t => r.logs.push(t));
                r.logs.push(res.error ? `NIET opgeslagen: ${res.error}`
                    : `${res.meta.read} gelezen, ${res.meta.added} nieuw, ${res.meta.updated} bijgewerkt, ${res.meta.total} opgeslagen`
                      + (res.partial ? ' (Show More bleef hangen: mogelijk onvolledig)' : ''));
                r.tables.push({ title: 'kolommen', rows: res.headers.map((h, i) =>
                    ({ kolom: h, veld: Object.keys(res.map).find(k => res.map[k] === i) || '-' })) });
                r.tables.push({ title: 'eerste rijen zoals gelezen', rows: res.sample });
                r.tables.push({ title: 'controle tegen ingebouwde lijst', rows: [{ klopt: res.check.ok, afwijkend: res.check.bad.join('; ') || '-' }] });
                r.value = res.meta ? res.meta.total : 0;
                return r;
            },

            marks: () => {
                const r = out();
                const known = Object.entries(CREDITOR_MARKS).map(([mark, v]) =>
                    ({ kenmerk: mark, crediteur: v.name || v.seq, seq: v.seq, genegeerd: v.conflicting ? 'ja (botst)' : '' }));
                r.tables.push({ title: `geleerde kenmerken (${known.length})`, rows: known });
                const ledgers = Object.entries(LEARNED_LEDGERS).flatMap(([seq, book]) => Object.values(book).map(v =>
                    ({ crediteur: v.name || seq, seq, omschrijving: v.desc, wordt: v.rename || '', grootboek: v.ledgerId || '', keer: v.n || 1 })));
                r.tables.push({ title: `geleerde grootboeken en omschrijvingen (${ledgers.length})`, rows: ledgers });
                const layouts = Object.entries(LAYOUT_TEMPLATES).map(([seq, t]) =>
                    ({ crediteur: t.name || seq, seq, kopregel: t.startKey || '-', naDeKosten: t.endKey || '-', totaal: t.totalKey || '-' }));
                r.tables.push({ title: `aangeleerde opmaak (${layouts.length})`, rows: layouts });
                r.value = known.length + ledgers.length + layouts.length;
                return r;
            },


            capture: flag => {
                const r = out();
                const on = flag !== false;
                try { localStorage.setItem('fiton_capture', on ? '1' : '0'); } catch (e) {}
                r.logs.push(on
                    ? 'Opnemen staat AAN. Maak nu één kostenregel aan; na de refresh: fiton.requests().'
                    : 'Opnemen staat UIT.');
                r.logs.push('Let op: de opgenomen bodies bevatten sessietokens. fiton.requests("clear") wist ze.');
                r.value = on;
                return r;
            },

            requests: what => {
                const r = out();
                if (what === 'clear') {
                    try { localStorage.removeItem('fiton_requests'); } catch (e) {}
                    r.logs.push('Opnames gewist.');
                    r.value = 0;
                    return r;
                }

                let list = [];
                try { list = JSON.parse(localStorage.getItem('fiton_requests') || '[]'); } catch (e) {}

                /* fiton.requests(3) prints one request whole. APEX hides the
                   page values inside p_json, so that is unpacked here: which
                   items were submitted, and which of the rest are tokens. */
                if (typeof what === 'number') {
                    const q = list[what];
                    if (!q) { r.logs.push(`Geen opname nummer ${what}.`); return r; }
                    r.logs.push(`${q.method} ${q.url}`);
                    r.logs.push(`${q.kind} · ${new Date(q.at).toLocaleString('nl-NL')} · status ${q.status === null ? '(navigatie)' : q.status}`);
                    const pairs = (q.body && q.body.pairs) || [];
                    pairs.forEach(([k, v]) => {
                        const items = apexItemsIn(v);
                        if (items) {
                            r.tables.push({ title: `${k} → ingezonden items`, rows: items });
                            r.logs.push(`${k}: ${String(v).length} tekens (zie tabel)`);
                        } else {
                            r.logs.push(`${k} = ${v}`);
                        }
                    });
                    if (!pairs.length && q.body && q.body.raw) r.logs.push(q.body.raw);
                    if (q.response) r.logs.push('Antwoord: ' + q.response);
                    r.value = q;
                    return r;
                }
                if (!list.length) {
                    r.logs.push(localStorage.getItem('fiton_capture') === '1'
                        ? 'Niets opgenomen. Het opnemen staat aan — maak een kostenregel aan en kijk daarna opnieuw.'
                        : 'Niets opgenomen. Zet het eerst aan met fiton.capture(true).');
                    return r;
                }

                r.tables.push({
                    title: `${list.length} verzoek(en), oudste eerst`,
                    rows: list.map((q, i) => ({
                        nr: i, tijd: new Date(q.at).toLocaleTimeString('nl-NL'), soort: q.kind,
                        methode: q.method, url: String(q.url).replace(/^https?:\/\/[^/]+/, ''),
                        velden: (q.body && q.body.pairs ? q.body.pairs.length : 0),
                        status: q.status === null ? '(navigatie)' : q.status
                    }))
                });

                /* The interesting one is the last POST that carries page items:
                   that is the create. Its fields are printed in full, because
                   the question is which of them are values and which are tokens. */
                const posts = list.filter(q => q.method === 'POST');
                const last = posts[posts.length - 1];
                if (last) {
                    r.logs.push(`Laatste POST: ${last.method} ${last.url}`);
                    const pairs = (last.body && last.body.pairs) || [];
                    if (pairs.length) {
                        // p_request is the action (CREATE), not a token
                        const CHECKSUM = /checksum|md5|p_instance|p_page_submission_id|salt|token|csrf/i;
                        r.tables.push({
                            title: 'velden in die POST',
                            rows: pairs.map(([k, v]) => ({
                                veld: k,
                                waarde: String(v).length > 80 ? String(v).slice(0, 80) + '…' : String(v),
                                soort: CHECKSUM.test(k) ? 'token/checksum'
                                     : /^p_request$/i.test(k) ? 'actie'
                                     : /^p_/i.test(k) ? 'APEX' : 'waarde'
                            }))
                        });
                        const tokens = pairs.filter(([k]) => CHECKSUM.test(k)).map(([k]) => k);
                        r.logs.push(tokens.length
                            ? `Beveiligd met: ${[...new Set(tokens)].join(', ')} — die horen bij één paginaweergave, `
                              + 'dus een POST napraten kan alleen met tokens uit een net geladen pagina.'
                            : 'Geen checksum- of tokenvelden gezien in deze POST.');
                    } else if (last.body && last.body.raw) {
                        r.logs.push('Body (ingekort): ' + String(last.body.raw).slice(0, 1500));
                    }
                    if (last.response) r.logs.push('Antwoord (ingekort): ' + last.response.slice(0, 500));
                }

                r.logs.push('fiton.requests(18) toont één verzoek helemaal, inclusief de items uit p_json.');
                r.logs.push('Volledige opname als JSON staat hieronder; rechtsklik > Copy object.');
                r.value = list;
                return r;
            },

            creditors: () => {
                const r = out();
                r.logs.push(`${CREDITORS.length} crediteuren bekend`);
                r.tables.push({ rows: CREDITORS.slice(0, 25).map(c => ({ seq: c.seq, code: c.code, naam: c.name })) });
                r.value = CREDITORS.length;
                return r;
            },

            ledger: desc => {
                const r = out();
                const led = ledgerForSpecLine(String(desc || ''));
                r.logs.push(`"${desc}"  ->  ${led.id}  ${led.name}${ledgerIsGuess(desc) ? '   (geraden)' : ''}`);
                r.value = led.id;
                return r;
            },

            /* Wat de Costs-regio per zending liet zien, en wat het omzetformulier
               hier als rederijkosten zou overnemen. */
            costs: () => {
                const r = out();
                const src = carrierCostsForRevenue();
                r.logs.push(`hier      : ${JSON.stringify(shipmentRef(document))}`);
                r.logs.push(`overnemen : ${src.how}${src.shipmentNo ? ' — zending ' + src.shipmentNo : ''}${src.partial ? ' (niet alle regels in beeld)' : ''}`);
                if (src.columns) r.logs.push(`kolommen  : ${src.columns.join(', ') || 'geen herkend, gelezen uit de regeltekst'}`);
                if ((src.lines || []).length) r.tables.push({ title: 'kostenregels van die zending', rows: src.lines.map(l => ({
                    grootboek: l.ledger ? l.ledger.id : '?', crediteur: l.creditor || '-', rederij: l.carrier ? l.carrier.name : '',
                    omschrijving: l.desc, aantal: l.qty, prijs: l.price, bedrag: l.amount
                })) });
                const kept = loadShipmentCosts();
                r.tables.push({ title: 'bewaard per zending', rows: kept.map(e => ({
                    zending: e.shipmentNo || '-', seq: (e.seqs || []).join(','), regels: (e.lines || []).length,
                    rederij: (e.lines || []).filter(l => l.carrier).length,
                    gelezen: new Date(e.at).toLocaleString('nl-NL')
                })) });
                r.value = src;
                return r;
            },

            /* Wat er per zending gelezen is voor de verwachte kosten, en wat
               deze pagina er zelf van ziet. */
            facts: () => {
                const r = out();
                const page = readShipmentFacts();
                r.logs.push(`deze pagina : ${page ? JSON.stringify(page) : 'geen zending- of bookingnummer gevonden'}`);
                const here = shipmentFactsHere();
                r.logs.push(`voor dit formulier: ${here ? (here.how + ' — zending ' + (here.shipmentNo || '-')) : 'niets'}`);
                r.tables.push({ title: 'bewaard per zending', rows: loadShipmentFacts().flatMap(e => (e.containers && e.containers.length ? e.containers : [{}]).map(c => ({
                    zending: e.shipmentNo || '-', booking: e.bookingId || '-', klant: e.client || '-', rederij: e.carrier || e.contractor || '-',
                    container: c.no || '-', type: c.type || '-', terminal: c.terminal || '-', checkpoint: c.checkpoint || '-',
                    losadres: c.unload || '-', nettoKg: c.nettKg || c.cargoNettKg || '-'
                }))) });
                r.value = here;
                return r;
            },

            timing: () => {
                const r = out();
                let last = null;
                try { last = JSON.parse(localStorage.getItem('fiton_last_run') || 'null'); } catch (e) {}
                if (!last || !last.lineTimes || !last.lineTimes.length) {
                    r.logs.push('Nog geen tijden gemeten. Draai eerst een boekrun met deze versie.');
                    return r;
                }
                const t = last.lineTimes;
                const sorted = [...t].sort((a, b) => a - b);
                r.tables.push({ title: 'seconden per regel', rows: t.map((ms, i) => ({ regel: i + 1, seconden: (ms / 1000).toFixed(1) })) });
                r.logs.push(`${t.length} regels · gemiddeld ${(last.avgMs / 1000).toFixed(1)}s · `
                          + `snelste ${(sorted[0] / 1000).toFixed(1)}s · traagste ${(sorted[sorted.length - 1] / 1000).toFixed(1)}s · `
                          + `samen ${(t.reduce((a, b) => a + b, 0) / 1000).toFixed(0)}s`);
                r.value = last;
                return r;
            },

            state: () => {
                const r = out();
                const queue = localStorage.getItem('fiton_automation_queue');
                const work = loadWorklist();
                r.logs.push('boekrun: ' + (queue ? `regel ${JSON.parse(queue).currentIndex + 1} van ${JSON.parse(queue).items.length}` : 'geen'));
                r.logs.push('werklijst: ' + (work ? `zending ${work.index + 1} van ${work.items.length} (factuur ${work.invoiceNo || '-'})` : 'geen'));
                if (work) r.tables.push({ rows: work.items.map(i => ({
                    zending: transportName(i), details: transportFacts(i).join(' · '), bedrag: i.total, status: i.status, reden: reasonIn(i, 'nl')
                })) });
                return r;
            }
        };

        // Available in the extension's own console context...
        try { Object.defineProperty(window, 'fiton', { value: handlers, configurable: true }); }
        catch (e) { window.fiton = handlers; }

        // ...and in the page context, through the injected bridge.
        window.addEventListener('fiton-debug-request', async event => {
            const { id, method, args } = event.detail || {};
            const reply = detail => window.dispatchEvent(new CustomEvent('fiton-debug-response', { detail }));
            try {
                const fn = handlers[method];
                if (!fn) return reply({ id, ok: false, error: `onbekend commando: ${method}` });
                const result = await fn.apply(null, args || []);
                reply({ id, ok: true, result: JSON.parse(JSON.stringify(result || {})) });
            } catch (e) {
                reply({ id, ok: false, error: e.message });
            }
        });

        try {
            const tag = document.createElement('script');
            tag.src = chrome.runtime.getURL('content/page-debug.js');
            tag.onload = () => tag.remove();
            (document.head || document.documentElement).appendChild(tag);
        } catch (e) {
            log('Page bridge could not be injected: ' + e.message);
        }
    }

    /* =========================================================================
       BOOT - the panel should be there the moment the revenue page is, not a
       second later. Three triggers: an immediate check on load, a fast poll,
       and a MutationObserver for APEX rendering the region asynchronously.
       ========================================================================= */

    let lastPageState = null;

    function tick() {
        if (onDocsPage()) { runDocUpload(); return; }
        try { worklistWatchdog(); } catch (e) { log('Worklist watchdog failed: ' + e.message); }
        const onRevenue = isEntryPage();
        const queueData = localStorage.getItem('fiton_automation_queue');
        try { captureShipmentCosts(); } catch (e) { log('Reading the Costs region failed: ' + e.message); }
        try { captureShipmentFacts(); } catch (e) { log('Reading the shipment failed: ' + e.message); }

        if (onRevenue) {
            createUI();
            // Only an entry form has fields to wait for. On Search or a shipment
            // the panel is immediately usable - the import does not need a form.
            markFormReady(pageKind() === 'entry' ? !!el('ledger') : true);
            if (queueData) {
                let state;
                try { state = JSON.parse(queueData); }
                catch (e) { localStorage.removeItem('fiton_automation_queue'); return; }
                if (state.running && !isProcessing) processQueue();
            } else if (loadWorklist()) {
                runWorklist();
            }
        } else {
            const ui = document.getElementById('fiton-invoice-helper');
            if (ui && !queueData) ui.remove();
        }
        lastPageState = onRevenue;
    }

    // Marks the panel as usable only once the form fields actually exist, so the
    // Start button can never be pressed against a half-rendered page.
    function markFormReady(ready) {
        const body = document.querySelector('#fiton-invoice-helper .fip-panel-body');
        if (!body) return;
        const skeleton = document.getElementById('fip-skeleton');
        if (ready) {
            body.classList.remove('fip-waiting');
            if (skeleton) skeleton.remove();
            if (!localStorage.getItem('fiton_automation_queue') && !loadWorklist()) {
                const txt = document.getElementById('fip-status-text');
                if (txt && txt.textContent === 'Pagina laden…') setStatus('Gereed', null, 0);
            }
        } else {
            body.classList.add('fip-waiting');
            setStatus('Pagina laden…', null, 0);
        }
    }

    let rafPending = false, lastTick = 0;
    function scheduleTick() {
        if (rafPending) return;
        const wait = Math.max(0, 250 - (Date.now() - lastTick));   // throttle: our own
        rafPending = true;                                          // field writes also
        setTimeout(() => {                                          // fire mutations
            requestAnimationFrame(() => { rafPending = false; lastTick = Date.now(); tick(); });
        }, wait);
    }

    try { localStorage.removeItem('fiton_hide_automap'); } catch (e) {}   // no longer used
    log(`FitOn invoice automation v${VERSION} loading`);
    installDebugApi();
    watchGeminiSetting();

    // Settings live in chrome.storage.sync so they follow the user between
    // machines. Paint with the built-in defaults, then repaint once they arrive.
    tick();
    loadSettings().then(loadCreditors).then(loadCreditorMarks).then(loadFitonLedgers).then(loadCustomClients).then(loadRemoteRates).then(() => {
        log('Settings loaded', { cost: mapIsConfigured('cost') ? 'mapped' : 'not mapped yet' });
        const panel = document.getElementById('fiton-invoice-helper');
        if (panel) panel.remove();     // rebuild with the stored maps applied
        tick();
    });

    document.addEventListener('DOMContentLoaded', scheduleTick);
    window.addEventListener('load', scheduleTick);
    window.addEventListener('pageshow', scheduleTick);

    // APEX swaps regions in without a navigation, so watch the DOM as well.
    try {
        const observer = new MutationObserver(scheduleTick);
        observer.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { log('MutationObserver unavailable'); }

    // Fast poll for the first 30s after load (covers slow region rendering),
    // then settle into a cheap 1s heartbeat.
    const bootedAt = Date.now();
    let pollHandle = setInterval(() => {
        tick();
        if (Date.now() - bootedAt > 30000) {
            clearInterval(pollHandle);
            pollHandle = setInterval(tick, 1000);
        }
    }, 200);

})();
