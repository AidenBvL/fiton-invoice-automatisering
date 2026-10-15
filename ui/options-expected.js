/* Settings: the expected-cost rates table (see expected-rates.js).
   Edited here, kept per person in chrome.storage.sync, and passed on to a
   colleague as a file. */

(function () {
  'use strict';

  const R = window.FitonExpectedRates;
  const $ = id => document.getElementById(id);
  const esc = s => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let rules = [];

  function say(text, cls) {
    const el = $('exp-status');
    el.textContent = text;
    el.className = 'status ' + (cls || '');
    if (cls === 'ok') setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, 3000);
  }

  function paintState() {
    $('exp-state').textContent = rules.length ? `${rules.length} tarie${rules.length === 1 ? 'f' : 'ven'}` : 'leeg';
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

  function ruleHtml(r, i) {
    const when = r.when || {};
    const creditor = r.creditorSeq ? `${r.creditorSeq}${r.creditorName ? ' · ' + r.creditorName : ''}` : (r.creditorName || '');
    return `
    <div class="rule" data-i="${i}">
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
          <input type="number" data-f="price" step="0.01" value="${r.price === undefined ? '' : esc(r.price)}"></div>
        <div><label>Per</label>
          <select data-f="per">${R.PER.map(p => `<option value="${p.key}" ${r.per === p.key ? 'selected' : ''}>${p.label}</option>`).join('')}</select></div>
        <div data-ton><label>Minimum (€)</label>
          <input type="number" data-f="min" step="0.01" value="${r.min === undefined ? '' : esc(r.min)}"></div>
        <div data-ton><label>Maximum (€)</label>
          <input type="number" data-f="max" step="0.01" value="${r.max === undefined ? '' : esc(r.max)}"></div>
      </div>
      <div class="when">Geldt als de zending dit zegt (leeg = altijd)</div>
      <div class="grid4">
        ${R.CONDITIONS.map(c => `<div><label>${esc(c.label)}</label>
          <input type="text" data-w="${c.key}" value="${esc(when[c.key] || '')}" placeholder="${esc(c.hint)}"></div>`).join('')}
      </div>
      <div class="foot">
        <label><input type="checkbox" data-f="diesel" ${r.diesel ? 'checked' : ''}> Rit (dieselregel € 0,01 erbij)</label>
        <button class="danger del" type="button" data-del="${i}">Verwijderen</button>
      </div>
    </div>`;
  }

  function paintTonFields() {
    document.querySelectorAll('#exp-rules .rule').forEach(box => {
      const ton = box.querySelector('[data-f="per"]').value === 'ton';
      box.querySelectorAll('[data-ton]').forEach(el => { el.style.display = ton ? '' : 'none'; });
    });
  }

  function paint() {
    $('exp-rules').innerHTML = rules.length
      ? rules.map(ruleHtml).join('')
      : '<div class="empty">Nog geen tarieven. Voeg er een toe, of importeer het bestand van een collega.</div>';
    paintTonFields();
    paintState();
  }

  /* The table as it stands in the form. */
  function readForm() {
    return [...document.querySelectorAll('#exp-rules .rule')].map(box => {
      const i = +box.getAttribute('data-i');
      const f = k => (box.querySelector(`[data-f="${k}"]`) || {});
      const credit = (f('creditor').value || '').trim();
      const m = /^(\d{3,})\s*(?:[·\-|:]\s*)?(.*)$/.exec(credit);
      const when = {};
      box.querySelectorAll('[data-w]').forEach(inp => { if (inp.value.trim()) when[inp.getAttribute('data-w')] = inp.value.trim(); });
      return {
        id: (rules[i] && rules[i].id) || R.newId(),
        creditorSeq: m ? m[1] : '',
        creditorName: m ? m[2].trim() : credit,
        desc: f('desc').value, ledgerId: f('ledgerId').value,
        price: f('price').value, per: f('per').value, min: f('min').value, max: f('max').value,
        diesel: !!f('diesel').checked, when
      };
    });
  }

  $('exp-rules').addEventListener('change', e => { if (e.target.getAttribute('data-f') === 'per') paintTonFields(); });
  $('exp-rules').addEventListener('click', e => {
    const del = e.target.getAttribute('data-del');
    if (del === null) return;
    rules = readForm();
    rules.splice(+del, 1);
    paint();
    say('Verwijderd — vergeet niet op te slaan.');
  });

  $('exp-add').addEventListener('click', () => {
    rules = readForm();
    rules.push({ id: R.newId(), ledgerId: '4930', per: 'container', diesel: true, when: {} });
    paint();
    const last = document.querySelector('#exp-rules .rule:last-child [data-f="creditor"]');
    if (last) last.focus();
  });

  $('exp-save').addEventListener('click', async () => {
    const form = readForm();
    const cleaned = R.clean({ rules: form });
    const dropped = form.length - cleaned.rules.length;
    try {
      const saved = await R.save(cleaned);
      rules = saved.rules;
      paint();
      say(dropped ? `Opgeslagen; ${dropped} tarief/tarieven zonder prijs of grootboek weggelaten.` : 'Tarieven opgeslagen.', dropped ? 'err' : 'ok');
    } catch (e) {
      say(e.message, 'err');
    }
  });

  $('exp-export').addEventListener('click', () => {
    const blob = new Blob([R.exportText({ rules: R.clean({ rules: readForm() }).rules })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fiton-verwachte-kosten-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    say('Geëxporteerd. Stuur het bestand naar je collega.', 'ok');
  });

  /* A colleague's file replaces the table, after asking: two tables merged
     would carry every rate twice. */
  $('exp-import').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let doc;
    try { doc = JSON.parse(await file.text()); }
    catch (err) { say('Dit bestand is geen tarieventabel (geen geldige JSON).', 'err'); return; }
    const incoming = R.clean(doc);
    if (!incoming.rules.length) { say('Geen bruikbare tarieven in dit bestand.', 'err'); return; }
    if (!confirm(`${incoming.rules.length} tarie${incoming.rules.length === 1 ? 'f' : 'ven'} importeren?\n\nDit vervangt je huidige ${rules.length} tarie${rules.length === 1 ? 'f' : 'ven'}.`)) return;
    try {
      const saved = await R.save(incoming);
      rules = saved.rules;
      paint();
      say(`${rules.length} tarie${rules.length === 1 ? 'f' : 'ven'} geïmporteerd en opgeslagen.`, 'ok');
    } catch (err) {
      say(err.message, 'err');
    }
  });

  /* Opened from the panel on a cost form ("Tarieven voor deze zending"):
     the shipment's terminal, checkpoint and unload address come along, and
     two empty rates for them are set out - the ride, and the checkpoint's
     inspection fee. Only creditor and price are left to fill in. Nothing is
     saved until "Tarieven opslaan". */
  function prefillFromLink() {
    const q = new URLSearchParams(location.search);
    const get = k => (q.get(k) || '').trim();
    const terminal = get('terminal'), checkpoint = get('checkpoint'), unload = get('unload');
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
    rules = rules.concat(fresh);
    paint();
    const firstNew = document.querySelectorAll('#exp-rules .rule')[rules.length - fresh.length];
    if (firstNew) {
      firstNew.scrollIntoView({ block: 'center' });
      const c = firstNew.querySelector('[data-f="creditor"]');
      if (c) c.focus();
    }
    say(`${fresh.length} tarieven klaargezet${get('shipment') ? ' voor zending ' + get('shipment') : ''}: vul crediteur en prijs in en klik op Tarieven opslaan.`);
    history.replaceState(null, '', location.pathname + '#expected');
  }

  R.load().then(doc => {
    rules = doc.rules;
    paint();
    if (location.search) prefillFromLink();
    else if (location.hash === '#expected') $('expected-card').scrollIntoView();
  });
  paintCreditorList();
})();
