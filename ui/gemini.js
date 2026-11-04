/* Gemini as a second reader of supplier invoices.
   ---------------------------------------------------------------------------
   The extension reads every invoice with its own parser. With Gemini switched
   on (Instellingen > Gemini), the same PDF also goes to Gemini, which returns
   the cost lines in the fixed shape below. The content script then compares
   the two readings and decides which one is shown (see geminiCompare in
   content/invoice.js) - nothing Gemini says is booked without passing the
   same checks as our own reading, and the review screen as always.

   Used by the service worker (the call itself, with the key) and by the
   settings page (test, list of models). The content script never sees the
   key: it sends the document to the worker and gets the reading back.

   Settings live in chrome.storage.local under GEMINI_KEY, per person:
   { enabled, apiKey, model }. */

(function (root) {
  'use strict';

  const API = 'https://generativelanguage.googleapis.com/v1beta';
  const ORIGIN = 'https://generativelanguage.googleapis.com/*';
  const STORAGE_KEY = 'gemini';
  const DEFAULT_MODEL = 'gemini-flash-latest';
  const TIMEOUT_MS = 90000;
  /* A big scan takes Gemini longer: 19 pages of shipping documents (3.5 MB)
     easily over 90 seconds. 30 seconds more per MB, at most 4 minutes - under
     the 5 minutes Chrome gives one task in the service worker. */
  const timeoutFor = bytes => Math.min(240000, TIMEOUT_MS + Math.round(Math.max(0, bytes) / 1048576 * 30000));
  // Inline data goes in the request itself; Google takes up to 20 MB per request.
  const MAX_INLINE_BYTES = 14 * 1024 * 1024;

  const PROMPT = [
    'You read a supplier invoice, credit note or cost specification addressed to Cory Brothers B.V. (Rhoon, the',
    'Netherlands), a freight forwarder. Return the cost lines that Cory Brothers has to book, as JSON in the given schema.',
    '',
    'Rules:',
    '- One entry in "lines" per charge line exactly as printed. Never merge, split, share out or recalculate lines.',
    '- "amount" is the line amount excluding VAT, as printed. "quantity" and "unitPrice" only when printed for that line.',
    '- Leave out VAT/BTW lines, subtotals, totals, payment details and the VAT summary table.',
    '- "description" as printed, including dates, periods and week numbers that belong to the line. No container',
    '  number or invoice number in the description.',
    '- Group the lines per transport. A transport is identified by a container number (4 letters + 7 digits, written',
    '  without spaces or slashes, e.g. MSKU1234565), by a Cory Brothers shipment number (10 digits starting with 1002,',
    '  2002 or 3002) or by a bill of lading number. Fill in every identifier the document gives for that transport.',
    '  When the whole document concerns one transport, put all lines in one transport.',
    '- Lines that name no transport while the document names several: put them in a transport with empty identifiers.',
    '- "isCreditNote" is true for a credit note / creditnota / Gutschrift. Give amounts with the sign as printed.',
    '- "invoiceNumber" is the document\'s own number, not a reference, order or customer number.',
    '- "supplier" is the company that issued the document (not Cory Brothers).',
    '- "totalExclVat" is the total excluding VAT as printed; if only a total including VAT is printed, subtract the VAT.',
    '- Only report what is printed on the document. Use null for anything that is not there.'
  ].join('\n');

  const nullable = (type, extra) => Object.assign({ type, nullable: true }, extra || {});
  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      invoiceNumber: nullable('STRING'),
      invoiceDate: nullable('STRING'),
      isCreditNote: { type: 'BOOLEAN' },
      currency: nullable('STRING'),
      supplier: {
        type: 'OBJECT',
        properties: { name: nullable('STRING'), vatNumber: nullable('STRING'), iban: nullable('STRING') }
      },
      totalExclVat: nullable('NUMBER'),
      vatAmount: nullable('NUMBER'),
      totalInclVat: nullable('NUMBER'),
      transports: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            containerNumber: nullable('STRING'),
            shipmentNumber: nullable('STRING'),
            billOfLading: nullable('STRING'),
            lines: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  description: { type: 'STRING' },
                  quantity: nullable('NUMBER'),
                  unitPrice: nullable('NUMBER'),
                  amount: { type: 'NUMBER' }
                },
                required: ['description', 'amount']
              }
            }
          },
          required: ['lines']
        }
      }
    },
    required: ['isCreditNote', 'transports']
  };

  /* An offer (offerte, quotation) Cory Brothers made to a client: the rates a
     client template is made of. Same rules as for invoices - only what is
     printed - and the extension checks every price against the document's
     text before anything is saved. */
  const OFFER_PROMPT = [
    'You read an offer (quotation, offerte, Angebot) that Cory Brothers B.V. (Rhoon, the Netherlands), a freight',
    'forwarder, made to one of its clients for import clearance, inspection and container trucking. Return the rates',
    'as JSON in the given schema, so a billing template can be made from them.',
    '',
    'Rules:',
    '- "client*" is the company the offer is addressed to (not Cory Brothers). "language" is the offer\'s language.',
    '- "transport": one entry per destination or route with a trucking rate per container, "price" as printed.',
    '  "destination" is a short name for the route as printed (e.g. "Venlo", "Lokaal RTM afkoppelen All-in",',
    '  "Via keurpunt naar Matrans"). "toll"/"maut" only when the offer names a toll or Maut amount for that',
    '  destination ("maut" for a toll in Germany or another country, "toll" for a Dutch toll). "abroad" true for a',
    '  destination outside the Netherlands. "includesFuel" true only when the',
    '  offer says that rate includes the fuel surcharge.',
    '- "charges": every other rate that is billed per shipment, per document, per container or per occurrence.',
    '  "perContainer" true when the rate is per container. "always" true for charges billed on every shipment',
    '  (handling fee, import declaration, inspection appointment), false for charges that apply only if needed',
    '  (T1 document, couriers, no show, interventions, surcharges for certain terminals).',
    '- "perUnit": rates per pallet, per day, per week, per ton, per hour of a coldstore or terminal (storage, in/out,',
    '  plug-in per day, shunting). "group" is the coldstore or terminal the rate belongs to, when printed.',
    '- Put these in their own fields, not in "charges": GGB/CHED/CVED per certificate ("ched"), use of the',
    '  inspection point ("inspectionPoint"), copy of CHED ("copyChed"), inspection point surcharge after hours',
    '  ("afterHours"), waiting hours ("waitingHour"), gen-set ("genset"), chassis rent per day ("chassisDay"),',
    '  plug-in per day at the coldstore ("pluginDay").',
    '- Leave out rates that are "as per outlay" / "net net" / "nacalculatie" without an amount; list their names in',
    '  "netNetItems". Leave out NVWA per-kg rates, minimum and maximum fees.',
    '- "dieselPercent": the fuel surcharge percentage, as a number (20 for 20%), when printed.',
    '- "description" as printed, in the offer\'s language, without "EUR" and without the amount.',
    '- Only report what is printed on the document. Use null for anything that is not there. Never invent a rate.'
  ].join('\n');

  const priced = () => ({ type: 'OBJECT', nullable: true,
    properties: { description: { type: 'STRING' }, price: { type: 'NUMBER' } }, required: ['description', 'price'] });
  const OFFER_SCHEMA = {
    type: 'OBJECT',
    properties: {
      clientName: nullable('STRING'), clientCity: nullable('STRING'), clientCountry: nullable('STRING'),
      offerDate: nullable('STRING'), paymentDays: nullable('NUMBER'), language: nullable('STRING'),
      currency: nullable('STRING'), dieselPercent: nullable('NUMBER'),
      transport: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        destination: { type: 'STRING' }, price: { type: 'NUMBER' }, toll: nullable('NUMBER'), maut: nullable('NUMBER'),
        abroad: nullable('BOOLEAN'), includesFuel: nullable('BOOLEAN'), condition: nullable('STRING')
      }, required: ['destination', 'price'] } },
      charges: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        description: { type: 'STRING' }, price: { type: 'NUMBER' }, perContainer: nullable('BOOLEAN'), always: nullable('BOOLEAN')
      }, required: ['description', 'price'] } },
      perUnit: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        group: nullable('STRING'), description: { type: 'STRING' }, price: { type: 'NUMBER' }, unit: nullable('STRING')
      }, required: ['description', 'price'] } },
      ched: priced(), inspectionPoint: priced(), copyChed: priced(), afterHours: priced(), waitingHour: priced(),
      genset: priced(), chassisDay: priced(), pluginDay: priced(),
      netNetItems: { type: 'ARRAY', items: { type: 'STRING' } }
    },
    required: ['transport', 'charges']
  };

  async function request(url, init, timeoutMs) {
    const limit = timeoutMs || TIMEOUT_MS;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), limit);
    try {
      const res = await fetch(url, Object.assign({ signal: ctrl.signal }, init));
      const body = await res.text();
      let json = null;
      try { json = JSON.parse(body); } catch (e) { /* not JSON: said below */ }
      if (!res.ok) {
        const msg = (json && json.error && json.error.message) || body.slice(0, 200) || res.statusText;
        const err = new Error(`Gemini ${res.status}: ${msg}`);
        err.status = res.status;
        if (res.status === 429) err.quota = quotaInfo(json, msg);
        throw err;
      }
      return json;
    } catch (e) {
      if (e.name === 'AbortError') {
        const err = new Error(`Gemini gaf binnen ${Math.round(limit / 1000)} seconden geen antwoord`);
        err.status = 'timeout';
        throw err;
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /* A 429 says which limit was hit, in error.details: a QuotaFailure with the
     quota's id (…PerMinute…, …PerDay…, …FreeTier) and its value, and a
     RetryInfo with how long to wait. A limit of 0 means the key may not use
     that model (or Google Search) at all without billing - asking again, now
     or in a minute, will not change that. */
  function quotaInfo(json, msg) {
    const details = (json && json.error && json.error.details) || [];
    const violations = details.filter(d => /QuotaFailure/.test(d['@type'] || '')).reduce((a, d) => a.concat(d.violations || []), []);
    const retry = details.find(d => /RetryInfo/.test(d['@type'] || ''));
    const said = /retry in ([\d.]+)\s*s/i.exec(msg || '');
    const ids = violations.map(v => `${v.quotaId || ''} ${v.quotaMetric || ''}`.trim()).filter(Boolean);
    const all = ids.join(' ') + ' ' + (msg || '');
    const value = violations.map(v => v.quotaValue).find(v => v !== undefined && v !== null);
    const limitSaid = /limit:\s*(\d+)/i.exec(msg || '');
    return {
      ids,
      limit: value !== undefined ? Number(value) : limitSaid ? Number(limitSaid[1]) : null,
      retryS: retry && retry.retryDelay ? parseFloat(retry.retryDelay) : said ? parseFloat(said[1]) : null,
      perDay: /PerDay/i.test(all),
      perMinute: /PerMinute/i.test(all),
      freeTier: /free_?tier/i.test(all),
      search: /search|ground/i.test(ids.join(' '))
    };
  }

  // The 429 in words: which limit, and what helps.
  function quotaText(q, model, task) {
    const what = task && task.search ? 'zoeken via Google' : 'lezen';
    const free = q.freeTier ? ' Het gaat om het gratis tegoed; met facturering aan op het Google-project van de sleutel gelden veel hogere limieten.' : '';
    let text;
    if (q.limit === 0) text = `${model} mag met deze sleutel niet voor ${what} worden gebruikt: het tegoed daarvoor is 0. Zet facturering aan op het Google-project van de sleutel, of kies een ander model.`;
    else if (q.perDay) text = `Het daglimiet van ${model} voor ${what} is op${q.limit ? ` (${q.limit} per dag)` : ''}. Morgen kan het weer.${free}`;
    else if (q.perMinute) text = `Te veel verzoeken per minuut naar ${model}${q.retryS ? `; over ${Math.ceil(q.retryS)} s kan het weer` : ''}.${free}`;
    else text = `Het tegoed van deze sleutel voor ${model} is op.${free || ' Kijk op ai.dev/rate-limit welk limiet het is.'}`;
    return text + (q.ids.length ? ` [${q.ids[0]}]` : '');
  }

  /* "This model is currently experiencing high demand" (503), a per-minute
     limit (429), a hiccup on Google's side (500, 504): worth asking again
     after a pause - and then, still nothing, the reserve model. A wrong key or
     a document Gemini refuses is not. */
  const RETRY_STATUS = [429, 500, 503, 504];
  const RETRY_WAIT_MS = [3000, 8000];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const modelName = m => String(m || '').replace(/^models\//, '').trim();

  /* One document: { base64, mimeType } for a PDF, { text } for pasted text, or
     { files: [{ base64, mimeType }, ...] } for several PDFs read as one.
     Returns the parsed JSON of the task's schema, with _model: the model that
     answered. settings.fallbackModel is tried when the main one stays busy.
     task defaults to reading a supplier invoice (PROMPT / SCHEMA above). */
  /* Google Search has a quota of its own per model family. On a key without
     billing it is 0 for Gemini 3 and newer and 1,500 a day for Gemini 2.5
     (AI Studio > Rate limits > Tools > Search grounding). So a search goes to
     the search model first - Gemini 2.5 Flash unless chosen otherwise - and
     only then to the main and reserve models, with Flash-Lite 2.5 last. */
  /* Searching needs a model with a Google Search allowance. Without billing
     that was Gemini 2.5 only, and Gemini 2.5 is gone for new users: so no
     default search model any more. With billing the main models search. */
  /* The row of models for a task. With the free allowance spread out
     (ui/gemini-budget.js, settings.modelMode "auto") the task decides, from
     the models this key may use (settings._available). Otherwise - "Vast",
     or the list not known yet - the chosen model and reserve model, and for a
     search Gemini 2.5 around them. */
  function modelsFor(settings, task) {
    const main = [modelName(settings.model) || DEFAULT_MODEL, modelName(settings.fallbackModel)];
    const fixed = [...new Set((task && task.search
      ? (settings.billing || settings.searchModel ? [modelName(settings.searchModel), ...main] : [])
      : main).filter(Boolean))];
    const B = root.FitonBudget;
    return B ? B.pool(settings, task || { kind: 'invoice' }, settings._available, fixed) : fixed;
  }

  /* Without a budget from the service worker (a test on the settings page):
     one that counts nothing and only remembers what Google refused. */
  function looseBudget() {
    const held = {};
    return {
      async acquire(models) {
        for (let round = 0; round < 3; round++) {
          const t = Date.now();
          const free = models.find(m => !(held[m] > t));
          if (free) return free;
          const soonest = Math.min(...models.map(m => held[m] || 0));
          if (soonest - t > 10000) return null;
          await sleep(soonest - t + 100);
        }
        return null;
      },
      async block429(m, q) { held[m] = Date.now() + (q && q.perMinute && q.retryS && q.retryS <= 30 ? q.retryS * 1000 : 3600e3); },
      async hold(m, ms, why, daily) { held[m] = Date.now() + (daily ? 86400e3 : ms); },
      async why(models) { return models.join(', ') + ': even niet'; },
      async held(models) { return models.map(name => ({ name, until: held[name] || 0, why: '' })); }
    };
  }

  const GONE = 'niet meer beschikbaar voor deze sleutel';
  const GONE_MS = 30 * 86400e3;
  const NO_SEARCH = 'Opzoeken via Google kan niet met deze sleutel: Gemini 2.5 is niet meer beschikbaar voor nieuwe gebruikers, '
    + 'en Gemini 3 en nieuwer mogen zonder facturering niet zoeken (AI Studio → Rate limits → Tools → Search grounding: 0). '
    + 'Met facturering op het Google-project werkt het wel; vink dan onder Instellingen → Gemini "Deze sleutel heeft facturering" aan.';

  async function readDocument(settings, doc, task) {
    if (!settings || !settings.apiKey) throw new Error('Geen Gemini API-sleutel ingesteld');
    const t = task || { prompt: PROMPT, schema: SCHEMA, kind: 'invoice' };
    const models = modelsFor(settings, t);
    const budget = settings._budget || looseBudget();
    const search = !!t.search;
    const quotaSaid = [], skipped = [], busy = {};
    let last = null, asked = 0;
    for (let round = 0; round < models.length * 3 + 2; round++) {
      const model = await budget.acquire(models, settings);
      if (!model) break;
      asked++;
      const sentAt = Date.now();
      try {
        const answer = await readWith(model, settings.apiKey, doc, t);
        answer._model = model;
        if (budget.release) await budget.release(model, sentAt);
        return answer;
      } catch (e) {
        last = e;
        if (budget.release) await budget.release(model, sentAt);
        // A search may try several models: one this key does not have (404) or that cannot search (400) is skipped.
        /* "This model is no longer available to new users" (404): Google
           retires models, while listModels still names them. Out of every row
           for a month, and on to the next model. */
        if (e.status === 404) {
          skipped.push(`${model}: niet meer beschikbaar`);
          await budget.hold(model, GONE_MS, GONE);
          continue;
        }
        if (search && e.status === 400) {
          skipped.push(`${model}: ${e.message}`);
          await budget.hold(model, 0, 'kan niet zoeken', true);
          continue;
        }
        if (e.status === 429) {
          const said = quotaText(e.quota || {}, model, t);
          if (!quotaSaid.includes(said)) quotaSaid.push(said);
          await budget.block429(model, e.quota || {}, settings);
          continue;
        }
        if (e.status === 500 || e.status === 503 || e.status === 504) {
          // Busy at Google: 3 s, then 8 s, then this model rests for five minutes.
          busy[model] = (busy[model] || 0) + 1;
          const wait = busy[model] === 1 ? RETRY_WAIT_MS[0] : busy[model] === 2 ? RETRY_WAIT_MS[1] : 300000;
          await budget.hold(model, wait, 'druk bij Google');
          continue;
        }
        if (e.status === 'timeout') { await budget.hold(model, 600000, 'gaf geen antwoord'); continue; }
        throw e;                                            // a wrong key, a refused document: asking again will not help
      }
    }
    /* Searching cannot work with this key at all: no model to search with, or
       every model in the row is retired or has no Search allowance. Said once,
       plainly, so the page can stop asking until billing is switched on. */
    if (search && !settings.billing && !models.length) {
      const err = new Error(NO_SEARCH);
      err.status = 'nosearch';
      throw err;
    }
    if (search && !settings.billing && budget.held) {
      const states = await budget.held(models);
      const dead = states.length && states.every(x => x.until > Date.now() && /niet meer beschikbaar|tegoed 0|kan niet zoeken/.test(x.why));
      if (dead) {
        const err = new Error(NO_SEARCH);
        err.status = 'nosearch';
        throw err;
      }
    }
    if (quotaSaid.length) {
      const err = new Error('Gemini 429: ' + quotaSaid.join(' ')
        + (models.length > 1 ? '' : ' Een reservemodel (Instellingen → Gemini) heeft een eigen tegoed.')
        + (skipped.length ? ' Overgeslagen: ' + skipped.join('; ') : ''));
      err.status = 429;
      err.quota = last && last.quota;
      throw err;
    }
    if (last) {
      if (models.length > 1) last.message += ` (ook ${models.slice(1).join(', ')} gaf geen antwoord)`;
      else last.message += ' — stel onder Instellingen → Gemini een reservemodel in';
      throw last;
    }
    const err = new Error(`Het gratis tegoed is voor nu op: ${await budget.why(models, settings)}.`
      + (asked ? '' : ' Er is niets naar Google gestuurd.'));
    err.status = 'budget';
    throw err;
  }

  function documentParts(doc) {
    const parts = [];
    const files = doc.files || (doc.base64 ? [doc] : []);
    let bytes = 0;
    files.forEach(f => {
      bytes += String(f.base64 || '').length * 0.75;
      parts.push({ inline_data: { mime_type: f.mimeType || 'application/pdf', data: f.base64 } });
    });
    if (bytes > MAX_INLINE_BYTES) throw new Error('Document te groot om aan Gemini te sturen');
    if (doc.text) parts.push({ text: 'Document text:\n' + doc.text });
    return parts;
  }

  /* A task with search: true may look things up on Google. Gemini cannot
     combine its search tool with a fixed JSON schema, so the answer comes as
     JSON in text and is cut out here; the pages it found go along as
     _sources, so whoever checks the answer can see where it came from. */
  async function readWith(model, apiKey, doc, task) {
    const t = task || { prompt: PROMPT, schema: SCHEMA, kind: 'invoice' };
    const parts = t.search ? [] : documentParts(doc || {});
    if (!t.search && !parts.length) throw new Error('Geen document om te lezen');
    parts.push({ text: t.prompt });
    const generationConfig = { temperature: 0 };
    if (!t.search) Object.assign(generationConfig, { responseMimeType: 'application/json', responseSchema: t.schema });
    const body = { contents: [{ role: 'user', parts }], generationConfig };
    if (t.search) body.tools = [{ google_search: {} }];
    const payload = JSON.stringify(body);
    const json = await request(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: payload
    }, timeoutFor(payload.length * 0.75));
    const cand = json && json.candidates && json.candidates[0];
    const text = cand && cand.content && (cand.content.parts || []).map(p => p.text || '').join('');
    if (!text) {
      const why = (cand && cand.finishReason) || (json && json.promptFeedback && json.promptFeedback.blockReason) || 'leeg antwoord';
      throw new Error('Gemini gaf geen lezing terug (' + why + ')');
    }
    let answer;
    try { answer = JSON.parse(t.search ? jsonIn(text) : text); }
    catch (e) { throw new Error('Gemini gaf geen geldige JSON terug'); }
    if (t.search) {
      const chunks = (cand.groundingMetadata && cand.groundingMetadata.groundingChunks) || [];
      answer._sources = chunks.map(c => c.web).filter(w => w && w.uri)
        .map(w => ({ title: w.title || w.uri, uri: w.uri }))
        .filter((w, i, all) => all.findIndex(o => o.uri === w.uri) === i).slice(0, 8);
    }
    return answer;
  }

  // The JSON object in a text answer: inside ```json fences, or the outermost braces.
  function jsonIn(text) {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
    const body = fenced ? fenced[1] : text;
    const a = body.indexOf('{'), b = body.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('no JSON');
    return body.slice(a, b + 1);
  }

  // The models this key may call that can generate content, newest names first.
  async function listModels(apiKey) {
    const out = [];
    let pageToken = '';
    for (let guard = 0; guard < 5; guard++) {
      const json = await request(`${API}/models?pageSize=100${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`,
        { headers: { 'x-goog-api-key': apiKey } });
      (json.models || []).forEach(m => {
        if ((m.supportedGenerationMethods || []).includes('generateContent')) {
          out.push({ name: String(m.name || '').replace(/^models\//, ''), label: m.displayName || m.name });
        }
      });
      pageToken = json.nextPageToken || '';
      if (!pageToken) break;
    }
    return out.sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }));
  }

  const readOffer = (settings, doc) => readDocument(settings, doc, { prompt: OFFER_PROMPT, schema: OFFER_SCHEMA, kind: 'document' });
  const shipment = root.FitonShipmentTasks || {};
  const readShipment = (settings, doc) => readDocument(settings, doc, shipment.READ);
  const lookupVessel = (settings, query) => readDocument(settings, {}, shipment.vesselTask(query));

  root.FitonGemini = { API, ORIGIN, STORAGE_KEY, DEFAULT_MODEL, NO_SEARCH, modelsFor, PROMPT, SCHEMA, OFFER_PROMPT, OFFER_SCHEMA, quotaInfo, quotaText,
                       readDocument, readOffer, readShipment, lookupVessel, listModels };
})(typeof self !== 'undefined' ? self : this);
