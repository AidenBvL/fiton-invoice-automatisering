/* Settings > Gemini: switch it on, the key, the model. Per person, in
   chrome.storage.local; the service worker reads it when a document comes in. */

(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const G = FitonGemini;
  let current = { enabled: false, apiKey: '', model: G.DEFAULT_MODEL, fallbackModel: '' };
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
    $('gemSearchModel').innerHTML = `<option value="">Automatisch (${G.SEARCH_DEFAULT})</option>`
      + searchList.map(m => `<option value="${m.name}">${optionLabel(m)}</option>`).join('');
    $('gemSearchModel').value = search;
  }

  const form = () => ({
    enabled: $('gemEnabled').checked,
    apiKey: $('gemKey').value.trim(),
    model: $('gemModel').value || G.DEFAULT_MODEL,
    fallbackModel: $('gemFallback').value || '',
    searchModel: $('gemSearchModel').value || ''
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
      current.model = $('gemModel').value || current.model;
      current.fallbackModel = $('gemFallback').value || current.fallbackModel;
      current.searchModel = $('gemSearchModel').value || current.searchModel;
      fillModels(list);
      say(`${list.length} modellen beschikbaar voor deze sleutel. Kies er een en klik Opslaan.`, 'ok');
    } catch (e) {
      say(e.message, 'err');
    }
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
      const r = await G.readDocument(s, { text });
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
      const r = await G.lookupVessel(s, { vessel: 'EVER GIVEN', carrier: 'Evergreen', today: new Date().toISOString().slice(0, 10) });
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
    fillModels([]);
    paintState();
  });
  $('gem-save').addEventListener('click', save);
  $('gem-models').addEventListener('click', models);
  $('gem-test').addEventListener('click', test);
  $('gem-test-search').addEventListener('click', testSearch);
})();
