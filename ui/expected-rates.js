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
   "LINEAGE  MAASVLAKTE". */

(function (root) {
  'use strict';

  const KEY = 'expectedRates';
  /* chrome.storage.sync takes at most 8 KB per item, and a table of a few
     dozen rules is more than that. So it is stored in pieces. */
  const CHUNK = 7000;
  const MAX_CHUNKS = 40;

  const CONDITIONS = [
    { key: 'terminal',      label: 'Terminal',      hint: 'RWG, ECT…' },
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
        when: { checkpoint: 'AMERICOLD' } }
    ]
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

  function load() {
    return new Promise(resolve => {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) return resolve(clean(SEED));
      chrome.storage.sync.get(null, all => {
        const n = all && all[KEY + '_n'];
        if (!n) return resolve(clean(SEED));
        let raw = '';
        for (let i = 0; i < n; i++) raw += (all[`${KEY}_${i}`] || '');
        try { resolve(clean(JSON.parse(raw))); }
        catch (e) { resolve(clean(SEED)); }
      });
    });
  }

  function save(doc) {
    const data = clean(doc);
    const raw = JSON.stringify(data);
    const pieces = [];
    for (let i = 0; i < raw.length; i += CHUNK) pieces.push(raw.slice(i, i + CHUNK));
    if (pieces.length > MAX_CHUNKS) return Promise.reject(new Error('De tarieventabel is te groot om in Chrome te bewaren.'));
    const set = { [KEY + '_n']: pieces.length };
    pieces.forEach((p, i) => { set[`${KEY}_${i}`] = p; });
    return new Promise((resolve, reject) => {
      chrome.storage.sync.set(set, () => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        // pieces left over from a longer table
        const stale = [];
        for (let i = pieces.length; i < MAX_CHUNKS; i++) stale.push(`${KEY}_${i}`);
        chrome.storage.sync.remove(stale, () => resolve(data));
      });
    });
  }

  /* The file a colleague imports: the rules and when they were exported. */
  function exportText(doc) {
    return JSON.stringify(Object.assign({ exportedAt: new Date().toISOString() }, clean(doc)), null, 2);
  }

  root.FitonExpectedRates = { KEY, CONDITIONS, PER, LEDGERS, SEED, clean, load, save, exportText, newId };
})(typeof self !== 'undefined' ? self : this);
