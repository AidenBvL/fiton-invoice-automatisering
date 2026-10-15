/* Settings: what the extension learned from corrections - the ledgers per
   creditor and description, and the markers that recognise a sender. Both
   live in chrome.storage.local (per browser); here they can be read and
   forgotten. The content script picks changes up on the next page load. */

(function () {
  'use strict';

  const R = window.FitonExpectedRates;
  const $ = id => document.getElementById(id);
  const esc = s => String(s === undefined || s === null ? '' : s)
    .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = t => (t ? new Date(t).toLocaleDateString('nl-NL', { day: '2-digit', month: 'short', year: 'numeric' }) : '–');
  const ledgerName = id => { const l = (R.LEDGERS || []).find(x => x[0] === String(id)); return l ? l[1].replace(/\s*\(common\)\s*$/i, '') : ''; };
  const MARK_KIND = { img: 'logo', cust: 'klantnummer', inv: 'factuurnummering' };

  let ledgers = {}, marks = {}, layouts = {}, spots = {};

  function say(text, cls) {
    const el = $('learn-status');
    el.textContent = text;
    el.className = 'status ' + (cls || '');
    if (cls === 'ok') setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, 3000);
  }

  function paintBadge() {
    const n = Object.values(ledgers).reduce((s, b) => s + Object.keys(b).length, 0) + Object.keys(marks).length + Object.keys(layouts).length + Object.keys(spots).length;
    $('learn-state').textContent = n ? String(n) : 'niets';
    $('learn-state').className = 'badge' + (n ? '' : ' warn');
  }

  function paintLedgers() {
    const q = ($('learn-filter').value || '').trim().toLowerCase();
    const rows = [];
    Object.entries(ledgers).forEach(([seq, book]) => Object.entries(book).forEach(([key, v]) => {
      const hay = `${v.name} ${seq} ${v.desc} ${v.rename || ''} ${v.ledgerId || ''} ${ledgerName(v.ledgerId)}`.toLowerCase();
      if (!q || q.split(/\s+/).every(w => hay.includes(w))) rows.push({ seq, key, v });
    }));
    rows.sort((a, b) => (a.v.name || a.seq).localeCompare(b.v.name || b.seq, 'nl') || String(a.v.desc).localeCompare(String(b.v.desc), 'nl'));
    $('learn-ledgers').innerHTML = `<thead><tr><th>Crediteur</th><th style="text-align:left">Omschrijving op de factuur</th>
        <th style="text-align:left">Wordt</th><th style="text-align:left">Grootboek</th><th>Keer</th><th>Laatst</th><th></th></tr></thead><tbody>${
      rows.length ? rows.map(r => `<tr>
        <td>${esc(r.v.name || 'crediteur ' + r.seq)}<span class="led">${esc(r.seq)}</span></td>
        <td style="text-align:left">${esc(r.v.desc)}</td>
        <td style="text-align:left">${r.v.rename ? esc(r.v.rename) : '<span class="led">ongewijzigd</span>'}</td>
        <td style="text-align:left">${r.v.ledgerId ? `<b>${esc(r.v.ledgerId)}</b> ${esc(ledgerName(r.v.ledgerId))}` : '<span class="led">volgens de regels</span>'}</td>
        <td style="text-align:right">${esc(r.v.n || 1)}</td>
        <td style="text-align:right">${esc(when(r.v.at))}</td>
        <td style="text-align:right"><button class="danger sm" type="button" data-led="${esc(r.seq)}" data-key="${esc(r.key)}">Vergeten</button></td>
      </tr>`).join('')
      : `<tr><td colspan="7"><div class="empty">${q ? 'Niets gevonden.' : 'Nog niets geleerd. Pas bij het inlezen van een factuur een grootboek of omschrijving aan en boek hem: dan staat het hier.'}</div></td></tr>`
    }</tbody>`;
  }

  function paintMarks() {
    const rows = Object.entries(marks).sort((a, b) => String(a[1].name).localeCompare(String(b[1].name), 'nl'));
    $('learn-marks').innerHTML = `<thead><tr><th>Crediteur</th><th style="text-align:left">Kenmerk</th><th>Sinds</th><th></th></tr></thead><tbody>${
      rows.length ? rows.map(([mark, v]) => {
        const [kind, value] = [mark.split(':')[0], mark.slice(mark.indexOf(':') + 1)];
        return `<tr>
          <td>${esc(v.name || 'crediteur ' + v.seq)}<span class="led">${esc(v.seq)}</span></td>
          <td style="text-align:left">${esc(MARK_KIND[kind] || kind)}: <code>${esc(kind === 'img' ? value.slice(0, 12) + '…' : value)}</code>${v.conflicting ? ' <span class="badge warn">genegeerd: bij twee crediteuren</span>' : ''}</td>
          <td style="text-align:right">${esc(when(v.at))}</td>
          <td style="text-align:right"><button class="danger sm" type="button" data-mark="${esc(mark)}">Vergeten</button></td>
        </tr>`;
      }).join('')
      : '<tr><td colspan="4"><div class="empty">Nog geen kenmerken geleerd.</div></td></tr>'
    }</tbody>`;
  }

  function paintLayouts() {
    // a creditor with a taught layout, a learned invoice number spot, or both
    const seqs = [...new Set([...Object.keys(layouts), ...Object.keys(spots)])];
    const rows = seqs.map(seq => [seq, layouts[seq] || { name: (spots[seq] || {}).name, at: (spots[seq] || {}).at, onlySpot: true }])
      .sort((a, b) => String(a[1].name).localeCompare(String(b[1].name), 'nl'));
    const step = (label, value) => `<span class="chip"><b>${esc(label)}</b> ${value ? esc(value) : '—'}</span>`;
    const spotText = seq => { const sp = spots[seq]; return sp ? `${sp.dir === 'below' ? 'onder' : sp.dir === 'inside' ? 'achter' : 'naast'} "${sp.key}"` : ''; };
    $('learn-layouts').innerHTML = `<thead><tr><th>Crediteur</th><th style="text-align:left">Aangewezen</th><th>Sinds</th><th></th></tr></thead><tbody>${
      rows.length ? rows.map(([seq, t]) => `<tr>
        <td>${esc(t.name || 'crediteur ' + seq)}<span class="led">${esc(seq)}${t.sample ? ' · van ' + esc(t.sample) : ''}</span></td>
        <td style="text-align:left; white-space:normal;">${t.onlySpot ? '' : `${step('kopregel', t.startKey || 'geen')} ${step('na de kosten', t.endKey || 'eerste regel zonder bedrag')} ${step('totaal', t.totalKey)} `}${spots[seq] ? step('factuurnummer', spotText(seq)) : ''}</td>
        <td style="text-align:right">${esc(when(t.at))}</td>
        <td style="text-align:right"><button class="danger sm" type="button" data-layout="${esc(seq)}">Vergeten</button></td>
      </tr>`).join('')
      : '<tr><td colspan="4"><div class="empty">Nog geen opmaak aangeleerd. Leest een factuur verkeerd of niet, klik dan in het inleesvenster op <b>Opmaak aanwijzen</b>.</div></td></tr>'
    }</tbody>`;
  }

  function paint() { paintLedgers(); paintLayouts(); paintMarks(); paintBadge(); }

  const store = obj => new Promise(res => chrome.storage.local.set(obj, res));

  $('learn-ledgers').addEventListener('click', async e => {
    const b = e.target.closest('[data-led]');
    if (!b) return;
    const seq = b.dataset.led, key = b.dataset.key;
    if (ledgers[seq]) { delete ledgers[seq][key]; if (!Object.keys(ledgers[seq]).length) delete ledgers[seq]; }
    await store({ learnedLedgers: ledgers });
    paint();
    say('Vergeten ✓', 'ok');
  });
  $('learn-layouts').addEventListener('click', async e => {
    const b = e.target.closest('[data-layout]');
    if (!b) return;
    const seq = b.dataset.layout;
    const name = (layouts[seq] || spots[seq] || {}).name || 'deze crediteur';
    if (!confirm(`Wat geleerd is over de opmaak van ${name} vergeten? Diens facturen worden dan weer op de gewone manier gelezen.`)) return;
    delete layouts[seq];
    delete spots[seq];
    await store({ layoutTemplates: layouts, invoiceSpots: spots });
    paint();
  });
  $('learn-marks').addEventListener('click', async e => {
    const b = e.target.closest('[data-mark]');
    if (!b) return;
    delete marks[b.dataset.mark];
    await store({ creditorMarks: marks });
    paint();
  });
  $('learn-ledgers-clear').addEventListener('click', async () => {
    if (!confirm('Alle geleerde grootboeken wissen?')) return;
    ledgers = {};
    await store({ learnedLedgers: ledgers });
    paint();
    say('Alles gewist.', 'ok');
  });
  $('learn-marks-clear').addEventListener('click', async () => {
    if (!confirm('Alle geleerde kenmerken van afzenders wissen? Ingebouwde (zoals Americold) blijven werken.')) return;
    marks = {};
    await store({ creditorMarks: marks });
    paint();
  });
  $('learn-filter').addEventListener('input', paintLedgers);

  chrome.storage.local.get(['learnedLedgers', 'creditorMarks', 'layoutTemplates', 'invoiceSpots'], d => {
    spots = (d && d.invoiceSpots) || {};
    ledgers = (d && d.learnedLedgers) || {};
    marks = (d && d.creditorMarks) || {};
    layouts = (d && d.layoutTemplates) || {};
    paint();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.learnedLedgers) ledgers = changes.learnedLedgers.newValue || {};
    if (changes.creditorMarks) marks = changes.creditorMarks.newValue || {};
    if (changes.layoutTemplates) layouts = changes.layoutTemplates.newValue || {};
    if (changes.invoiceSpots) spots = changes.invoiceSpots.newValue || {};
    if (changes.learnedLedgers || changes.creditorMarks || changes.layoutTemplates || changes.invoiceSpots) paint();
  });
})();
