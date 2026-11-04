/* Service worker.
   Chrome checks the update_url in manifest.json roughly every 5 hours and
   installs a newer version automatically. This worker records what happened so
   the popup can show it, opens the setup page on first run, sends the booking
   reports, and asks the shared project every few hours which version everyone
   should be on - see checkLatestVersion below. */

importScripts('ui/supabase.js', 'ui/version.js', 'ui/shipment-tasks.js', 'ui/gemini-budget.js', 'ui/gemini.js');

const SETTINGS_DEFAULTS = {
  maps: null,          // filled in by the content script's learn mode
  ratesUrl: '',
  defaultMode: 'revenue',
  supabaseUrl: '',     // the shared Supabase project; see supabase/README.md
  supabaseKey: '',
  dashboardUrl: '',    // or an own dashboard server; both blank = reports stay on this machine
  dashboardToken: '',
  dashboardSendDocument: false,
  versionUrl: ''       // optional: a JSON file saying which version is current
};

chrome.runtime.onInstalled.addListener(async details => {
  const version = chrome.runtime.getManifest().version;

  const stored = await chrome.storage.sync.get(Object.keys(SETTINGS_DEFAULTS));
  const missing = {};
  for (const [key, value] of Object.entries(SETTINGS_DEFAULTS)) {
    if (stored[key] === undefined && value !== null) missing[key] = value;
  }
  if (Object.keys(missing).length) await chrome.storage.sync.set(missing);

  await chrome.storage.local.set({
    lastEvent: {
      reason: details.reason,                       // install | update | chrome_update
      previousVersion: details.previousVersion || null,
      version,
      at: Date.now()
    }
  });

  scheduleVersionCheck();
  checkLatestVersion();

  // First install: show the setup page so nobody has to be told where it is.
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/options.html?first=1') });
  }
});

chrome.runtime.onStartup.addListener(() => {
  scheduleVersionCheck();
  checkLatestVersion();
});

/* Chrome stops an idle service worker after 30 seconds, also while it waits
   for Gemini (a scan of 9 pages easily takes longer) or for a free slot in the
   per-minute budget. The page then gets "the message channel closed before a
   response was received" and the reading is lost. An extension call every 20
   seconds counts as activity, so the worker stays up while work is running. */
let keepAliveCount = 0, keepAliveTimer = null;
function keepAlive(promise) {
  keepAliveCount++;
  if (!keepAliveTimer) keepAliveTimer = setInterval(() => { chrome.runtime.getPlatformInfo(() => void chrome.runtime.lastError); }, 20000);
  const done = () => {
    keepAliveCount = Math.max(0, keepAliveCount - 1);
    if (!keepAliveCount && keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
  };
  promise.then(done, done);
  return promise;
}

// Lets the popup force an update check instead of waiting for the 5-hour cycle.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'checkForUpdate') {
    /* Two different questions, both asked here. Chrome's own check only does
       anything when the extension came from a store or an update_url - loaded
       unpacked it refuses outright - while the version check works whatever way
       it was installed. So the refusal is caught and the answer still goes out
       with what the version check found. */
    const version = chrome.runtime.getManifest().version;
    const check = checkLatestVersion();
    const answer = (status, details) => check
      .then(latest => sendResponse({ status, details, latest, version }))
      .catch(e => sendResponse({ status, details, latest: { error: String(e.message || e) }, version }));
    try {
      if (!chrome.runtime.requestUpdateCheck) return answer('no_update_url'), true;
      chrome.runtime.requestUpdateCheck((status, details) => {
        if (chrome.runtime.lastError) return answer('no_update_url');
        answer(status, details);
      });
    } catch (e) {
      answer('no_update_url');
    }
    return true;   // async response
  }
  if (msg && msg.type === 'checkVersion') {
    checkLatestVersion()
      .then(latest => sendResponse(latest))
      .catch(e => sendResponse({ error: String(e.message || e), configured: true, outdated: false }));
    return true;
  }
  /* The expected-cost rates in the settings, from the panel on a cost form.
     A content script cannot open the options page itself. The shipment's
     terminal, checkpoint and unload address ride along, so two empty rates
     for it are ready to fill in. */
  if (msg && msg.type === 'openExpectedRates') {
    const query = new URLSearchParams();
    Object.entries(msg.prefill || {}).forEach(([k, v]) => { if (v) query.set(k, String(v).slice(0, 80)); });
    const qs = query.toString();
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/options.html') + (qs ? '?' + qs : '') + '#expected' });
    sendResponse({ ok: true });
    return;
  }
  if (msg && msg.type === 'getVersion') {
    sendResponse({ version: chrome.runtime.getManifest().version });
  }

  /* A booking report goes out from here rather than from the page: the service
     worker is not bound by the page's origin, so the dashboard does not have to
     allow every FitOn tab through CORS. */
  if (msg && msg.type === 'sendReport') {
    keepAlive(sendReport(msg.report))
      .then(result => sendResponse(result))
      .catch(e => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  }
  /* Gemini reads a document alongside the extension's own parser. The key
     stays here and on the settings page; the page only gets the reading. */
  if (msg && (msg.type === 'geminiRead' || msg.type === 'geminiReadOffer')) {
    keepAlive(geminiRead(msg.doc, msg.type === 'geminiReadOffer'))
      .then(data => sendResponse({ ok: true, data }))
      .catch(e => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  }
  /* The test buttons on the settings page, with the settings as typed (not
     yet saved), through the same budget as everything else. */
  if (msg && msg.type === 'geminiTest') {
    keepAlive(geminiSettings(false, msg.settings || {})
      .then(settings => msg.what === 'search'
        ? FitonGemini.lookupVessel(settings, msg.query || {})
        : FitonGemini.readDocument(settings, msg.doc || {})))
      .then(data => sendResponse({ ok: true, data }))
      .catch(e => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  }
  /* "Shipment inlezen" (P605): the shipping documents, and the vessel looked
     up on Google. Asked for by hand, so only the key is needed - the switch
     under Instellingen > Gemini is about invoices reading along. */
  // Vessel data pasted from a page the person opened: read as text, no search.
  if (msg && msg.type === 'geminiVesselText') {
    keepAlive(geminiSettings(false)
      .then(settings => FitonGemini.readDocument(settings, { text: String(msg.text || '').slice(0, 60000) },
        FitonShipmentTasks.pasteTask(msg.query || {}))))
      .then(data => sendResponse({ ok: true, data }))
      .catch(e => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  }
  if (msg && (msg.type === 'geminiShipment' || msg.type === 'geminiVessel')) {
    keepAlive(geminiSettings(false)
      .then(settings => msg.type === 'geminiShipment'
        ? FitonGemini.readShipment(settings, msg.doc || {})
        : FitonGemini.lookupVessel(settings, msg.query || {})))
      .then(data => sendResponse({ ok: true, data }))
      .catch(e => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  }
});

/* The one budget that counts what goes to Gemini from this browser
   (ui/gemini-budget.js): every request from every tab passes here. */
const BUDGET = FitonBudget.createBudget(chrome.storage.local);

async function geminiSettings(mustBeOn, override) {
  const stored = await chrome.storage.local.get(FitonGemini.STORAGE_KEY);
  const settings = Object.assign({}, stored[FitonGemini.STORAGE_KEY] || {}, override || {});
  if (mustBeOn && !settings.enabled) throw new Error('Gemini staat uit');
  if (!settings.apiKey) throw new Error('Geen Gemini API-sleutel: vul die in onder Instellingen → Gemini');
  const allowed = await chrome.permissions.contains({ origins: [FitonGemini.ORIGIN] });
  if (!allowed) throw new Error('Geen toegang tot Gemini: sla de Gemini-instellingen opnieuw op en sta de toegang toe');
  settings._budget = BUDGET;
  settings._available = await availableModels(settings.apiKey);
  return settings;
}

/* The models this key may use, asked once a day (listing costs no
   allowance). Without the list the chosen model and reserve model are used. */
async function availableModels(apiKey) {
  const tail = String(apiKey).slice(-6);
  const saved = (await chrome.storage.local.get(FitonBudget.MODELS_KEY))[FitonBudget.MODELS_KEY];
  if (saved && saved.tail === tail && Date.now() - saved.at < 24 * 3600e3 && (saved.list || []).length) return saved.list;
  try {
    const list = (await FitonGemini.listModels(apiKey)).map(m => m.name);
    await chrome.storage.local.set({ [FitonBudget.MODELS_KEY]: { at: Date.now(), tail, list } });
    return list;
  } catch (e) {
    return saved && saved.tail === tail ? saved.list || [] : [];
  }
}

// offer: an offer to make a client template from, rather than an invoice
async function geminiRead(doc, offer) {
  const settings = await geminiSettings(true);
  return offer ? FitonGemini.readOffer(settings, doc || {}) : FitonGemini.readDocument(settings, doc || {});
}

const QUEUE_KEY = 'reportQueue';
const MAX_QUEUE = 50;

async function dashboardSettings() {
  const s = await chrome.storage.sync.get(['dashboardUrl', 'dashboardToken', 'supabaseUrl', 'supabaseKey']);
  const supabase = FitonSupabase.clean(s);
  return {
    supabase: supabase.url && supabase.key ? supabase : null,
    url: String(s.dashboardUrl || '').trim().replace(/\/+$/, ''),
    token: String(s.dashboardToken || '').trim()
  };
}

async function postReport(report, cfg) {
  // The shared Supabase project when it is set up; an own server otherwise.
  if (cfg.supabase) return FitonSupabase.insertRun(cfg.supabase, report);

  const res = await fetch(cfg.url + '/api/runs', {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' },
                           cfg.token ? { 'x-fiton-token': cfg.token } : {}),
    body: JSON.stringify(report)
  });
  if (!res.ok) throw new Error(`dashboard antwoordde ${res.status}`);
  return res.json().catch(() => ({}));
}

/* Nothing is thrown away when the dashboard is unreachable - a report that
   cannot be sent waits on this machine and goes out with the next one. */
async function sendReport(report) {
  const cfg = await dashboardSettings();
  if (!cfg.supabase && !cfg.url) return { ok: false, skipped: 'geen dashboard ingesteld' };

  const stored = await chrome.storage.local.get([QUEUE_KEY]);
  const queue = Array.isArray(stored[QUEUE_KEY]) ? stored[QUEUE_KEY] : [];
  const pending = queue.concat([report]).slice(-MAX_QUEUE);

  const left = [];
  let sent = 0, lastError = null;
  for (const item of pending) {
    try { await postReport(item, cfg); sent++; }
    catch (e) { lastError = String(e.message || e); left.push(item); }
  }
  await chrome.storage.local.set({ [QUEUE_KEY]: left });
  return { ok: sent > 0 && !left.length, sent, queued: left.length, error: lastError };
}

/* =============================================================================
   IS THIS COPY STILL THE CURRENT ONE?
   -----------------------------------------------------------------------------
   Auto-updates only happen when the extension came from the Web Store or from
   an update_url, and until that is set up a colleague can sit on a version from
   months ago without anything saying so. This asks the shared project every few
   hours which version is current and remembers the answer; the popup, the
   settings page and the panel in FitOn read it from there.

   Nothing is downloaded or installed here - it only tells people they are
   behind, and where to get the new one.
   ============================================================================= */

const VERSION_KEY = 'versionCheck';
const VERSION_ALARM = 'fiton-version-check';
const VERSION_EVERY_MIN = 360;          // every six hours, as Chrome does

/* The service worker is woken and shut down all day long, and this file runs
   again every time. Re-creating the alarm on each wake would reset its clock,
   so the check would run a minute after every wake instead of every six hours;
   an alarm that is already set is therefore left alone. */
async function scheduleVersionCheck() {
  if (!chrome.alarms) return;
  // The callback form, because alarms only started returning promises in
  // Chrome 111 and the manifest still allows 110.
  const existing = await new Promise(resolve => {
    try { chrome.alarms.get(VERSION_ALARM, alarm => resolve(chrome.runtime.lastError ? null : alarm)); }
    catch (e) { resolve(null); }
  });
  if (existing) return;
  chrome.alarms.create(VERSION_ALARM, { delayInMinutes: 1, periodInMinutes: VERSION_EVERY_MIN });
}

if (chrome.alarms) {
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm && alarm.name === VERSION_ALARM) checkLatestVersion();
  });
}

async function readLatest(settings) {
  // An own JSON file wins: a team that keeps one has said where to look.
  const custom = String(settings.versionUrl || '').trim();
  if (custom) {
    const res = await fetch(custom, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`${custom} antwoordde ${res.status}`);
    const body = await res.json();
    return {
      version: String((body && body.version) || '').trim(),
      notes: (body && body.notes) || '',
      url: (body && body.url) || '',
      source: 'url'
    };
  }
  const cfg = FitonSupabase.clean(settings);
  if (cfg.url && cfg.key) return FitonSupabase.latestVersion(cfg);
  return null;                           // nothing set up to ask
}

async function checkLatestVersion() {
  const current = chrome.runtime.getManifest().version;
  const stored = await chrome.storage.local.get([VERSION_KEY]);
  const before = stored[VERSION_KEY] || {};
  const result = {
    current, checkedAt: Date.now(), configured: false,
    latest: '', notes: '', url: '', source: '', outdated: false, error: null
  };
  try {
    const settings = await chrome.storage.sync.get(['supabaseUrl', 'supabaseKey', 'versionUrl']);
    const found = await readLatest(settings);
    if (found) {
      result.configured = true;
      result.latest = found.version || '';
      result.notes = found.notes || '';
      result.url = found.url || '';
      result.source = found.source || '';
    }
  } catch (e) {
    /* Unreachable for a moment is not the same as up to date: keep what the
       last successful check said, so the warning does not blink off. */
    /* readLatest only gets as far as throwing once it has found somewhere to
       ask, so reaching here means there IS a source and it failed - never that
       nothing is set up. Saying otherwise would hide the error that explains it. */
    result.error = String(e.message || e);
    result.configured = true;
    result.latest = before.latest || '';
    result.notes = before.notes || '';
    result.url = before.url || '';
    result.source = before.source || '';
    result.checkedOkAt = before.checkedOkAt || null;
  }
  if (!result.error) result.checkedOkAt = result.checkedAt;
  result.outdated = FitonVersion.isNewer(result.latest, current);
  await chrome.storage.local.set({ [VERSION_KEY]: result });
  return result;
}

// A settings change (a project filled in, a URL corrected) is worth re-asking.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  if (changes.supabaseUrl || changes.supabaseKey || changes.versionUrl) checkLatestVersion();
});

scheduleVersionCheck();
