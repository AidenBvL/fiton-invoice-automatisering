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

  async function request(url, init) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, Object.assign({ signal: ctrl.signal }, init));
      const body = await res.text();
      let json = null;
      try { json = JSON.parse(body); } catch (e) { /* not JSON: said below */ }
      if (!res.ok) {
        const msg = (json && json.error && json.error.message) || body.slice(0, 200) || res.statusText;
        throw new Error(`Gemini ${res.status}: ${msg}`);
      }
      return json;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error(`Gemini gaf binnen ${TIMEOUT_MS / 1000} seconden geen antwoord`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /* One document: { base64, mimeType } for a PDF, or { text } for pasted text.
     Returns the parsed JSON of the schema above. */
  async function readDocument(settings, doc) {
    if (!settings || !settings.apiKey) throw new Error('Geen Gemini API-sleutel ingesteld');
    const model = String(settings.model || DEFAULT_MODEL).replace(/^models\//, '');
    const parts = [];
    if (doc.base64) {
      if (doc.base64.length * 0.75 > MAX_INLINE_BYTES) throw new Error('Document te groot om aan Gemini te sturen');
      parts.push({ inline_data: { mime_type: doc.mimeType || 'application/pdf', data: doc.base64 } });
    } else if (doc.text) {
      parts.push({ text: 'Document text:\n' + doc.text });
    } else {
      throw new Error('Geen document om te lezen');
    }
    parts.push({ text: PROMPT });
    const json = await request(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA }
      })
    });
    const cand = json && json.candidates && json.candidates[0];
    const text = cand && cand.content && (cand.content.parts || []).map(p => p.text || '').join('');
    if (!text) {
      const why = (cand && cand.finishReason) || (json && json.promptFeedback && json.promptFeedback.blockReason) || 'leeg antwoord';
      throw new Error('Gemini gaf geen lezing terug (' + why + ')');
    }
    try { return JSON.parse(text); }
    catch (e) { throw new Error('Gemini gaf geen geldige JSON terug'); }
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

  root.FitonGemini = { API, ORIGIN, STORAGE_KEY, DEFAULT_MODEL, PROMPT, SCHEMA, readDocument, listModels };
})(typeof self !== 'undefined' ? self : this);
