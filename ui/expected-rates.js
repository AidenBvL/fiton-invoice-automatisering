/* Expected-cost rates: what a supplier charges us, per container, per
   shipment or per tonne, and on which shipments. Kept per person in
   chrome.storage.sync, so it follows you between your own machines, and
   exported to a file to hand to a colleague.

   Shared by the settings page (where the table is edited) and the content
   script (where the expected costs are booked).

   A rule:
     { id, creditorSeq, creditorName, ledgerId, desc, price,
       per: 'container' | 'shipment' | 'ton',
       min, max,            // only for 'ton': the amount is clamped
       diesel: true,        // a ride: add a 0,01 diesel line to adjust later
       when: { terminal, checkpoint, unload, carrier, containerType, client } }
   An empty condition matches anything; a filled one must appear in what the
   shipment says (case and spacing ignored): checkpoint "LINEAGE" matches
   "LINEAGE  MAASVLAKTE". Alternatives are separated by a comma: terminal
   "ECT DELTA, EUROMAX" matches either. *Losadres* is the unload code or city. */

(function (root) {
  'use strict';

  const KEY = 'expectedRates';
  /* chrome.storage.sync takes at most 8 KB per item, and a table of a few
     dozen rules is more than that. So it is stored in pieces. */
  const CHUNK = 7000;
  const MAX_CHUNKS = 40;

  const CONDITIONS = [
    { key: 'terminal',      label: 'Terminal',      hint: 'RWG, ECT DELTA…' },
    { key: 'checkpoint',    label: 'Checkpoint',    hint: 'LINEAGE, AMERICOLD…' },
    { key: 'unload',        label: 'Losadres',      hint: 'WIJLEV…' },
    { key: 'carrier',       label: 'Rederij',       hint: 'YANGROT…' },
    { key: 'containerType', label: 'Containertype', hint: '40HC RF…' },
    { key: 'client',        label: 'Klant',         hint: 'EUROBRE…' }
  ];

  const PER = [
    { key: 'container', label: 'per container' },
    { key: 'shipment',  label: 'per zending' },
    { key: 'ton',       label: 'per ton netto' }
  ];

  /* The ledgers an expected cost is likely to go on. The content script
     knows them all; this list is for picking one in the settings. */
  const LEDGERS = [
    ['4930', 'Trucking Costs (Common)'],
    ['4932', 'Fuel Surcharge (Common)'],
    ['4959', 'Terminal Handling Charges (Common)'],
    ['4949', 'ISPS (Common)'],
    ['4952', 'Peak Season Surcharge (Common)'],
    ['4961', 'GGB Entry (Common)'],
    ['4962', 'VET Check (Common)'],
    ['4963', 'NVWA Charges (Common)'],
    ['5101', 'Gas Measurement (Common)'],
    ['5110', 'Extra Stop  (Common)'],
    ['4960', 'Waiting Hours (Common)'],
    ['5116', 'Container Handling  (Common)'],
    ['4955', 'Special Equipment Surcharge (Common)'],
    ['4933', 'Storage Charges (Common)'],
    ['4934', 'Demurrage (Common)'],
    ['4935', 'Detention (Common)'],
    ['4939', 'Congestion Surcharge (Common)'],
    ['4967', 'Import Terminal & Transfer Fee (Common)'],
    ['4981', 'Container inspection fees and survey fees (Common)'],
    ['4982', 'Container Protect Essential (Common)'],
    ['4983', 'Admin Fee Destination (Common)'],
    ['4984', 'Equipment Mainenance Fee (Common)'],
    ['4985', 'Terminal Security Destination (Common)'],
    ['5543', 'Terminal Climate Fee (Common)'],
    ['5569', 'Emergency Fuel Surcharge (Common)'],
    ['4945', 'Documentation Fee (Common)'],
    ['4947', 'Handling Fee (Common)'],
    ['4942', 'Import Document (Common)'],
    ['4943', 'Transit Document (Common)'],
    ['5105', 'Customs Inspection (X-ray and/or Physical) (Common)'],
    ['5113', 'Toll/Maut Surcharge (Common)'],
    ['5794', 'Extra Costs (Common)'],
    ['5106', 'Miscellaneous (Common)']
  ];

  /* A start, from Americold's own specification (26731403324): the
     inspection point's fee per container and the rijkskeurloon per tonne,
     with the NVWA minimum and maximum. Only used while nothing is stored. */
  const SEED = {
    version: 1,
    rules: [
      { id: 'seed-americold-ggb', creditorSeq: '69737', creditorName: 'Americold Maasvlakte B.V.',
        ledgerId: '4962', desc: 'GGB behandeling keuren', price: 105.00, per: 'container',
        when: { checkpoint: 'AMERICOLD' } },
      { id: 'seed-americold-keurloon', creditorSeq: '69737', creditorName: 'Americold Maasvlakte B.V.',
        ledgerId: '4963', desc: 'Rijkskeurloon', price: 13.77, per: 'ton', min: 82.62, max: 633.42,
        when: { checkpoint: 'AMERICOLD' } },
      /* Van de Breevaart (BREEDOR) for Tony's Delight: Rotterdam - Tholen - Rotterdam,
         excl. terminal surcharges. Diesel is weekly: 30% of 390 = 117,00, booked
         as a fictive amount like the other truckers.
         shortcut: Gen-Set (130,-) and waiting hours (62,50 per hour after 1 hr
         terminal / 2 hrs unloading) are not seeded, they depend on the ride. */
      { id: 'seed-breevaart-tholen', creditorSeq: '70514', creditorName: 'VAN DE BREEVAART LOGISTICS',
        ledgerId: '4930', desc: 'ROTTERDAM -> THOLEN -> ROTTERDAM (BASISPRIJS)', price: 390.00, per: 'container',
        when: { client: 'TONY' } },
      { id: 'seed-breevaart-tholen-diesel', creditorSeq: '70514', creditorName: 'VAN DE BREEVAART LOGISTICS',
        ledgerId: '4932', desc: 'ROTTERDAM -> THOLEN -> ROTTERDAM DIESELTOESLAG (30% FICTIEF)', price: 117.00, per: 'container',
        when: { client: 'TONY' } },
      { id: 'seed-breevaart-tholen-tol', creditorSeq: '70514', creditorName: 'VAN DE BREEVAART LOGISTICS',
        ledgerId: '4930', desc: 'ROTTERDAM -> THOLEN -> ROTTERDAM (TOL)', price: 32.09, per: 'container',
        when: { client: 'TONY' } }
    ]
  };

  /* ---- carriers ----------------------------------------------------------
     The shipping lines, the container types and the charges an arrival
     invoice is made of. One list for the content script (the carrier
     template, expected costs) and for the settings (Rederijtarieven). */
  const CARRIERS = [
    { key: 'hapag', creditorSeq: '66205', account: '54443735', name: 'Hapag-Lloyd', creditorHints: ['HAPAG', 'HLCU', 'HLBU'],
      tariff: 'https://www.hapag-lloyd.com/en/online-business/quotation/tariffs/local-charges-service-fees.html' },
    { key: 'msc', creditorSeq: '66208', account: '1001467713', name: 'MSC', creditorHints: ['MEDIROT', 'MSC', 'MEDU'],
      tariff: 'https://www.msc.com/en/local-information/europe/netherlands' },
    { key: 'maersk', creditorSeq: '66204', account: '20289178', name: 'Maersk', creditorHints: ['MAERSK', 'MAEU'],
      tariff: 'https://www.maersk.com/local-information/europe/netherlands/import' },
    { key: 'cmacgm', creditorSeq: '66203', account: '0007337250/001', name: 'CMA CGM', creditorHints: ['CMA CGM', 'CMDU'],
      tariff: 'https://www.cma-cgm.com/local/netherlands/tariffs-local-charges' },
    { key: 'oocl', creditorSeq: '71415', account: '8137444000', name: 'OOCL', creditorHints: ['OOCL', 'OOLU'],
      tariff: 'https://www.oocl.com/netherlands/eng/localinformation/localsurcharges/Pages/Local%20Port%20Charges%20Netherlands.aspx' },
    { key: 'yangming', creditorSeq: '66548', account: 'CORYBROTHENLRHO', name: 'Yang Ming', creditorHints: ['YANG MING', 'YMLU'], tariff: '' },
    { key: 'evergreen', creditorSeq: '66547', name: 'Evergreen', creditorHints: ['EVERGREEN', 'EGLV'], tariff: '' },
    { key: 'one', creditorSeq: '66378', account: 'NL506502', name: 'ONE', creditorHints: ['OCEAN NETWORK', 'ONEY'], tariff: '' },
    { key: 'cosco', creditorSeq: '66210', name: 'COSCO', creditorHints: ['COSCO', 'COSU'], tariff: '' },
    { key: 'hmm', creditorSeq: '68454', account: 'NL4BTG00', name: 'HMM', creditorHints: ['HMM', 'HMMU', 'HDMU'], tariff: '' },
    { key: 'hamburgsud', name: 'Hamburg Süd', creditorHints: ['HAMBURG SUD', 'SUDU'], tariff: '' }
  ];

  const CONTAINER_TYPES = [
    { key: '40RF', label: "40' HC reefer" },
    { key: '20RF', label: "20' reefer" },
    { key: '40DV', label: "40' dry" },
    { key: '40HC', label: "40' HC dry" },
    { key: '20DV', label: "20' dry" }
  ];

  // Every line below appears on at least one of the arrival invoices.
  const CARRIER_CHARGES = [
    { key: 'thc',        ledgerId: '4959', desc: 'THC destination' },
    { key: 'docfee',     ledgerId: '4945', desc: 'Documentation fee destination' },
    { key: 'admin',      ledgerId: '4983', desc: 'Admin fee destination' },
    { key: 'importfee',  ledgerId: '4947', desc: 'Import handling / service fee' },
    { key: 'security',   ledgerId: '4985', desc: 'Terminal / port security charge' },
    { key: 'equipment',  ledgerId: '4984', desc: 'Equipment maintenance / management fee' },
    { key: 'inspection', ledgerId: '4981', desc: 'Container inspection / survey fee' },
    { key: 'protect',    ledgerId: '4982', desc: 'Container Protect Essential' },
    { key: 'pluginfee',  ledgerId: '4955', desc: 'Initial plug-in fee' },
    { key: 'isps',       ledgerId: '4949', desc: 'ISPS' },
    { key: 'congestion', ledgerId: '4939', desc: 'Congestion surcharge' },
    { key: 'climate',    ledgerId: '5543', desc: 'Terminal climate fee' },
    { key: 'fuel',       ledgerId: '5569', desc: 'Emergency fuel surcharge' },
    { key: 'transfer',   ledgerId: '4967', desc: 'Import terminal & transfer fee' },
    { key: 'demurrage',  ledgerId: '4934', desc: 'Demurrage' },
    { key: 'detention',  ledgerId: '4935', desc: 'Detention' },
    { key: 'storage',    ledgerId: '4933', desc: 'Storage charges' }
  ];

  // carrierRates[carrier][containerType][chargeKey] = amount
  // Taken from seven real arrival invoices into Rotterdam, all 40' reefer,
  // August-September 2026. EUR, excl. VAT (all were 0% VAT).
  const CARRIER_SEED = {
    hapag:    { '40RF': { thc: 370.00, admin: 65.00, security: 30.00, equipment: 30.00 } },           // 2512134858 - 495,00
    msc:      { '40RF': { thc: 335.00, importfee: 58.00, security: 25.00, inspection: 23.00 } },      // NL260903808I - 441,00
    yangming: { '40RF': { thc: 325.00, importfee: 75.00, isps: 17.00, pluginfee: 60.00, inspection: 30.00 } }, // 1416801 - 507,00
    oocl:     { '40RF': { thc: 355.00, docfee: 50.00 } },                                             // 513 26688DH - 405,00
    cmacgm:   { '40RF': { thc: 350.00, docfee: 50.00, equipment: 40.00, inspection: 45.00 } },        // NLIC0125218 - 485,00
    maersk:   { '40RF': { thc: 385.00, docfee: 50.00, protect: 28.00 } },                             // 7556325038 - 463,00
    one:      { '40RF': { thc: 370.00, docfee: 56.00, security: 20.00, equipment: 27.00 } }           // 310020202520 - 473,00
  };

  const num = v => {
    const n = parseFloat(String(v === undefined || v === null ? '' : v).replace(',', '.'));
    return isFinite(n) ? n : null;
  };
  const text = v => String(v === undefined || v === null ? '' : v).trim();
  const newId = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* Whatever comes in - a file from a colleague, a hand-edited export - goes
     out as rules this code can trust. Anything without a price or a ledger is
     dropped, not guessed at. */
  function clean(doc) {
    const list = Array.isArray(doc) ? doc : (doc && Array.isArray(doc.rules) ? doc.rules : []);
    const rules = [];
    list.forEach(r => {
      if (!r || typeof r !== 'object') return;
      const price = num(r.price);
      const ledgerId = text(r.ledgerId).replace(/\D/g, '');
      if (price === null || !ledgerId) return;
      const per = PER.some(p => p.key === r.per) ? r.per : 'container';
      const when = {};
      CONDITIONS.forEach(c => { const v = text(r.when && r.when[c.key]); if (v) when[c.key] = v; });
      const rule = {
        id: text(r.id) || newId(),
        creditorSeq: text(r.creditorSeq).replace(/\D/g, ''),
        creditorName: text(r.creditorName),
        ledgerId, desc: text(r.desc), price, per, when,
        diesel: !!r.diesel
      };
      if (per === 'ton') {
        const min = num(r.min), max = num(r.max);
        if (min !== null && min > 0) rule.min = min;
        if (max !== null && max > 0) rule.max = max;
      }
      rules.push(rule);
    });
    return { version: 1, rules };
  }

  /* A JSON value kept in pieces under key_0, key_1, ... and key_n. */
  const hasSync = () => typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync;
  function readPieces(key) {
    return new Promise(resolve => {
      if (!hasSync()) return resolve(undefined);
      chrome.storage.sync.get(null, all => {
        const n = all && all[key + '_n'];
        if (!n) return resolve({ all: all || {} });
        let raw = '';
        for (let i = 0; i < n; i++) raw += (all[`${key}_${i}`] || '');
        try { resolve({ value: JSON.parse(raw), all }); } catch (e) { resolve({ all }); }
      });
    });
  }
  function writePieces(key, value, what) {
    const raw = JSON.stringify(value);
    const pieces = [];
    for (let i = 0; i < raw.length; i += CHUNK) pieces.push(raw.slice(i, i + CHUNK));
    if (pieces.length > MAX_CHUNKS) return Promise.reject(new Error(`De ${what} is te groot om in Chrome te bewaren.`));
    const set = { [key + '_n']: pieces.length };
    pieces.forEach((p, i) => { set[`${key}_${i}`] = p; });
    return new Promise((resolve, reject) => {
      chrome.storage.sync.set(set, () => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        // pieces left over from a longer table
        const stale = [];
        for (let i = pieces.length; i < MAX_CHUNKS; i++) stale.push(`${key}_${i}`);
        chrome.storage.sync.remove(stale, () => resolve(value));
      });
    });
  }

  function load() {
    return readPieces(KEY).then(got => (got && got.value ? clean(got.value) : clean(SEED)));
  }

  function save(doc) {
    return writePieces(KEY, clean(doc), 'tarieventabel');
  }

  /* ---- carrier rates storage ------------------------------------------------
     What is stored is your own amounts; the built-in ones fill the rest. A 0
     stands for a built-in charge you took off. Before 9.34 the whole table sat
     in one key, carrierRates, which holds at most 8 KB; that is still read. */
  const CARRIER_KEY = 'carrierRatesV2';

  function cleanCarrierRates(doc) {
    const out = {};
    Object.entries(doc && typeof doc === 'object' ? doc : {}).forEach(([carrier, types]) => {
      if (!types || typeof types !== 'object' || !/^[a-z0-9]+$/i.test(carrier)) return;
      Object.entries(types).forEach(([type, charges]) => {
        if (!charges || typeof charges !== 'object' || !/^[0-9A-Z]{3,6}$/.test(type)) return;
        Object.entries(charges).forEach(([charge, v]) => {
          const n = num(v);
          if (n === null || n < 0 || !CARRIER_CHARGES.some(c => c.key === charge)) return;
          ((out[carrier] = out[carrier] || {})[type] = out[carrier][type] || {})[charge] = Math.round(n * 100) / 100;
        });
      });
    });
    return out;
  }

  // built-in amounts with your own on top, charge by charge
  function mergeCarrierRates(own) {
    const merged = JSON.parse(JSON.stringify(CARRIER_SEED));
    Object.entries(cleanCarrierRates(own)).forEach(([carrier, types]) => {
      merged[carrier] = merged[carrier] || {};
      Object.entries(types).forEach(([type, charges]) => {
        merged[carrier][type] = Object.assign({}, merged[carrier][type], charges);
      });
    });
    return merged;
  }

  /* An amount equal to the built-in one is not your own. The old single key
     held the whole table, built-in amounts included. */
  function withoutSeed(own) {
    Object.entries(own).forEach(([carrier, types]) => {
      Object.entries(types).forEach(([type, charges]) => {
        Object.keys(charges).forEach(k => {
          const seed = ((CARRIER_SEED[carrier] || {})[type] || {})[k];
          if (seed !== undefined && Math.abs(seed - charges[k]) < 0.005) delete charges[k];
        });
        if (!Object.keys(charges).length) delete types[type];
      });
      if (!Object.keys(types).length) delete own[carrier];
    });
    return own;
  }

  function loadCarrierRates() {
    return readPieces(CARRIER_KEY).then(got => {
      // the single carrierRates key from before 9.34, until something is saved
      const own = withoutSeed(cleanCarrierRates(got && got.value ? got.value : ((got && got.all && got.all.carrierRates) || {})));
      return { own, merged: mergeCarrierRates(own) };
    });
  }

  function saveCarrierRates(own) {
    return writePieces(CARRIER_KEY, cleanCarrierRates(own), 'rederijtabel');
  }

  /* The file a colleague imports: the rules, your carrier amounts, and when
     they were exported. */
  function exportText(doc, carrierRates) {
    const out = Object.assign({ exportedAt: new Date().toISOString() }, clean(doc));
    if (carrierRates) out.carrierRates = cleanCarrierRates(carrierRates);
    return JSON.stringify(out, null, 2);
  }

  root.FitonExpectedRates = {
    KEY, CONDITIONS, PER, LEDGERS, SEED, clean, load, save, exportText, newId,
    CARRIERS, CONTAINER_TYPES, CARRIER_CHARGES, CARRIER_SEED,
    cleanCarrierRates, mergeCarrierRates, loadCarrierRates, saveCarrierRates
  };
})(typeof self !== 'undefined' ? self : this);
