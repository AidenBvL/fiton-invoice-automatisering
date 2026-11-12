/* Settings: the expected-cost rates and the carrier rates (see
   expected-rates.js). Edited here, kept per person in chrome.storage.sync,
   and passed on to a colleague as one file. */

(function () {
  'use strict';

  const R = window.FitonExpectedRates;
  const $ = id => document.getElementById(id);
  const esc = s => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = n => '€ ' + Number(n || 0).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const ledgerName = id => { const l = R.LEDGERS.find(x => x[0] === String(id)); return l ? l[1].replace(/\s*\(common\)\s*$/i, '').trim() : String(id || ''); };

  function say(id, text, cls) {
    const el = $(id);
    el.textContent = text;
    el.className = 'status ' + (cls || '');
    if (cls === 'ok') setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, 3500);
  }

  /* =======================================================================
     EXPECTED-COST RULES
     ======================================================================= */
  let rules = [];
  const open = new Set();     // rule ids shown with their form
  let dirty = false;

  function markDirty(on) {
    dirty = on;
    if (on) say('exp-status', 'Niet opgeslagen wijzigingen', 'err');
  }
  window.addEventListener('beforeunload', e => { if (dirty || carDirty) { e.preventDefault(); e.returnValue = ''; } });

  function paintExpState() {
    $('exp-state').textContent = rules.length ? String(rules.length) : 'leeg';
    $('exp-state').className = 'badge' + (rules.length ? '' : ' warn');
  }

  /* Creditors as FitOn has them, when "Crediteuren verversen" has run; a
     number can always be typed by hand. */
  function paintCreditorList() {
    chrome.storage.local.get(['creditors'], d => {
      const list = (d && Array.isArray(d.creditors)) ? d.creditors : [];
      $('exp-creditors').innerHTML = list
        .filter(c => c && c.seq && c.name)
        .map(c => `<option value="${esc(c.seq)} · ${esc(c.name)}"></option>`).join('');
    });
  }

  const perLabel = key => (R.PER.find(p => p.key === key) || R.PER[0]).label;

  function summaryHtml(r) {
    const when = r.when || {};
    const chips = R.CONDITIONS.filter(c => when[c.key])
      .map(c => `<span class="chip"><b>${esc(c.label)}</b> ${esc(when[c.key])}</span>`).join('');
    const who = r.creditorName || (r.creditorSeq ? 'crediteur ' + r.creditorSeq : '<span class="dirty">geen crediteur</span>');
    const range = r.per === 'ton' && (r.min || r.max)
      ? ` · min ${r.min ? euro(r.min) : '–'}, max ${r.max ? euro(r.max) : '–'}` : '';
    return `
      <div style="min-width:0;">
        <div class="title">${esc(r.desc || ledgerName(r.ledgerId) || 'Nieuw tarief')}</div>
        <div class="meta">${r.creditorName || r.creditorSeq ? esc(who) : who} · ${esc(r.ledgerId)} ${esc(ledgerName(r.ledgerId))}
          ${chips || '<span class="chip">altijd</span>'}${r.diesel ? '<span class="chip diesel">rit + diesel</span>' : ''}</div>
      </div>
      <div class="price">${r.price === undefined || r.price === '' || r.price === null ? '<span class="dirty">geen prijs</span>' : euro(r.price)}
        <small>${esc(perLabel(r.per))}${esc(range)}</small></div>
      <div class="acts">
        <button class="ghost sm" type="button" data-toggle>${open.has(r.id) ? 'Sluiten' : 'Bewerken'}</button>
        <button class="danger sm" type="button" data-del title="Verwijderen">✕</button>
      </div>`;
  }

  function formHtml(r) {
    const when = r.when || {};
    const creditor = r.creditorSeq ? `${r.creditorSeq}${r.creditorName ? ' · ' + r.creditorName : ''}` : (r.creditorName || '');
    return `
      <div class="grid4">
        <div class="wide"><label>Crediteur</label>
          <input type="text" data-f="creditor" list="exp-creditors" value="${esc(creditor)}" placeholder="nummer · naam, bijv. 69737 · Americold Maasvlakte B.V."></div>
        <div class="wide"><label>Omschrijving</label>
          <input type="text" data-f="desc" value="${esc(r.desc)}" placeholder="bijv. Transport RWG – Lineage – WIJLEV"></div>
        <div class="wide"><label>Grootboek</label>
          <select data-f="ledgerId">${R.LEDGERS.map(([id, name]) =>
            `<option value="${id}" ${String(r.ledgerId) === id ? 'selected' : ''}>${id} ${esc(name)}</option>`).join('')}
            ${r.ledgerId && !R.LEDGERS.some(l => l[0] === String(r.ledgerId)) ? `<option value="${esc(r.ledgerId)}" selected>${esc(r.ledgerId)}</option>` : ''}
          </select></div>
        <div><label>Prijs (€)</label>
          <input type="number" data-f="price" step="0.01" value="${r.price === undefined || r.price === null ? '' : esc(r.price)}"></div>
        <div><label>Per</label>
          <select data-f="per">${R.PER.map(p => `<option value="${p.key}" ${r.per === p.key ? 'selected' : ''}>${p.label}</option>`).join('')}</select></div>
        <div data-ton><label>Minimum (€)</label>
          <input type="number" data-f="min" step="0.01" value="${r.min === undefined ? '' : esc(r.min)}"></div>
        <div data-ton><label>Maximum (€)</label>
          <input type="number" data-f="max" step="0.01" value="${r.max === undefined ? '' : esc(r.max)}"></div>
      </div>
      <div class="when">Geldt als de zending dit zegt · leeg = altijd · meerdere waarden met een komma: één ervan is genoeg</div>
      <div class="grid4">
        ${R.CONDITIONS.map(c => `<div><label>${esc(c.label)}</label>
          <input type="text" data-w="${c.key}" value="${esc(when[c.key] || '')}" placeholder="${esc(c.hint)}"></div>`).join('')}
      </div>
      <div class="foot">
        <label class="check"><input type="checkbox" data-f="diesel" ${r.diesel ? 'checked' : ''}> Rit — dieselregel van € 0,01 met "NOG AANPASSEN" erbij</label>
      </div>`;
  }

  function ruleBox(r) {
    const box = document.createElement('div');
    box.className = 'rule' + (open.has(r.id) ? ' is-open' : '');
    box.dataset.id = r.id;
    box.innerHTML = `<div class="sum">${summaryHtml(r)}</div><div class="body">${formHtml(r)}</div>`;
    paintTonFields(box);
    return box;
  }

  function paintTonFields(box) {
    const ton = box.querySelector('[data-f="per"]').value === 'ton';
    box.querySelectorAll('[data-ton]').forEach(el => { el.style.display = ton ? '' : 'none'; });
  }

  function matchesFilter(r) {
    const q = ($('exp-filter').value || '').trim().toLowerCase();
    if (!q) return true;
    const hay = [r.desc, r.creditorName, r.creditorSeq, r.ledgerId, ledgerName(r.ledgerId), ...Object.values(r.when || {})].join(' ').toLowerCase();
    return q.split(/\s+/).every(w => hay.includes(w));
  }

  function paintRules() {
    const list = $('exp-rules');
    list.innerHTML = '';
    const shown = rules.filter(matchesFilter);
    if (!rules.length) {
      list.innerHTML = '<div class="empty">Nog geen tarieven. Klik op <b>+ Tarief</b>, of importeer het bestand van een collega.</div>';
    } else if (!shown.length) {
      list.innerHTML = '<div class="empty">Geen tarief past op deze zoekopdracht.</div>';
    } else {
      shown.forEach(r => list.appendChild(ruleBox(r)));
    }
    paintExpState();
  }

  /* One rule as its form says it is now. */
  function readBox(box, base) {
    const f = k => (box.querySelector(`[data-f="${k}"]`) || {});
    const credit = (f('creditor').value || '').trim();
    const m = /^(\d{3,})\s*(?:[·\-|:]\s*)?(.*)$/.exec(credit);
    const when = {};
    box.querySelectorAll('[data-w]').forEach(inp => { if (inp.value.trim()) when[inp.getAttribute('data-w')] = inp.value.trim(); });
    const n = v => (v === '' || v === undefined ? undefined : parseFloat(v));
    return Object.assign({}, base, {
      creditorSeq: m ? m[1] : '',
      creditorName: m ? m[2].trim() : credit,
      desc: f('desc').value || '', ledgerId: f('ledgerId').value,
      price: n(f('price').value), per: f('per').value, min: n(f('min').value), max: n(f('max').value),
      diesel: !!f('diesel').checked, when
    });
  }
  const ruleOf = box => rules.find(r => r.id === box.dataset.id);

  // Typing, picking a ledger or ticking "Rit": the summary line follows along.
  function onEdit(e) {
    const box = e.target.closest('.rule');
    if (!box || !e.target.closest('.body')) return;
    const i = rules.findIndex(r => r.id === box.dataset.id);
    if (i < 0) return;
    rules[i] = readBox(box, rules[i]);
    box.querySelector('.sum').innerHTML = summaryHtml(rules[i]);
    paintTonFields(box);
    markDirty(true);
  }
  $('exp-rules').addEventListener('input', onEdit);
  $('exp-rules').addEventListener('change', onEdit);
  $('exp-rules').addEventListener('click', e => {
    const box = e.target.closest('.rule');
    if (!box) return;
    const r = ruleOf(box);
    if (e.target.closest('[data-del]')) {
      if (!confirm(`Tarief "${r.desc || ledgerName(r.ledgerId)}" verwijderen?`)) return;
      rules = rules.filter(x => x.id !== r.id);
      open.delete(r.id);
      paintRules();
      markDirty(true);
      return;
    }
    if (e.target.closest('[data-toggle]') || (e.target.closest('.sum') && !e.target.closest('button'))) {
      if (open.has(r.id)) open.delete(r.id); else open.add(r.id);
      box.classList.toggle('is-open', open.has(r.id));
      box.querySelector('[data-toggle]').textContent = open.has(r.id) ? 'Sluiten' : 'Bewerken';
      if (open.has(r.id)) { const c = box.querySelector('[data-f="creditor"]'); if (c) c.focus(); }
    }
  });
  $('exp-filter').addEventListener('input', paintRules);

  function addRules(fresh) {
    rules = rules.concat(fresh);
    fresh.forEach(r => open.add(r.id));
    $('exp-filter').value = '';
    paintRules();
    const first = $('exp-rules').querySelector(`.rule[data-id="${fresh[0].id}"]`);
    if (first) { first.scrollIntoView({ block: 'center' }); const c = first.querySelector('[data-f="creditor"]'); if (c) c.focus(); }
    markDirty(true);
  }

  $('exp-add').addEventListener('click', () =>
    addRules([{ id: R.newId(), ledgerId: '4930', per: 'container', diesel: true, when: {} }]));

  $('exp-save').addEventListener('click', async () => {
    const cleaned = R.clean({ rules });
    const dropped = rules.length - cleaned.rules.length;
    try {
      const saved = await R.save(cleaned);
      rules = saved.rules;
      open.clear();
      paintRules();
      dirty = false;
      say('exp-status', dropped ? `Opgeslagen; ${plural(dropped, 'tarief', 'tarieven')} zonder prijs of grootboek weggelaten.` : 'Tarieven opgeslagen ✓', dropped ? 'err' : 'ok');
    } catch (e) {
      say('exp-status', e.message, 'err');
    }
  });

  /* =======================================================================
     CARRIER RATES - one carrier at a time, charges down, container types across
     ======================================================================= */
  let carOwn = {};          // what you typed; 0 = a built-in charge taken off
  let carrierKey = R.CARRIERS[0].key;
  let carDirty = false;
  const seedOf = (c, t, k) => (((R.CARRIER_SEED[c] || {})[t] || {})[k]);
  const ownOf = (c, t, k) => (((carOwn[c] || {})[t] || {})[k]);
  const valueOf = (c, t, k) => { const o = ownOf(c, t, k); return o !== undefined ? o : seedOf(c, t, k); };

  function carMarkDirty(on) {
    carDirty = on;
    if (on) say('car-status', 'Niet opgeslagen wijzigingen', 'err');
  }

  function filledTypes(c) {
    return R.CONTAINER_TYPES.filter(t => R.CARRIER_CHARGES.some(ch => (valueOf(c, t.key, ch.key) || 0) > 0)).length;
  }
  function ownCount() {
    let n = 0;
    Object.values(carOwn).forEach(types => Object.values(types).forEach(ch => { n += Object.keys(ch).length; }));
    return n;
  }
  function paintCarState() {
    const n = ownCount();
    $('car-state').textContent = n ? `${n} eigen` : 'ingebouwd';
  }

  function paintCarrierList() {
    $('car-list').innerHTML = R.CARRIERS.map(c => {
      const n = filledTypes(c.key);
      return `<button type="button" data-car="${c.key}" class="${c.key === carrierKey ? 'is-active' : ''}">
        <span>${esc(c.name)}</span><span class="n">${n ? plural(n, 'type', 'types') : '—'}</span></button>`;
    }).join('');
  }

  function paintMatrix() {
    const c = R.CARRIERS.find(x => x.key === carrierKey);
    $('car-head').innerHTML = `<h4>${esc(c.name)}</h4>
      <span class="muted">${c.creditorSeq ? 'crediteur ' + esc(c.creditorSeq) : 'geen crediteurnummer bekend'}</span>
      ${c.tariff ? `<a class="muted" href="${esc(c.tariff)}" target="_blank" rel="noreferrer">tarievenpagina ↗</a>` : ''}`;
    const all = $('car-all').checked;
    const used = ch => R.CONTAINER_TYPES.some(t => valueOf(carrierKey, t.key, ch.key) !== undefined);
    const charges = R.CARRIER_CHARGES.filter(ch => all || used(ch));
    const head = `<thead><tr><th>Kostensoort</th>${R.CONTAINER_TYPES.map(t => `<th title="${esc(t.label)}">${esc(t.label)}</th>`).join('')}</tr></thead>`;
    const body = charges.length ? charges.map(ch => `<tr>
        <td>${esc(ch.desc)}<span class="led">${esc(ch.ledgerId)} ${esc(ledgerName(ch.ledgerId))}</span></td>
        ${R.CONTAINER_TYPES.map(t => {
          const own = ownOf(carrierKey, t.key, ch.key), seed = seedOf(carrierKey, t.key, ch.key);
          const v = own !== undefined ? own : seed;
          return `<td><input type="number" step="0.01" min="0" data-t="${t.key}" data-k="${ch.key}"
            value="${v === undefined || v === 0 ? '' : v}" placeholder="${seed ? seed.toFixed(2) : '–'}"
            class="${own !== undefined ? 'is-own' : ''}" title="${seed !== undefined ? 'ingebouwd: ' + euro(seed) : 'geen ingebouwd bedrag'}"></td>`;
        }).join('')}
      </tr>`).join('')
      : `<tr><td colspan="${R.CONTAINER_TYPES.length + 1}"><div class="empty">Nog geen bedragen voor ${esc(c.name)}. Vink <b>Alle kostensoorten tonen</b> aan en vul ze in.</div></td></tr>`;
    const foot = `<tfoot><tr><td>Totaal per container</td>${R.CONTAINER_TYPES.map(t =>
      `<td data-total="${t.key}">${euro(R.CARRIER_CHARGES.reduce((s, ch) => s + (valueOf(carrierKey, t.key, ch.key) || 0), 0))}</td>`).join('')}</tr></tfoot>`;
    $('car-matrix').innerHTML = head + '<tbody>' + body + '</tbody>' + foot;
    paintCarrierList();
    paintCarState();
  }

  $('car-list').addEventListener('click', e => {
    const b = e.target.closest('[data-car]');
    if (!b) return;
    carrierKey = b.dataset.car;
    paintMatrix();
  });
  $('car-all').addEventListener('change', paintMatrix);

  $('car-matrix').addEventListener('input', e => {
    const inp = e.target.closest('input[data-k]');
    if (!inp) return;
    const t = inp.dataset.t, k = inp.dataset.k;
    const raw = inp.value.trim();
    const seed = seedOf(carrierKey, t, k);
    carOwn[carrierKey] = carOwn[carrierKey] || {};
    carOwn[carrierKey][t] = carOwn[carrierKey][t] || {};
    if (raw === '') {
      // emptied: a built-in charge is taken off with a 0, anything else is just gone
      if (seed) carOwn[carrierKey][t][k] = 0; else delete carOwn[carrierKey][t][k];
    } else {
      const n = parseFloat(raw);
      if (isNaN(n) || n < 0) return;
      if (seed !== undefined && Math.abs(n - seed) < 0.005) delete carOwn[carrierKey][t][k];
      else carOwn[carrierKey][t][k] = n;
    }
    inp.classList.toggle('is-own', ownOf(carrierKey, t, k) !== undefined);
    const cell = $('car-matrix').querySelector(`[data-total="${t}"]`);
    if (cell) cell.textContent = euro(R.CARRIER_CHARGES.reduce((s, ch) => s + (valueOf(carrierKey, t, ch.key) || 0), 0));
    paintCarrierList();
    paintCarState();
    carMarkDirty(true);
  });

  $('car-reset').addEventListener('click', () => {
    const c = R.CARRIERS.find(x => x.key === carrierKey);
    if (!carOwn[carrierKey] || !Object.keys(carOwn[carrierKey]).length) { say('car-status', `${c.name} staat al op de ingebouwde bedragen.`); return; }
    if (!confirm(`Je eigen bedragen voor ${c.name} wissen en de ingebouwde terugzetten?`)) return;
    delete carOwn[carrierKey];
    paintMatrix();
    carMarkDirty(true);
  });

  $('car-save').addEventListener('click', async () => {
    try {
      carOwn = await R.saveCarrierRates(carOwn);
      carDirty = false;
      paintMatrix();
      say('car-status', 'Rederijtarieven opgeslagen ✓', 'ok');
    } catch (e) {
      say('car-status', e.message, 'err');
    }
  });

  // Rates from a URL go before these; say so where they are edited.
  chrome.storage.sync.get(['ratesUrl'], d => {
    if (!d || !d.ratesUrl) return;
    const box = $('car-remote');
    box.style.display = 'block';
    box.innerHTML = `<b>Tarieven op afstand staan aan.</b> De rederijtarieven uit <code>${esc(d.ratesUrl)}</code> gaan voor wat
      hier staat. Zie <a href="#updates">Updates</a>.`;
  });

  /* =======================================================================
     EXPORT / IMPORT - both tables in one file
     ======================================================================= */
  const LEARNED_KEYS = ['learnedLedgers', 'layoutTemplates', 'creditorMarks', 'invoiceSpots'];
  const getLocal = keys => new Promise(res => chrome.storage.local.get(keys, d => res(d || {})));

  $('exp-export').addEventListener('click', async () => {
    // what was learned goes along, so a colleague does not have to teach it again
    const learned = await getLocal(LEARNED_KEYS);
    const doc = JSON.parse(R.exportText({ rules: R.clean({ rules }).rules }, carOwn));
    doc.learned = {};
    LEARNED_KEYS.forEach(k => { if (learned[k] && Object.keys(learned[k]).length) doc.learned[k] = learned[k]; });
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fiton-tarieven-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    say('exp-status', 'Geëxporteerd. Stuur het bestand naar je collega.', 'ok');
  });

  /* A colleague's file replaces the tables, after asking: two tables merged
     would carry every rate twice. */
  $('exp-import').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let doc;
    try { doc = JSON.parse(await file.text()); }
    catch (err) { say('exp-status', 'Dit bestand is geen tarieventabel (geen geldige JSON).', 'err'); return; }
    const incoming = R.clean(doc);
    const incomingCar = doc && doc.carrierRates ? R.cleanCarrierRates(doc.carrierRates) : null;
    const incomingLearned = doc && doc.learned && typeof doc.learned === 'object' ? doc.learned : null;
    const learnedCount = incomingLearned ? LEARNED_KEYS.reduce((n, k) => n + Object.keys(incomingLearned[k] || {}).length, 0) : 0;
    if (!incoming.rules.length && !incomingCar && !learnedCount) { say('exp-status', 'Geen bruikbare tarieven in dit bestand.', 'err'); return; }
    const parts = [];
    if (incoming.rules.length) parts.push(`${plural(incoming.rules.length, 'inkooptarief', 'inkooptarieven')} (vervangt je huidige ${rules.length})`);
    if (incomingCar) parts.push('de rederijtarieven (vervangt je eigen bedragen)');
    if (learnedCount) parts.push(`${plural(learnedCount, 'geleerd item', 'geleerde items')} (komt bij wat je zelf geleerd hebt)`);
    if (!confirm(`Importeren: ${parts.join(' en ')}?`)) return;
    try {
      if (incoming.rules.length) { rules = (await R.save(incoming)).rules; open.clear(); paintRules(); dirty = false; }
      if (incomingCar) { carOwn = await R.saveCarrierRates(incomingCar); carDirty = false; paintMatrix(); }
      if (learnedCount) {
        /* Added to, never replaced: what you learned yourself stays, and for
           the same creditor and description the colleague's version wins. */
        const mine = await getLocal(LEARNED_KEYS);
        const merged = {};
        LEARNED_KEYS.forEach(k => {
          const theirs = incomingLearned[k] && typeof incomingLearned[k] === 'object' ? incomingLearned[k] : {};
          if (k === 'learnedLedgers') {
            merged[k] = Object.assign({}, mine[k]);
            Object.entries(theirs).forEach(([seq, book]) => { merged[k][seq] = Object.assign({}, merged[k][seq], book); });
          } else merged[k] = Object.assign({}, mine[k], theirs);
        });
        await new Promise(res => chrome.storage.local.set(merged, res));
      }
      say('exp-status', 'Geïmporteerd en opgeslagen ✓', 'ok');
    } catch (err) {
      say('exp-status', err.message, 'err');
    }
  });

  /* Opened from the panel on a cost form ("Tarieven voor deze zending"):
     the shipment's terminal, checkpoint and unload address come along, and
     two empty rates for them are set out - the ride, and the checkpoint's
     inspection fee. Only creditor and price are left to fill in. Nothing is
     saved until "Opslaan". */
  function prefillFromLink() {
    const q = new URLSearchParams(location.search);
    const get = k => (q.get(k) || '').trim();
    const terminal = get('terminal'), checkpoint = get('checkpoint'), unload = get('unload');
    history.replaceState(null, '', location.pathname + '#expected');
    if (!terminal && !checkpoint && !unload) return;
    const short = v => v.split(/\s+/)[0];          // "LINEAGE  MAASVLAKTE" -> LINEAGE
    const ride = [terminal, checkpoint && short(checkpoint), unload].filter(Boolean).join(' - ');
    const fresh = [{ id: R.newId(), ledgerId: '4930', per: 'container', diesel: true,
                     desc: ride ? `Transport ${ride}` : 'Transport',
                     when: { terminal, checkpoint: checkpoint && short(checkpoint), unload } }];
    if (checkpoint) {
      fresh.push({ id: R.newId(), ledgerId: '4962', per: 'container',
                   desc: `Keurpunt ${short(checkpoint)}`, when: { checkpoint: short(checkpoint) } });
    }
    addRules(fresh);
    say('exp-status', `${plural(fresh.length, 'tarief', 'tarieven')} klaargezet${get('shipment') ? ' voor zending ' + get('shipment') : ''}: vul crediteur en prijs in en klik op Opslaan.`);
  }

  Promise.all([R.load(), R.loadCarrierRates()]).then(([doc, car]) => {
    rules = doc.rules;
    carOwn = car.own;
    paintRules();
    paintMatrix();
    if (location.search) prefillFromLink();
  });
  paintCreditorList();
})();
