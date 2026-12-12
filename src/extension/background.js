/* GPL-3.0. No telemetry, password storage, or cookie export. */
'use strict';
importScripts('core.js');
const C = FGC;
let nativePort = null;
let serial = Promise.resolve();
const locked = fn => { const next = serial.then(fn); serial = next.catch(() => {}); return next; };
const session = async () => (await chrome.storage.session.get('run')).run ?? {queue: [], active: null, running: false};
const saveRun = run => chrome.storage.session.set({run});
const local = async () => { const s = await chrome.storage.local.get(['settings', 'records', 'health', 'activity', 'lastRun', 'lastFinished']); return {...s, settings: C.settings(s.settings), records: s.records ?? {}, health: s.health ?? {}, activity: s.activity ?? []}; };
async function log(message) {
  const {activity} = await local();
  await chrome.storage.local.set({activity: [{at: Date.now(), message: C.clean(message, 240)}, ...activity].slice(0, 100)});
}
async function badge() {
  const s = await local(), run = await session();
  const needs = Object.values(s.health).some(h => ['action','error','signed-out','retry'].includes(h.status)) || Object.values(s.records).some(g => g.pendingTabId != null || ((!g.ends || Date.parse(g.ends) > Date.now()) && ['action','retry','error','signed-out'].includes(g.status)));
  await chrome.action.setBadgeBackgroundColor({color: needs ? '#b45309' : '#2563eb'});
  await chrome.action.setBadgeText({text: run.running ? '…' : needs ? '!' : ''});
}
async function nextJob() {
  let run = await session();
  if (run.active) return;
  const s = await local();
  while (run.queue.length) {
    const task = run.queue.shift();
    if (!s.settings.stores[task.store]) continue;
    const waiting = s.health[task.store]?.pendingTabId;
    if (task.kind === 'scan' && waiting != null) {
      try { await chrome.tabs.get(waiting); continue; }
      catch { s.health[task.store].pendingTabId = null; await chrome.storage.local.set({health: s.health}); }
    }
    if (task.game && !C.retryDue(s.records[task.game.id], Date.now(), run.force)) continue;
    if (task.game?.ends && Date.parse(task.game.ends) <= Date.now()) continue;
    const url = task.kind === 'scan' || task.store === 'gog' ? C.STORES[task.store].scan : task.game.url;
    if (!C.urlAllowed(task.store, url, task.kind === 'scan' || task.store === 'gog' ? 'scan' : 'claim')) continue;
    // Register the job before navigation; a fast document cannot outrun its authorization.
    const tab = await chrome.tabs.create({url: 'about:blank', active: false});
    run.active = {...task, tabId: tab.id, token: crypto.randomUUID(), deadline: Date.now() + 3 * 60_000, phase: 'start'};
    if (task.game) {
      s.records[task.game.id] = {...s.records[task.game.id], ...task.game, status: 'attempting', attemptedAt: Date.now(), updatedAt: Date.now()};
      await chrome.storage.local.set({records: s.records});
    }
    await saveRun(run);
    try { await chrome.tabs.update(tab.id, {url}); }
    catch { await finishJob({status: 'retry', note: 'The store tab could not be opened.'}); }
    return;
  }
  run = {...run, active: null, running: false, finishedAt: Date.now()};
  await saveRun(run);
  await chrome.storage.local.set({lastFinished: run.finishedAt});
  await log('Check finished. Only confirmed ownership is marked In library.');
  await badge();
  await publishNative('finished');
}
async function finishJob(result, keep = false) {
  const run = await session(), job = run.active;
  if (!job) return;
  const s = await local();
  const status = C.OUTCOMES.includes(result?.status) ? result.status : 'error';
  const note = C.clean(result?.note ?? '', 220);
  const health = {...s.health, [job.store]: {status, note, at: Date.now(), pendingTabId: keep && job.kind === 'scan' ? job.tabId : null, signedIn: typeof result.signedIn === 'boolean' ? result.signedIn : s.health[job.store]?.signedIn ?? null}};
  if (job.game) s.records[job.game.id] = {...s.records[job.game.id], ...job.game, status, note, updatedAt: Date.now(),
    ...(status === 'owned' ? {confirmedAt: Date.now()} : {}), pendingTabId: keep ? job.tabId : null};
  if (job.kind === 'scan' && Array.isArray(result.games)) {
    const games = result.games.slice(0, 50).map(value => C.normalizeGame(job.store, value)).filter(Boolean);
    for (const game of games) {
      const old = s.records[game.id];
      s.records[game.id] = {...old, ...game, ...(old?.pendingTabId != null ? {} : {status: 'detected', updatedAt: Date.now()})};
      if (!run.cancelled && result.signedIn !== false && C.retryDue(old, Date.now(), run.force) && !run.queue.some(task => task.game?.id === game.id)) run.queue.push({store: job.store, kind: 'claim', game});
    }
  }
  // Keep recent history bounded. Confirmed entries never suppress fresh account ownership checks.
  const records = Object.fromEntries(Object.entries(s.records).sort((a,b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0)).slice(0, 250));
  await chrome.storage.local.set({health, records});
  await log(`${C.STORES[job.store].name}${job.game ? ` · ${job.game.title}` : ''}: ${status}. ${note}`);
  run.active = null;
  await saveRun(run);
  if (!keep) await chrome.tabs.remove(job.tabId).catch(() => {});
  await nextJob();
}
async function startRun(force = false) {
  const s = await local(), run = await session();
  if (run.running) return {ok: true, running: true};
  if (!force && (!s.settings.enabled || (s.lastRun && Date.now() - s.lastRun < s.settings.hours * 3600_000))) return {ok: true};
  const queue = Object.keys(C.STORES).filter(key => s.settings.stores[key]).map(store => ({store, kind: 'scan'}));
  if (!queue.length) return {ok: false, error: 'Enable at least one store.'};
  await chrome.storage.local.set({lastRun: Date.now()});
  await saveRun({queue, active: null, running: true, force, startedAt: Date.now()});
  await log(force ? 'Manual check started.' : 'Scheduled check started.');
  await badge();
  await nextJob();
  return {ok: true};
}
async function maintain() {
  if (!(await chrome.alarms.get('check'))) await chrome.alarms.create('check', {periodInMinutes: 1});
  const run = await session();
  if (run.active && Date.now() > run.active.deadline) {
    // A redirect to login/checkout may prevent the receiver from reporting. Preserve that tab.
    await finishJob({status: 'action', note: 'The store did not finish. Open its waiting tab, then close it when done.'}, true);
  } else if (run.running && !run.active) await nextJob();
  ensureNative(); // Daily runs are initiated by the server, never by a second interval scheduler.
}
async function nativeSnapshot() {
  const s = await local(), run = await session();
  const start = run.startedAt ?? 0;
  const games = Object.values(s.records).filter(g => (g.updatedAt ?? 0) >= start || g.pendingTabId != null)
    .map(g => ({store: g.store, title: g.title, status: g.status, note: C.clean(g.note)}));
  const stores = Object.fromEntries(Object.entries(s.health).map(([key,h]) => [key, {status: h.status, signedIn: h.signedIn, note: C.clean(h.note), at: h.at}]));
  const attention = games.some(g => ['action','retry','error','signed-out','detected','attempting'].includes(g.status)) || Object.values(stores).some(h => ['action','retry','error','signed-out'].includes(h.status));
  return {version: chrome.runtime.getManifest().version, enabled: s.settings.enabled, running: run.running,
    summary: {status: run.cancelled ? 'paused' : attention ? 'needs-attention' : 'completed', startedAt: start, finishedAt: run.finishedAt ?? null, stores, games}};
}
async function publishNative(reason = 'state') {
  const port = nativePort;
  if (!port) return;
  const info = await nativeSnapshot();
  if (port !== nativePort) return;
  try { port.postMessage({type: 'state', ...info}); } catch { return; }
  const {dailyControl} = await chrome.storage.session.get('dailyControl');
  if (reason === 'finished' && dailyControl && !info.running) {
    await chrome.storage.session.set({dailyControl: {...dailyControl, finished: true, result: info.summary}});
    try { port.postMessage({type: 'complete', runId: dailyControl.runId, summary: info.summary}); } catch { /* reconnect can replay the durable result */ }
  }
}
function ensureNative() {
  if (nativePort || !chrome.runtime.connectNative) return;
  try {
    const port = chrome.runtime.connectNative('com.free_games_claim.daily'); nativePort = port;
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; if (nativePort === port) nativePort = null; });
    port.onMessage.addListener(message => { void locked(async () => {
      if (message?.type === 'run' && /^[0-9a-f-]{36}$/i.test(message.runId)) {
        const {dailyControl} = await chrome.storage.session.get('dailyControl');
        if (dailyControl?.runId === message.runId && dailyControl.finished) { port.postMessage({type: 'complete', runId: message.runId, summary: dailyControl.result}); return; }
        const s = await local();
        if (!s.settings.enabled) { port.postMessage({type: 'complete', runId: message.runId, summary: {status: 'setup-required', stores: {}, games: []}}); return; }
        await chrome.storage.session.set({dailyControl: {runId: message.runId, closeOnSuccess: message.closeOnSuccess === true}});
        const result = await startRun(true);
        if (!result.ok) { port.postMessage({type: 'complete', runId: message.runId, summary: {status: 'needs-attention', stores: {}, games: [], note: result.error}}); }
      } else if (message?.type === 'result-saved') {
        const {dailyControl} = await chrome.storage.session.get('dailyControl');
        if (dailyControl?.runId === message.runId && dailyControl.finished && dailyControl.result?.status === 'completed' && dailyControl.closeOnSuccess) {
          // The native host verifies this is the dedicated profile before issuing any run.
          // Chrome's windows API is scoped to this profile; other Chrome profiles remain open.
          for (const window of await chrome.windows.getAll({populate: false})) await chrome.windows.remove(window.id);
        }
      }
    }).catch(() => {}); });
    void publishNative();
  } catch { nativePort = null; }
}
async function recoverBrowserSession() {
  const run = await session();
  if (run.running) return; // A worker restart in the same browser session retains the authorized job.
  const s = await local();
  for (const record of Object.values(s.records)) {
    if (record.pendingTabId != null) {
      try {
        const tab = await chrome.tabs.get(record.pendingTabId);
        if (new URL(tab.url).origin !== C.STORES[record.store].origin) record.pendingTabId = null;
      } catch { record.pendingTabId = null; }
    }
    if (record.status === 'attempting') { record.status = 'retry'; record.attemptedAt = 0; record.note = 'Browser restarted before ownership was confirmed.'; }
  }
  for (const [store,health] of Object.entries(s.health)) if (health.pendingTabId != null) {
    try { const tab = await chrome.tabs.get(health.pendingTabId); if (new URL(tab.url).origin !== C.STORES[store].origin) health.pendingTabId = null; }
    catch { health.pendingTabId = null; }
  }
  await chrome.storage.local.set({records: s.records, health: s.health});
  if (s.lastRun && (!s.lastFinished || s.lastFinished < s.lastRun)) await chrome.storage.local.set({lastRun: 0});
}
function uiSender(sender) {
  return sender?.id === chrome.runtime.id && [chrome.runtime.getURL('popup.html'), chrome.runtime.getURL('dashboard.html')].includes(sender.url);
}
async function steamLicense(job, packageId) {
  const result = await chrome.scripting.executeScript({target: {tabId: job.tabId, frameIds: [0]}, world: 'MAIN', args: [packageId, job.game.title], func: function (id, expectedTitle) {
    const visible = el => !!el && el.getClientRects().length > 0;
    const title = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (title(document.querySelector('.apphub_AppName, #appHubAppName')?.textContent) !== title(expectedTitle)) return false;
    for (const block of document.querySelectorAll('.game_area_purchase_game')) {
      if (!visible(block) || block.querySelector('.discount_pct')?.textContent.trim() !== '-100%') continue;
      if (title(block.querySelector('h1')?.textContent?.replace(/^(?:buy|get)\s+/i, '')) !== title(expectedTitle)) continue;
      const amount = block.querySelector('.discount_final_price')?.textContent.trim();
      if (!/^(?:[$€£¥₩₹]|US\$|USD\s*)?\s*0(?:[.,]0{1,3})?(?:\s*(?:USD|EUR|GBP|CAD))?$/.test(amount ?? '')) continue;
      const anchor = [...block.querySelectorAll('a')].find(a => a.getAttribute('href')?.match(/^javascript:\s*AddFreeLicense\(\s*(\d+)\s*\)\s*;?$/i)?.[1] === String(id));
      if (anchor && typeof window.AddFreeLicense === 'function') { window.AddFreeLicense(id); return true; }
    }
    return false;
  }});
  return result[0]?.result === true;
}
async function handle(message, sender) {
  if (!message || sender?.id !== chrome.runtime.id) return {ok: false};
  if (uiSender(sender)) {
    if (message.action === 'state') return {ok: true, state: await local(), run: await session(), nativeReady: !!nativePort};
    if (message.action === 'save') {
      const s = C.settings(message.settings);
      await chrome.storage.local.set({settings: s});
      // Pause cancels queued work; the active store operation is allowed to report safely.
      const run = await session();
      if (!s.enabled && run.running) { run.queue = []; run.cancelled = true; await saveRun(run); }
      await log('Settings saved.');
      await publishNative();
      return {ok: true};
    }
    if (message.action === 'check') return startRun(true);
    if (message.action === 'openDashboard') { await chrome.runtime.openOptionsPage(); return {ok: true}; }
    if (message.action === 'login' && C.STORES[message.store]) {
      const pending = (await local()).health[message.store]?.pendingTabId;
      if (pending != null) { try { await chrome.tabs.update(pending, {active: true}); return {ok: true}; } catch { /* already closed */ } }
      await chrome.tabs.create({url: C.STORES[message.store].login}); return {ok: true};
    }
    if (message.action === 'openGame') {
      const game = (await local()).records[message.id];
      if (!game || !C.urlAllowed(game.store, game.url)) return {ok: false};
      if (game.pendingTabId != null) {
        try { await chrome.tabs.update(game.pendingTabId, {active: true}); return {ok: true}; } catch { /* stale tab; use official product page */ }
      }
      await chrome.tabs.create({url: game.url}); return {ok: true};
    }
    return {ok: false};
  }
  const run = await session(), job = run.active;
  if (message.action === 'hello') {
    if (!job || !C.jobSender(sender, job, job.token)) return {ok: false};
    return {ok: true, job};
  }
  if (!C.jobSender(sender, job, message.token)) return {ok: false};
  if (message.action === 'offers' && job.store === 'epic' && job.kind === 'scan') {
    const response = await fetch(C.API, {credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error('Epic offer lookup failed.');
    return {ok: true, games: C.epicOffers(await response.json())};
  }
  if (message.action === 'verifyEpic' && job.store === 'epic' && job.kind === 'claim') {
    const response = await fetch(C.API, {credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000)});
    if (!response.ok) return {ok: false};
    return {ok: C.epicOffers(await response.json()).some(game => game.id === job.game.id && C.titleMatches(game.title, job.game.title))};
  }
  if (message.action === 'checkpoint' && job.kind === 'claim') {
    if (run.cancelled || !(await local()).settings.stores[job.store]) return {ok: false};
    job.phase = 'purchase-started'; await saveRun(run); return {ok: true};
  }
  if (message.action === 'steamLicense' && job.store === 'steam' && job.kind === 'claim' && !run.cancelled && (await local()).settings.stores.steam && Number.isSafeInteger(message.packageId) && message.packageId > 0) return {ok: await steamLicense(job, message.packageId)};
  if (message.action === 'result') {
    await finishJob(message.result ?? {}, message.result?.status === 'action' || (message.result?.status === 'signed-out' && job.kind === 'claim'));
    await badge(); return {ok: true};
  }
  return {ok: false};
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  locked(() => handle(message, sender)).then(reply, async () => { await log('An operation failed; it will be retried.').catch(() => {}); reply({ok: false, error: 'The store request failed. Try again later.'}); });
  return true;
});
chrome.alarms.onAlarm.addListener(() => { void locked(maintain).catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { void locked(maintain).catch(() => {}); });
chrome.tabs.onRemoved.addListener(tabId => { void locked(async () => {
  const s = await local(); let changed = false;
  for (const record of Object.values(s.records)) if (record.pendingTabId === tabId) { record.pendingTabId = null; record.attemptedAt = 0; changed = true; }
  for (const health of Object.values(s.health)) if (health.pendingTabId === tabId) { health.pendingTabId = null; changed = true; }
  if (changed) await chrome.storage.local.set({records: s.records, health: s.health});
  if ((await session()).active?.tabId === tabId) await finishJob({status: 'retry', note: 'Claim tab closed before ownership was confirmed.'});
}).catch(() => {}); });
chrome.runtime.onInstalled.addListener(details => { void locked(async () => {
  await chrome.storage.local.setAccessLevel({accessLevel: 'TRUSTED_CONTEXTS'});
  await chrome.runtime.setUninstallURL('');
  if (details.reason === 'install') { await chrome.storage.local.set({settings: C.DEFAULTS}); await chrome.runtime.openOptionsPage(); }
  await maintain();
}).catch(() => {}); });
void locked(async () => {
  await chrome.storage.local.setAccessLevel({accessLevel: 'TRUSTED_CONTEXTS'});
  await recoverBrowserSession();
  await maintain();
  ensureNative();
}).catch(() => {});
