/* FitOn - "Shipment inlezen".
   ---------------------------------------------------------------------------
   From the shipping documents of an import sea shipment (bill of lading,
   health certificate, commercial invoice, packing list, certificate of
   origin) to a filled-in shipment in FitOn:

   P605  "Shipment inlezen" sits next to "Create [TE]". Drop the PDF(s) on it.
         Gemini reads them (ui/shipment-tasks.js) and looks the vessel up on
         Google: IMO, call sign, flag, departure, arrival, discharge terminal.
         Everything lands in one review screen, every value editable, with
         where it came from. Nothing happens in FitOn before "Aanmaken".
   P890  After "Aanmaken" the extension presses Create [TE] itself, fills what
         the new shipment page shows, presses Create, and fills the rest once
         the page comes back. It never presses Apply Changes: that, and a
         last look at the page, stay with whoever started it.
   P579  A vessel FitOn does not know yet is created in Vessel Control, in a
         tab of its own, after one click on "Schip aanmaken" - with the IMO,
         call sign and flag found for it. The shipment tab picks it up.

   Popup lists (vessel, ports, relations, terminal) are filled the way a person
   does it: open the list, search, and take a row only when exactly one row
   fits. A list with no clear answer is left alone and marked. FitOn codes
   picked for a name (KUEHNE + HEITZ -> KUHNDOR) are remembered per browser.

   Runs alongside content/invoice.js; shares nothing with it but the page
   bridge (content/page-debug.js), which sets items through apex.item(). */

(function () {
    'use strict';
    if (window.__fitonShipment) return;
    window.__fitonShipment = true;

    const PLAN_KEY = 'shipmentPlan';         // chrome.storage.local: the run in progress
    const VESSEL_KEY = 'shipmentVessel';     // chrome.storage.local: a vessel to create on P579
    const LEARN_KEY = 'shipmentLearned';     // chrome.storage.local: document name -> FitOn code
    const CLAIM = 'fsi-claim';               // sessionStorage: this tab runs that plan
    const VESSEL_TAB = 'fsi-vessel';         // sessionStorage: this tab creates that vessel
    const PLAN_TTL = 3 * 3600 * 1000;
    const CLAIM_WINDOW = 3 * 60 * 1000;      // a fresh P890 may take a plan this long after Aanmaken

    /* ------------------------------------------------------------------ helpers */
    const log = (msg, data) => console.log(`[Shipment] ${msg}`, data === undefined ? '' : data);
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    async function waitFor(fn, timeout, every) {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
            try { const v = fn(); if (v) return v; } catch (e) { /* not there yet */ }
            await sleep(every || 100);
        }
        return null;
    }
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $ = id => document.getElementById(id);
    const shown = e => !!(e && (e.offsetWidth || e.offsetHeight || e.getClientRects().length));
    const norm = s => String(s == null ? '' : s).toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Z0-9]+/g, ' ').trim();
    const blank = v => v === null || v === undefined || String(v).trim() === '';
    const num = v => (blank(v) || isNaN(Number(v)) ? null : Number(v));
    const fmtNum = v => (v === null || v === undefined ? '' : String(Math.round(Number(v) * 1000) / 1000));
    const iso = d => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
    const nlDate = d => (iso(d) ? d.split('-').reverse().join('-') : '');
    /* A date typed in the review: dd-mm-jjjj (also with . or /), or jjjj-mm-dd.
       '' when empty, null when it is not a real date. */
    function fromNl(text) {
        const t = String(text || '').trim();
        if (!t) return '';
        let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/), d = m ? [m[1], m[2], m[3]] : null;
        if (!d && (m = t.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/))) d = [m[3], m[2], m[1]];
        if (!d) return null;
        const out = `${d[0]}-${d[1].padStart(2, '0')}-${d[2].padStart(2, '0')}`;
        const real = new Date(out + 'T00:00:00Z');
        return !isNaN(real) && real.toISOString().slice(0, 10) === out ? out : null;
    }
    /* Review inputs: a date field shows dd-mm-jjjj whatever the browser's
       language, the form keeps jjjj-mm-dd. */
    const isDateInput = inp => inp && inp.hasAttribute('data-date');
    const readInput = inp => {
        if (!isDateInput(inp)) return inp.value.trim();
        const d = fromNl(inp.value);
        return d === null ? inp.value.trim() : d;
    };
    const showInput = (inp, value) => { if (inp) inp.value = isDateInput(inp) ? (nlDate(value) || value || '') : value; };
    const today = () => new Date().toISOString().slice(0, 10);
    const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

    const store = {
        get: key => new Promise(res => { try { chrome.storage.local.get(key, d => res(d && d[key])); } catch (e) { res(undefined); } }),
        set: (key, value) => new Promise(res => { try { chrome.storage.local.set({ [key]: value }, res); } catch (e) { res(); } }),
        del: key => new Promise(res => { try { chrome.storage.local.remove(key, res); } catch (e) { res(); } })
    };
    const session = {
        get: k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
        set: (k, v) => { try { sessionStorage.setItem(k, v); } catch (e) { /* private mode */ } },
        del: k => { try { sessionStorage.removeItem(k); } catch (e) { /* private mode */ } }
    };

    /* Chrome's own messages, in words that say what to do. */
    function chromeError(text) {
        const t = String(text || '');
        if (/message channel closed|message port closed|receiving end does not exist|could not establish connection/i.test(t))
            return 'de extensie op de achtergrond stopte voordat het antwoord er was (Chrome sloot hem, of de extensie werd net bijgewerkt). '
                + 'Probeer het opnieuw; lukt het dan nog niet, herlaad deze pagina (F5).';
        if (/context invalidated/i.test(t)) return 'De extensie is net bijgewerkt: herlaad deze pagina (F5).';
        return t;
    }
    function ask(type, payload) {
        return new Promise((resolve, reject) => {
            try {
                chrome.runtime.sendMessage(Object.assign({ type }, payload), res => {
                    const err = chrome.runtime.lastError;
                    if (err) return reject(new Error(chromeError(err.message)));
                    if (!res || !res.ok) return reject(new Error((res && res.error) || 'geen antwoord'));
                    resolve(res.data);
                });
            } catch (e) { reject(new Error('De extensie is net bijgewerkt: herlaad de pagina')); }
        });
    }

    /* APEX requests in flight, published on <html> by content/page-debug.js. */
    async function ajaxIdle(timeout) {
        const root = document.documentElement;
        if (!root.hasAttribute('data-fiton-ajax')) { await sleep(500); return; }
        const end = Date.now() + (timeout || 5000);
        let quiet = 0;
        while (Date.now() < end) {
            const busy = parseInt(root.getAttribute('data-fiton-ajax') || '0', 10) > 0;
            if (busy) quiet = 0;
            else if (!quiet) quiet = Date.now();
            else if (Date.now() - quiet >= 250) return;
            await sleep(60);
        }
    }

    const pageId = () => { const m = location.href.match(/[?&]p=\d+:(\d+):/); return m ? m[1] : null; };
    /* Another page of the same app in the same session: f?p=<app>:<page>:<session> */
    function pageUrl(page) {
        const m = location.href.match(/^(.*[?&]p=)(\d+):\d+:(\d+)/);
        return m ? `${m[1]}${m[2]}:${page}:${m[3]}` : null;
    }

    function pageErrors() {
        const out = [];
        const add = t => { t = String(t || '').replace(/\s+/g, ' ').trim(); if (t && !out.includes(t)) out.push(t); };
        ['#APEX_ERROR_MESSAGE', '.t-Alert--danger .t-Alert-body', '.a-Notification--error'].forEach(sel =>
            document.querySelectorAll(sel).forEach(n => { if (shown(n)) add(n.innerText); }));
        document.querySelectorAll('.a-Form-error').forEach(n => { if (shown(n)) add(n.innerText); });
        return out;
    }

    const buttonText = b => (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim();

    /* ------------------------------------------------------------- page bridge
       apex.item(id).setValue() through content/page-debug.js. When the bridge
       does not answer (not injected, older page) the DOM is written instead. */
    let bridgeMisses = 0;
    const waiting = new Map();
    window.addEventListener('fiton-apex-done', ev => {
        let res = {};
        try { res = JSON.parse(ev.detail || '{}'); } catch (e) { return; }
        const done = waiting.get(res.ticket);
        if (done) { waiting.delete(res.ticket); done(res); }
    });
    /* The bridge is injected by content/invoice.js a moment after the page
       loads; it marks <html> with data-fiton-ajax once it runs. Wait for that
       first, and give up on the bridge only after it missed twice. */
    async function apexSet(id, value, display, action) {
        if (bridgeMisses >= 2) return { ok: false };
        await waitFor(() => document.documentElement.hasAttribute('data-fiton-ajax'), 4000, 100);
        const ticket = newId();
        return new Promise(resolve => {
            waiting.set(ticket, resolve);
            window.dispatchEvent(new CustomEvent('fiton-apex-set', { detail: JSON.stringify({ ticket, id, value, display, action }) }));
            setTimeout(() => {
                if (!waiting.has(ticket)) return;
                waiting.delete(ticket);
                bridgeMisses++;
                log('page bridge did not answer, writing the DOM');
                resolve({ ok: false });
            }, 1500);
        });
    }
    function domSet(node, value) {
        const proto = node.tagName === 'SELECT' ? HTMLSelectElement.prototype
            : node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(node, value);
        node.dispatchEvent(new Event('input', { bubbles: true }));
        node.dispatchEvent(new Event('change', { bubbles: true }));
    }

    /* ======================================================================
       STYLES
       ====================================================================== */
    const style = document.createElement('style');
    style.textContent = `
      .fsi, .fsi * { box-sizing: border-box; }
      .fsi { font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; }
      .fsi-overlay { position: fixed; inset: 0; background: rgba(15,23,42,.45); z-index: 2147483000;
        display: flex; align-items: flex-start; justify-content: center; padding: 32px 16px; overflow: auto; }
      .fsi-modal { background: #fff; border-radius: 10px; width: 100%; max-width: 980px; box-shadow: 0 20px 50px rgba(0,0,0,.3); }
      .fsi-head { display: flex; align-items: center; gap: 12px; padding: 14px 20px; border-bottom: 1px solid #e2e8f0; }
      .fsi-head h3 { margin: 0; font-size: 16px; flex: 1; }
      .fsi-body { padding: 16px 20px; }
      .fsi-foot { display: flex; gap: 8px; justify-content: flex-end; align-items: center; padding: 12px 20px; border-top: 1px solid #e2e8f0; }
      .fsi-foot .fsi-note { flex: 1; color: #64748b; font-size: 12px; }
      .fsi-btn { border: 1px solid #cbd5e1; background: #fff; color: #0f172a; border-radius: 6px; padding: 7px 14px; cursor: pointer; font: inherit; }
      .fsi-btn:hover { background: #f1f5f9; }
      .fsi-btn-hot { background: #1d4ed8; border-color: #1d4ed8; color: #fff; font-weight: 600; }
      .fsi-btn-hot:hover { background: #1e40af; }
      .fsi-btn[disabled] { opacity: .5; cursor: default; }
      .fsi-btn-sm { padding: 4px 10px; font-size: 12px; }
      .fsi-x { border: 0; background: none; font-size: 20px; cursor: pointer; color: #64748b; }
      .fsi-drop { border: 2px dashed #94a3b8; border-radius: 8px; padding: 28px; text-align: center; color: #475569; cursor: pointer; }
      .fsi-drop.over { border-color: #1d4ed8; background: #eff6ff; }
      .fsi-files { margin: 10px 0 0; padding: 0; list-style: none; }
      .fsi-files li { display: flex; gap: 8px; align-items: center; padding: 3px 0; }
      .fsi-files li span { flex: 1; }
      .fsi-busy { display: flex; gap: 10px; align-items: center; padding: 18px 0; color: #334155; }
      .fsi-spin { width: 16px; height: 16px; border: 2px solid #cbd5e1; border-top-color: #1d4ed8; border-radius: 50%; animation: fsi-spin .8s linear infinite; }
      @keyframes fsi-spin { to { transform: rotate(360deg); } }
      .fsi-sec { margin: 0 0 14px; }
      .fsi-sec h4 { margin: 0 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #475569; }
      .fsi-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 8px 12px; }
      .fsi-f label { display: block; font-size: 11px; color: #64748b; margin-bottom: 2px; }
      .fsi-f input, .fsi-f select, .fsi-f textarea { width: 100%; border: 1px solid #cbd5e1; border-radius: 5px; padding: 5px 7px; font: inherit; background: #fff; }
      .fsi-f textarea { resize: vertical; min-height: 34px; }
      .fsi-f.wide { grid-column: 1 / -1; }
      .fsi-f .fsi-hint { font-size: 11px; color: #64748b; margin-top: 2px; }
      .fsi-f.ai input, .fsi-f.ai select { background: #f5f3ff; border-color: #c4b5fd; }
      .fsi-tag { display: inline-block; font-size: 10px; padding: 0 5px; border-radius: 3px; background: #ede9fe; color: #5b21b6; margin-left: 4px; vertical-align: 1px; }
      .fsi-msg { border-radius: 6px; padding: 8px 10px; margin: 0 0 10px; font-size: 12px; }
      .fsi-msg.warn { background: #fffbeb; border: 1px solid #fcd34d; color: #92400e; }
      .fsi-msg.err { background: #fef2f2; border: 1px solid #fca5a5; color: #991b1b; }
      .fsi-msg.ok { background: #f0fdf4; border: 1px solid #86efac; color: #166534; }
      .fsi-msg.info { background: #f8fafc; border: 1px solid #e2e8f0; color: #334155; }
      .fsi-msg ul { margin: 4px 0 0 18px; padding: 0; }
      .fsi-msg a { color: inherit; }
      .fsi-bar { position: fixed; left: 16px; bottom: 16px; width: 440px; max-width: calc(100vw - 32px); z-index: 2147482000;
        background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.18); }
      .fsi-bar .fsi-bar-head { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-bottom: 1px solid #e2e8f0; font-weight: 600; }
      .fsi-bar .fsi-bar-head span { flex: 1; }
      .fsi-bar .fsi-bar-body { padding: 10px 12px; max-height: 50vh; overflow: auto; }
      .fsi-bar .fsi-bar-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
      .fsi-res { list-style: none; margin: 0; padding: 0; font-size: 12px; }
      .fsi-res li { padding: 2px 0; }
      .fsi-res .ok { color: #15803d; } .fsi-res .no { color: #b91c1c; } .fsi-res .skip { color: #64748b; }
      .fsi-filled { outline: 2px solid #86efac !important; outline-offset: 1px; }
      .fsi-missing { outline: 2px solid #fca5a5 !important; outline-offset: 1px; }
    `;
    (document.head || document.documentElement).appendChild(style);

    /* A small window at the bottom left, for a run that spans pages. */
    function bar(title, html, actions) {
        let box = $('fsi-bar');
        if (!box) {
            box = document.createElement('div');
            box.id = 'fsi-bar';
            box.className = 'fsi fsi-bar';
            document.body.appendChild(box);
        }
        box.innerHTML = `<div class="fsi-bar-head"><span>${esc(title)}</span><button type="button" class="fsi-x" data-x>×</button></div>
            <div class="fsi-bar-body">${html || ''}<div class="fsi-bar-actions"></div></div>`;
        box.querySelector('[data-x]').onclick = () => box.remove();
        const row = box.querySelector('.fsi-bar-actions');
        (actions || []).forEach(a => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'fsi-btn fsi-btn-sm' + (a.hot ? ' fsi-btn-hot' : '');
            b.textContent = a.label;
            b.onclick = a.run;
            row.appendChild(b);
        });
        return box;
    }

    /* ======================================================================
       WHAT A DOCUMENT CALLS IT, AND WHAT FITON CALLS IT
       ====================================================================== */
    const SCAC = [
        [/CMA\s*CGM|\bAPL\b|\bANL\b|CHENG\s*LIE/i, 'CMDU'], [/COSCO/i, 'COSU'], [/\bMSC\b|MEDITERRANEAN SHIPPING/i, 'MEDU'],
        [/MAERSK|SEALAND/i, 'MAEU'], [/HAPAG/i, 'HLCU'], [/OCEAN NETWORK|\bONE\b/i, 'ONEY'], [/EVERGREEN/i, 'EGLV'],
        [/YANG\s*MING/i, 'YMLU'], [/\bHMM\b|HYUNDAI/i, 'HDMU'], [/\bZIM\b/i, 'ZIMU'], [/OOCL|ORIENT OVERSEAS/i, 'OOLU'],
        [/WAN\s*HAI/i, 'WHLC'], [/\bPIL\b|PACIFIC INTERNATIONAL/i, 'PCIU'], [/HAMBURG\s*S(U|Ü)D/i, 'SUDU']
    ];
    const scacFor = name => { const hit = SCAC.find(([re]) => re.test(name || '')); return hit ? hit[1] : ''; };
    function withScac(bl, scac) {
        const b = String(bl || '').replace(/\s+/g, '').toUpperCase();
        if (!b) return '';
        if (!scac || b.startsWith(scac)) return b;
        return scac + b;
    }

    /* Size-type as printed (ISO 6346 or the carrier's own) -> FitOn container type code. */
    const CONTAINER_TYPES = [
        [/^(45R[0-9]|40R[HQ]|40HR|40HCR|40RFHC|40HCRF|40HRF)/, '40HC RF'],
        [/^(42R[0-9]|40R[FET]?$|40RF|40RE)/, '40RF'],
        [/^(22R[0-9]|20R[FET]?$|20RF|20RE)/, '20RF'],
        [/^(45U[0-9]|40HCOT|40HOT)/, '40HC OT'],
        [/^(42U[0-9]|40OT)/, '40OT'],
        [/^(22U[0-9]|20OT)/, '20OT'],
        [/^(45P[0-9]|40HCFR)/, '40HC FR'],
        [/^(42P[0-9]|40FR|40FL)/, '40FR'],
        [/^(22P[0-9]|20FR|20FL)/, '20FR'],
        [/^(L5G[0-9]|45HC|45HQ)/, '45HC'],
        [/^(45G[0-9]|40HC|40HQ|40HD)/, '40HC'],
        [/^(42G[0-9]|40GP|40DV|40DC|40ST|40SD)/, '40GP'],
        [/^(22G[0-9]|20GP|20DV|20DC|20ST|20SD)/, '20GP'],
        [/^(42T[0-9]|40TK)/, '40TK'], [/^(22T[0-9]|20TK)/, '20TK']
    ];
    function containerType(printed) {
        const t = String(printed || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const hit = CONTAINER_TYPES.find(([re]) => re.test(t));
        return hit ? hit[1] : '';
    }

    const PACKAGES = [
        [/BIG\s*BAG|JUMBO/i, 'BB'], [/CARTON|CTN|CARTONS/i, 'CT'], [/EURO\s*PALLET/i, 'EP'], [/PALLET|PLT|PALET/i, 'PX'],
        [/BAG|SACK/i, 'BG'], [/BOX/i, 'BX'], [/CASE/i, 'CS'], [/DRUM|BARREL/i, 'DR'], [/CRATE/i, 'CR'], [/BUNDLE/i, 'BE'],
        [/IBC/i, 'IBC'], [/PIECE|PCS|PCE/i, 'PP'], [/UNIT/i, 'UN'], [/PACKAGE|PKG|COLLI/i, 'PK']
    ];
    const packageCode = printed => { const hit = PACKAGES.find(([re]) => re.test(printed || '')); return hit ? hit[1] : ''; };

    /* "40HC RF - 40 FT HIGH CUBE REEFER CONTAINER" -> "40HCRF", for comparing codes. */
    const optionCode = o => norm(String(o.text || '').split(' - ')[0]).replace(/ /g, '');
    const codeOf = v => norm(v).replace(/ /g, '');

    /* IMO numbers carry a check digit: 9074729 -> 9*7+0*6+7*5+4*4+7*3+2*2 = 139 -> 9. */
    function imoValid(imo) {
        const d = String(imo || '').replace(/^IMO\s*/i, '').trim();
        if (!/^\d{7}$/.test(d)) return false;
        const sum = [7, 6, 5, 4, 3, 2].reduce((s, w, i) => s + w * Number(d[i]), 0);
        return sum % 10 === Number(d[6]);
    }

    const LEGAL = /\b(B ?V|N ?V|GMBH|LTD|LIMITED|CO|COMPANY|CORP|INC|LLC|S ?A|SAS|SRL|SPA|BVBA|IMPORT|EXPORT|AND|THE|HOLLAND|NEDERLAND)\b/g;
    function nameTerms(name) {
        const full = norm(name);
        const core = full.replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();
        const words = core.split(' ').filter(w => w.length >= 3);
        return [...new Set([String(name || '').trim(), core, words.slice(0, 2).join(' '), words[0]].filter(t => t && t.length >= 3))];
    }
    /* KUEHNE on a B/L is Kühne in FitOn: the German spelling without umlaut.
       fold() makes both KUHNE, for comparing. */
    const fold = s => norm(s).replace(/([A-Z])([AOU])E/g, '$1$2');
    const UMLAUT = { AE: 'Ä', OE: 'Ö', UE: 'Ü' };
    const umlauted = t => String(t || '').replace(/([B-DF-HJ-NPR-TV-Z])(AE|OE|UE)/gi, (m, c, v) => c + (v === v.toUpperCase() ? UMLAUT[v.toUpperCase()] : UMLAUT[v.toUpperCase()].toLowerCase()));
    /* FitOn relation codes: the first 4 letters of the name and the first 3 of
       the city - EVERGREEN in Rotterdam is EVERROT, KÜHNE + HEITZ in Dordrecht
       KUHNDOR. The new-shipment page lists contractors by that code only. */
    /* KUEHNE may be KUHN (Kühne) or KUEH, MAERSK MAER or MARS: both are
       tried, only one that is in the list is taken. */
    const codePrefixes = name => {
        const n = String(name || '').replace(/^\s*THE\s+/i, '');
        return [...new Set([norm(n), fold(n)].map(x => x.replace(/[^A-Z0-9]/g, '').slice(0, 4)))].filter(x => x.length === 4);
    };
    const cityCode = city => fold(city).replace(/[^A-Z]/g, '').slice(0, 3);
    function relationCodes(name, city) {
        const b = cityCode(city);
        return b.length === 3 ? codePrefixes(name).map(a => a + b) : [];
    }
    /* The city in an address: the word after the postcode
       ("WILGENBOS 20 3311JX DORDRECHT THE NETHERLANDS" -> DORDRECHT). */
    function addressCity(address) {
        const t = norm(address);
        const m = t.match(/\b(?:[A-Z]{1,2} )?\d{4,5}(?: ?[A-Z]{2}\b)? ([A-Z]{3,}(?: AAN DEN IJSSEL| AAN ZEE)?)/);
        return m ? m[1] : '';
    }

    /* Lines booked under an office elsewhere than the port of discharge:
       Maersk is MAERCOP (Copenhagen), never Maersk Rotterdam. */
    const LINE_CITY = [[/MAERSK|SEALAND/i, 'COPENHAGEN']];

    /* What to type in a relation list, best first: the name, its core, the
       umlaut spelling (KÜHNE + HEITZ) and a word that needs no umlaut (HEITZ). */
    function relationTerms(name) {
        const base = nameTerms(name);
        const core = base[1] || norm(name);
        const words = core.split(' ').filter(w => w.length >= 4);
        const ambiguous = w => /[B-DF-HJ-NPR-TV-Z](AE|OE|UE)/.test(w);
        const extra = [];
        if (ambiguous(core)) {
            extra.push(umlauted(String(name || '').trim()), umlauted(core), umlauted(words[0] || ''));
            const plain = words.filter(w => !ambiguous(w)).sort((a, b) => b.length - a.length)[0];
            if (plain) extra.push(plain);
        }
        return [...new Set([...base.slice(0, 2), ...extra, ...base.slice(2)].filter(t => t && t.length >= 3))].slice(0, 6);
    }

    let LEARNED = { relation: {}, terminal: {}, unload: {} };
    // read fresh each time, so what is changed or deleted under Instellingen > FitOn-codes counts at once
    const loadLearned = async () => { const l = await store.get(LEARN_KEY); LEARNED = Object.assign({ relation: {}, terminal: {}, unload: {} }, l || {}); };
    const learnedCode = (kind, name) => (name ? (LEARNED[kind] || {})[norm(name)] || '' : '');
    async function forgetLearned(kind, name) {
        await loadLearned();
        if (LEARNED[kind]) delete LEARNED[kind][norm(name)];
        await store.set(LEARN_KEY, LEARNED);
        log(`forgot ${kind}: ${name}`);
    }
    async function learn(kind, name, display) {
        const d = String(display || '').trim();
        if (!name || !d || d === '-') return;
        await loadLearned();
        LEARNED[kind] = LEARNED[kind] || {};
        if (LEARNED[kind][norm(name)] === d) return;
        LEARNED[kind][norm(name)] = d;
        await store.set(LEARN_KEY, LEARNED);
        log(`learned ${kind}: ${name} -> ${d}`);
    }

    /* ======================================================================
       P605 - THE BUTTON AND THE REVIEW SCREEN
       ====================================================================== */
    function teButton() {
        return $('B55908783096154271')
            || document.querySelector('button[data-otel-label="CREATE_WIDESCREEN"]')
            || [...document.querySelectorAll('button')].find(b => /^create \[te\]$/i.test(buttonText(b)));
    }

    function placeButton() {
        const te = teButton();
        if (!te || $('fsi-open')) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.id = 'fsi-open';
        b.className = 't-Button';
        b.style.marginLeft = '6px';
        b.innerHTML = '<span class="t-Button-label">Shipment inlezen</span>';
        b.addEventListener('click', openImport);
        te.insertAdjacentElement('afterend', b);
    }

    /* ======================================================================
       HISTORY - what was read in before
       ----------------------------------------------------------------------
       Every reading is kept (not the PDF itself): the files' fingerprints
       (SHA-256), what Gemini read, and what became of it - read, created as a
       shipment (with its booking seq), or stopped. The same file dropped again
       is recognised before anything goes to Gemini, and its earlier reading can
       be used as it is; another file about the same container or B/L is
       pointed out in the review. Per browser, the newest 150.
       ====================================================================== */
    const HISTORY_KEY = 'shipmentHistory';
    const HISTORY_MAX = 150;
    let CURRENT_HISTORY = null;     // the entry the review on screen belongs to

    async function fileHash(f) {
        const digest = await crypto.subtle.digest('SHA-256', await f.arrayBuffer());
        return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
    const loadHistory = async () => (await store.get(HISTORY_KEY)) || [];
    const saveHistory = list => store.set(HISTORY_KEY, list.slice(0, HISTORY_MAX));
    const cleanId = v => String(v || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    function shipmentOf(r) {
        return {
            vessel: String((r.vessel && r.vessel.name) || '').toUpperCase(),
            bl: cleanId(r.billOfLading && r.billOfLading.number),
            containers: (r.containers || []).map(c => cleanId(c.number)).filter(Boolean),
            client: (r.consignee && r.consignee.name) || '',
            reference: r.orderReference || ''
        };
    }
    const sameShipment = (a, b) => (a.bl && a.bl === b.bl) || a.containers.some(c => b.containers.includes(c));
    async function rememberReading(files, reading) {
        const entry = { id: newId(), at: Date.now(), files, reading, shipment: shipmentOf(reading), status: 'gelezen' };
        const list = await loadHistory();
        list.unshift(entry);
        await saveHistory(list);
        return entry;
    }
    async function updateHistory(id, patch) {
        if (!id) return;
        const list = await loadHistory();
        const e = list.find(x => x.id === id);
        if (!e) return;
        Object.assign(e, patch);
        await saveHistory(list);
    }
    const when = ms => new Date(ms).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    function statusText(e) {
        if (e.status === 'aangemaakt') return `shipment aangemaakt${e.bookingSeq ? ` (booking ${esc(e.bookingSeq)})` : ''}${e.createdAt ? ' op ' + when(e.createdAt) : ''}`;
        if (e.status === 'gestopt') return 'aanmaken gestopt';
        return 'gelezen, niet aangemaakt';
    }
    const shipmentLabel = e => [e.shipment.vessel, e.shipment.containers.join(', '), e.shipment.bl ? 'B/L ' + e.shipment.bl : '']
        .filter(Boolean).map(esc).join(' · ') || 'onbekend';

    let modal = null;
    function closeModal() { if (modal) { modal.remove(); modal = null; } }

    function openImport() {
        closeModal();
        const files = [];
        modal = document.createElement('div');
        modal.className = 'fsi fsi-overlay';
        modal.innerHTML = `
          <div class="fsi-modal" role="dialog" aria-label="Shipment inlezen">
            <div class="fsi-head"><h3>Shipment inlezen</h3><button type="button" class="fsi-x" data-close>×</button></div>
            <div class="fsi-body" data-body>
              <div class="fsi-drop" data-drop>
                <b>Sleep de documenten hierheen</b> of klik om ze te kiezen<br>
                <span style="font-size:12px">Bill of lading, health certificate, commercial invoice, packing list, certificate of origin —
                één PDF met alles, of losse bestanden. Een scan is goed.</span>
              </div>
              <input type="file" accept="application/pdf,image/*" multiple hidden data-file>
              <ul class="fsi-files" data-files></ul>
              <div data-seen></div>
              ${manualHtml()}
              <div data-history style="margin-top:14px"></div>
            </div>
            <div class="fsi-foot"><span class="fsi-note">Gemini leest de documenten. Er gebeurt niets in FitOn tot je op Aanmaken drukt.</span>
              <button type="button" class="fsi-btn" data-close>Annuleren</button>
              <button type="button" class="fsi-btn fsi-btn-hot" data-read disabled>Inlezen</button></div>
          </div>`;
        document.body.appendChild(modal);
        modal.querySelectorAll('[data-close]').forEach(b => { b.onclick = closeModal; });
        modal.addEventListener('mousedown', e => { if (e.target === modal) closeModal(); });

        const drop = modal.querySelector('[data-drop]');
        const picker = modal.querySelector('[data-file]');
        const list = modal.querySelector('[data-files]');
        const readBtn = modal.querySelector('[data-read]');
        const hashes = new Map();
        let history = [];
        const paint = () => {
            list.innerHTML = files.map((f, i) => `<li><span>📄 ${esc(f.name)} (${Math.round(f.size / 1024)} kB)</span>
                <button type="button" class="fsi-btn fsi-btn-sm" data-rm="${i}">weg</button></li>`).join('');
            list.querySelectorAll('[data-rm]').forEach(b => { b.onclick = () => { files.splice(Number(b.dataset.rm), 1); paint(); }; });
            readBtn.disabled = !files.length;
            paintSeen();
        };
        /* Files read in before: the entry whose files include all of these
           can be reused as it is - no request to Gemini. */
        const paintSeen = () => {
            const box = modal && modal.querySelector('[data-seen]');
            if (!box) return;
            const mine = files.map(f => hashes.get(f)).filter(Boolean);
            if (!mine.length) { box.innerHTML = ''; return; }
            const hits = history.filter(e => (e.files || []).some(x => mine.includes(x.hash)));
            if (!hits.length) { box.innerHTML = ''; return; }
            const whole = hits.find(e => mine.length === files.length && mine.every(h => (e.files || []).some(x => x.hash === h)));
            box.innerHTML = `<div class="fsi-msg warn" style="margin-top:10px"><b>Al eerder ingelezen.</b><ul>${hits.slice(0, 3).map(e =>
                `<li>${when(e.at)} — ${shipmentLabel(e)} — ${statusText(e)}</li>`).join('')}</ul>
                ${whole ? `<div style="margin-top:6px"><button type="button" class="fsi-btn fsi-btn-sm fsi-btn-hot" data-reuse="${whole.id}">Vorige lezing gebruiken</button>
                  <span style="font-size:11px">geen nieuwe Gemini-aanvraag; "Inlezen" leest opnieuw</span></div>` : ''}</div>`;
            const reuse = box.querySelector('[data-reuse]');
            if (reuse) reuse.onclick = () => openFromHistory(history.find(e => e.id === reuse.dataset.reuse));
        };
        const paintHistory = () => {
            const box = modal && modal.querySelector('[data-history]');
            if (!box) return;
            if (!history.length) { box.innerHTML = ''; return; }
            box.innerHTML = `<details${files.length ? '' : ' open'}><summary style="cursor:pointer;font-weight:600">Eerder ingelezen (${history.length})</summary>
                <table style="width:100%;border-collapse:collapse;margin-top:6px;font-size:12px">${history.slice(0, 15).map(e => `<tr style="border-top:1px solid #e2e8f0">
                  <td style="padding:4px 6px;white-space:nowrap">${when(e.at)}</td><td style="padding:4px 6px">${shipmentLabel(e)}</td>
                  <td style="padding:4px 6px;color:${e.status === 'aangemaakt' ? '#15803d' : '#64748b'}">${statusText(e)}</td>
                  <td style="padding:4px 6px;text-align:right"><button type="button" class="fsi-btn fsi-btn-sm" data-open="${e.id}">Openen</button></td></tr>`).join('')}</table>
                <div style="margin-top:6px;text-align:right"><button type="button" class="fsi-btn fsi-btn-sm" data-wipe>Geschiedenis wissen</button></div></details>`;
            box.querySelectorAll('[data-open]').forEach(b => { b.onclick = () => openFromHistory(history.find(e => e.id === b.dataset.open)); });
            box.querySelector('[data-wipe]').onclick = async () => {
                if (!confirm('De lijst met eerder ingelezen shipments wissen? Dat kan niet ongedaan worden gemaakt.')) return;
                await store.del(HISTORY_KEY);
                history = [];
                paintHistory(); paintSeen();
            };
        };
        loadHistory().then(h => { history = h; paintHistory(); paintSeen(); });
        const add = fl => {
            [...fl].forEach(f => {
                if (!(/pdf|image/.test(f.type) || /\.pdf$/i.test(f.name))) return;
                files.push(f);
                fileHash(f).then(h => { hashes.set(f, h); paintSeen(); }).catch(() => { /* no fingerprint: read as new */ });
            });
            paint();
        };
        drop.onclick = () => picker.click();
        picker.onchange = () => { add(picker.files); picker.value = ''; };
        drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('over'));
        drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); add(e.dataTransfer.files); });
        readBtn.onclick = () => readDocuments(files, hashes);
        wireManual(files, hashes);
    }

    /* ------------------------------------- backup: read by hand in Gemini
       For a pack too big for the API (or no allowance left): the person puts
       the PDF(s) in the Gemini app or Copilot with the same question and
       pastes the JSON answer here. It goes on exactly like a reading. */
    function manualHtml(open) {
        return `<details class="fsi-msg info" style="margin-top:12px" data-manual${open ? ' open' : ''}>
            <summary style="cursor:pointer"><b>Backup: zelf via Gemini of Copilot</b> — voor grote documenten, of als het tegoed op is</summary>
            <ol style="margin:6px 0 0 18px;padding:0">
              <li><button type="button" class="fsi-btn fsi-btn-sm" data-manual-copy>Vraag kopiëren</button> <span data-manual-copied></span></li>
              <li>Open <a href="https://gemini.google.com/app" target="_blank" rel="noopener">gemini.google.com</a> (of Copilot),
                voeg de PDF('s) toe en plak de vraag.</li>
              <li>Kopieer het antwoord (de JSON) en plak het hier:</li>
            </ol>
            <div class="fsi-f" style="margin-top:6px"><textarea data-manual-text rows="4" placeholder='{ "documentsFound": [...], "vessel": {...}, ... }'></textarea></div>
            <div style="margin-top:6px"><button type="button" class="fsi-btn fsi-btn-sm fsi-btn-hot" data-manual-go>Antwoord inlezen</button>
              <span data-manual-msg></span></div>
          </details>`;
    }
    function wireManual(files, hashes) {
        const box = modal && modal.querySelector('[data-manual]');
        if (!box) return;
        box.querySelector('[data-manual-copy]').onclick = async () => {
            const said = box.querySelector('[data-manual-copied]');
            const q = root().FitonShipmentTasks ? root().FitonShipmentTasks.manualPrompt() : '';
            if (!q) { said.textContent = 'De vraag is niet beschikbaar: herlaad de pagina.'; return; }
            try { await navigator.clipboard.writeText(q); said.textContent = 'Gekopieerd.'; said.style.color = '#15803d'; }
            catch (e) {
                said.innerHTML = `<textarea readonly rows="5" style="width:100%;margin-top:4px">${esc(q)}</textarea>`;
                const ta = said.querySelector('textarea'); ta.focus(); ta.select();
            }
        };
        box.querySelector('[data-manual-go]').onclick = async () => {
            const msg = box.querySelector('[data-manual-msg]');
            const r = parseManual(box.querySelector('[data-manual-text]').value);
            if (r.error) { msg.textContent = r.error; msg.style.color = '#b91c1c'; return; }
            await loadLearned();
            await afterReading(r.reading, files || [], hashes || new Map());
        };
    }
    const root = () => (typeof self !== 'undefined' ? self : window);
    /* The pasted answer: the JSON object, also inside ```json fences or with
       text around it; trailing commas forgiven. */
    function parseManual(text) {
        const t = String(text || '').replace(/```(?:json)?/gi, '').trim();
        const a = t.indexOf('{'), b = t.lastIndexOf('}');
        if (a < 0 || b <= a) return { error: 'Geen JSON gevonden: plak het hele antwoord, van { tot }.' };
        const raw = t.slice(a, b + 1);
        let r;
        try { r = JSON.parse(raw); }
        catch (e) {
            try { r = JSON.parse(raw.replace(/,\s*([}\]])/g, '$1')); }
            catch (e2) { return { error: 'Het antwoord is geen geldige JSON (' + e2.message + '). Vraag Gemini om "alleen de JSON".' }; }
        }
        if (!r || typeof r !== 'object' || Array.isArray(r)) return { error: 'Het antwoord is geen JSON-object.' };
        // "text or null" copied back unchanged means: not on the documents.
        const clean = v => {
            if (Array.isArray(v)) return v.map(clean).filter(x => x !== null && x !== undefined);
            if (v && typeof v === 'object') { const o = {}; Object.entries(v).forEach(([k, x]) => { o[k] = clean(x); }); return o; }
            if (typeof v === 'string' && /^(text|number|true, false) or null$/i.test(v.trim())) return null;
            return v;
        };
        r = clean(r);
        if (!Array.isArray(r.containers)) r.containers = r.containers && typeof r.containers === 'object' ? [r.containers] : [];
        ['packages', 'grossWeightKg', 'netWeightKg', 'volumeCbm', 'temperatureC'].forEach(k => r.containers.forEach(c => {
            if (c && typeof c[k] === 'string') { const n = Number(c[k].replace(/\s/g, '').replace(',', '.')); c[k] = isNaN(n) ? null : n; }
        }));
        if (!r.vessel && !r.billOfLading && !r.containers.length) return { error: 'Dit lijkt geen lezing van shipping-documenten (geen schip, B/L of container).' };
        r._model = 'zelf via Gemini/Copilot';
        return { reading: r };
    }

    async function openFromHistory(entry) {
        if (!entry || !modal) return;
        await loadLearned();
        CURRENT_HISTORY = entry.id;
        // Itself included: a reading that already became a shipment must say so.
        const others = (await loadHistory()).filter(e => sameShipment(e.shipment, entry.shipment) && (e.id !== entry.id || e.status !== 'gelezen'));
        const form = draftFrom(entry.reading);
        renderReview(entry.reading, form, { reused: entry, earlier: others });
        lookupVessel(entry.reading, form);
    }

    const fileToBase64 = f => new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
        r.onerror = () => reject(new Error('Kon ' + f.name + ' niet lezen'));
        r.readAsDataURL(f);
    });

    function busy(text) {
        const body = modal && modal.querySelector('[data-body]');
        if (body) body.innerHTML = `<div class="fsi-busy"><div class="fsi-spin"></div><div>${esc(text)}</div></div>`;
        const foot = modal && modal.querySelector('.fsi-foot');
        if (foot) foot.querySelectorAll('[data-read],[data-go]').forEach(b => { b.disabled = true; });
    }

    async function readDocuments(files, hashes) {
        await loadLearned();
        busy(`Gemini leest ${files.length === 1 ? 'het document' : files.length + ' documenten'}… (een scan van 10 pagina's duurt zo'n halve minuut, 20 pagina's een à twee minuten; laat dit tabblad open)`);
        let reading;
        try {
            const docs = await Promise.all(files.map(async f => ({
                base64: await fileToBase64(f), mimeType: f.type || 'application/pdf'
            })));
            reading = await ask('geminiShipment', { doc: { files: docs } });
        } catch (e) {
            const body = modal && modal.querySelector('[data-body]');
            if (body) body.innerHTML = `<div class="fsi-msg err">Lezen lukte niet: ${esc(e.message)}</div>`
                + (/sleutel|Gemini staat|toegang/i.test(e.message) ? '<p>Vul de Gemini-sleutel in onder Instellingen → Gemini (het icoon van de extensie → Instellingen).</p>' : '')
                + '<div style="margin-top:8px"><button type="button" class="fsi-btn fsi-btn-hot" data-read-again>Opnieuw lezen</button></div>'
                + manualHtml(true);
            const again = body && body.querySelector('[data-read-again]');
            if (again) again.onclick = () => readDocuments(files, hashes);
            wireManual(files, hashes);
            return;
        }
        await afterReading(reading, files, hashes);
    }
    async function afterReading(reading, files, hashes) {
        log('reading', reading);
        const fingerprints = await Promise.all(files.map(async f => ({
            name: f.name, size: f.size, hash: (hashes && hashes.get(f)) || await fileHash(f).catch(() => '')
        })));
        const earlier = (await loadHistory()).filter(e => sameShipment(e.shipment, shipmentOf(reading)));
        const entry = await rememberReading(fingerprints, reading);
        CURRENT_HISTORY = entry.id;
        const form = draftFrom(reading);
        renderReview(reading, form, { earlier });
        lookupVessel(reading, form);
    }

    /* ---------------------------------------------- reading -> review values */
    function draftFrom(r) {
        const c0 = (r.containers || [])[0] || {};
        const t = r.totals || {};
        const one = (r.containers || []).length <= 1;
        const pick = (a, b) => (a !== null && a !== undefined ? a : b);
        const carrierName = (r.carrier && r.carrier.name) || '';
        const scac = String((r.carrier && r.carrier.scac) || scacFor(carrierName) || '').toUpperCase();
        const mbl = withScac(r.billOfLading && r.billOfLading.number, scac);
        const port = p => (p && (p.unlocode || p.name)) || '';
        // UN/LOCODE -> name as printed, so a list that shows QINGDAO but not CNTAO still finds it
        const portNames = {};
        [r.portOfLoading, r.portOfDischarge, r.transhipmentPort, r.placeOfReceipt, r.placeOfDelivery].forEach(p => {
            if (p && p.unlocode && p.name) portNames[String(p.unlocode).replace(/\s+/g, '').toUpperCase()] = String(p.name).split(',')[0].trim();
        });
        const consignee = (r.consignee && r.consignee.name) || '';
        const notify = (r.notifyParty && r.notifyParty.name) || consignee;
        // name -> city, for the FitOn code (KUHN + DOR). The line's local office sits at the port of discharge.
        const cities = {};
        const podCity = String((r.portOfDischarge && r.portOfDischarge.name) || '').split(',')[0].trim();
        const lineCity = (LINE_CITY.find(([re]) => re.test(carrierName)) || [])[1];
        if (carrierName && (lineCity || podCity)) cities[fold(carrierName)] = lineCity || podCity;
        if (consignee) cities[fold(consignee)] = addressCity(r.consignee.address);
        if (r.notifyParty && r.notifyParty.name) cities[fold(notify)] = addressCity(r.notifyParty.address);
        const dest = r.placeOfDestination || {};
        const seal = c0.sealHealthCertificate || c0.sealBillOfLading || '';
        return {
            vessel: String((r.vessel && r.vessel.name) || '').toUpperCase(),
            voyage: (r.vessel && r.vessel.voyage) || '',
            pol: port(r.portOfLoading), pod: port(r.portOfDischarge),
            pot: port(r.transhipmentPort),
            etd: iso(r.shippedOnBoardDate) || '', eta: '',
            terminal: '',
            imo: '', callSign: '', flag: '',
            carrier: learnedCode('relation', carrierName) || carrierName,
            mbl, houseBl: (r.billOfLading && r.billOfLading.houseNumber) || mbl,
            freight: r.freightTerms === 'PREPAID' ? 'P' : r.freightTerms === 'COLLECT' ? 'C' : '',
            incoterm: String((r.incoterm && r.incoterm.code) || '').toUpperCase(),
            incotermPlace: String((r.incoterm && r.incoterm.place) || '').toUpperCase().replace(/,.*$/, '').trim(),
            client: learnedCode('relation', consignee) || consignee,
            consignee: learnedCode('relation', consignee) || consignee,
            notify: learnedCode('relation', notify) || notify,
            shipper: String((r.shipper && r.shipper.name) || '').toUpperCase(),
            reference: r.orderReference || '',
            placeOfReceipt: port(r.placeOfReceipt) || port(r.portOfLoading),
            placeOfDelivery: port(r.placeOfDelivery) || port(r.portOfDischarge),
            containerNr: String(c0.number || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(),
            containerType: containerType(c0.isoType),
            temperature: c0.temperatureC === null || c0.temperatureC === undefined ? '' : String(c0.temperatureC),
            ventilation: c0.ventilation === 'OPEN' ? 'Open' : c0.ventilation === 'CLOSED' ? 'Closed' : '',
            seal: String(seal).toUpperCase(),
            unload: learnedCode('unload', dest.name) || dest.name || '',
            packages: fmtNum(one ? pick(t.packages, c0.packages) : pick(c0.packages, t.packages)),
            packageType: packageCode((one ? t.packageType || c0.packageType : c0.packageType || t.packageType) || ''),
            gross: fmtNum(one ? pick(t.grossWeightKg, c0.grossWeightKg) : pick(c0.grossWeightKg, t.grossWeightKg)),
            net: fmtNum(one ? pick(t.netWeightKg, c0.netWeightKg) : pick(c0.netWeightKg, t.netWeightKg)),
            volume: fmtNum(one ? pick(t.volumeCbm, c0.volumeCbm) : pick(c0.volumeCbm, t.volumeCbm)),
            masterWeight: fmtNum(pick(t.grossWeightKg, c0.grossWeightKg)),
            masterVolume: fmtNum(pick(t.volumeCbm, c0.volumeCbm)),
            marks: String((r.goods && r.goods.marks) || '').toUpperCase(),
            description: String((r.goods && r.goods.description) || '').toUpperCase(),
            hsCode: String((r.goods && r.goods.hsCode) || '').replace(/\D/g, ''),
            origin: String((r.goods && r.goods.countryOfOrigin) || '').toUpperCase().slice(0, 2),
            // what the documents call them, for learning the FitOn codes
            _names: { carrier: carrierName, client: consignee, consignee, notify, unload: dest.name || '' },
            // Always, for these shipments: the depot comes with the delivery order.
            depot: DEPOT_DEFAULT, depotRef: DEPOT_DEFAULT,
            _ports: portNames,
            _cities: cities,
            _sealFrom: c0.sealHealthCertificate ? 'health certificate' : c0.sealBillOfLading ? 'bill of lading' : ''
        };
    }

    const DEPOT_DEFAULT = 'ZIE DELIVERY ORDER';
    const FIELDS = [
        { sec: 'Schip en reis', key: 'vessel', label: 'Vessel' },
        { sec: 'Schip en reis', key: 'voyage', label: 'Voyage Nr', hint: 'mag leeg blijven' },
        { sec: 'Schip en reis', key: 'pol', label: 'POL (UN/LOCODE)' },
        { sec: 'Schip en reis', key: 'pod', label: 'POD (UN/LOCODE)' },
        { sec: 'Schip en reis', key: 'etd', label: 'ETD laadhaven', type: 'date' },
        { sec: 'Schip en reis', key: 'eta', label: 'ETA loshaven', type: 'date' },
        { sec: 'Schip en reis', key: 'terminal', label: 'Discharge terminal', hint: 'zoekterm in FitOn' },
        { sec: 'Schip en reis', key: 'pot', label: 'POT (overslag)' },
        { sec: 'Schip (alleen als het nog niet in FitOn staat)', key: 'imo', label: 'IMO' },
        { sec: 'Schip (alleen als het nog niet in FitOn staat)', key: 'callSign', label: 'Callsign' },
        { sec: 'Schip (alleen als het nog niet in FitOn staat)', key: 'flag', label: 'Nationaliteit (ISO, bv. HK)' },
        { sec: 'Carrier en B/L', key: 'carrier', label: 'Carrier / Contractor / Shipping Agent', hint: 'FitOn-code of naam', name: 'carrier' },
        { sec: 'Carrier en B/L', key: 'mbl', label: 'Master BL (met SCAC)' },
        { sec: 'Carrier en B/L', key: 'houseBl', label: 'House BL' },
        { sec: 'Carrier en B/L', key: 'freight', label: 'Freight', type: 'select', options: [['', '-'], ['P', 'Prepaid'], ['C', 'Collect']] },
        { sec: 'Carrier en B/L', key: 'incoterm', label: 'Incoterm' },
        { sec: 'Carrier en B/L', key: 'incotermPlace', label: 'Incoterm place' },
        { sec: 'Partijen', key: 'client', label: 'Client', hint: 'FitOn-code of naam', name: 'client' },
        { sec: 'Partijen', key: 'consignee', label: 'Consignee', hint: 'FitOn-code of naam', name: 'consignee' },
        { sec: 'Partijen', key: 'notify', label: '1st Notify', hint: 'FitOn-code of naam', name: 'notify' },
        { sec: 'Partijen', key: 'reference', label: 'Client / consignee reference' },
        { sec: 'Partijen', key: 'shipper', label: 'Shipper' },
        { sec: 'Partijen', key: 'placeOfReceipt', label: 'Place of Receipt' },
        { sec: 'Partijen', key: 'placeOfDelivery', label: 'Place of Delivery' },
        { sec: 'Container', key: 'containerNr', label: 'Container Nr' },
        { sec: 'Container', key: 'containerType', label: 'Container Type (FitOn-code)', hint: 'bv. 40HC RF' },
        { sec: 'Container', key: 'temperature', label: 'Temperatuur °C' },
        { sec: 'Container', key: 'ventilation', label: 'Ventilation', type: 'select', options: [['', '-'], ['Open', 'Open'], ['Closed', 'Closed']] },
        { sec: 'Container', key: 'seal', label: 'Shipper Seal Nr' },
        { sec: 'Container', key: 'unload', label: 'Unload (koelhuis / magazijn)', hint: 'FitOn-code of naam', name: 'unload' },
        { sec: 'Lading', key: 'packages', label: 'Number of Packages' },
        { sec: 'Lading', key: 'packageType', label: 'Package (code)', hint: 'bv. CT, PX' },
        { sec: 'Lading', key: 'gross', label: 'Weight (bruto kg)' },
        { sec: 'Lading', key: 'net', label: 'Nett Weight (kg)' },
        { sec: 'Lading', key: 'volume', label: 'Volume (cbm)' },
        { sec: 'Depot', key: 'depot', label: 'Depot' },
        { sec: 'Depot', key: 'depotRef', label: 'Depot Reference' },
        { sec: 'Lading', key: 'hsCode', label: 'HS-code', hint: 'ter info: Customs Article wordt niet ingevuld' },
        { sec: 'Lading', key: 'origin', label: 'Country of Origin (ISO)' },
        { sec: 'Lading', key: 'marks', label: 'Marks and Numbers' },
        { sec: 'Lading', key: 'description', label: 'Goods Description', type: 'textarea', wide: true }
    ];

    let REVIEW = null;   // { reading, form, dirty:Set, vessel }

    function renderReview(reading, form, past) {
        if (!modal) return;
        REVIEW = { reading, form, dirty: new Set(), vessel: null };
        const body = modal.querySelector('[data-body]');
        const sections = [...new Set(FIELDS.map(f => f.sec))];
        const field = f => {
            const v = form[f.key] == null ? '' : form[f.key];
            const learnedHint = f.name && form._names[f.name] && form[f.key] !== form._names[f.name]
                ? `geleerd voor ${esc(form._names[f.name])} · <a href="#" data-forget="${f.key}" title="Deze code niet meer gebruiken voor deze naam">vergeten</a>` : '';
            const hint = learnedHint || f.hint || '';
            let input;
            if (f.type === 'select') {
                input = `<select data-k="${f.key}">${f.options.map(([val, lab]) => `<option value="${esc(val)}"${val === v ? ' selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
            } else if (f.type === 'textarea') {
                input = `<textarea data-k="${f.key}" rows="2">${esc(v)}</textarea>`;
            } else {
                input = f.type === 'date'
                    ? `<input data-k="${f.key}" data-date type="text" inputmode="numeric" placeholder="dd-mm-jjjj" value="${esc(nlDate(v) || v)}">`
                    : `<input data-k="${f.key}" type="text" value="${esc(v)}">`;
            }
            return `<div class="fsi-f${f.wide ? ' wide' : ''}" data-f="${f.key}"><label>${esc(f.label)}<span data-tag></span></label>${input}
                ${hint ? `<div class="fsi-hint">${hint}</div>` : '<div class="fsi-hint" data-hint></div>'}</div>`;
        };
        body.innerHTML = `
            ${pastHtml(past)}
            <div data-checks>${checksHtml(reading, form)}</div>
            <div class="fsi-msg info" data-vessel><div class="fsi-busy" style="padding:0"><div class="fsi-spin"></div>
              <div>Schip opzoeken via Google: IMO, callsign, vertrek, aankomst en terminal…</div></div></div>
            <details class="fsi-msg info" data-pastebox><summary style="cursor:pointer"><b>Scheepsgegevens plakken</b> — van MarineTraffic, VesselFinder, het vaarschema van de rederij of een AI-assistent</summary>
              <div style="margin-top:6px">Open de pagina van het schip, selecteer alles (Ctrl+A), kopieer (Ctrl+C) en plak het hier (Ctrl+V).
                IMO, callsign, vlag, ETA en terminal worden eruit gehaald.</div>
              <div style="margin-top:6px">Of laat een AI-assistent (ChatGPT, Claude, de Gemini-app) het opzoeken in de track &amp; trace van de rederij,
                op het B/L-nummer: met welk schip de container aankomt, op welke terminal en wanneer.
                <button type="button" class="fsi-btn fsi-btn-sm" data-ask-copy>Vraag kopiëren</button>, plak die daar, en plak het antwoord
                (<i>Vessel: … IMO: … ETA …</i>) hier. Dat antwoord wordt zonder Gemini-aanvraag gelezen, ook voyage en ETD.
                <span data-ask-msg></span></div>
              <div class="fsi-f" style="margin-top:6px"><textarea data-paste rows="4" placeholder="Plak hier de tekst van de pagina, of het antwoord van de AI-assistent"></textarea></div>
              <div style="margin-top:6px"><button type="button" class="fsi-btn fsi-btn-sm fsi-btn-hot" data-paste-go>Overnemen</button> <span data-paste-msg></span></div>
            </details>
            ${sections.map(s => `<div class="fsi-sec"><h4>${esc(s)}</h4><div class="fsi-grid">
                ${FIELDS.filter(f => f.sec === s).map(field).join('')}</div></div>`).join('')}`;
        body.querySelectorAll('[data-k]').forEach(inp => {
            inp.addEventListener('input', () => { form[inp.dataset.k] = readInput(inp); REVIEW.dirty.add(inp.dataset.k); });
            inp.addEventListener('change', () => {
                form[inp.dataset.k] = readInput(inp);
                REVIEW.dirty.add(inp.dataset.k);
                if (isDateInput(inp)) {
                    const bad = fromNl(inp.value) === null;
                    inp.style.borderColor = bad ? '#b91c1c' : '';
                    inp.title = bad ? 'Geen datum: schrijf dd-mm-jjjj' : '';
                    if (!bad) showInput(inp, form[inp.dataset.k]);
                }
            });
        });

        /* "vergeten": the code learned for this name is dropped, and every field
           that got it from that name shows the name again. */
        body.querySelectorAll('[data-forget]').forEach(a => {
            a.onclick = async e => {
                e.preventDefault();
                const f = FIELDS.find(x => x.key === a.dataset.forget);
                const name = f && form._names[f.name];
                if (!name) return;
                const kind = f.name === 'unload' ? 'unload' : 'relation';
                const code = learnedCode(kind, name);
                if (!confirm(`${code || 'De code'} niet meer gebruiken voor ${name}?`)) return;
                await forgetLearned(kind, name);
                FIELDS.filter(x => x.name && norm(form._names[x.name]) === norm(name) && (!code || form[x.key] === code)).forEach(x => {
                    form[x.key] = name;
                    REVIEW.dirty.add(x.key);
                    const inp = body.querySelector(`[data-k="${x.key}"]`);
                    if (inp) inp.value = name;
                    const h = body.querySelector(`[data-f="${x.key}"] .fsi-hint`);
                    if (h) h.textContent = 'vergeten: in FitOn wordt op de naam gezocht';
                });
            };
        });

        const pasteGo = body.querySelector('[data-paste-go]');
        if (pasteGo) pasteGo.onclick = () => pasteVessel(reading, form, body.querySelector('[data-paste]').value);
        const askCopy = body.querySelector('[data-ask-copy]');
        if (askCopy) askCopy.onclick = () => copyVesselQuestion(reading, form);

        const foot = modal.querySelector('.fsi-foot');
        foot.innerHTML = `<span class="fsi-note">Na <b>Aanmaken</b> drukt de extensie op Create [TE], vult P890 in, drukt op Create en vult daarna de rest.
            <b>Apply Changes</b> druk je zelf, na een laatste blik.</span>
            <button type="button" class="fsi-btn" data-close>Annuleren</button>
            <button type="button" class="fsi-btn fsi-btn-hot" data-go>Aanmaken in FitOn</button>`;
        foot.querySelector('[data-close]').onclick = closeModal;
        foot.querySelector('[data-go]').onclick = startPlan;
    }

    function pastHtml(past) {
        if (!past) return '';
        let html = '';
        if (past.reused) html += `<div class="fsi-msg info">Vorige lezing van ${when(past.reused.at)} gebruikt — geen nieuwe Gemini-aanvraag.</div>`;
        const earlier = past.earlier || [];
        if (earlier.length) {
            const made = earlier.find(e => e.status === 'aangemaakt');
            html += `<div class="fsi-msg ${made ? 'err' : 'warn'}"><b>${made ? 'Deze shipment is al aangemaakt.' : 'Deze shipment is al eerder ingelezen.'}</b><ul>`
                + earlier.slice(0, 4).map(e => `<li>${when(e.at)} — ${shipmentLabel(e)} — ${statusText(e)}</li>`).join('')
                + `</ul>${made ? 'Controleer in FitOn of hij er al staat voordat je opnieuw aanmaakt.' : ''}</div>`;
        }
        return html;
    }

    function checksHtml(r, form) {
        const warn = [], info = [];
        const cs = r.containers || [];
        if (cs.length > 1) warn.push(`Er staan ${cs.length} containers op de documenten (${cs.map(c => c.number).join(', ')}). Alleen de eerste wordt ingevuld; voeg de rest toe met de +-knop.`);
        if (!cs.length) warn.push('Geen container gevonden op de documenten.');
        const g = num(form.gross), n = num(form.net);
        if (g !== null && n !== null && n > g) warn.push(`Netto (${n} kg) is meer dan bruto (${g} kg).`);
        if (g !== null && n !== null && n < g * 0.5) warn.push(`Netto (${n} kg) is minder dan de helft van bruto (${g} kg): klopt dat?`);
        const t = r.totals || {}, c0 = cs[0] || {};
        if (cs.length === 1 && t.packages && c0.packages && t.packages !== c0.packages) warn.push(`Aantal colli verschilt: container ${c0.packages}, totaal ${t.packages}.`);
        if (!form.vessel) warn.push('Geen schip gevonden op de documenten.');
        if (!form.mbl) warn.push('Geen B/L-nummer gevonden.');
        if (form._sealFrom === 'bill of lading') info.push('Geen health certificate met sealnummer gevonden: de seal komt van de B/L.');
        if (form._sealFrom === 'health certificate') info.push('Sealnummer van het health certificate.');
        const owner = scacFor(form.vessel), issuer = scacFor(r.carrier && r.carrier.name);
        if (owner && issuer && owner !== issuer)
            info.push(`Het schip vaart onder een andere rederij dan die de B/L uitgaf (${esc(r.carrier.name)}); die laatste is de carrier.`);
        if ((r.documentsFound || []).length) info.push('Gelezen: ' + r.documentsFound.map(esc).join(', ') + ` (${esc(r._model || 'Gemini')}).`);
        return (warn.length ? `<div class="fsi-msg warn"><b>Nakijken</b><ul>${warn.map(w => `<li>${w}</li>`).join('')}</ul></div>` : '')
            + (info.length ? `<div class="fsi-msg info">${info.join('<br>')}</div>` : '');
    }

    /* ------------------------------------------------- vessel via Google */
    /* Vessels already looked up, so a second container on the same ship costs
       no search: IMO, call sign and flag for good (a ship keeps them), the
       voyage's departure, arrival and terminal for 12 hours. */
    const VESSEL_CACHE = 'shipmentVesselCache';
    const SCHEDULE_TTL = 12 * 3600 * 1000;
    const voyageKey = (form, q) => norm([form.voyage, q.pol, q.pod].join(' | '));
    async function cachedVessel(form, q) {
        const all = (await store.get(VESSEL_CACHE)) || {};
        const e = all[norm(form.vessel)];
        const trip = e && (e.voyages || {})[voyageKey(form, q)];
        if (!e || !trip || Date.now() - trip.at > SCHEDULE_TTL) return { entry: e || null, hit: null };
        return { entry: e, hit: Object.assign({}, e.ship, { departure: trip.departure, arrival: trip.arrival, notes: trip.notes,
            _sources: trip.sources || [], _cachedAt: trip.at }) };
    }
    async function rememberVessel(form, q, v, entry) {
        const all = (await store.get(VESSEL_CACHE)) || {};
        const key = norm(form.vessel);
        const old = entry || all[key] || {};
        const imo = String(v.imo || '').replace(/\D/g, '');
        const ship = imoValid(imo)
            ? { imo, callSign: v.callSign || null, flag: v.flag || null, mmsi: v.mmsi || null, operator: v.operator || null }
            : old.ship || null;
        const voyages = {};
        Object.entries(old.voyages || {}).forEach(([k, t]) => { if (Date.now() - t.at < 14 * 86400e3) voyages[k] = t; });
        voyages[voyageKey(form, q)] = { departure: v.departure || null, arrival: v.arrival || null, notes: v.notes || null,
            sources: v._sources || [], at: Date.now() };
        all[key] = { ship, voyages, at: Date.now() };
        await store.set(VESSEL_CACHE, all);
    }

    /* A key that cannot search at all (no Gemini 2.5, no Search allowance on
       Gemini 3 without billing): remembered for a week, so the next shipments
       do not spend a request to hear it again. Billing switched on, or "Toch
       zoeken", and it is tried again. */
    const SEARCH_OFF = 'shipmentSearchOff';
    async function searchOff() {
        const off = await store.get(SEARCH_OFF);
        if (!off || Date.now() - off.at > 7 * 86400e3) return null;
        const g = (await store.get('gemini')) || {};
        return g.billing ? null : off;
    }
    function showSearchOff(box, reason, reading, form) {
        if (!box()) return;
        box().outerHTML = `<div class="fsi-msg info" data-vessel><b>Schip niet opgezocht</b> — zoeken via Google kan niet met een sleutel
            zonder facturering. Plak de gegevens hieronder, vul ze zelf in, of laat ze leeg.
            <details style="margin-top:4px"><summary style="cursor:pointer;font-size:11px">Waarom</summary><div style="font-size:11px">${esc(reason)}</div></details>
            <div style="margin-top:6px"><button type="button" class="fsi-btn fsi-btn-sm" data-retry>Toch zoeken</button></div></div>`;
        const again = box() && box().querySelector('[data-retry]');
        if (again) again.onclick = () => lookupVessel(reading, form, true);
    }

    async function lookupVessel(reading, form, fresh) {
        const box = () => modal && modal.querySelector('[data-vessel]');
        if (!form.vessel) { if (box()) box().remove(); return; }
        const q = {
            vessel: form.vessel, voyage: form.voyage,
            carrier: reading.carrier && reading.carrier.name,
            pol: reading.portOfLoading && [reading.portOfLoading.name, reading.portOfLoading.unlocode].filter(Boolean).join(' '),
            pod: reading.portOfDischarge && [reading.portOfDischarge.name, reading.portOfDischarge.unlocode].filter(Boolean).join(' '),
            shippedOnBoard: reading.shippedOnBoardDate, today: today()
        };
        if (box()) box().outerHTML = `<div class="fsi-msg info" data-vessel><div class="fsi-busy" style="padding:0"><div class="fsi-spin"></div>
            <div>Schip opzoeken via Google: IMO, callsign, vertrek, aankomst en terminal…</div></div></div>`;
        let v;
        const known = await cachedVessel(form, q);
        const off = fresh ? null : await searchOff();
        try {
            if (known.hit && !fresh) v = known.hit;
            else if (off) { showSearchOff(box, off.reason, reading, form); return; }
            else {
                v = await ask('geminiVessel', { query: q });
                // IMO, call sign and flag do not change: what was found before fills a gap in a new answer.
                if (known.entry && known.entry.ship && !imoValid(String(v.imo || '').replace(/\D/g, ''))) Object.assign(v, known.entry.ship);
                await rememberVessel(form, q, v, known.entry);
                await store.del(SEARCH_OFF);
            }
        }
        catch (e) {
            if (!box()) return;
            if (/^Opzoeken via Google kan niet/.test(e.message)) {
                await store.set(SEARCH_OFF, { at: Date.now(), reason: e.message });
                showSearchOff(box, e.message, reading, form);
                return;
            }
            const quota = /^Gemini 429/.test(e.message);
            box().outerHTML = `<div class="fsi-msg warn" data-vessel><b>Schip opzoeken lukte niet.</b> ${esc(e.message.replace(/^Gemini 429:\s*/, ''))}
                ${quota ? '<br>Het lezen van de documenten lukte wel: dit gaat alleen over het opzoeken van het schip.' : ''}
                <br>Vul ETA, terminal en (voor een nieuw schip) IMO en callsign zelf in, laat ze leeg, of probeer het opnieuw.
                <div style="margin-top:6px"><button type="button" class="fsi-btn fsi-btn-sm" data-retry>Opnieuw zoeken</button></div></div>`;
            const again = box() && box().querySelector('[data-retry]');
            if (again) again.onclick = () => lookupVessel(reading, form, true);
            return;
        }
        log('vessel', v);
        if (!REVIEW || REVIEW.form !== form) return;     // another reading took over meanwhile
        REVIEW.vessel = v;
        const set = (key, value, why) => {
            if (blank(value) || REVIEW.dirty.has(key)) return;
            if (!blank(form[key]) && key !== 'eta' && key !== 'terminal') return;   // the documents win
            form[key] = value;
            showInput(modal.querySelector(`[data-k="${key}"]`), value);
            const f = modal.querySelector(`[data-f="${key}"]`);
            if (f) {
                f.classList.add('ai');
                const tag = f.querySelector('[data-tag]');
                if (tag) tag.innerHTML = '<span class="fsi-tag">Google</span>';
                const hint = f.querySelector('[data-hint]');
                if (hint && why) hint.textContent = why;
            }
        };
        const imo = String(v.imo || '').replace(/\D/g, '');
        const imoOk = imoValid(imo);
        if (imoOk) set('imo', imo);
        set('callSign', String(v.callSign || '').toUpperCase().replace(/\s+/g, '').slice(0, 10));
        set('flag', String(v.flag || '').toUpperCase().slice(0, 2));
        const arr = v.arrival || {}, dep = v.departure || {};
        if (iso(arr.date)) set('eta', arr.date, arr.actual ? 'aangekomen (actual)' : 'verwacht');
        if (arr.terminal) set('terminal', learnedCode('terminal', arr.terminal) || arr.terminal);
        if (iso(dep.date) && !form.etd) set('etd', dep.date, dep.actual ? 'vertrokken (actual)' : 'verwacht');

        const lines = [];
        lines.push(`<b>${esc(form.vessel)}</b>` + (imo ? ` · IMO ${esc(imo)} ${imoOk ? '✓ controlegetal klopt' : '✗ controlegetal klopt niet, niet gebruikt'}` : ' · IMO niet gevonden')
            + (v.callSign ? ` · callsign ${esc(v.callSign)}` : '') + (v.flag ? ` · vlag ${esc(v.flag)}` : '') + (v.operator ? ` · ${esc(v.operator)}` : ''));
        if (dep.date) lines.push(`Vertrek ${esc(q.pol || 'laadhaven')}: ${esc(nlDate(dep.date) || dep.date)}${dep.actual ? ' (actual)' : ''}`
            + (form.etd && iso(dep.date) && dep.date !== form.etd ? ` — op de B/L staat shipped on board ${esc(nlDate(form.etd))}; die is aangehouden` : ''));
        if (arr.date || arr.terminal) lines.push(`Aankomst ${esc(q.pod || 'loshaven')}: ${esc(nlDate(arr.date) || 'onbekend')}${arr.actual ? ' (actual)' : ''}${arr.terminal ? ' · terminal ' + esc(arr.terminal) : ''}`);
        else lines.push('Aankomst en terminal niet gevonden.');
        if (iso(arr.date) && form.etd && arr.date < form.etd) lines.push('<b>Let op:</b> de gevonden ETA ligt vóór de ETD.');
        if (v.notes) lines.push(esc(v.notes));
        const src = (v._sources || []).map(s => (s.uri ? `<a href="${esc(s.uri)}" target="_blank" rel="noopener">${esc(s.title)}</a>` : esc(s.title))).join(' · ');
        const when = v._cachedAt ? new Date(v._cachedAt).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
        const head = v._cachedAt
            ? `<b>Uit het geheugen</b> <span class="fsi-tag">gezocht ${esc(when)}</span> — geen zoekopdracht gebruikt`
            : '<b>Gevonden via Google</b> <span class="fsi-tag">controleer</span>';
        if (box()) box().outerHTML = `<div class="fsi-msg info" data-vessel>${head}<br>${lines.join('<br>')}`
            + (src ? `<br><span style="font-size:11px">Bronnen: ${src}</span>` : '<br><span style="font-size:11px">Geen bronnen meegegeven.</span>')
            + (v._cachedAt ? '<div style="margin-top:6px"><button type="button" class="fsi-btn fsi-btn-sm" data-retry>Opnieuw zoeken</button></div>' : '') + '</div>';
        const again = box() && box().querySelector('[data-retry]');
        if (again) again.onclick = () => lookupVessel(reading, form, true);
    }

    /* ------------------------------------------- vessel data pasted by hand
       What a person copied from a vessel page they opened themselves. The
       numbers that can be checked are read locally too: an IMO only counts
       with a valid check digit, and what the text plainly says beats Gemini's
       reading of it. */
    function localVesselFacts(text) {
        const t = String(text || '');
        const imo = (t.match(/\bIMO\b[^0-9\n]{0,20}(\d{7})\b/i) || [])[1] || '';
        const mmsi = (t.match(/\bMMSI\b[^0-9\n]{0,20}(\d{9})\b/i) || [])[1] || '';
        let callSign = ((t.match(/call\s*-?\s*sign\b[^A-Z0-9\n]{0,20}([A-Z0-9]{3,9})\b/i) || [])[1] || '').toUpperCase();
        if (UNKNOWN.test(callSign) || /^(FLAG|VLAG|MMSI|IMO|TYPE)$/.test(callSign)) callSign = '';   // "onbekend", an empty line
        return { imo: imoValid(imo) ? imo : '', mmsi, callSign };
    }

    /* The answer of an AI assistant (or a person) in the fixed shape the
       question below asks for: "Vessel: ...", "IMO: ...", "ETA Rotterdam:
       2026-12-02 (estimated)", "Terminal Rotterdam: ...". Read here, line by
       line, without a Gemini request. "onbekend" stays empty. null when the
       text is not in that shape (a copied web page goes to Gemini). */
    const UNKNOWN = /^(ONBEKEND|NIET BEKEND|UNKNOWN|N\.?\s?V\.?\s?T\.?|N\/?A|NULL|NONE|GEEN|-+|—|\?+)(?![A-Z0-9])/i;
    const FLAGS = {
        PANAMA: 'PA', LIBERIA: 'LR', 'MARSHALL ISLANDS': 'MH', MARSHALLEILANDEN: 'MH', 'HONG KONG': 'HK', HONGKONG: 'HK',
        SINGAPORE: 'SG', SINGAPOER: 'SG', MALTA: 'MT', BAHAMAS: 'BS', 'BAHAMA S': 'BS', CYPRUS: 'CY', GREECE: 'GR', GRIEKENLAND: 'GR',
        CHINA: 'CN', PORTUGAL: 'PT', MADEIRA: 'PT', DENMARK: 'DK', DENEMARKEN: 'DK', NETHERLANDS: 'NL', 'THE NETHERLANDS': 'NL',
        NEDERLAND: 'NL', GERMANY: 'DE', DUITSLAND: 'DE', 'UNITED KINGDOM': 'GB', UK: 'GB', 'VERENIGD KONINKRIJK': 'GB',
        'ISLE OF MAN': 'IM', NORWAY: 'NO', NOORWEGEN: 'NO', BELGIUM: 'BE', BELGIE: 'BE', FRANCE: 'FR', FRANKRIJK: 'FR',
        ITALY: 'IT', ITALIE: 'IT', SPAIN: 'ES', SPANJE: 'ES', JAPAN: 'JP', 'SOUTH KOREA': 'KR', KOREA: 'KR', 'ZUID KOREA': 'KR',
        TAIWAN: 'TW', 'ANTIGUA AND BARBUDA': 'AG', 'ANTIGUA BARBUDA': 'AG', 'ANTIGUA EN BARBUDA': 'AG', BERMUDA: 'BM',
        GIBRALTAR: 'GI', 'CAYMAN ISLANDS': 'KY', BARBADOS: 'BB', BELIZE: 'BZ', 'SAINT VINCENT AND THE GRENADINES': 'VC',
        'ST VINCENT AND THE GRENADINES': 'VC', 'SAINT VINCENT': 'VC', 'COOK ISLANDS': 'CK', PALAU: 'PW', VANUATU: 'VU', TOGO: 'TG',
        COMOROS: 'KM', TANZANIA: 'TZ', 'SIERRA LEONE': 'SL', CAMEROON: 'CM', GABON: 'GA', INDIA: 'IN', INDONESIA: 'ID',
        MALAYSIA: 'MY', MALEISIE: 'MY', VIETNAM: 'VN', 'VIET NAM': 'VN', THAILAND: 'TH', PHILIPPINES: 'PH', FILIPIJNEN: 'PH',
        TURKEY: 'TR', TURKIYE: 'TR', TURKIJE: 'TR', RUSSIA: 'RU', RUSLAND: 'RU', 'UNITED STATES': 'US', USA: 'US',
        SWEDEN: 'SE', ZWEDEN: 'SE', FINLAND: 'FI', IRELAND: 'IE', IERLAND: 'IE', LUXEMBOURG: 'LU', LUXEMBURG: 'LU'
    };
    function flagCode(v) {
        const n = norm(String(v || '').replace(/\(.*?\)/g, ' '));
        if (/^[A-Z]{2}$/.test(n)) return n;
        const code = (String(v || '').match(/\(([A-Z]{2})\)/) || [])[1];
        return FLAGS[n] || code || '';
    }
    function pastedDate(v) {
        const s = String(v || '');
        let m = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
        let d = m ? [m[1], m[2], m[3]] : null;
        if (!d && (m = s.match(/\b(\d{1,2})[-./](\d{1,2})[-./](\d{4})\b/))) d = [m[3], m[2], m[1]];
        if (!d) return null;
        const out = `${d[0]}-${d[1].padStart(2, '0')}-${d[2].padStart(2, '0')}`;
        const t = new Date(out + 'T00:00:00Z');
        if (isNaN(t) || t.toISOString().slice(0, 10) !== out) return null;
        const actual = /\b(actual|actueel|werkelijk|daadwerkelijk|ATA|ATD|aangekomen|vertrokken|arrived|departed|sailed)\b/i.test(s)
            && !/\b(estimated|verwacht|geschat|gepland|planned|expected)\b/i.test(s);
        const estimated = /\b(estimated|verwacht|geschat|gepland|planned|expected)\b/i.test(s);
        return { date: out, actual: actual ? true : estimated ? false : null };
    }
    const LABEL_AHEAD = /\s+(?=(?:IMO|MMSI|Call ?-?Sign|Flag|Vlag|Voyage|Reis|ETD|ETA|ATD|ATA|Vertrek|Aankomst|Terminal|Bronnen|Sources?)\b[^:\n]{0,40}:)/gi;
    function structuredVesselFacts(text) {
        const t = String(text || '');
        // A copied web page is long and in its own words: Gemini reads that.
        if (t.split(/\n/).filter(l => l.trim()).length > 30) return null;
        let f = structuredLines(t.split(/\r?\n/));
        // The whole answer on one line ("Vessel: X IMO: 1234567 MMSI: ..."): split before each label.
        if (!f) f = structuredLines(t.replace(LABEL_AHEAD, '\n').split(/\n/));
        return f;
    }
    function structuredLines(lines) {
        const out = { port: {}, sources: [] };
        let seen = 0;
        lines.forEach(raw => {
            const line = raw.replace(/[*_`#>]/g, '').replace(/^\s*[-•]\s*/, '');
            const m = line.match(/^\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 .,'()\/-]{0,60}?)\s*[:：]\s*(.*?)\s*$/);
            if (!m || /^https?$/i.test(m[1])) return;
            const label = m[1].trim(), value = m[2].replace(/^\(.*\)$/, '').trim();   // an unfilled "(JJJJ-MM-DD, ...)"
            const empty = !value || UNKNOWN.test(value);
            let k, port = '', g;
            if (/^(vessel|vessel name|ship|schip|scheepsnaam|naam schip)$/i.test(label)) k = 'vessel';
            else if (/^imo( ?(number|nummer|nr|no)\.?)?$/i.test(label)) k = 'imo';
            else if (/^mmsi$/i.test(label)) k = 'mmsi';
            else if (/^(call ?-?sign|roepletters|roepnaam)$/i.test(label)) k = 'callSign';
            else if (/^(flag|flag state|vlag|vlaggenstaat|nationaliteit)$/i.test(label)) k = 'flag';
            else if (/^(voyage|voyage ?(nr|no|number)\.?|reis|reisnummer)$/i.test(label)) k = 'voyage';
            else if ((g = label.match(/^(etd|atd|vertrek|departure)\b\s*(.*)$/i))) { k = 'etd'; port = g[2]; }
            else if ((g = label.match(/^(eta|ata|aankomst|arrival)\b\s*(.*)$/i))) { k = 'eta'; port = g[2]; }
            else if ((g = label.match(/^((discharge |los)?terminal)\b\s*(.*)$/i))) { k = 'terminal'; port = g[3]; }
            else if (/^(bronnen|bron|sources?)$/i.test(label)) { seen++; return; }
            else return;
            seen++;
            if (!(k in out.port)) out.port[k] = port.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
            if (empty || out[k]) return;
            if (k === 'etd' || k === 'eta') {
                const d = pastedDate(value);
                if (!d) out.badDate = true;            // a date this reader does not know: Gemini reads it
                else if (/^(ATA|ATD)\b/i.test(label)) d.actual = true;
                out[k] = d;
            } else out[k] = value.replace(/\s+\((?:estimated|verwacht|actual)\)$/i, '').trim();
        });
        if (seen < 4 || out.badDate) return null;
        out.sources = [...new Set((lines.join('\n').match(/https?:\/\/[^\s)<>"'\]]+/g) || []).map(u => u.replace(/[.,;]+$/, '')))];
        const imoRaw = String(out.imo || '').replace(/\D/g, '');
        const callSign = String(out.callSign || '').toUpperCase().replace(/\s+/g, '');
        return {
            vessel: out.vessel || '', imoRaw, imo: imoValid(imoRaw) ? imoRaw : '',
            mmsi: /^\d{9}$/.test(String(out.mmsi || '').replace(/\s/g, '')) ? String(out.mmsi).replace(/\s/g, '') : '',
            callSign: /^[A-Z0-9]{3,10}$/.test(callSign) ? callSign : '',
            flagRaw: out.flag || '', flag: flagCode(out.flag),
            voyage: out.voyage || '', etd: out.etd || null, eta: out.eta || null, terminal: out.terminal || '',
            port: out.port, sources: out.sources
        };
    }
    /* "Rotterdam" in a label against "ROTTERDAM NLRTM" from the documents. No port on either side: no objection. */
    function samePort(label, ref) {
        const a = norm(label), b = norm(ref);
        if (!a || !b) return true;
        if (b.includes(a) || a.includes(b)) return true;
        const bw = b.split(' ');
        return a.split(' ').some(w => w.length >= 4 && bw.includes(w));
    }
    const sameShip = (a, b) => !a || !b || norm(a) === norm(b) || norm(a).includes(norm(b)) || norm(b).includes(norm(a));

    /* The question for an AI assistant, for this shipment, asking for the
       shape structuredVesselFacts reads. It starts from the B/L number in the
       carrier's own track & trace, which knows the ship that actually brings
       the container in (after a transhipment not the one on the B/L), where
       it is discharged and when. */
    const TRACKING_SITE = { ONEY: 'one-line.com', MAEU: 'maersk.com', MEDU: 'msc.com', CMDU: 'cma-cgm.com', HLCU: 'hapag-lloyd.com',
        EGLV: 'evergreen-line.com / shipmentlink.com', COSU: 'lines.coscoshipping.com', YMLU: 'yangming.com', HDMU: 'hmm21.com',
        ZIMU: 'zim.com', OOLU: 'oocl.com', WHLC: 'wanhai.com', PCIU: 'pilship.com', SUDU: 'hamburgsud.com' };
    function vesselQuestion(reading, form) {
        const title = s => String(s || '').toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (x, a, b) => a + b.toUpperCase());
        const port = p => {
            p = p || {};
            const name = title(String(p.name || '').split(',')[0].trim());
            return { name: name || String(p.unlocode || '').toUpperCase(), code: String(p.unlocode || '').toUpperCase() };
        };
        const pol = port(reading.portOfLoading), pod = port(reading.portOfDischarge), pot = port(reading.transhipmentPort);
        const polName = pol.name || 'laadhaven', podName = pod.name || 'loshaven';
        const withCode = p => p.name + (p.code && p.code !== p.name ? ` (${p.code})` : '');
        const carrier = (reading.carrier && reading.carrier.name) || '';
        const scac = String((reading.carrier && reading.carrier.scac) || scacFor(carrier) || '').toUpperCase();
        const site = TRACKING_SITE[scac] || '';
        const line = carrier || 'de rederij';
        const bl = String(form.mbl || withScac(reading.billOfLading && reading.billOfLading.number, scac) || '').trim();
        const boxes = (reading.containers || []).map(c => cleanId(c.number)).filter(Boolean);
        const rotterdam = /RTM|ROTTERDAM/i.test(pod.code + ' ' + pod.name);
        const shipped = form.vessel ? `${form.vessel}${form.voyage ? `, voyage ${form.voyage}` : ''}` : '';
        return [
            `Zoek op de website van ${line}${site ? ` (${site})` : ''}, in de track & trace (cargo tracking), op B/L-nummer ${bl || '(zie de B/L)'}`
                + `${boxes.length ? ` (container${boxes.length > 1 ? 's' : ''} ${boxes.join(', ')})` : ''}:`,
            `- met welk schip de container${boxes.length > 1 ? 's' : ''} in ${withCode(pod.name ? pod : { name: podName, code: '' })} aankomt,`,
            `- op welke terminal in ${podName} de container wordt gelost,`,
            `- en wanneer (de geplande of werkelijke datum van aankomst of lossing in ${podName}).`,
            '',
            `Op de B/L staat ${shipped ? `het schip ${shipped}` : 'een schip'}, vanaf ${withCode(pol.name ? pol : { name: polName, code: '' })}`
                + `${pot.name ? `, met overslag in ${withCode(pot)}` : ''}. Gaat de container onderweg over op een ander schip, geef dan het schip`
                + ` van de laatste etappe: het schip dat naar ${podName} vaart.`,
            '',
            `Zoek daarna van dát inkomende schip de scheepsgegevens op (IMO, MMSI, call sign, vlag), bij VesselFinder of MarineTraffic,`
                + ` ${rotterdam ? 'de Port of Rotterdam' : `de havenautoriteit van ${podName}`}, of het vessel schedule van de terminal.`
                + ' De voyage is die van dat schip naar ' + podName + '.',
            '',
            'Geef alleen wat een bron echt vermeldt. Weet je iets niet zeker, schrijf dan "onbekend". Schat of bereken niets zelf, ook niet de ETA uit de vaartijd.',
            '',
            'Antwoord precies in dit formaat, zonder verdere tekst ervoor:',
            '',
            `Vessel: (het schip dat de container naar ${podName} brengt)`,
            'IMO:',
            'MMSI:',
            'Call Sign:',
            'Flag:',
            `Voyage: (de reis van dat schip naar ${podName})`,
            `ETD ${polName}: (JJJJ-MM-DD, vertrek van de container uit ${polName}, en of het actual of estimated is)`,
            `ETA ${podName}: (JJJJ-MM-DD, aankomst of lossing in ${podName} volgens de track & trace, en of het actual of estimated is)`,
            `Terminal ${podName}: (de terminal waar de container wordt gelost${rotterdam ? ', bijvoorbeeld Euromax, ECT Delta, APM Terminals Maasvlakte II of Rotterdam World Gateway' : ''})`,
            'Bronnen: (de links die je hebt gebruikt, met de datum van de informatie)'
        ].join('\n');
    }
    async function copyVesselQuestion(reading, form) {
        const msg = modal && modal.querySelector('[data-ask-msg]');
        const q = vesselQuestion(reading, form);
        try {
            await navigator.clipboard.writeText(q);
            if (msg) { msg.textContent = 'Gekopieerd.'; msg.style.color = '#15803d'; }
        } catch (e) {
            // No clipboard (permission, page not focused): show it to copy by hand.
            if (msg) msg.innerHTML = `<textarea readonly rows="6" style="width:100%;margin-top:4px">${esc(q)}</textarea>`;
            const ta = msg && msg.querySelector('textarea');
            if (ta) { ta.focus(); ta.select(); }
        }
    }

    async function pasteStructured(reading, form, q, f, say) {
        const got = [], notes = [];
        // The question asks for the ship that brings the container in: after a
        // transhipment that is another ship than the one on the B/L, and its voyage.
        const otherShip = f.vessel && !UNKNOWN.test(f.vessel) && !sameShip(f.vessel, form.vessel);
        if (otherShip) {
            const onBl = form.vessel;
            putField(form, 'vessel', String(f.vessel).toUpperCase(), 'geplakt', onBl ? `op de B/L: ${onBl}` : '');
            got.push('schip ' + String(f.vessel).toUpperCase());
            if (onBl) notes.push(`ander schip dan op de B/L (${onBl}): overslag — het schip dat in de loshaven aankomt is overgenomen, controleer het`);
            q.vessel = form.vessel;
        }
        const when = d => nlDate(d.date) + (d.actual === true ? ' (actual)' : d.actual === false ? ' (verwacht)' : '');
        if (putField(form, 'imo', f.imo, 'geplakt', 'controlegetal klopt')) got.push('IMO ' + f.imo);
        else if (f.imoRaw) notes.push(`IMO ${f.imoRaw} heeft een verkeerd controlegetal — niet overgenomen`);
        if (putField(form, 'callSign', f.callSign, 'geplakt')) got.push('callsign ' + f.callSign);
        if (putField(form, 'flag', f.flag, 'geplakt', f.flagRaw && f.flagRaw !== f.flag ? f.flagRaw : '')) got.push('vlag ' + f.flag);
        else if (f.flagRaw) notes.push(`vlag "${f.flagRaw}" niet herkend — vul de ISO-code zelf in`);
        if (f.voyage && !UNKNOWN.test(f.voyage)) {
            if (blank(form.voyage) || otherShip) { if (putField(form, 'voyage', f.voyage, 'geplakt')) got.push('voyage ' + f.voyage); }
            else if (norm(form.voyage) !== norm(f.voyage)) notes.push(`voyage ${f.voyage} in het antwoord, ${form.voyage} van de documenten aangehouden`);
        } else if (otherShip && !blank(form.voyage)) notes.push(`voyage ${form.voyage} is die van het schip op de B/L — vul de voyage van het inkomende schip in`);
        const pol = q.pol || '', pod = q.pod || '';
        let dep = null, arr = null;
        if (f.etd && iso(f.etd.date)) {
            if (!samePort(f.port.etd, pol)) notes.push(`de ETD is voor ${f.port.etd}, niet voor ${pol} — niet overgenomen`);
            else {
                dep = f.etd;
                if (blank(form.etd)) {
                    if (putField(form, 'etd', f.etd.date, 'geplakt', f.etd.actual ? 'vertrokken (actual)' : 'verwacht')) got.push('ETD ' + when(f.etd));
                } else if (form.etd !== f.etd.date) notes.push(`ETD ${when(f.etd)} in het antwoord; op de B/L staat ${nlDate(form.etd)}, die is aangehouden`);
            }
        }
        if (f.eta && iso(f.eta.date)) {
            if (!samePort(f.port.eta, pod)) notes.push(`de ETA is voor ${f.port.eta}, niet voor de loshaven ${pod} — niet overgenomen`);
            else {
                arr = { date: f.eta.date, actual: f.eta.actual, terminal: null };
                if (putField(form, 'eta', f.eta.date, 'geplakt', f.eta.actual ? 'aangekomen (actual)' : 'verwacht')) got.push('ETA ' + when(f.eta));
                if (form.etd && f.eta.date < form.etd) notes.push('let op: de ETA ligt vóór de ETD');
            }
        }
        if (f.terminal) {
            if (!samePort(f.port.terminal, pod)) notes.push(`de terminal is in ${f.port.terminal}, niet in de loshaven — niet overgenomen`);
            else {
                arr = Object.assign(arr || { date: null, actual: null }, { terminal: f.terminal });
                if (putField(form, 'terminal', learnedCode('terminal', f.terminal) || f.terminal, 'geplakt')) got.push('terminal ' + f.terminal);
            }
        }
        // Remembered like a lookup, so the next container on this ship needs nothing.
        if (f.imo || dep || arr) {
            const sources = f.sources.length
                ? f.sources.map(u => ({ title: u.replace(/^https?:\/\/(www\.)?/, '').split('/')[0], uri: u }))
                : [{ title: 'geplakt', uri: '' }];
            await rememberVessel(form, q, { imo: f.imo, callSign: f.callSign || null, flag: f.flag || null, mmsi: f.mmsi || null,
                departure: dep, arrival: arr, _sources: sources }).catch(() => {});
        }
        const extra = notes.length ? '<br><span style="color:#b45309">' + notes.map(esc).join('<br>') + '</span>' : '';
        if (!got.length) say('Niets bruikbaars gevonden in het antwoord (alles "onbekend"?).' + extra, 'err');
        else say('Overgenomen, zonder Gemini-aanvraag: ' + got.map(esc).join(', ') + '.' + extra, 'ok');
    }
    function putField(form, key, value, tag, hint) {
        if (blank(value) || !modal) return false;
        form[key] = value;
        if (REVIEW) REVIEW.dirty.add(key);
        showInput(modal.querySelector(`[data-k="${key}"]`), value);
        const f = modal.querySelector(`[data-f="${key}"]`);
        if (f) {
            f.classList.add('ai');
            const tg = f.querySelector('[data-tag]');
            if (tg) tg.innerHTML = `<span class="fsi-tag">${esc(tag)}</span>`;
            const h = f.querySelector('[data-hint]');
            if (h && hint) h.textContent = hint;
        }
        return true;
    }
    async function pasteVessel(reading, form, text) {
        const say = (html, tone) => {
            const m = modal && modal.querySelector('[data-paste-msg]');
            if (m) { m.innerHTML = html; m.style.color = tone === 'err' ? '#b91c1c' : tone === 'ok' ? '#15803d' : ''; }
        };
        if (String(text || '').trim().length < 20) { say('Plak eerst de tekst van de pagina.', 'err'); return; }
        const q = {
            vessel: form.vessel, voyage: form.voyage,
            pol: reading.portOfLoading && [reading.portOfLoading.name, reading.portOfLoading.unlocode].filter(Boolean).join(' '),
            pod: reading.portOfDischarge && [reading.portOfDischarge.name, reading.portOfDischarge.unlocode].filter(Boolean).join(' ')
        };
        const structured = structuredVesselFacts(text);
        if (structured) { await pasteStructured(reading, form, q, structured, say); return; }
        const local = localVesselFacts(text);
        say('Bezig met lezen…');
        let ai = {};
        let aiError = '';
        try { ai = (await ask('geminiVesselText', { text, query: q })) || {}; }
        catch (e) { aiError = e.message; }
        const named = String(ai.vesselName || '').trim();
        if (named && form.vessel && norm(named) !== norm(form.vessel) && !norm(named).includes(norm(form.vessel)) && !norm(form.vessel).includes(norm(named))) {
            say(`De geplakte tekst gaat over <b>${esc(named)}</b>, niet over ${esc(form.vessel)}. Niets overgenomen.`, 'err');
            return;
        }
        const aiImo = String(ai.imo || '').replace(/\D/g, '');
        const imo = local.imo || (imoValid(aiImo) ? aiImo : '');
        const callSign = local.callSign || String(ai.callSign || '').toUpperCase().replace(/\s+/g, '').slice(0, 10);
        const flag = String(ai.flag || '').toUpperCase().slice(0, 2);
        const got = [];
        if (putField(form, 'imo', imo, 'geplakt', 'controlegetal klopt')) got.push('IMO ' + imo);
        if (putField(form, 'callSign', callSign, 'geplakt')) got.push('callsign ' + callSign);
        if (/^[A-Z]{2}$/.test(flag) && putField(form, 'flag', flag, 'geplakt')) got.push('vlag ' + flag);
        if (iso(ai.eta) && putField(form, 'eta', ai.eta, 'geplakt', 'van de geplakte pagina')) got.push('ETA ' + nlDate(ai.eta));
        if (ai.terminal && putField(form, 'terminal', learnedCode('terminal', ai.terminal) || ai.terminal, 'geplakt')) got.push('terminal ' + ai.terminal);
        if (!iso(ai.eta) && ai.etaPort) got.push(`de ETA op die pagina is voor ${ai.etaPort}, niet voor de loshaven — niet overgenomen`);
        if (aiImo && !imoValid(aiImo) && !local.imo) got.push(`IMO ${aiImo} heeft een verkeerd controlegetal — niet overgenomen`);
        // Remembered like a lookup, so the next container on this ship needs nothing.
        if (imo || iso(ai.eta) || ai.terminal) {
            await rememberVessel(form, q, { imo, callSign, flag, mmsi: local.mmsi || ai.mmsi || null,
                arrival: iso(ai.eta) || ai.terminal ? { date: iso(ai.eta) || null, terminal: ai.terminal || null } : null,
                _sources: [{ title: 'geplakt', uri: '' }] }).catch(() => {});
        }
        if (!got.length) say(aiError ? `Niets gevonden in de tekst (${esc(aiError)}).` : 'Niets bruikbaars gevonden in de geplakte tekst.', 'err');
        else say('Overgenomen: ' + got.map(esc).join(', ') + (aiError ? ` (alleen wat zonder Gemini leesbaar was: ${esc(aiError)})` : '') + '.', 'ok');
    }

    /* ---------------------------------------------- Aanmaken: hand over to P890 */
    async function startPlan() {
        if (!REVIEW) return;
        const form = Object.assign({}, REVIEW.form);
        const badDates = [];
        modal.querySelectorAll('[data-k]').forEach(inp => {
            form[inp.dataset.k] = readInput(inp);
            if (isDateInput(inp) && fromNl(inp.value) === null) {
                const f = FIELDS.find(x => x.key === inp.dataset.k);
                badDates.push(`${f ? f.label : inp.dataset.k}: "${inp.value.trim()}"`);
            }
        });
        if (badDates.length) { alert('Deze datum klopt niet (schrijf dd-mm-jjjj):\n' + badDates.join('\n')); return; }
        const te = teButton();
        if (!te) { alert('De knop Create [TE] staat niet meer op deze pagina.'); return; }
        const plan = { id: newId(), at: Date.now(), values: form, claim: null, createPressedAt: 0, done: false, vesselSkip: false, historyId: CURRENT_HISTORY };
        await store.set(PLAN_KEY, plan);
        session.set(CLAIM, plan.id);
        closeModal();
        bar('Shipment inlezen', 'Create [TE] wordt ingedrukt…');
        te.click();
    }

    /* ======================================================================
       P890 - FILLING THE SHIPMENT
       ====================================================================== */
    const onP890 = () => !!($('P890_CONTAINER_NR') || $('P890_VESSEL_SEQ') || $('P890_CLIENT_RELATION_SEQ'));
    /* Has this shipment been created? The booking seq says so; only a page
       without that item falls back to the Apply Changes button. */
    function created() {
        const seq = $('P890_BOOKING_SEQ');
        if (seq) return !!String(seq.value || '').trim();
        return [...document.querySelectorAll('button[data-otel-label="SAVE"]')].some(shown);
    }
    function createButton() {
        const btns = [...document.querySelectorAll('button')].filter(shown);
        return btns.find(b => b.getAttribute('data-otel-label') === 'CREATE_BOOKING')
            || btns.find(b => b.getAttribute('data-otel-label') === 'CREATE')
            || btns.find(b => /^create$/i.test(buttonText(b)) && !/TRANSPORT/.test(b.getAttribute('data-otel-label') || ''));
    }

    /* Is this tab the one that runs the plan? Yes if it said so before (same
       tab, also after a reload). A fresh P890 opened in a new tab right after
       Aanmaken may take a plan nobody has taken yet. */
    async function myPlan() {
        const plan = await store.get(PLAN_KEY);
        if (!plan || plan.done || Date.now() - plan.at > PLAN_TTL) return null;
        const mine = session.get(CLAIM);
        if (mine === plan.id && plan.claim === tabId()) return plan;
        if (mine === plan.id && !plan.claim) { plan.claim = tabId(); await store.set(PLAN_KEY, plan); return plan; }
        if (!mine && !plan.claim && Date.now() - plan.at < CLAIM_WINDOW && !created()) {
            session.set(CLAIM, plan.id);
            plan.claim = tabId();
            await store.set(PLAN_KEY, plan);
            return plan;
        }
        return null;
    }
    function tabId() {
        let id = session.get('fsi-tab');
        if (!id) { id = newId(); session.set('fsi-tab', id); }
        return id;
    }
    const savePlan = plan => store.set(PLAN_KEY, plan);

    /* --------------------------------------------------- popup lists (LOV) */
    /* A FitOn list is a dialog with a search box, or a dropdown under the
       field (no box of its own). The field names it: aria-controls=
       "PopupLov_890_P890_CONTRACT_RELATION_SEQ_dlg". */
    function lovDialog(input) {
        const ctl = input && input.getAttribute('aria-controls');
        if (ctl) {
            // The field's own list, never another one that happens to be open.
            const el = document.getElementById(ctl);
            const own = el && (el.closest('.ui-dialog') || el);
            return own && shown(own) ? own : null;
        }
        const all = [...document.querySelectorAll('.a-PopupLOV-dialog, .ui-dialog')]
            .filter(d => shown(d) && d.querySelector('input, table, [role="option"], li[data-id]'));
        return all[all.length - 1] || null;
    }
    const lovSearchBox = dlg => dlg.querySelector('input.a-PopupLOV-search, .a-PopupLOV-searchBar input, input[type="search"], input[type="text"]');
    const lovMore = dlg => { const b = dlg.querySelector('.a-GV-loadMoreButton, .a-GV-loadMore button'); return b && shown(b) && !b.disabled ? b : null; };
    /* What the page showed when a list would not open or gave no answer: for
       whoever has to make it work on FitOn's real markup. */
    function lovDiag(input, id, dlg) {
        const attr = n => (n ? ['class', 'readonly', 'aria-controls', 'aria-expanded', 'role', 'type']
            .map(a => n.hasAttribute(a) ? `${a}="${String(n.getAttribute(a) || '').slice(0, 80)}"` : '').filter(Boolean).join(' ') : '');
        const ctl = input.getAttribute('aria-controls');
        const el = ctl ? document.getElementById(ctl) : null;
        const group = input.closest('.apex-item-group, .apex-item-wrapper, .t-Form-itemWrapper');
        const d = dlg || el;
        return [`${id}: <${input.tagName.toLowerCase()} ${attr(input)}>`,
            `knop ${$(id + '_lov_btn') ? id + '_lov_btn' : group && group.querySelector('button') ? 'in de groep: ' + attr(group.querySelector('button')) : 'geen'}`,
            ctl ? `lijst #${ctl}: ${el ? (shown(el) ? 'zichtbaar' : 'verborgen') + ' ' + attr(el) : 'niet op de pagina'}` : 'geen aria-controls',
            d ? `zoekvak: ${lovSearchBox(d) ? attr(lovSearchBox(d)) : 'geen'}; rijen: ${lovRows(d).length}` : '',
            d && lovRows(d)[0] ? `eerste rij: ${lovRows(d)[0].node.outerHTML.replace(/\s+/g, ' ').slice(0, 300)}` : '',
            `andere lijsten open: ${[...document.querySelectorAll('.a-PopupLOV-dialog, .ui-dialog')].filter(shown).map(x => '#' + (x.id || x.className.split(' ')[0])).join(', ') || 'geen'}`
        ].filter(Boolean).join(' | ');
    }
    async function openLov(input, id) {
        await sleep(300);
        const group = input.closest('.apex-item-group, .apex-item-wrapper, .t-Form-itemWrapper');
        const opener = $(id + '_lov_btn') || (group && group.querySelector('button')) || input;
        /* A real click is pointer down, mouse down, up and click: a list that
           opens on mousedown ignores a bare click(). */
        const press = node => {
            const r = node.getBoundingClientRect();
            const at = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
            try { node.dispatchEvent(new PointerEvent('pointerdown', at)); } catch (e) { /* no PointerEvent */ }
            node.dispatchEvent(new MouseEvent('mousedown', at));
            try { node.dispatchEvent(new PointerEvent('pointerup', at)); } catch (e) { /* no PointerEvent */ }
            node.dispatchEvent(new MouseEvent('mouseup', at));
            node.click();
        };
        const key = (k, code, extra) => ['keydown', 'keyup'].forEach(t => input.dispatchEvent(new KeyboardEvent(t, Object.assign({ key: k, code: k, keyCode: code, which: code, bubbles: true }, extra || {}))));
        const tries = [() => press(opener), () => { if (opener !== input) press(input); },
            () => { input.focus(); key('Enter', 13); }, () => { input.focus(); key('ArrowDown', 40, { altKey: true }); }];
        let dlg = null;
        for (const attempt of tries) {
            attempt();
            dlg = await waitFor(() => lovDialog(input), 3000, 150);
            if (dlg) break;
        }
        if (!dlg) return null;
        // the empty choice ("-") is there before the rows have come in
        await waitFor(() => lovSearchBox(dlg) || lovRows(dlg).some(r => /[A-Za-z]{3}/.test(r.text)), 6000, 150);
        await ajaxIdle(4000);
        return dlg;
    }
    function lovRows(dlg) {
        let rows = [...dlg.querySelectorAll('tr[data-id], li[data-id]')];
        if (!rows.length) rows = [...dlg.querySelectorAll('tbody tr')].filter(tr => tr.querySelector('td') && !tr.querySelector('th'));
        if (!rows.length) rows = [...dlg.querySelectorAll('[role="option"], li[data-return]')];
        return rows.filter(shown).map(tr => {
            const cells = [...tr.querySelectorAll('td, .a-IconList-itemLabel, .a-PopupLOV-itemLabel')]
                .map(c => (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
            const text = cells.length ? cells.join(' | ') : (tr.innerText || '').replace(/\s+/g, ' ').trim();
            return { node: tr, cells: cells.length ? cells : [text], text };
        }).filter(r => r.text);
    }
    function closeLov(dlg) {
        const host = dlg.closest('.ui-dialog') || dlg;
        const x = host.querySelector('.ui-dialog-titlebar-close');
        if (x) x.click();
        else dlg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, which: 27, bubbles: true }));
    }
    async function lovSearch(dlg, term) {
        const box = lovSearchBox(dlg);
        if (!box) return false;
        const go = () => {
            const btn = dlg.querySelector('.a-PopupLOV-doSearch, button[aria-label="Search"]');
            if (btn) btn.click();
            else ['keydown', 'keypress', 'keyup'].forEach(t => box.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', keyCode: 13, which: 13, bubbles: true })));
        };
        /* The list remembers its last search: the same term again shows the
           old rows, without a vessel created since. Search for nothing first. */
        if (norm(box.value) === norm(term)) {
            domSet(box, '');
            go();
            await sleep(250);
            await ajaxIdle(6000);
        }
        domSet(box, term);
        go();
        await sleep(250);
        await ajaxIdle(8000);
        await sleep(150);
        return true;
    }

    /* Only one clear answer is taken. score: 3 = exact, 2 = good, 1 = weak (taken only when it is the only row). */
    function choose(rows, score, firstOfEqual) {
        const scored = rows.map(r => ({ r, s: score(r) })).filter(x => x.s > 0);
        if (!scored.length) return null;
        const best = Math.max(...scored.map(x => x.s));
        const top = scored.filter(x => x.s === best);
        // Several rows of one terminal (ECT DELTA three times): any of them is it.
        if (top.length > 1 && firstOfEqual && best >= 2 && top.every(x => norm(x.r.cells[0]) === norm(top[0].r.cells[0]))) return top[0].r;
        if (top.length !== 1) return null;
        if (best < 2 && rows.length > 1) return null;
        return top[0].r;
    }

    async function pickLov(id, spec) {
        const input = $(id);
        if (!input) return { status: 'absent' };
        const hidden = $(id + '_HIDDENVALUE');
        const shownValue = () => String(input.value || '').trim();
        if (hidden && hidden.value && spec.same && spec.same(shownValue())) return { status: 'same', display: shownValue() };
        const tried = [];
        const shut = async dlg => { closeLov(dlg); await waitFor(() => !lovDialog(input), 3000, 100); };
        for (const term of spec.terms.filter(Boolean)) {
            if (lovDialog(input)) await shut(lovDialog(input));
            const dlg = await openLov(input, id);
            if (!dlg) {
                const debug = lovDiag(input, id, null);
                log('LOV did not open', debug);
                return { status: 'error', note: 'lijst ging niet open' + (tried.length ? ` (gezocht: ${tried.join('; ')})` : ''), debug };
            }
            let rows, hit;
            if (await lovSearch(dlg, term)) {
                rows = lovRows(dlg);
                hit = choose(rows, spec.score, spec.firstOfEqual);
            } else {
                // A dropdown without a search box: look through its rows, Show More included.
                for (let round = 0; round < 15; round++) {
                    rows = lovRows(dlg);
                    hit = choose(rows, spec.score, spec.firstOfEqual);
                    const more = !hit && lovMore(dlg);
                    if (!more) break;
                    const count = rows.length;
                    more.click();
                    if (!await waitFor(() => lovRows(dlg).length > count, 8000, 200)) break;
                }
            }
            if (!hit) {
                const near = spec.near ? spec.near(rows) : [];
                tried.push(`"${term}": ${near.length ? 'wel ' + near.join(', ')
                    : rows.length ? rows.slice(0, 4).map(r => r.cells[0]).join(', ') + (rows.length > 4 ? ' …' : '') : 'niets'}`);
                await shut(dlg);
                if (!lovSearchBox(dlg)) break;          // without a search box another term shows the same rows
                continue;
            }
            const before = hidden ? hidden.value : '';
            const cell = hit.node.querySelector('td') || hit.node;
            ['mousedown', 'mouseup', 'click'].forEach(t => cell.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })));
            let closed = await waitFor(() => !lovDialog(input), 2000, 100);
            if (!closed) {
                hit.node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, which: 13, bubbles: true }));
                closed = await waitFor(() => !lovDialog(input), 2000, 100);
            }
            if (!closed) { closeLov(dlg); return { status: 'error', note: 'rij kon niet worden gekozen' }; }
            await ajaxIdle(6000);
            const changed = !hidden || hidden.value !== before || (spec.same && spec.same(shownValue()));
            return changed ? { status: 'set', display: shownValue(), strength: spec.score(hit) } : { status: 'error', note: 'waarde bleef hetzelfde' };
        }
        const debug = lovDiag(input, id, lovDialog(input));
        log('LOV gave no answer', debug);
        return { status: 'notfound', note: tried.join('; '), debug };
    }

    /* Rotterdam terminals by what Google or a schedule may call them:
       pattern, FitOn name, what to type in the list. */
    const TERMINALS = [
        [/\bECT\b.*\bDELTA\b|\bDELTA\b.*\bECT\b|^DELTA (MARINE )?TERMINAL/, 'ECT DELTA', ['ECT DELTA', 'DELTA']],
        [/EUROMAX/, 'EUROMAX', ['EUROMAX']],
        [/\bRWG\b|ROTTERDAM WORLD GATEWAY|WORLD GATEWAY/, 'RWG', ['RWG', 'WORLD GATEWAY']],
        [/\bAPM\b.*(MAASVLAKTE|\bMV ?II\b|\bMVII\b|\bMV ?2\b|\bII\b)/, 'APM', ['APM', 'MAASVLAKTE']],
        [/\bAPM\b/, 'APM', ['APM']]
    ];

    const spec = {
        exact(name) {
            const n = norm(name);
            return { terms: [name], same: d => norm(d) === n,
                score: r => (r.cells.some(c => norm(c) === n) ? 3 : norm(r.text).includes(n) ? 1 : 0) };
        },
        /* A port by UN/LOCODE (CNTAO) and by name (QINGDAO): the list may show
           either. The code wins; the name counts when a row is called just that. */
        port(v, name) {
            const code = String(v || '').replace(/\s+/g, '').toUpperCase();
            const isCode = /^[A-Z]{2}[A-Z0-9]{3}$/.test(code);
            const n = norm(String(isCode ? name || '' : v).split(',')[0]);
            const re = isCode ? new RegExp('\\b' + code + '\\b') : null;
            // "NL RTM" written apart counts as the code too
            const reSplit = isCode ? new RegExp('\\b' + code.slice(0, 2) + '[ -]?' + code.slice(2) + '\\b') : null;
            const byCode = t => !!(re && (re.test(t.toUpperCase()) || reSplit.test(t.toUpperCase())));
            // ROTTERDAM itself beats ROTTERDAM MAASVLAKTE
            const byName = r => (!n ? 0 : r.cells.some(c => norm(c) === n) ? 2.5
                : r.cells.some(c => norm(c).startsWith(n + ' ')) ? 2 : norm(r.text).includes(n) ? 1 : 0);
            return { terms: [...new Set([isCode ? code : '', n].filter(Boolean))],
                same: d => byCode(String(d)) || (!!n && (norm(d) === n || norm(d).startsWith(n + ' '))),
                score: r => (byCode(r.text) ? 3 : byName(r)) };
        },
        /* city: where this party sits (from its address, or the port of
           discharge for the line's local office), for its FitOn code. */
        relation(v, city) {
            const raw = String(v || '').trim();
            const isCode = /^[A-Z0-9][A-Z0-9._&-]{1,14}$/.test(raw);
            // A one-word name (MAERSK) looks like a code too: an exact code wins, a row containing it is weak.
            if (isCode) return { terms: [raw], same: d => d.toUpperCase() === raw,
                score: r => (r.cells.some(c => c.toUpperCase() === raw) ? 3 : norm(r.text).includes(raw) ? 1 : 0) };
            const n = fold(raw), core = fold(nameTerms(raw)[1] || raw);
            const words = core.split(' ').filter(w => w.length >= 3);
            const codes = relationCodes(raw, city), prefixes = codePrefixes(raw);
            const codeCell = c => /^[A-Z0-9]{5,10}$/.test(String(c).trim().toUpperCase());
            const prefixed = r => r.cells.some(c => codeCell(c) && prefixes.some(p => c.trim().toUpperCase().startsWith(p)));
            return { terms: [...new Set([...codes, ...relationTerms(raw)].filter(Boolean))],
                same: d => codes.includes(String(d).trim().toUpperCase()),
                // rows that are only a code with the right first letters, to show when none fits
                near: rows => rows.filter(prefixed).slice(0, 6).map(r => r.cells[0]),
                score: r => {
                    if (r.cells.some(c => codes.includes(c.trim().toUpperCase()))) return 3;
                    const t = fold(r.text);
                    if (r.cells.some(c => fold(c) === n || fold(c) === core)) return 3;
                    if (t.includes(n) || t.includes(core) || (words.length > 1 && words.every(w => t.includes(w)))) return 2;
                    /* The first word alone is not this party: KUEHNE is also Kuehne + Nagel
                       (KUEHROT). Only a one-word name may match on it, and only as the one row.
                       A code with the right first letters alone (KUEH...) is never enough. */
                    return words.length === 1 && t.includes(words[0]) ? 1 : 0;
                } };
        },
        /* A discharge terminal as FitOn names it: "ECT Delta Marine Terminal"
           is ECT DELTA, and every row under ECT DELTA will do. Searched from
           the full name down to its first two words. */
        terminal(v) {
            const raw = String(v || '').trim();
            if (/^[A-Z0-9][A-Z0-9._&-]{1,14}$/.test(raw)) return spec.relation(raw);
            const n = norm(raw);
            const known = TERMINALS.find(([re]) => re.test(n));
            const base = known ? known[1] : '';
            const STOP = /^(TERMINAL|TERMINALS|MARINE|ROTTERDAM|THE|BV|B|V|PORT|PORTS|CONTAINER|CONTAINERS|HUTCHISON|CO|LTD|NV)$/;
            const words = n.split(' ').filter(w => w && !STOP.test(w));
            const shorter = [];
            for (let k = words.length; k >= 1; k--) if (k >= 2 || words[0].length >= 4) shorter.push(words.slice(0, k).join(' '));
            const names = [...new Set([base, ...shorter].filter(Boolean))];
            const terms = [...new Set([...(known ? known[2] : []), raw, ...shorter])].filter(t => t && t.length >= 2).slice(0, 5);
            return { terms, same: d => names.some(x => norm(d) === x || norm(d).startsWith(x + ' ')), firstOfEqual: true,
                score: r => {
                    const c = norm(r.cells[0]), t = norm(r.text);
                    if (names.some(x => c === x)) return 3;
                    // ECT DELTA BARGE under ECT DELTA: good, the shortest name wins
                    const hit = names.find(x => c.startsWith(x + ' ') || t.includes(x));
                    return hit ? 2 + hit.length / 100 - c.length / 10000 : 0;
                } };
        },
        words(v) {
            const raw = String(v || '').trim();
            const isCode = /^[A-Z0-9][A-Z0-9._&-]{1,14}$/.test(raw);
            if (isCode) return spec.relation(raw);
            const STOP = /^(TERMINAL|TERMINALS|ROTTERDAM|THE|BV|B|V|PORT|PORTS|CONTAINER|HUTCHISON|CO|LTD|GMBH|COLD|STORE|STORAGE|LOGISTICS|WAREHOUSE|NV)$/;
            const n = norm(raw);
            const key = n.split(' ').filter(w => w.length >= 2 && !STOP.test(w));
            return { terms: [...new Set([raw, key.slice(0, 2).join(' '), key[0]].filter(t => t && t.length >= 2))], same: () => false,
                score: r => { const t = norm(r.text); return t.includes(n) ? 3 : key.length && key.every(k => t.includes(k)) ? 2 : key[0] && t.includes(key[0]) ? 1 : 0; } };
        },
    };

    /* --------------------------------------------- plain items: text, list, radio, date */
    async function setText(id, value) {
        const node = $(id);
        if (!node) return { status: 'absent' };
        let v = String(value);
        const max = parseInt(node.getAttribute('maxlength') || '0', 10);
        if (max > 0 && v.length > max) v = v.slice(0, max);
        if (String(node.value) === v) return { status: 'same', display: v };
        const res = await apexSet(id, v);
        if (!res.ok || String(node.value) !== v) domSet(node, v);
        return String(node.value) === v ? { status: 'set', display: v } : { status: 'error', note: 'waarde kwam niet aan' };
    }
    async function setDate(id, isoDate) {
        const host = $(id);
        if (!host) return { status: 'absent' };
        const v = nlDate(isoDate);
        const input = $(id + '_input') || (host.tagName === 'INPUT' ? host : host.querySelector('input'));
        if (input && input.value === v) return { status: 'same', display: v };
        const res = await apexSet(id, v);
        if ((!res.ok || (input && input.value !== v)) && input) domSet(input, v);
        return !input || input.value === v ? { status: 'set', display: v } : { status: 'error', note: 'datum kwam niet aan' };
    }
    async function setSelect(id, test, label) {
        const node = $(id);
        if (!node || node.tagName !== 'SELECT') return { status: 'absent' };
        const hits = [...node.options].filter(o => o.value && test(o));
        if (hits.length !== 1) return { status: 'notfound', note: hits.length ? `${hits.length} keuzes voor ${label}` : `geen keuze voor ${label}` };
        const opt = hits[0];
        if (node.value === opt.value) return { status: 'same', display: opt.text };
        const res = await apexSet(id, opt.value);
        if (!res.ok || node.value !== opt.value) domSet(node, opt.value);
        await ajaxIdle(3000);
        return node.value === opt.value ? { status: 'set', display: opt.text } : { status: 'error', note: 'keuze kwam niet aan' };
    }
    /* The same choice as a popup list, on a page that draws the field as a
       plain dropdown (the new-shipment page lists contractors as EVERROT, KUHNDOR). */
    async function pickSelect(id, sp, label) {
        const node = $(id);
        const rows = [...node.options].filter(o => o.value).map(o => ({ node: o, cells: [o.text.trim()], text: o.text.trim() }));
        const hit = choose(rows, sp.score, sp.firstOfEqual);
        if (!hit) {
            const near = sp.near ? sp.near(rows) : [];
            return { status: 'notfound', note: near.length ? `geen keuze voor ${label}; wel ${near.join(', ')}` : `geen keuze voor ${label}` };
        }
        const res = await setSelect(id, o => o === hit.node, label);
        res.strength = sp.score(hit);
        return res;
    }
    async function setRadio(id, value) {
        const radios = [...document.querySelectorAll(`input[type="radio"][name="${id}"]`)];
        if (!radios.length) return { status: 'absent' };
        const target = radios.find(r => r.value.toLowerCase() === String(value).toLowerCase());
        if (!target) return { status: 'notfound', note: `geen keuze ${value}` };
        if (target.checked) return { status: 'same', display: target.getAttribute('data-display') || target.value };
        const res = await apexSet(id, target.value);
        if (!res.ok || !target.checked) target.click();
        return target.checked ? { status: 'set', display: target.getAttribute('data-display') || target.value } : { status: 'error', note: 'keuze kwam niet aan' };
    }

    /* A list of FitOn-planned dates (ETA / ETD select) is only used when one entry carries our date. */
    const dateForms = d => (iso(d) ? [nlDate(d), d, nlDate(d).replace(/-/g, '/'),
        `${d.slice(8)}-${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][Number(d.slice(5, 7)) - 1]}-${d.slice(0, 4)}`] : []);
    const hasDate = (text, d) => dateForms(d).some(f => String(text).toUpperCase().includes(f.toUpperCase()));

    /* An item found by the text of its label ("Depot", "Depot Reference"),
       for fields whose item name is not known here. */
    function idByLabel(re) {
        const label = [...document.querySelectorAll('label[for]')].find(l => re.test(String(l.innerText || l.textContent || '').replace(/\s+/g, ' ').trim()));
        const id = label && label.getAttribute('for');
        return id && $(id) ? id.replace(/_input$/, '') : '';
    }
    const isLovInput = node => !!node && node.tagName === 'INPUT' && (node.hasAttribute('aria-controls') || /popup-lov|popup_lov/.test(node.className) || !!$(node.id + '_lov_btn'));

    /* Every P890 item the plan can fill, in the order that respects the page's
       cascades: popup lists first (they refresh other lists), dates last (the
       ETA list's onchange rewrites the ETA date). when() leaves an item out. */
    function targets(v) {
        const T = [];
        const add = (id, label, kind, arg, extra) => T.push(Object.assign({ id, label, kind, arg }, extra || {}));
        const ports = v._ports || {};
        const port = code => spec.port(code, ports[String(code || '').replace(/\s+/g, '').toUpperCase()]);
        if (v.vessel) add('P890_VESSEL_SEQ', 'Vessel', 'lov', spec.exact(v.vessel), { vessel: true });
        if (v.pol) add('P890_LOAD_PORT_SEQ', 'POL', 'lov', port(v.pol));
        if (v.pod) add('P890_DISCHARGE_PORT_SEQ', 'POD', 'lov', port(v.pod));
        if (v.pot) add('P890_TRANSHIPMENT_PORT_SEQ', 'POT', 'lov', port(v.pot));
        if (v.placeOfReceipt) add('P890_LOAD_PORT_SEQ_1', 'Place of Receipt', 'lov', port(v.placeOfReceipt));
        if (v.placeOfDelivery) add('P890_DISCHARGE_PORT_SEQ_1', 'Place of Delivery', 'lov', port(v.placeOfDelivery));
        // The city only while the name is still the one from the documents (not edited to another party).
        const rel = name => spec.relation(name, (v._cities || {})[fold(name)] || '');
        if (v.carrier) {
            add('P890_CONTRACT_RELATION_SEQ', 'Contractor', 'lov', rel(v.carrier), { learn: ['relation', 'carrier'] });
            add('P890_CARRIER_RELATION_SEQ', 'Carrier', 'lov', rel(v.carrier), { learn: ['relation', 'carrier'] });
            add('P890_SHIP_AG_RELATION_SEQ', 'Shipping Agent', 'lov', rel(v.carrier), { learn: ['relation', 'carrier'] });
        }
        if (v.client) add('P890_CLIENT_RELATION_SEQ', 'Client', 'lov', rel(v.client), { learn: ['relation', 'client'] });
        if (v.consignee) add('P890_CONSIGNEE_RELATION_SEQ', 'Consignee', 'lov', rel(v.consignee), { learn: ['relation', 'consignee'] });
        if (v.notify) add('P890_NOTIFY_1_RELATION_SEQ', '1st Notify', 'lov', rel(v.notify), { learn: ['relation', 'notify'] });
        if (v.terminal) add('P890_TERMINAL_ADDRESS_SEQ', 'Discharge Terminal', 'lov', spec.terminal(v.terminal), { learn: ['terminal', 'terminal'] });
        if (v.unload) add('P890_UNLOADING_ADDRESS_SEQ', 'Unload', 'lov', spec.words(v.unload), { learn: ['unload', 'unload'] });
        // Customs Article is left alone: not used for these shipments.
        /* Depot and its reference: a list (take the row with that text) or a
           text field, whichever this page draws. */
        [['depot', 'Depot', /^depot\s*\*?$/i, ['P890_DEPOT_ADDRESS_SEQ', 'P890_DEPOT_SEQ', 'P890_DEPOT']],
         ['depotRef', 'Depot Reference', /^depot\s*ref(erence)?\.?\s*\*?$/i, ['P890_DEPOT_REFERENCE', 'P890_DEPOT_REF']]].forEach(([key, label, re, guesses]) => {
            const value = String(v[key] || '').trim();
            if (!value) return;
            const id = guesses.find(g => $(g)) || idByLabel(re);
            if (!id) return;
            const node = $(id);
            if (node.tagName === 'SELECT' || isLovInput(node)) add(id, label, 'lov', spec.exact(value));
            else add(id, label, 'text', value.toUpperCase());
        });

        if (v.incoterm) {
            const inco = o => optionCode(o) === codeOf(v.incoterm);
            add('P890_INCOTERM_SEQ', 'MBL Incoterm', 'select', inco);
            add('P890_INCOTERM_SEQ_1', 'Incoterm', 'select', inco);
        }
        if (v.containerType) add('P890_CONTAINER_TYPE_SEQ', 'Container Type', 'select', o => optionCode(o) === codeOf(v.containerType));
        if (v.packageType) add('P890_PACKAGE_PACKAGE_SEQ_1', 'Package', 'select', o => optionCode(o) === codeOf(v.packageType));
        if (v.origin) add('P890_ORIGIN_COUNTRY_SEQ', 'Country of Origin', 'select', o => optionCode(o) === codeOf(v.origin));
        if (v.freight) add('P890_PREPAID_COLLECT_FLAG', 'Prepaid / Collect', 'radio', v.freight);
        if (v.ventilation) add('P890_VENTILATION', 'Ventilation', 'radio', v.ventilation);

        const text = (id, label, value) => { if (!blank(value)) add(id, label, 'text', value); };
        text('P890_VOYAGE_NR', 'Voyage Nr', String(v.voyage || '').toUpperCase());
        text('P890_INCOTERM_CITY', 'Incoterm Place', v.incotermPlace);
        text('P890_INCOTERM_CITY_1', 'Incoterm City', v.incotermPlace);
        text('P890_MASTER_BL', 'Master BL', v.mbl);
        text('P890_MASTER_BL_WEIGHT_KG', 'Master BL weight', v.masterWeight || v.gross);
        text('P890_MASTER_BL_CBM', 'Master BL volume', v.masterVolume || v.volume);
        text('P890_CLIENT_REFERENCE', 'Client Reference', v.reference);
        text('P890_CONSIGNEE_REFERENCE', 'Consignee Reference', v.reference);
        text('P890_SHIPPER', 'Shipper', v.shipper);
        text('P890_HOUSE_BL', 'House BL', v.houseBl);
        text('P890_TEMPERATURE_C', 'Temperature', v.temperature);
        text('P890_CONTAINER_NR', 'Container Nr', v.containerNr);
        text('P890_SHIPPER_SEAL_NR', 'Shipper Seal Nr', v.seal);
        text('P890_CUSTOMS_DOCUMENT_NR', 'Customs Document Nr', v.mbl);
        text('P890_UNLOADING_REFERENCE', 'Unload Reference', v.reference);
        text('P890_NUMBER_OF_PACKAGES_1', 'Number of Packages', v.packages);
        text('P890_WEIGHT_KG', 'Weight', v.gross);
        text('P890_NETT_WEIGHT_KG', 'Nett Weight', v.net);
        text('P890_VOLUME_CBM', 'Volume', v.volume);
        text('P890_MARKS_AND_NUMBERS', 'Marks and Numbers', v.marks);
        text('P890_GOODS_DESCRIPTION', 'Goods Description', v.description);

        if (iso(v.eta)) add('P890_SCHEDULE_SEQ', 'ETA (planning)', 'select', o => hasDate(o.text, v.eta), { optional: true });
        if (iso(v.etd)) add('P890_PORT_SCHEDULE_SEQ', 'ETD (planning)', 'select', o => hasDate(o.text, v.etd), { optional: true });
        if (iso(v.etd)) add('P890_ETD', 'ETD', 'date', v.etd);
        if (iso(v.eta)) add('P890_ETA', 'ETA', 'date', v.eta);
        return T;
    }

    async function fillOne(t) {
        try {
            if (t.kind === 'lov' && $(t.id) && $(t.id).tagName === 'SELECT') return await pickSelect(t.id, t.arg, t.label);
            if (t.kind === 'lov') return await pickLov(t.id, t.arg);
            if (t.kind === 'select') return await setSelect(t.id, t.arg, t.label);
            if (t.kind === 'radio') return await setRadio(t.id, t.arg);
            if (t.kind === 'date') return await setDate(t.id, t.arg);
            return await setText(t.id, t.arg);
        } catch (e) {
            return { status: 'error', note: e.message };
        }
    }

    function mark(id, ok) {
        const node = $(id + '_CONTAINER') || $(id);
        if (!node) return;
        node.classList.remove('fsi-filled', 'fsi-missing');
        node.classList.add(ok ? 'fsi-filled' : 'fsi-missing');
    }

    /* Fill everything this page shows. Results are kept per item, so a second
       pass (after Create) only reports what changed and keeps what was done. */
    async function fillPage(plan, onlyVessel) {
        const v = plan.values;
        plan.results = plan.results || {};
        const list = targets(v).filter(t => (onlyVessel ? t.vessel : true));
        for (const t of list) {
            if (plan.vesselSkip && t.vessel) continue;
            const prev = plan.results[t.id];
            if (prev && prev.status === 'set' && t.kind === 'lov' && $(t.id + '_HIDDENVALUE') && $(t.id + '_HIDDENVALUE').value) continue;
            bar('Shipment invullen', `${esc(t.label)}…`, [{ label: 'Stoppen', run: stopPlan }]);
            let res = await fillOne(t);
            /* A vessel created a moment ago: the list may not show it yet.
               Fetch the list again and search again, twice at most. */
            for (let again = 0; t.vessel && plan.vesselCreatedAt && Date.now() - plan.vesselCreatedAt < 600000
                && (res.status === 'notfound' || res.status === 'error') && again < 2; again++) {
                bar('Shipment invullen', `${esc(t.label)}: het nieuwe schip opnieuw opzoeken…`, [{ label: 'Stoppen', run: stopPlan }]);
                if ($(t.id) && $(t.id).tagName === 'SELECT') await apexSet(t.id, null, null, 'refresh');
                await sleep(2000);
                await ajaxIdle(5000);
                res = await fillOne(t);
            }
            if (res.status === 'absent') continue;
            if (t.optional && res.status === 'notfound') continue;
            res.label = t.label;
            plan.results[t.id] = res;
            if (res.status === 'set' || res.status === 'same') {
                mark(t.id, true);
                // Only a clear match is remembered; a weak one (the only row) is used this once.
                if (t.learn && res.status === 'set' && t.kind === 'lov' && !(res.strength < 2) && !/^[A-Z0-9][A-Z0-9._&-]{1,14}$/.test(String(v[t.learn[1]] || '')))
                    await learn(t.learn[0], (v._names || {})[t.learn[1]] || v[t.learn[1]], res.display);
            } else {
                mark(t.id, false);
            }
            if (stopped) return;
        }
        await savePlan(plan);
    }

    /* running: a pass is busy. halted: the run waits for someone (a refused
       Create, a missing vessel, a Create button it cannot find) or for the page
       to leave after Create - the boot poll must not start it again meanwhile. */
    let running = false, stopped = false, halted = false;
    const resume = () => { halted = false; running = false; runP890(); };
    async function stopPlan() {
        stopped = true;
        halted = true;
        const plan = await store.get(PLAN_KEY);
        if (plan) {
            plan.done = true; plan.stopped = true; await savePlan(plan);
            const h = (await loadHistory()).find(e => e.id === plan.historyId);
            if (h && h.status !== 'aangemaakt') await updateHistory(plan.historyId, { status: 'gestopt' });
        }
        session.del(CLAIM);
        bar('Shipment inlezen', 'Gestopt. Wat al is ingevuld blijft staan; er is niets opgeslagen.');
    }

    async function runP890() {
        if (running || halted) return;
        running = true;
        const plan = await myPlan();
        if (!plan) { running = false; return; }
        stopped = false;
        try {
            await waitFor(() => $('P890_VESSEL_SEQ') || $('P890_CONTAINER_NR'), 10000, 200);
            await ajaxIdle(5000);
            await sleep(300);
            const isNew = !created();

            if (isNew && plan.createPressedAt) {
                // Create was pressed and the page came back without a shipment: FitOn refused it.
                const errs = pageErrors();
                halted = true;
                bar('Shipment niet aangemaakt', `<div class="fsi-msg err">FitOn maakte de shipment niet aan${errs.length ? ':<ul>' + errs.map(e => `<li>${esc(e)}</li>`).join('') + '</ul>' : '.'}</div>
                    Vul aan wat ontbreekt en druk zelf op <b>Create</b>; daarna vult de extensie de rest in.` + debugHtml(plan),
                    [{ label: 'Opnieuw invullen en Create', hot: true, run: async () => { plan.createPressedAt = 0; await savePlan(plan); resume(); } },
                     { label: 'Stoppen', run: stopPlan }]);
                wireDebug();
                return;
            }

            await fillPage(plan);
            if (stopped) return;

            const vesselRes = plan.results.P890_VESSEL_SEQ;
            if (plan.values.vessel && !plan.vesselSkip && vesselRes && vesselRes.status === 'notfound') {
                halted = true;
                await askForVessel(plan);
                return;
            }

            if (isNew) {
                const btn = createButton();
                if (!btn) {
                    halted = true;
                    bar('Shipment inlezen', 'Het eerste deel staat erin. Ik vind de knop <b>Create</b> niet: druk er zelf op, daarna vul ik de rest in.',
                        [{ label: 'Stoppen', run: stopPlan }]);
                    return;
                }
                plan.createPressedAt = Date.now();
                await savePlan(plan);
                halted = true;           // the page is about to leave
                bar('Shipment inlezen', 'Create wordt ingedrukt; daarna komt de rest…');
                btn.click();
                return;
            }

            plan.done = true;
            plan.bookingSeq = ($('P890_BOOKING_SEQ') || {}).value || '';
            await savePlan(plan);
            await updateHistory(plan.historyId, { status: 'aangemaakt', bookingSeq: plan.bookingSeq, createdAt: Date.now() });
            session.del(CLAIM);
            summary(plan);
            learnOnSave(plan);
        } finally {
            running = false;
        }
    }

    /* The lists that did not work, with what the page showed, to copy and send. */
    function debugHtml(plan) {
        const bad = Object.values(plan.results || {}).filter(r => r.debug && r.status !== 'set' && r.status !== 'same');
        if (!bad.length) return '';
        let version = '?';
        try { version = chrome.runtime.getManifest().version; } catch (e) { /* extension reloaded */ }
        const text = [`versie ${version} · pagina ${pageId() || '?'}`, ...bad.map(r => `${r.label}: ${r.note || r.status}\n  ${r.debug}`)].join('\n');
        return `<details style="margin-top:6px"><summary style="cursor:pointer;font-size:12px">Details van de lijsten die niet lukten</summary>
            <textarea readonly rows="5" style="width:100%;font-size:11px" data-debug>${esc(text)}</textarea>
            <button type="button" class="fsi-btn fsi-btn-sm" data-debug-copy>Kopiëren</button>
            <span style="font-size:11px">stuur dit naar wie de extensie onderhoudt</span></details>`;
    }
    function wireDebug() {
        const copy = document.querySelector('[data-debug-copy]');
        if (copy) copy.onclick = async () => {
            const ta = document.querySelector('[data-debug]');
            try { await navigator.clipboard.writeText(ta.value); copy.textContent = 'Gekopieerd'; } catch (e) { ta.focus(); ta.select(); }
        };
    }
    function summary(plan) {
        const rows = Object.entries(plan.results || {});
        const ok = rows.filter(([, r]) => r.status === 'set' || r.status === 'same');
        const bad = rows.filter(([, r]) => r.status !== 'set' && r.status !== 'same');
        const html = `<div class="fsi-msg ${bad.length ? 'warn' : 'ok'}">${ok.length} velden ingevuld${bad.length ? `, ${bad.length} niet` : ''}.
              Kijk de pagina na (groen = ingevuld, rood = niet gelukt) en druk op <b>Apply Changes</b>.</div>
            ${bad.length ? `<ul class="fsi-res">${bad.map(([, r]) => `<li class="no">✗ <b>${esc(r.label)}</b>: ${esc(r.note || (r.status === 'notfound' ? 'niet gevonden' : r.status))}</li>`).join('')}</ul>` : ''}
            <details style="margin-top:6px"><summary style="cursor:pointer;font-size:12px">Ingevuld</summary><ul class="fsi-res">
              ${ok.map(([, r]) => `<li class="ok">✓ ${esc(r.label)}${r.display ? ': ' + esc(r.display) : ''}</li>`).join('')}</ul></details>`
            + debugHtml(plan);
        bar('Shipment ingevuld', html);
        wireDebug();
    }

    /* What someone picks by hand before Apply Changes is the FitOn code for
       that name from now on. */
    function learnOnSave(plan) {
        const save = [...document.querySelectorAll('button[data-otel-label="SAVE"]')][0];
        if (!save || save.__fsiLearn) return;
        save.__fsiLearn = true;
        save.addEventListener('click', () => {
            const names = plan.values._names || {};
            const read = id => { const n = $(id); return n ? String(n.value || '').trim() : ''; };
            const pairs = [
                ['relation', names.carrier, read('P890_CARRIER_RELATION_SEQ')],
                ['relation', names.client, read('P890_CLIENT_RELATION_SEQ')],
                ['relation', names.consignee, read('P890_CONSIGNEE_RELATION_SEQ')],
                ['relation', names.notify, read('P890_NOTIFY_1_RELATION_SEQ')],
                ['unload', names.unload, read('P890_UNLOADING_ADDRESS_SEQ')],
                ['terminal', plan.values.terminal, read('P890_TERMINAL_ADDRESS_SEQ')]
            ];
            pairs.forEach(([kind, name, display]) => { if (name && display && display !== '-' && norm(name) !== norm(display)) learn(kind, name, display); });
        }, true);
    }

    /* ---------------------------------------- a vessel FitOn does not know */
    async function askForVessel(plan) {
        const v = plan.values;
        const task = await store.get(VESSEL_KEY);
        const pending = task && task.planId === plan.id && Date.now() - task.at < 3600 * 1000;
        const facts = [v.imo ? `IMO ${esc(v.imo)}` : 'IMO onbekend', v.callSign ? `callsign ${esc(v.callSign)}` : '', v.flag ? `vlag ${esc(v.flag)}` : '']
            .filter(Boolean).join(' · ');
        if (pending && task.state === 'failed') {
            bar('Schip aanmaken mislukt', `<div class="fsi-msg err">${esc(task.error || 'Vessel Control gaf een fout')}</div>`,
                [{ label: 'Opnieuw', hot: true, run: () => openVesselTab(plan, true) }, { label: 'Zonder schip verder', run: () => skipVessel(plan) }, { label: 'Stoppen', run: stopPlan }]);
            return;
        }
        bar('Schip staat niet in FitOn',
            `<b>${esc(v.vessel)}</b> staat nog niet in de lijst. ${facts}<br>
             Aanmaken opent Vessel Control in een nieuw tabblad, vult het schip in en drukt op Create. Daarna gaat het hier vanzelf verder.`
             + (pending && task.state !== 'created' ? '<div class="fsi-msg info" style="margin-top:6px">Wacht op Vessel Control…</div>' : ''),
            [{ label: 'Schip aanmaken', hot: true, run: () => openVesselTab(plan, false) },
             { label: 'Zonder schip verder', run: () => skipVessel(plan) },
             { label: 'Stoppen', run: stopPlan }]);
    }

    async function openVesselTab(plan, again) {
        const v = plan.values;
        const task = { id: newId(), planId: plan.id, at: Date.now(), state: 'pending',
            name: v.vessel, imo: imoValid(v.imo) ? String(v.imo).replace(/\D/g, '') : '', callSign: v.callSign || '', flag: v.flag || '' };
        await store.set(VESSEL_KEY, task);
        // Vessel Control's list (P578); its Create button gives a fresh form (P579).
        const url = pageUrl(578);
        const w = url ? window.open(url, '_blank') : null;
        bar('Schip aanmaken', (w ? 'Vessel Control is geopend in een nieuw tabblad; daar wordt op Create gedrukt.' : 'Open zelf <b>Vessel Control</b> in een ander tabblad; de extensie drukt daar op Create en vult het schip in.')
            + ' Zodra het schip er is, gaat het hier verder.', [{ label: 'Zonder schip verder', run: () => skipVessel(plan) }, { label: 'Stoppen', run: stopPlan }]);
        if (again) log('vessel task retried');
    }

    async function skipVessel(plan) {
        const fresh = await store.get(PLAN_KEY);
        const p = fresh && fresh.id === plan.id ? fresh : plan;
        p.vesselSkip = true;
        p.results = p.results || {};
        p.results.P890_VESSEL_SEQ = { status: 'notfound', label: 'Vessel', note: 'overgeslagen: kies het schip zelf' };
        await savePlan(p);
        resume();
    }

    /* ======================================================================
       P579 - VESSEL CONTROL
       ====================================================================== */
    const onP579 = () => !!$('P579_NAME');
    const onP578 = () => pageId() === '578' && !onP579();
    const vesselCreateButton = () => document.querySelector('button[data-otel-label="CREATE"]')
        || [...document.querySelectorAll('button')].find(b => shown(b) && /^create$/i.test(buttonText(b)));
    // A vessel task this tab may act on: waiting, recent, and not yet pressed Create for too often.
    const freshVesselTask = t => t && t.state === 'pending' && Date.now() - t.at < 10 * 60 * 1000;

    /* P578 - Vessel Control's list: press Create for a new vessel. Once per
       task (and once more after coming back from a filled-in form). */
    async function runP578() {
        const task = await store.get(VESSEL_KEY);
        if (!freshVesselTask(task) || (task.createClicks || 0) >= 2 || (task.createdClickAt && Date.now() - task.createdClickAt < 15000)) return;
        const btn = await waitFor(vesselCreateButton, 8000, 200);
        if (!btn) { bar('Schip aanmaken', `Druk op <b>Create</b> voor een nieuw schip; de extensie vult <b>${esc(task.name)}</b> daarna in.`); return; }
        task.createClicks = (task.createClicks || 0) + 1;
        task.createdClickAt = Date.now();
        await store.set(VESSEL_KEY, task);
        bar('Schip aanmaken', `Create wordt ingedrukt voor <b>${esc(task.name)}</b>…`);
        await sleep(300);
        btn.click();
    }

    async function runP579() {
        const task = await store.get(VESSEL_KEY);
        const mine = session.get(VESSEL_TAB);
        if (task && mine === task.id && task.state === 'submitted') {
            // Back after Create: still on the form with an error, or not.
            await sleep(500);
            const errs = onP579() ? pageErrors() : [];
            if (errs.length) {
                task.state = 'failed';
                task.error = errs.join(' · ');
                await store.set(VESSEL_KEY, task);
                bar('Schip niet aangemaakt', `<div class="fsi-msg err">${esc(task.error)}</div>`);
                return;
            }
            task.state = 'created';
            task.createdAt = Date.now();
            await store.set(VESSEL_KEY, task);
            session.del(VESSEL_TAB);
            bar('Schip aangemaakt', `${esc(task.name)} staat in Vessel Control. Dit tabblad sluit; de shipment gaat verder.`);
            setTimeout(() => { try { window.close(); } catch (e) { /* not ours to close */ } }, 1500);
            return;
        }
        if (!onP579() || !task || task.state !== 'pending' || Date.now() - task.at > 3600 * 1000) return;

        // Only a fresh form: an existing vessel opened here must never be overwritten.
        const seq = $('P579_VESSEL_SEQ');
        const createBtn = document.querySelector('button[data-otel-label="CREATE"]')
            || [...document.querySelectorAll('button')].find(b => shown(b) && /^create$/i.test(buttonText(b)));
        if ((seq && seq.value) || !createBtn || String($('P579_NAME').value || '').trim()) {
            /* A form that already holds a vessel: back to the list (P578) and
               Create from there - only for the tab the extension sent here. */
            const ours = task.createdClickAt && Date.now() - task.createdClickAt < 5 * 60 * 1000;
            const back = pageUrl(578);
            if (ours && back && (task.createClicks || 0) < 2) {
                task.createdClickAt = 0;
                await store.set(VESSEL_KEY, task);
                bar('Schip aanmaken', `Dit formulier toont een bestaand schip; terug naar Vessel Control voor een nieuw schip…`);
                await sleep(500);
                location.href = back;
                return;
            }
            bar('Schip aanmaken', `Dit formulier toont een bestaand schip. Ga naar <b>Vessel Control</b> en druk op <b>Create</b>; dan vult de extensie <b>${esc(task.name)}</b> in.`);
            return;
        }
        session.set(VESSEL_TAB, task.id);
        bar('Schip aanmaken', `${esc(task.name)} wordt ingevuld…`);
        const r = [];
        r.push(await setText('P579_NAME', String(task.name).toUpperCase()));
        if (task.callSign) r.push(await setText('P579_CALLSIGN', task.callSign));
        if (task.imo) r.push(await setText('P579_IMO', task.imo));
        if (task.flag) r.push(await setSelect('P579_COUNTRY_SEQ', o => optionCode(o) === codeOf(task.flag), 'nationaliteit'));
        if (String($('P579_NAME').value || '').trim().toUpperCase() !== String(task.name).toUpperCase()) {
            task.state = 'failed';
            task.error = 'De naam kon niet worden ingevuld';
            await store.set(VESSEL_KEY, task);
            bar('Schip aanmaken', 'De naam kon niet worden ingevuld. Vul het schip zelf in.');
            return;
        }
        task.state = 'submitted';
        await store.set(VESSEL_KEY, task);
        bar('Schip aanmaken', `${esc(task.name)} wordt aangemaakt…`);
        await sleep(400);
        createBtn.click();
    }

    /* The shipment tab waits for the vessel tab. */
    try {
        chrome.storage.onChanged.addListener(async (changes, area) => {
            if (area !== 'local' || !changes[VESSEL_KEY] || !onP890()) return;
            const task = changes[VESSEL_KEY].newValue;
            const plan = await store.get(PLAN_KEY);
            if (!task || !plan || task.planId !== plan.id || session.get(CLAIM) !== plan.id) return;
            if (task.state === 'created') {
                plan.results = plan.results || {};
                delete plan.results.P890_VESSEL_SEQ;
                plan.vesselCreatedAt = Date.now();
                await savePlan(plan);
                bar('Shipment inlezen', 'Schip aangemaakt; het wordt nu gekozen…');
                await sleep(800);
                resume();
            } else if (task.state === 'failed') {
                askForVessel(plan);
            }
        });
    } catch (e) { log('storage events unavailable'); }

    /* ======================================================================
       P890 - SHIPMENT EXPORTEREN
       ----------------------------------------------------------------------
       The [TE] page of an existing shipment holds the booking, the shipment,
       the container and its cargo on one page. "Shipment exporteren" puts
       all of it on the clipboard as one JSON object, for another portal:
         booking / shipment / containers  - named keys, values cleaned up
                                            (dates ISO, numbers as numbers,
                                            lists as { seq, text })
         reports                          - every report on the page (Costs,
                                            Revenues, History, ...) as rows
         fields                           - every P890 item as it is, by id
       What each key holds and where it comes from: docs/shipment-export.md.
       The values are what the screen shows now, saved or not.
       ====================================================================== */
    const EXPORT_FORMAT = 'fiton-shipment-export';
    const EXPORT_VERSION = 1;

    /* [json path, item (without P890_), kind]. containers.0 is the container
       on the page; cargo packages (1..5) are added separately. */
    const EXPORT_MAP = [
        ['booking.bookingNo', 'FILE_NO', 'text'],
        ['booking.fileSeq', 'FILE_SEQ', 'text'],
        ['booking.status', 'STATUS', 'code'],
        ['booking.bookPeriod', 'BOOKPERIOD', 'text'],
        ['booking.vessel', 'VESSEL_SEQ', 'lov'],
        ['booking.voyageNr', 'VOYAGE_NR', 'text'],
        ['booking.pol', 'LOAD_PORT_SEQ', 'port'],
        ['booking.pod', 'DISCHARGE_PORT_SEQ', 'port'],
        ['booking.pot', 'TRANSHIPMENT_PORT_SEQ', 'port'],
        ['booking.etaSchedule', 'SCHEDULE_SEQ', 'select'],
        ['booking.eta', 'ETA', 'date'],
        ['booking.etdSchedule', 'PORT_SCHEDULE_SEQ', 'select'],
        ['booking.etd', 'ETD', 'date'],
        ['booking.bookedEta', 'BOOKED_ETA', 'date'],
        ['booking.bookedEtd', 'BOOKED_ETD', 'date'],
        ['booking.agentNominatedCargo', 'AGENT_NOMINAT_CARGO_FLAG', 'flag'],
        ['booking.agent', 'AGENT_RELATION_SEQ', 'lov'],
        ['booking.agentContact', 'AGENT_CONTACT_SEQ', 'select'],
        ['booking.mblIncoterm', 'INCOTERM_SEQ', 'select'],
        ['booking.freightTerms', 'PREPAID_COLLECT_FLAG', 'freight'],
        ['booking.incotermPlace', 'INCOTERM_CITY', 'text'],
        ['booking.contractor', 'CONTRACT_RELATION_SEQ', 'lov'],
        ['booking.carrier', 'CARRIER_RELATION_SEQ', 'lov'],
        ['booking.purchaseQuotation', 'QUOTATION_SEQ', 'select'],
        ['booking.shippingAgent', 'SHIP_AG_RELATION_SEQ', 'lov'],
        ['booking.shippingAgentContact', 'SHIP_AG_CONTACT_SEQ', 'select'],
        ['booking.dischargeTerminal', 'TERMINAL_ADDRESS_SEQ', 'lov'],
        ['booking.masterBl.number', 'MASTER_BL', 'text'],
        ['booking.masterBl.weightKg', 'MASTER_BL_WEIGHT_KG', 'num'],
        ['booking.masterBl.volumeCbm', 'MASTER_BL_CBM', 'num'],
        ['booking.masterBl.copy', 'MASTER_BL_COPY_FLAG', 'flag'],
        ['booking.masterBl.copyDate', 'MASTER_BL_COPY_DATE', 'date'],
        ['booking.masterBl.original', 'MASTER_BL_ORIG_FLAG', 'flag'],
        ['booking.masterBl.originalDate', 'MASTER_BL_ORIG_DATE', 'date'],
        ['booking.invoiceAgent.copy', 'INVOICE_AGENT_COPY_FLAG', 'flag'],
        ['booking.invoiceAgent.copyDate', 'INVOICE_AGENT_COPY_DATE', 'date'],
        ['booking.totals.weightKg', 'BOOKING_TOT_WEIGHT', 'num'],
        ['booking.totals.volumeCbm', 'BOOKING_TOT_CBM', 'num'],
        ['booking.remark', 'REMARK', 'text'],

        ['shipment.shipmentNo', 'BOOKING_NO', 'text'],
        ['shipment.bookingSeq', 'BOOKING_SEQ', 'text'],
        ['shipment.status', 'STATUS_1', 'code'],
        ['shipment.placeOfReceipt', 'LOAD_PORT_SEQ_1', 'port'],
        ['shipment.placeOfDelivery', 'DISCHARGE_PORT_SEQ_1', 'port'],
        ['shipment.client', 'CLIENT_RELATION_SEQ', 'lov'],
        ['shipment.clientReference', 'CLIENT_REFERENCE', 'text'],
        ['shipment.clientContact', 'CLIENT_CONTACT_SEQ', 'select'],
        ['shipment.clientBlocked', 'CLIENT_BLOCKED_FLAG', 'flag'],
        ['shipment.incoterm', 'INCOTERM_SEQ_1', 'select'],
        ['shipment.incotermCity', 'INCOTERM_CITY_1', 'text'],
        ['shipment.salesQuotation', 'QUOTATION_SEQ_1', 'select'],
        ['shipment.serviceLevel', 'SERVICE_LEVEL_SEQ', 'select'],
        ['shipment.scenario', 'SCENARIO_SEQ', 'select'],
        ['shipment.shipper', 'SHIPPER', 'text'],
        ['shipment.productReadyDate', 'PRODUCT_READY_DATE', 'date'],
        ['shipment.consignee', 'CONSIGNEE_RELATION_SEQ', 'lov'],
        ['shipment.consigneeReference', 'CONSIGNEE_REFERENCE', 'text'],
        ['shipment.notify1', 'NOTIFY_1_RELATION_SEQ', 'lov'],
        ['shipment.notify1Contact', 'NOTIFY_1_CONTACT_SEQ', 'select'],
        ['shipment.notify2', 'NOTIFY_2_RELATION_SEQ', 'lov'],
        ['shipment.notify2Contact', 'NOTIFY_2_CONTACT_SEQ', 'select'],
        ['shipment.handledBy', 'HANDLED_USER', 'select'],
        ['shipment.handoverToFinance', 'HANDOVER_FINANCE_FLAG', 'flag'],
        ['shipment.department', 'DEPARTMENT_SEQ', 'select'],
        ['shipment.houseBl.number', 'HOUSE_BL', 'text'],
        ['shipment.houseBl.copy', 'HOUSE_BL_COPY_FLAG', 'flag'],
        ['shipment.houseBl.copyDate', 'HOUSE_BL_COPY_DATE', 'date'],
        ['shipment.houseBl.original', 'HOUSE_BL_ORIG_FLAG', 'flag'],
        ['shipment.houseBl.originalDate', 'HOUSE_BL_ORIG_DATE', 'date'],
        ...[['commercialInvoice', 'COMMERCIAL_INV'], ['packingList', 'PACKING_LIST'], ['formA', 'FORM_A'],
            ['certificateOfOrigin', 'COO'], ['other', 'OTHER']].flatMap(([key, item]) => [
            [`shipment.documents.${key}.copy`, `${item}_COPY_FLAG`, 'flag'],
            [`shipment.documents.${key}.copyDate`, `${item}_COPY_DATE`, 'date'],
            [`shipment.documents.${key}.original`, `${item}_ORIG_FLAG`, 'flag'],
            [`shipment.documents.${key}.originalDate`, `${item}_ORIG_DATE`, 'date']]),
        ['shipment.documents.other.description', 'OTHER', 'text'],
        ['shipment.financials.revenues', 'REVENUES', 'num'],
        ['shipment.financials.expectedCosts', 'EXPECTED_COSTS', 'num'],
        ['shipment.financials.profitLoss', 'PROFIT_LOSS', 'num'],
        ['shipment.remark', 'REMARK_1', 'text'],

        ['containers.0.containerSeq', 'CONTAINER_SEQ', 'text'],
        ['containers.0.containerNr', 'CONTAINER_NR', 'text'],
        ['containers.0.containerType', 'CONTAINER_TYPE_SEQ', 'select'],
        ['containers.0.reefer', 'REEFER_FLAG', 'flag'],
        ['containers.0.temperatureC', 'TEMPERATURE_C', 'num'],
        ['containers.0.ventilation', 'VENTILATION', 'radio'],
        ['containers.0.drainHoles', 'DRAIN_HOLES', 'radio'],
        ['containers.0.foodGrade', 'FOOD_GRADE_FLAG', 'flag'],
        ['containers.0.carrierSealNr', 'CARRIER_SEAL_NR', 'text'],
        ['containers.0.shipperSealNr', 'SHIPPER_SEAL_NR', 'text'],
        ['containers.0.customsDocumentNr', 'CUSTOMS_DOCUMENT_NR', 'text'],
        ['containers.0.customsBlocked', 'CUSTOMS_BLOCKED_FLAG', 'flag'],
        ['containers.0.dischargeDate', 'DISCHARGE_DATE', 'date'],
        ['containers.0.emptyPickupDate', 'DEPOT_LOADING_DATE', 'date'],
        ['containers.0.fullGateInDate', 'FULL_GATE_IN_DATE', 'date'],
        ['containers.0.releaseNr', 'RELEASE_NR', 'text'],
        ['containers.0.releaseValidUntil', 'RELEASE_VALID_UNTIL', 'date'],
        ['containers.0.checkpoint', 'CHECKPOINT_ADDRESS_SEQ', 'lov'],
        ['containers.0.checkpointDateTime', 'CHECKPOINT_DATE', 'date'],
        ['containers.0.unload', 'UNLOADING_ADDRESS_SEQ', 'lov'],
        ['containers.0.unloadReference', 'UNLOADING_REFERENCE', 'text'],
        ['containers.0.unloadDateTime', 'UNLOADING_DATE', 'date'],
        ['containers.0.depot', 'DEPOT_ADDRESS_SEQ', 'lov'],
        ['containers.0.depotReference', 'DEPOT_REFERENCE', 'text'],
        ['containers.0.transportOrderSeq', 'TRANSPORT_ORDER_SEQ', 'text'],
        ['containers.0.cargo.bookingLineSeq', 'BOOKING_LINE_SEQ', 'text'],
        ['containers.0.cargo.itemNr', 'ITEM_NO', 'text'],
        ['containers.0.cargo.dangerousGoods', 'DANGEROUS_GOODS_FLAG', 'flag'],
        ['containers.0.cargo.unCode', 'UN_CODE', 'text'],
        ['containers.0.cargo.class', 'CLASS', 'text'],
        ['containers.0.cargo.packingGroup', 'PACKING_GROUP', 'text'],
        ['containers.0.cargo.grossWeightKg', 'WEIGHT_KG', 'num'],
        ['containers.0.cargo.nettWeightKg', 'NETT_WEIGHT_KG', 'num'],
        ['containers.0.cargo.volumeCbm', 'VOLUME_CBM', 'num'],
        ['containers.0.cargo.marksAndNumbers', 'MARKS_AND_NUMBERS', 'text'],
        ['containers.0.cargo.goodsDescription', 'GOODS_DESCRIPTION', 'text'],
        ['containers.0.cargo.customsArticle', 'CUSTOMS_ARTICLE_SEQ', 'lov'],
        ['containers.0.cargo.countryOfOrigin', 'ORIGIN_COUNTRY_SEQ', 'select'],
        ['containers.0.cargo.product', 'GRP_PRODUCT_SEQ', 'select']
    ];

    const clean = s => String(s == null ? '' : s).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
    const itemLabel = id => { const l = $(id + '_LABEL') || document.querySelector(`label[for="${id}"]`); return l ? clean(l.textContent) : ''; };

    /* One APEX item as the screen has it now, whatever kind it is. */
    function itemRaw(id) {
        const node = $(id);
        const lovValue = $(id + '_HIDDENVALUE');
        if (lovValue) return { kind: 'lov', value: lovValue.value, text: node ? node.value : '' };
        if (!node) {
            const named = document.querySelector(`[name="${id}"]`);
            return named ? { kind: 'hidden', value: named.value } : null;
        }
        const tag = node.tagName;
        if (tag === 'A-DATE-PICKER') {
            const inp = $(id + '_input') || node.querySelector('input');
            return { kind: 'date', value: inp ? inp.value : (node.getAttribute('value') || '') };
        }
        if (tag === 'SELECT') {
            const o = node.options[node.selectedIndex];
            return { kind: 'select', value: node.value, text: o ? clean(o.text) : '' };
        }
        if (node.classList.contains('radio_group')) {
            const on = node.querySelector('input:checked');
            return { kind: 'radio', value: on ? on.value : '', text: on ? (on.getAttribute('data-display') || on.value) : '' };
        }
        if (node.classList.contains('checkbox_group')) {
            const boxes = [...node.querySelectorAll('input[type="checkbox"]')];
            const on = boxes.filter(b => b.checked).map(b => b.value);
            return { kind: 'checkbox', value: on.join(':'), checked: on.length > 0 };
        }
        if (tag === 'INPUT' || tag === 'TEXTAREA') {
            const shownAs = $(id + '_DISPLAY');
            return shownAs ? { kind: 'display', value: node.value, text: clean(shownAs.textContent) }
                : { kind: node.type === 'hidden' ? 'hidden' : 'text', value: node.value };
        }
        return { kind: 'other', value: clean(node.textContent) };
    }

    const nothing = v => blank(v) || String(v).trim() === '-';
    function isoFrom(v) {
        const t = clean(v);
        const m = t.match(/^(\d{1,2})-(\d{1,2})-(\d{4})(?:\s*(\d{1,2}):(\d{2}))?$/);
        if (!m) return t || null;
        const d = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
        return m[4] ? `${d}T${m[4].padStart(2, '0')}:${m[5]}` : d;
    }
    function numFrom(v) {
        let t = clean(v).replace(/\s/g, '');
        if (!t) return null;
        if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');   // 1.234,50
        else t = t.replace(/,/g, '');                                         // 1,234.50
        const n = Number(t);
        return isNaN(n) ? null : n;
    }
    // "40HC RF - 40 FT HIGH CUBE REEFER CONTAINER" -> "40HC RF"; "Aiden van Lent (...)" -> null
    const codeFrom = text => { const m = clean(text).match(/^(.+?) - /); return m ? m[1] : null; };

    const KINDS = {
        text: r => (nothing(r.value) ? null : clean(r.value)),
        num: r => numFrom(r.value),
        date: r => (nothing(r.value) ? null : isoFrom(r.value)),
        flag: r => (r.kind === 'checkbox' ? r.checked : /^y$/i.test(r.value) ? true : /^n$/i.test(r.value) ? false : null),
        radio: r => (nothing(r.value) ? null : clean(r.text || r.value)),
        freight: r => ({ P: 'PREPAID', C: 'COLLECT' })[String(r.value || '').toUpperCase()] || null,
        code: r => (nothing(r.value) ? null : { code: clean(r.value), text: clean(r.text) || null }),
        select: r => (nothing(r.value) ? null : { value: clean(r.value), code: codeFrom(r.text), text: clean(r.text) || null }),
        lov: r => (nothing(r.value) && nothing(r.text) ? null : { seq: nothing(r.value) ? null : clean(r.value), text: nothing(r.text) ? null : clean(r.text) }),
        // "Haikou (CNHAK)" -> name Haikou, unlocode CNHAK
        port: r => {
            if (nothing(r.value) && nothing(r.text)) return null;
            const t = nothing(r.text) ? '' : clean(r.text);
            const m = t.match(/^(.*?)\s*\(([A-Z]{2}[A-Z0-9]{3})\)$/);
            return { seq: nothing(r.value) ? null : clean(r.value), text: t || null, name: m ? m[1] : (t || null), unlocode: m ? m[2] : null };
        }
    };

    function setPath(obj, path, value) {
        const keys = path.split('.');
        let o = obj;
        keys.slice(0, -1).forEach((k, i) => {
            const nextIsIndex = /^\d+$/.test(keys[i + 1]);
            if (o[k] === undefined) o[k] = nextIsIndex ? [] : {};
            o = o[k];
        });
        o[keys[keys.length - 1]] = value;
    }

    /* Every report on the page, by its region's title: rows of { column: text }.
       A control break (Creditor, Debtor) goes on each row as "group". */
    function exportReports() {
        const out = {};
        const titleOf = region => {
            const h = region && region.querySelector(':scope > .t-Region-header .t-Region-title');
            return h ? clean(h.textContent).replace(/\s*\((shipment|booking)\s+\d+\)\s*$/i, '') : '';
        };
        const add = (region, rows) => {
            let key = titleOf(region) || 'Report';
            if (out[key] && rows === null) return;
            while (out[key] && out[key].__region !== region) key += ' (2)';
            if (!out[key]) { out[key] = []; Object.defineProperty(out[key], '__region', { value: region }); }
            if (rows) out[key].push(...rows);
        };
        document.querySelectorAll('.t-Region').forEach(region => {
            const own = el => el.closest('.t-Region') === region;
            const tables = [...region.querySelectorAll('table.t-Report-report, table.a-IRR-table')].filter(own);
            tables.forEach(t => add(region, tableRows(t)));
            if (!tables.length && [...region.querySelectorAll('.nodatafound, .a-IRR-noDataMsg')].some(own)) add(region, null);
        });
        return out;
    }
    function tableRows(table) {
        const trs = [...table.querySelectorAll('tr')].filter(tr => tr.closest('table') === table);
        const head = trs.find(tr => tr.querySelector('th') && !tr.querySelector('td'));
        const names = head ? [...head.children].map(th => clean(th.textContent)) : [];
        const rows = [];
        let group = null;
        trs.forEach(tr => {
            if (tr === head) return;
            const cells = [...tr.children];
            if (!cells.length) return;
            if (cells.length === 1 || cells.every(c => c.tagName === 'TH')) { group = clean(tr.textContent) || group; return; }
            const row = {};
            cells.forEach((c, i) => {
                const v = clean(c.innerText !== undefined ? c.innerText : c.textContent);
                const k = names[i] || `col${i + 1}`;
                if (!names[i] && !v) return;
                row[k] = v;
            });
            const vals = Object.values(row).filter(Boolean);
            if (!vals.length || vals.some(v => /^report total/i.test(v)) || vals.every(v => /^sum\s*:/i.test(v))) return;
            if (group) row.group = group;
            rows.push(row);
        });
        return rows;
    }

    /* Every P890 item: { label, kind, value, text? }, by item id. */
    function exportFields() {
        const ids = [...new Set([...document.querySelectorAll('[name^="P890_"]')].map(n => n.getAttribute('name')))]
            .filter(id => /^P890_[A-Z0-9_]+$/.test(id)).sort();
        const out = {};
        ids.forEach(id => {
            const r = itemRaw(id);
            if (!r) return;
            const f = { label: itemLabel(id) || null, kind: r.kind, value: r.kind === 'checkbox' ? r.checked : (r.value === undefined ? null : r.value) };
            if (r.text !== undefined && r.text !== r.value) f.text = r.text;
            out[id] = f;
        });
        return out;
    }

    function buildExport() {
        const data = {
            format: EXPORT_FORMAT,
            version: EXPORT_VERSION,
            exportedAt: new Date().toISOString(),
            source: { system: 'FitOn', page: 'P890', extension: (() => { try { return chrome.runtime.getManifest().version; } catch (e) { return null; } })() },
            booking: {}, shipment: {}, containers: []
        };
        EXPORT_MAP.forEach(([path, item, kind]) => {
            const r = itemRaw('P890_' + item);
            setPath(data, path, r ? KINDS[kind](r) : null);
        });
        // cargo: up to five package lines
        const box = data.containers[0];
        if (box) {
            box.cargo.packages = [1, 2, 3, 4, 5].map(i => {
                const count = itemRaw('P890_NUMBER_OF_PACKAGES_' + i), type = itemRaw('P890_PACKAGE_PACKAGE_SEQ_' + i);
                const n = count ? numFrom(count.value) : null, t = type ? KINDS.select(type) : null;
                return n === null && !t ? null : { line: i, count: n, type: t };
            }).filter(Boolean);
            if (!box.containerNr && !box.containerSeq) data.containers = [];
        }
        data.reports = exportReports();
        data.fields = exportFields();
        return data;
    }

    /* Only on a shipment that exists: a new [TE] page has nothing to export. */
    const exportable = () => onP890() && !!clean(($('P890_BOOKING_NO') || {}).value || ($('P890_BOOKING_SEQ') || {}).value);

    function placeExportButton() {
        if ($('fsi-export') || !exportable()) return;
        const anchor = document.querySelector('button[data-otel-label="MESSAGE"]') || document.querySelector('button[data-otel-label="CANCEL"]');
        if (!anchor) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.id = 'fsi-export';
        b.className = 't-Button';
        b.innerHTML = '<span class="t-Button-label">Shipment exporteren</span>';
        b.addEventListener('click', openExport);
        anchor.insertAdjacentElement('afterend', b);
    }

    async function copyText(text) {
        try { await navigator.clipboard.writeText(text); return true; }
        catch (e) {
            // older route: a selected textarea and the copy command
            const ta = document.createElement('textarea');
            ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
            document.body.appendChild(ta); ta.select();
            let ok = false;
            try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
            ta.remove();
            return ok;
        }
    }

    async function openExport() {
        closeModal();
        let data, json;
        try { data = buildExport(); json = JSON.stringify(data, null, 2); }
        catch (e) { log('export failed', e); bar('Shipment exporteren', `<div class="fsi-msg err">Exporteren lukte niet: ${esc(e.message)}</div>`); return; }
        const copied = await copyText(json);
        const s = data.shipment || {}, b = data.booking || {};
        const rowsOf = re => { const k = Object.keys(data.reports).find(x => re.test(x)); return k ? data.reports[k].length : 0; };
        const name = `shipment-${s.shipmentNo || 'export'}.json`;
        modal = document.createElement('div');
        modal.className = 'fsi fsi-overlay';
        modal.innerHTML = `
          <div class="fsi-modal" role="dialog" aria-label="Shipment exporteren" style="max-width:820px">
            <div class="fsi-head"><h3>Shipment exporteren</h3><button type="button" class="fsi-x" data-close>×</button></div>
            <div class="fsi-body">
              <div class="fsi-msg ${copied ? 'ok' : 'warn'}" data-said>${copied
                ? '<b>Gekopieerd naar het klembord.</b> Plak het in het andere portaal (Ctrl+V).'
                : '<b>Kopiëren lukte niet vanzelf.</b> Klik in het vak hieronder, Ctrl+A en Ctrl+C — of download het bestand.'}</div>
              <div style="margin:0 0 8px;color:#334155">Shipment <b>${esc(s.shipmentNo || '?')}</b> · booking ${esc(b.bookingNo || '?')}
                · ${data.containers.length} container${data.containers.length === 1 ? '' : 's'}
                · ${rowsOf(/^costs?\b/i)} kostenregel(s) · ${rowsOf(/^revenues?\b/i)} opbrengstregel(s)
                · ${Object.keys(data.fields).length} velden</div>
              <div class="fsi-f"><textarea readonly rows="16" data-json style="font:12px/1.4 ui-monospace,Consolas,monospace;white-space:pre">${esc(json)}</textarea></div>
              <div class="fsi-hint" style="font-size:11px;color:#64748b;margin-top:4px">Wat nu op het scherm staat, ook wat nog niet met Apply Changes is opgeslagen.
                Welke sleutel wat betekent: docs/shipment-export.md in de repository van de extensie.</div>
            </div>
            <div class="fsi-foot">
              <button type="button" class="fsi-btn" data-download>Downloaden (.json)</button>
              <button type="button" class="fsi-btn" data-copy>Opnieuw kopiëren</button>
              <button type="button" class="fsi-btn fsi-btn-hot" data-close>Sluiten</button></div>
          </div>`;
        document.body.appendChild(modal);
        modal.querySelectorAll('[data-close]').forEach(x => { x.onclick = closeModal; });
        modal.addEventListener('mousedown', e => { if (e.target === modal) closeModal(); });
        const said = modal.querySelector('[data-said]');
        modal.querySelector('[data-copy]').onclick = async () => {
            const ok = await copyText(json);
            said.className = 'fsi-msg ' + (ok ? 'ok' : 'warn');
            said.innerHTML = ok ? '<b>Opnieuw gekopieerd.</b>' : '<b>Kopiëren lukte niet.</b> Selecteer de tekst zelf, of download het bestand.';
        };
        modal.querySelector('[data-download]').onclick = () => {
            const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
            const a = document.createElement('a');
            a.href = url; a.download = name;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
        };
        log('exported', data);
    }
    // for the test page and the console: the same object as the button copies
    window.__fitonShipmentExport = () => buildExport();

    /* ======================================================================
       BOOT
       ====================================================================== */
    loadLearned();
    let p579Done = false, p578Done = false;
    function boot() {
        try {
            if (teButton()) placeButton();
            if (onP890()) runP890();
            placeExportButton();
            if (!p579Done && (onP579() || session.get(VESSEL_TAB))) { p579Done = true; runP579(); }
            if (!p578Done && onP578()) { p578Done = true; runP578(); }
        } catch (e) { log('boot failed: ' + e.message); }
    }
    boot();
    window.addEventListener('load', boot);
    // APEX renders regions late; look again for the first 20 seconds.
    let tries = 0;
    const poll = setInterval(() => { boot(); if (++tries > 40) clearInterval(poll); }, 500);
    try { new MutationObserver(() => { if (teButton() && !$('fsi-open')) placeButton(); if (!$('fsi-export')) placeExportButton(); }).observe(document.documentElement, { childList: true, subtree: true }); }
    catch (e) { /* no observer: the poll above still places the button */ }
})();
