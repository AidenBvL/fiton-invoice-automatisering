/* Settings > Gemini: switch it on, the key, the model. Per person, in
   chrome.storage.local; the service worker reads it when a document comes in. */

(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const G = FitonGemini;
  let current = { enabled: false, apiKey: '', model: G.DEFAULT_MODEL, fallbackModel: '', alongside: 'doubt', modelMode: 'auto', billing: false };
  const B = FitonBudget;
  let known = [];

  function say(text, tone) {
    const el = $('gem-result');
    el.textContent = text || '';
    el.className = 'status' + (tone ? ' ' + tone : '');
  }

  function paintState() {
    const badge = $('gem-state');
    if (!badge) return;
    const on = current.enabled && current.apiKey;
    badge.textContent = on ? 'aan' : 'uit';
    badge.classList.toggle('warn', !!current.enabled && !current.apiKey);
  }

  // Preview and experimental models are the first to be "experiencing high demand".
  const isPreview = name => /preview|exp/i.test(name);
  const optionLabel = m => (m.label && m.label !== m.name ? `${m.label} (${m.name})` : m.name)
    + (isPreview(m.name) ? ' · preview' : /latest/i.test(m.name) ? ' · gaat mee naar het nieuwste' : '');
  function fillModels(models) {
    if (models && models.length) known = models.slice();
    const list = known.slice();
    const want = current.model || G.DEFAULT_MODEL;
    const reserve = current.fallbackModel || '';
    [want, reserve].filter(Boolean).forEach(n => { if (!list.some(m => m.name === n)) list.unshift({ name: n, label: n }); });
    const options = list.map(m => `<option value="${m.name}">${optionLabel(m)}</option>`).join('');
    $('gemModel').innerHTML = options;
    $('gemModel').value = want;
    $('gemFallback').innerHTML = '<option value="">— geen —</option>' + options;
    $('gemFallback').value = reserve;
    const search = current.searchModel || '';
    const searchList = search && !list.some(m => m.name === search) ? [{ name: search, label: search }].concat(list) : list;
    const paid = $('gemBilling') ? $('gemBilling').checked : !!current.billing;
    $('gemSearchModel').innerHTML = `<option value="">Automatisch (${paid ? 'nieuwste Flash-modellen' : 'zoeken kan niet zonder facturering'})</option>`
      + searchList.map(m => `<option value="${m.name}">${optionLabel(m)}</option>`).join('');
    $('gemSearchModel').value = search;
  }

  const form = () => ({
    enabled: $('gemEnabled').checked,
    apiKey: $('gemKey').value.trim(),
    model: $('gemModel').value || G.DEFAULT_MODEL,
    fallbackModel: $('gemFallback').value || '',
    searchModel: $('gemSearchModel').value || '',
    alongside: $('gemAlongside').value || 'doubt',
    modelMode: $('gemMode').value || 'auto',
    billing: $('gemBilling').checked
  });

  // Access to the Gemini address is asked for when it is first needed, not at install.
  const askAccess = () => new Promise(resolve =>
    chrome.permissions.request({ origins: [G.ORIGIN] }, granted => resolve(!!granted)));

  async function save() {
    const next = form();
    if (next.enabled && !next.apiKey) { say('Vul eerst een API-sleutel in.', 'err'); return; }
    if (next.enabled && !(await askAccess())) {
      say('Zonder toegang tot generativelanguage.googleapis.com kan Gemini niet meelezen. Niet opgeslagen.', 'err');
      return;
    }
    await chrome.storage.local.set({ [G.STORAGE_KEY]: next });
    current = next;
    paintState();
    say(next.enabled ? 'Opgeslagen. Gemini leest mee bij het volgende document dat je inleest.' : 'Opgeslagen. Gemini staat uit.', 'ok');
  }

  async function models() {
    const key = $('gemKey').value.trim();
    if (!key) { say('Vul eerst een API-sleutel in.', 'err'); return; }
    if (!(await askAccess())) { say('Geen toegang tot Gemini gekregen.', 'err'); return; }
    say('Modellen ophalen…');
    try {
      const list = await G.listModels(key);
      await chrome.storage.local.set({ [B.MODELS_KEY]: { at: Date.now(), tail: key.slice(-6), list: list.map(m => m.name) } });
      current.model = $('gemModel').value || current.model;
      current.fallbackModel = $('gemFallback').value || current.fallbackModel;
      current.searchModel = $('gemSearchModel').value || current.searchModel;
      fillModels(list);
      paintUsage();
      say(`${list.length} modellen beschikbaar voor deze sleutel. Kies er een en klik Opslaan.`, 'ok');
    } catch (e) {
      say(e.message, 'err');
    }
  }

  /* Tests go through the service worker, so they count in the same budget as
     everything else - and show which model the budget picked. */
  const viaWorker = payload => new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(Object.assign({ type: 'geminiTest' }, payload), res => {
      const err = chrome.runtime.lastError;
      if (err) return reject(new Error(err.message));
      if (!res || !res.ok) return reject(new Error((res && res.error) || 'geen antwoord'));
      resolve(res.data);
    });
  });

  /* What was sent today, per model, against its free allowance, and which
     task uses it in which order. */
  async function paintUsage() {
    const table = $('gem-usage');
    if (!table) return;
    const d = await chrome.storage.local.get([B.USAGE_KEY, B.MODELS_KEY]);
    const usage = d[B.USAGE_KEY] || { models: {} };
    const s = Object.assign({}, current, form());
    const available = (d[B.MODELS_KEY] && d[B.MODELS_KEY].list) || [];
    const today = B.ptDay(Date.now());
    const fresh = usage.day === today;
    const rows = {};
    const fixedRow = [s.model, s.fallbackModel].filter(Boolean);
    const tasks = [['document', 'shipment, offerte'], ['invoice', 'facturen'], ['search', 'schip zoeken']];
    tasks.forEach(([kind, label]) => {
      B.pool(s, { kind, search: kind === 'search' }, s.modelMode === 'fixed' ? [] : available,
             kind === 'search' ? (s.billing || s.searchModel ? [s.searchModel, ...fixedRow].filter(Boolean) : []) : fixedRow)
        .forEach((name, i) => { (rows[name] = rows[name] || []).push(`${label} ${i + 1}`); });
    });
    Object.keys(usage.models || {}).forEach(name => { rows[name] = rows[name] || []; });
    const now = Date.now();
    const lines = Object.keys(rows).sort().map(name => {
      const m = (usage.models || {})[name] || {};
      const lim = B.limits(name, s);
      const n = fresh ? (m.n || 0) : 0;
      const minute = (m.recent || []).filter(t => now - t < 62000).length;
      const cap = isFinite(lim.rpd) ? `${n} / ${lim.rpd}` : `${n}`;
      const till = m.until - now > 86400e3 ? new Date(m.until).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }) : B.clock(m.until);
      const held = m.until > now ? `${m.why || 'even niet'} tot ${till}` : (isFinite(lim.rpd) && n >= lim.rpd ? 'vol tot de reset' : '');
      return `<tr><td>${name}<span class="led">${rows[name].join(' · ') || 'niet in gebruik'}</span></td>
        <td>${cap}</td><td>${isFinite(lim.rpm) ? `${minute} / ${lim.rpm}` : minute}</td><td style="text-align:left">${held}</td></tr>`;
    });
    table.innerHTML = `<thead><tr><th>Model · rij per taak</th><th>Vandaag</th><th>Deze minuut</th><th style="text-align:left">Status</th></tr></thead>
      <tbody>${lines.join('') || '<tr><td colspan="4">Nog niets verstuurd.</td></tr>'}</tbody>`;
    const reset = B.nextReset(now);
    $('gem-usage-lead').textContent = `Wat deze browser vandaag naar Gemini heeft gestuurd, per model. Het tegoed begint opnieuw om ${B.clock(reset)} `
      + `(middernacht in Californië, zoals bij Google). Collega's met dezelfde sleutel tellen hier niet mee; wat Google weigert wel.`
      + (s.modelMode === 'fixed' ? ' Modelkeuze staat op Vast.' : available.length ? '' : ' Klik "Modellen ophalen" om de rijen per taak te zien.');
  }

  // A tiny made-up specification, so the test shows the whole round trip.
  async function test() {
    const s = form();
    if (!s.apiKey) { say('Vul eerst een API-sleutel in.', 'err'); return; }
    if (!(await askAccess())) { say('Geen toegang tot Gemini gekregen.', 'err'); return; }
    say('Gemini testen…');
    const text = [
      'TESTLEVERANCIER B.V.  Invoice No.: TEST-0001',
      'Container MSKU1234565  Ref.: 1002000001',
      'THC  1  370,00  370,00',
      'Documentation fee  1  45,00  45,00',
      'Total excl. VAT  415,00'
    ].join('\n');
    const t0 = Date.now();
    try {
      const r = await viaWorker({ what: 'invoice', settings: s, doc: { text } });
      const lines = (r.transports || []).reduce((n, t) => n + (t.lines || []).length, 0);
      const sum = (r.transports || []).reduce((a, t) => a + (t.lines || []).reduce((b, l) => b + (Number(l.amount) || 0), 0), 0);
      const ok = lines === 2 && Math.abs(sum - 415) < 0.01;
      say(`${ok ? 'Werkt' : 'Antwoord ontvangen, maar niet zoals verwacht'}: ${lines} regel(s), samen ${sum.toFixed(2).replace('.', ',')}, `
        + `factuur ${r.invoiceNumber || '?'} · ${r._model || s.model}${r._model && r._model !== s.model ? ' (reservemodel)' : ''} · ${((Date.now() - t0) / 1000).toFixed(1)} s`, ok ? 'ok' : 'err');
    } catch (e) {
      say(e.message, 'err');
    }
  }

  /* "Shipment inlezen" looks the vessel up with Google Search, which has a
     tegoed of its own: a key can read documents and still not be allowed to
     search. A well-known ship, so the answer can be checked. */
  async function testSearch() {
    const s = form();
    if (!s.apiKey) { say('Vul eerst een API-sleutel in.', 'err'); return; }
    if (!(await askAccess())) { say('Geen toegang tot Gemini gekregen.', 'err'); return; }
    say('Zoeken via Google testen (EVER GIVEN)…');
    const t0 = Date.now();
    try {
      const r = await viaWorker({ what: 'search', settings: s, query: { vessel: 'EVER GIVEN', carrier: 'Evergreen', today: new Date().toISOString().slice(0, 10) } });
      const imo = String(r.imo || '').replace(/\D/g, '');
      const ok = imo === '9811000';
      say(`${ok ? 'Werkt' : 'Antwoord ontvangen, maar niet zoals verwacht'}: IMO ${imo || '?'} (verwacht 9811000), callsign ${r.callSign || '?'}, `
        + `${(r._sources || []).length} bron(nen) · ${r._model || s.model}${r._model && r._model !== s.model ? ' (reservemodel)' : ''} · ${((Date.now() - t0) / 1000).toFixed(1)} s`, ok ? 'ok' : 'err');
    } catch (e) {
      say(e.message, 'err');
    }
  }

  chrome.storage.local.get(G.STORAGE_KEY, d => {
    current = Object.assign(current, d[G.STORAGE_KEY] || {});
    $('gemEnabled').checked = !!current.enabled;
    $('gemKey').value = current.apiKey || '';
    $('gemAlongside').value = current.alongside || 'doubt';
    $('gemMode').value = current.modelMode || 'auto';
    $('gemBilling').checked = !!current.billing;
    fillModels([]);
    paintState();
    paintUsage();
  });
  $('gem-save').addEventListener('click', save);
  $('gem-models').addEventListener('click', models);
  $('gem-test').addEventListener('click', test);
  $('gem-test-search').addEventListener('click', testSearch);
  ['gemMode', 'gemBilling', 'gemModel', 'gemFallback', 'gemSearchModel'].forEach(id => $(id).addEventListener('change', paintUsage));
  // The search model's "Automatisch" says what it does, which depends on billing.
  $('gemBilling').addEventListener('change', () => {
    current.model = $('gemModel').value || current.model;
    current.fallbackModel = $('gemFallback').value || current.fallbackModel;
    current.searchModel = $('gemSearchModel').value;
    fillModels([]);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes[B.USAGE_KEY] || changes[B.MODELS_KEY])) paintUsage();
  });
  setInterval(paintUsage, 15000);
})();
