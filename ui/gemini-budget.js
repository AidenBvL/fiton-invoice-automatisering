/* Spreading the work over Gemini's free models without hitting a limit.
   ---------------------------------------------------------------------------
   A key without billing gets a small allowance per model: a few requests a
   minute and a few dozen to a few hundred a day (AI Studio > Rate limits).
   Sending everything to one model runs it dry by noon; sending a stack of
   invoices at once runs into its per-minute limit. So:

   - Every task has its own row of models, best first (pool()):
       document  shipping documents, offers   Flash 3.x, then Flash-Lite 3.x
       invoice   reading invoices along       Flash-Lite 3.x, then Flash 3.x
       search    vessel lookup with Google    Gemini 2.5 only - Search is 0
                                              for Gemini 3+ without billing
     Gemini 2.5 comes last for reading: its 20 a day are kept for searching.
   - The service worker counts what it sends per model, per minute and per
     day (acquire()), and takes the first model in the row that still has
     room - waiting a little when they are all at their per-minute limit.
   - A 429 from Google wins over the counting (block429()): a key shared by
     colleagues spends the allowance in several browsers at once. A daily
     limit or a limit of 0 keeps the model out until the day turns over.

   Days turn over at midnight Pacific time, as Google's do: 09:00 in the
   Netherlands in winter, 09:00 in summer too (both sides shift).

   Used by background.js (the one budget that counts) and by the settings page
   (to show it). */

(function (root) {
  'use strict';

  const USAGE_KEY = 'geminiUsage';
  const MODELS_KEY = 'geminiModels';
  const MAX_WAIT_MS = 75000;      // longer than this and the person waiting is better told
  /* Google counts a request when it arrives, and a scan of a few MB takes
     seconds to upload: a request counted from the moment it left could still
     land inside Google's minute after a sixth one. So a request holds its
     per-minute slot until a minute after its answer (release()), plus a margin. */
  const WINDOW_MS = 62000;

  /* ------------------------------------------------------------ the models */
  const NOT_TEXT = /tts|image|live|audio|embed|robotics|computer|transcribe|translate|aqa|vision|veo|lyria|imagen|banana|omni|argon|research|thinking|learnlm/;

  // "gemini-3.5-flash-lite-preview-09" -> { name, ver: 3.5, kind: 'flash-lite', preview: true }
  function classify(name) {
    const n = String(name || '').replace(/^models\//, '').toLowerCase().trim();
    if (!n || NOT_TEXT.test(n)) return null;
    const m = /^gemini-(\d+(?:\.\d+)?)-(flash-lite|flash|pro)(-.*)?$/.exec(n);
    if (!m) return null;
    const rest = m[3] || '';
    return { name: n, ver: parseFloat(m[1]), kind: m[2], preview: /preview|exp/.test(rest), plain: !rest };
  }

  /* The free allowance per model family, as AI Studio showed it for a key
     without billing (November 2026). With billing there is no counting: only
     a 429 holds a model back. */
  function limits(name, settings) {
    if (settings && settings.billing) return { rpm: Infinity, rpd: Infinity };
    const c = classify(name);
    if (!c) return { rpm: 5, rpd: Infinity };          // an alias or unknown name: pace it, do not cap it
    if (c.kind === 'pro') return { rpm: 0, rpd: 0 };
    if (c.kind === 'flash-lite') return c.ver >= 3 ? { rpm: 15, rpd: 500 } : { rpm: 10, rpd: 20 };
    return { rpm: 5, rpd: 20 };
  }

  // One name per version and kind: the plain one, else a stable one, else the shortest.
  function distinct(list) {
    const best = new Map();
    list.forEach(c => {
      const key = c.ver + c.kind;
      const have = best.get(key);
      const rank = x => (x.plain ? 0 : x.preview ? 2 : 1) * 1000 + x.name.length;
      if (!have || rank(c) < rank(have)) best.set(key, c);
    });
    return [...best.values()];
  }

  /* The row of models for a task. available: the names the key may use (from
     listModels); without it, or with "Vast" chosen, the settings decide. */
  function pool(settings, task, available, fallback) {
    const kind = (task && task.kind) || (task && task.search ? 'search' : 'invoice');
    if (settings.modelMode === 'fixed' || !available || !available.length) return fallback;
    const paid = !!settings.billing;
    const all = distinct(available.map(classify).filter(Boolean)).filter(c => paid || c.kind !== 'pro');
    const newest = (a, b) => b.ver - a.ver;
    const of = (k, test) => all.filter(c => c.kind === k && test(c)).sort(newest).map(c => c.name);
    const modern = c => c.ver >= 3, older = c => c.ver < 3;
    let row;
    if (kind === 'search') {
      // Without billing only Gemini 2.x had a Search allowance; when the key has none of those, there is no row.
      row = paid ? [...of('flash', () => true), ...of('flash-lite', () => true)]
                 : [...of('flash', older), ...of('flash-lite', older)];
      if (settings.searchModel) row.unshift(String(settings.searchModel).replace(/^models\//, ''));
      return [...new Set(row)];
    } else if (kind === 'document') {
      row = [...(paid ? of('pro', () => true) : []), ...of('flash', modern), ...of('flash-lite', modern), ...of('flash', older), ...of('flash-lite', older)];
    } else {
      row = [...of('flash-lite', modern), ...of('flash', modern), ...of('flash-lite', older), ...of('flash', older)];
    }
    row = [...new Set(row)];
    return row.length ? row : fallback;
  }

  /* ------------------------------------------------- Google's day, in PT */
  const PT = 'America/Los_Angeles';
  function ptParts(ms) {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: PT, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    const p = {};
    f.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; });
    return p;
  }
  const ptDay = ms => { const p = ptParts(ms); return `${p.year}-${p.month}-${p.day}`; };
  // The moment the next Pacific day starts, as a timestamp.
  function nextReset(ms) {
    const p = ptParts(ms);
    const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    const offset = wall - Math.floor(ms / 1000) * 1000;
    return Date.UTC(+p.year, +p.month - 1, +p.day + 1, 0, 0, 0) - offset;
  }

  /* ------------------------------------------------------------ the budget
     store: chrome.storage.local, or null for a budget that lives in memory
     only (and then counts nothing, only remembers what Google refused). */
  function createBudget(store) {
    let state = null;
    let lock = Promise.resolve();
    const now = () => Date.now();

    async function load() {
      if (state) return state;
      let saved = null;
      if (store) { try { saved = (await store.get(USAGE_KEY))[USAGE_KEY]; } catch (e) { saved = null; } }
      state = saved && saved.models ? saved : { day: ptDay(now()), models: {} };
      return state;
    }
    function roll(s) {
      const today = ptDay(now());
      if (s.day === today) return;
      s.day = today;
      Object.values(s.models).forEach(m => { m.n = 0; if (m.until && m.daily) { m.until = 0; m.why = ''; m.daily = false; } });
    }
    async function save() { if (store) { try { await store.set({ [USAGE_KEY]: state }); } catch (e) { /* counting is best effort */ } } }
    const entry = (s, name) => (s.models[name] = s.models[name] || { n: 0, recent: [], until: 0, why: '' });
    const serial = fn => { const run = lock.then(fn, fn); lock = run.catch(() => {}); return run; };

    /* The first model in the row with room now. All at their per-minute limit:
       wait for the first slot. All spent for today (or held back by Google):
       null, and why() says until when. */
    function acquire(models, settings, maxWait) {
      const deadline = now() + (maxWait === undefined ? MAX_WAIT_MS : maxWait);
      return serial(async () => {
        const s = await load();
        for (;;) {
          roll(s);
          const t = now();
          let soonest = Infinity;
          for (const name of models) {
            const m = entry(s, name);
            const lim = limits(name, settings);
            m.recent = (m.recent || []).filter(x => t - x < WINDOW_MS).sort((a, b) => a - b);
            if (m.until > t) { soonest = Math.min(soonest, m.until); continue; }
            if (lim.rpd === 0 || lim.rpm === 0) continue;
            if (m.n >= lim.rpd) continue;
            if (m.recent.length >= lim.rpm) { soonest = Math.min(soonest, m.recent[0] + WINDOW_MS); continue; }
            m.recent.push(t);
            m.n += 1;
            m.last = t;
            await save();
            return name;
          }
          if (soonest === Infinity || soonest > deadline) { await save(); return null; }
          await new Promise(r => setTimeout(r, Math.max(200, soonest - now() + 250)));
        }
      });
    }

    /* Held back by Google. A limit of 0 or a daily one: until the day turns
       over. A per-minute one: as long as Google says. Unknown: a quarter of an
       hour, then it may try again. */
    function block429(name, q, settings) {
      return serial(async () => {
        const s = await load();
        roll(s);
        const m = entry(s, name);
        const t = now();
        const daily = !!(q && (q.limit === 0 || q.perDay));
        if (daily) {
          m.until = nextReset(t);
          m.daily = true;
          m.why = q.limit === 0 ? 'tegoed 0 voor deze sleutel' : 'daglimiet op';
          const lim = limits(name, settings);
          if (isFinite(lim.rpd)) m.n = Math.max(m.n, lim.rpd);
        } else if (q && q.perMinute) {
          m.until = t + Math.max(5, Math.min(120, q.retryS || 60)) * 1000;
          m.why = 'limiet per minuut';
        } else {
          m.until = t + 15 * 60000;
          m.why = 'tegoed op (welk limiet zei Google niet)';
        }
        await save();
      });
    }

    // Busy, gone, no answer: kept out for a while.
    function hold(name, ms, why, daily) {
      return serial(async () => {
        const s = await load();
        const m = entry(s, name);
        m.until = daily ? nextReset(now()) : now() + ms;
        m.daily = !!daily;
        m.why = why;
        await save();
      });
    }

    // Why none of these models can be asked now, in words.
    async function why(models, settings) {
      const s = await load();
      roll(s);
      const t = now();
      const parts = models.map(name => {
        const m = s.models[name] || { n: 0, until: 0 };
        const lim = limits(name, settings);
        if (m.until > t) return `${name}: ${m.why || 'even niet'} (tot ${clock(m.until)})`;
        if (lim.rpd === 0) return `${name}: geen gratis tegoed`;
        if (m.n >= lim.rpd) return `${name}: ${m.n}/${lim.rpd} vandaag`;
        return `${name}: druk`;
      });
      return parts.join('; ');
    }

    /* The answer is in (or the request failed): the slot taken at sentAt now
       counts from this moment. */
    function release(name, sentAt) {
      return serial(async () => {
        const s = await load();
        const m = s.models[name];
        if (!m || !m.recent || !m.recent.length) return;
        let best = -1, gap = Infinity;
        m.recent.forEach((x, i) => { const d = Math.abs(x - sentAt); if (d < gap) { gap = d; best = i; } });
        if (best >= 0 && gap < 5000) { m.recent[best] = Math.max(m.recent[best], now()); await save(); }
      });
    }

    // What holds these models back now: [{ name, until, why }].
    async function held(models) {
      const s = await load();
      roll(s);
      const t = now();
      return models.map(name => { const m = s.models[name] || {}; return { name, until: m.until || 0, why: m.until > t ? m.why || '' : '' }; });
    }

    async function snapshot() { const s = await load(); roll(s); return JSON.parse(JSON.stringify(s)); }
    async function reload() { state = null; return load(); }
    return { acquire, release, block429, hold, held, why, snapshot, reload };
  }

  const clock = ms => new Date(ms).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });

  root.FitonBudget = { USAGE_KEY, MODELS_KEY, classify, limits, pool, ptDay, nextReset, createBudget, clock };
})(typeof self !== 'undefined' ? self : this);
