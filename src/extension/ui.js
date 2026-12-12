'use strict';
const $ = id => document.getElementById(id);
const labels = {owned: 'In library', action: 'Needs attention', 'signed-out': 'Sign in needed', retry: 'Will retry', error: 'Check failed', scanned: 'Checked', detected: 'Found', attempting: 'Checking ownership'};
let latest, editing = false;
const time = value => value ? new Date(value).toLocaleString(undefined, {hour12: false}) : 'Never';
const send = async (action, fields = {}) => {
  const result = await chrome.runtime.sendMessage({action, ...fields});
  if (!result?.ok) throw new Error(result?.error ?? 'This action could not be completed.');
  return result;
};
function element(tag, value, cls) { const el = document.createElement(tag); if (value !== undefined) el.textContent = value; if (cls) el.className = cls; return el; }
function button(title, action) { const el = element('button', title, 'secondary'); el.addEventListener('click', () => run(action)); return el; }
async function run(action) { try { await action(); $('notice').textContent = ''; await refresh(); } catch (error) { $('notice').textContent = FGC.clean(error.message); } }
async function refresh() {
  const result = await send('state'); latest = result;
  const {state: s, run: active} = result;
  $('schedule').textContent = active.running ? 'Checking stores in the background…' : `${s.settings.enabled ? 'Daily claiming enabled · 12:15 Eastern' : 'Daily claiming is paused'} · ${result.nativeReady ? 'Server launcher connected' : 'Server launcher not connected'} · Last finished: ${time(s.lastFinished)}`;
  $('check').disabled = active.running;
  if (!editing) {
    if ($('enabled')) $('enabled').checked = s.settings.enabled;
    if ($('hours')) $('hours').value = s.settings.hours;
    const stores = $('stores'); stores.replaceChildren();
    for (const [id, store] of Object.entries(FGC.STORES)) {
      const card = element('div', undefined, 'store'), heading = element('div', undefined, 'store-title');
      heading.append(element('h3', store.name));
      if ($('enabled')) { const input = element('input'); input.type = 'checkbox'; input.checked = s.settings.stores[id]; input.id = `store-${id}`; input.setAttribute('aria-label', `Enable ${store.name}`); input.addEventListener('change', () => { editing = true; }); heading.append(input); }
      card.append(heading);
      const h = s.health[id];
      card.append(element('p', h ? labels[h.status] ?? 'Unchecked' : 'Not checked yet', `status ${h?.status ?? ''}`));
      card.append(element('p', h?.note || 'Sign in, then run your first check.', 'muted'));
      card.append(button(h?.pendingTabId != null ? 'Open waiting tab' : 'Sign in / open store', () => send('login', {store: id})));
      stores.append(card);
    }
  }
  if ($('games')) {
    const records = Object.values(s.records).sort((a,b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    $('count').textContent = `${records.filter(g => g.status === 'owned').length} confirmed · ${records.length} tracked`;
    $('games').replaceChildren();
    if (!records.length) $('games').append(element('div', 'No offers checked yet. Sign in and select Check now.', 'empty'));
    for (const game of records) {
      const row = element('div', undefined, 'game'), info = element('div');
      info.append(element('strong', game.title), element('small', `${FGC.STORES[game.store].name} · ${labels[game.status] ?? game.status} · ${time(game.updatedAt)}`));
      if (game.note) info.append(element('small', game.note));
      row.append(info, button(game.pendingTabId != null ? 'Open waiting tab' : 'View game', () => send('openGame', {id: game.id})));
      $('games').append(row);
    }
    $('activity').replaceChildren();
    for (const item of s.activity) { const li = element('li'); li.append(element('time', time(item.at)), document.createTextNode(item.message)); $('activity').append(li); }
  }
}
$('check').addEventListener('click', () => run(() => send('check')));
$('dashboard')?.addEventListener('click', () => run(() => send('openDashboard')));
for (const id of ['enabled', 'hours']) $(id)?.addEventListener('change', () => { editing = true; });
$('save')?.addEventListener('click', () => run(async () => {
  await send('save', {settings: {enabled: $('enabled').checked, hours: 24, stores: Object.fromEntries(Object.keys(FGC.STORES).map(id => [id, $(`store-${id}`).checked]))}});
  editing = false;
}));
$('export')?.addEventListener('click', () => {
  if (!latest) return;
  const s = latest.state;
  const report = {version: '5.1.0', exportedAt: new Date().toISOString(), settings: s.settings, health: Object.fromEntries(Object.entries(s.health).map(([key,h]) => [key, {status: h.status, signedIn: h.signedIn, note: h.note, at: h.at}])),
    games: Object.values(s.records).map(g => ({store: g.store, title: g.title, status: g.status, note: g.note, confirmedAt: g.confirmedAt})), activity: s.activity};
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], {type: 'application/json'}));
  const link = element('a'); link.href = url; link.download = 'free-games-claim-report.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
void refresh().catch(error => { $('notice').textContent = FGC.clean(error.message); });
chrome.storage.onChanged.addListener(() => { void refresh().catch(error => { $('notice').textContent = FGC.clean(error.message); }); });
