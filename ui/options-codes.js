/* Settings: the FitOn codes Shipment inlezen learned - which relation,
   terminal or unloading address in FitOn belongs to a name on a booking
   confirmation or B/L. They live in chrome.storage.local 'shipmentLearned'
   as { relation: { NAME: code }, terminal: {…}, unload: {…} }, keyed by the
   name normalised the same way content/shipment.js does it. Here they can be
   read, changed, added by hand, removed, exported and imported. The content
   script reads them fresh each time, so a change counts at once. */

(function () {
  'use strict';

  const KEY = 'shipmentLearned';
  const FORMAT = 'fiton-learned-codes';
  const KINDS = { relation: 'Relatie', terminal: 'Terminal', unload: 'Los-adres' };
  const $ = id => document.getElementById(id);
  const esc = s => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // must stay equal to norm() in content/shipment.js: that is the lookup key
  const norm = s => String(s == null ? '' : s).toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Z0-9]+/g, ' ').trim();
  const clean = s => String(s == null ? '' : s).trim();

  let codes = { relation: {}, terminal: {}, unload: {} };

  const shape = v => {
    const out = { relation: {}, terminal: {}, unload: {} };
    if (!v || typeof v !== 'object') return out;
    Object.keys(KINDS).forEach(k => Object.entries(v[k] || {}).forEach(([name, code]) => {
      const n = norm(name), c = clean(code);
      if (n && c && c !== '-') out[k][n] = c;
    }));
    return out;
  };
  const count = () => Object.keys(KINDS).reduce((s, k) => s + Object.keys(codes[k]).length, 0);
  const save = () => new Promise(res => chrome.storage.local.set({ [KEY]: codes }, res));

  function say(text, cls) {
    const el = $('codes-status');
    el.textContent = text;
    el.className = 'status ' + (cls || '');
    if (cls === 'ok') setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, 3000);
  }

  function paintBadge() {
    const n = count();
    $('codes-state').textContent = n ? String(n) : 'niets';
    $('codes-state').className = 'badge' + (n ? '' : ' warn');
  }

  function paintTable() {
    const q = norm($('codes-filter').value);
    const only = $('codes-show').value;
    const rows = [];
    Object.keys(KINDS).forEach(k => {
      if (only && only !== k) return;
      Object.entries(codes[k]).forEach(([name, code]) => {
        const hay = ' ' + norm(name + ' ' + code + ' ' + KINDS[k]) + ' ';
        if (!q || q.split(' ').every(w => hay.includes(w))) rows.push({ k, name, code });
      });
    });
    rows.sort((a, b) => a.name.localeCompare(b.name, 'nl') || a.k.localeCompare(b.k));
    const empty = count()
      ? 'Niets gevonden.'
      : 'Nog niets geleerd. Corrigeer bij <b>Shipment inlezen</b> een rederij, klant, terminal of los-adres en sla de shipment op, of zet er hierboven zelf een bij.';
    $('codes-table').innerHTML = `<thead><tr><th style="text-align:left">Soort</th><th style="text-align:left">Naam op het document</th>
        <th style="text-align:left">FitOn-code</th><th></th></tr></thead><tbody>${
      rows.length ? rows.map(r => `<tr data-kind="${esc(r.k)}" data-name="${esc(r.name)}">
        <td class="kind">${esc(KINDS[r.k])}</td>
        <td><input type="text" data-edit="name" value="${esc(r.name)}" aria-label="Naam op het document"></td>
        <td><input type="text" data-edit="code" value="${esc(r.code)}" aria-label="FitOn-code"></td>
        <td style="text-align:right"><button class="danger sm" type="button" data-del>Verwijderen</button></td>
      </tr>`).join('')
      : `<tr><td colspan="4"><div class="empty">${empty}</div></td></tr>`
    }</tbody>`;
  }

  function paint() { paintTable(); paintBadge(); }

  // put name -> code under kind; asks before replacing a different code
  async function put(kind, name, code, from) {
    const n = norm(name), c = clean(code);
    if (!n) { say('Vul de naam op het document in.', 'err'); return false; }
    if (!c || c === '-') { say('Vul de FitOn-code in.', 'err'); return false; }
    const had = codes[kind][n];
    if (had && had !== c && n !== from
        && !confirm(`${KINDS[kind]} "${n}" staat al op ${had}. Vervangen door ${c}?`)) return false;
    if (from && from !== n) delete codes[kind][from];
    codes[kind][n] = c;
    await save();
    return true;
  }

  $('codes-add').addEventListener('submit', async e => {
    e.preventDefault();
    const kind = $('codes-kind').value;
    if (!(await put(kind, $('codes-name').value, $('codes-code').value))) return;
    say(`${KINDS[kind]} ${norm($('codes-name').value)} → ${clean($('codes-code').value)} toegevoegd ✓`, 'ok');
    $('codes-name').value = '';
    $('codes-code').value = '';
    $('codes-filter').value = '';
    paint();
    $('codes-name').focus();
  });

  const table = $('codes-table');
  table.addEventListener('click', async e => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    const tr = b.closest('tr');
    delete codes[tr.dataset.kind][tr.dataset.name];
    await save();
    paint();
    say('Verwijderd ✓', 'ok');
  });
  table.addEventListener('keydown', e => {
    if (!e.target.matches('input[data-edit]')) return;
    if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    if (e.key === 'Escape') { e.target.value = e.target.defaultValue; e.target.blur(); }
  });
  table.addEventListener('change', async e => {
    const inp = e.target.closest('input[data-edit]');
    if (!inp) return;
    const tr = inp.closest('tr');
    const kind = tr.dataset.kind, from = tr.dataset.name;
    const name = tr.querySelector('[data-edit="name"]').value;
    const code = tr.querySelector('[data-edit="code"]').value;
    if (!(await put(kind, name, code, from))) { inp.value = inp.defaultValue; return; }
    const n = norm(name);
    tr.dataset.name = n;
    tr.querySelector('[data-edit="name"]').value = tr.querySelector('[data-edit="name"]').defaultValue = n;
    tr.querySelector('[data-edit="code"]').value = tr.querySelector('[data-edit="code"]').defaultValue = clean(code);
    inp.classList.add('is-saved');
    setTimeout(() => inp.classList.remove('is-saved'), 900);
    paintBadge();
    say('Opgeslagen ✓', 'ok');
  });

  $('codes-filter').addEventListener('input', paintTable);
  $('codes-show').addEventListener('change', paintTable);

  $('codes-clear').addEventListener('click', async () => {
    if (!count() || !confirm(`Alle ${count()} FitOn-codes wissen? Shipment inlezen moet ze dan opnieuw leren.`)) return;
    codes = shape(null);
    await save();
    paint();
    say('Alles gewist.', 'ok');
  });

  $('codes-export').addEventListener('click', () => {
    const body = JSON.stringify({ format: FORMAT, version: 1, exported: new Date().toISOString(), codes }, null, 2);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
    a.download = `fiton-codes-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    say(`${count()} codes geëxporteerd ✓`, 'ok');
  });

  $('codes-import').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch (_) { say('Dit is geen JSON-bestand.', 'err'); return; }
    // our own export, or a bare { relation, terminal, unload } copied from storage
    const got = shape(data && data.codes ? data.codes : data);
    let added = 0, changed = 0;
    Object.keys(KINDS).forEach(k => Object.entries(got[k]).forEach(([n, c]) => {
      if (!(n in codes[k])) added++;
      else if (codes[k][n] !== c) changed++;
      codes[k][n] = c;
    }));
    if (!added && !changed) {
      say(Object.keys(KINDS).some(k => Object.keys(got[k]).length) ? 'Niets nieuws in dit bestand.' : 'Geen FitOn-codes in dit bestand.', 'err');
      return;
    }
    await save();
    paint();
    say(`Geïmporteerd: ${added} nieuw, ${changed} aangepast ✓`, 'ok');
  });

  chrome.storage.local.get(KEY, d => { codes = shape(d && d[KEY]); paint(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[KEY]) return;
    codes = shape(changes[KEY].newValue);
    // don't repaint under someone who is typing in the table
    if (table.contains(document.activeElement)) paintBadge(); else paint();
  });
})();
