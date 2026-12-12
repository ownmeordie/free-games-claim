/* GPL-3.0. Runs only in the isolated, top-level store content-script world. */
(async function () {
  'use strict';
  if (globalThis.__freeGamesClaim) return;
  globalThis.__freeGamesClaim = true;
  const C = FGC;
  const greeting = await chrome.runtime.sendMessage({action: 'hello'}).catch(() => null);
  if (!greeting?.ok) return; // Ordinary user tabs never click or claim anything.
  const job = greeting.job;
  const ask = (action, extra = {}) => chrome.runtime.sendMessage({action, token: job.token, ...extra});
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = element => !!element && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden' && getComputedStyle(element).display !== 'none';
  const text = element => (element?.innerText ?? element?.textContent ?? '').trim();
  const buttons = root => [...root.querySelectorAll('button, a[role="button"], input[type="submit"]')].filter(visible);
  const exactButton = (root, labels) => buttons(root).find(el => !el.disabled && labels.includes(text(el).toLowerCase()));
  const outcome = (status, note, extra = {}) => ({status, note, ...extra});
  async function until(read, timeout = 20000) {
    const end = Math.min(Date.now() + timeout, job.deadline - 5000);
    do { const value = await read(); if (value) return value; await wait(500); } while (Date.now() < end);
    return null;
  }
  function challenge(doc = document) {
    if (/^just a moment/i.test(doc.title) || doc.querySelector('#challenge-form, #challenge-running, section[data-testid="content-gate"]')) return true;
    return [...doc.querySelectorAll('iframe[src*="hcaptcha.com"], iframe[src*="recaptcha"], iframe[src*="challenges.cloudflare.com"]')].some(frame => visible(frame) && frame.getBoundingClientRect().width > 100 && frame.getBoundingClientRect().height > 70);
  }
  async function jsonRequest(path) {
    const response = await fetch(path, {credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(15000)});
    if (response.status === 401 || response.status === 403) return {unauthorized: true};
    if (!response.ok) throw new Error('The store request failed.');
    const data = await response.json();
    return {data};
  }
  async function checkpoint() {
    const response = await ask('checkpoint');
    if (!response?.ok) throw new Error('The claim authorization expired.');
  }
  function epicBuy() {
    return [...document.querySelectorAll('button[class*="_sidebarBuyButton_"], [data-testid="purchase-cta-button"]')].find(visible);
  }
  function epicLogin() {
    const value = document.querySelector('egs-navigation')?.getAttribute('isloggedin');
    return value === 'true' ? true : value === 'false' ? false : null;
  }
  function pageHeading() { return text(document.querySelector('h1')); }
  function roots() {
    const documents = [document];
    for (const frame of document.querySelectorAll('iframe')) {
      try { if (visible(frame) && frame.contentDocument?.body) documents.push(frame.contentDocument); } catch { /* Inaccessible checkout is handed to the user. */ }
    }
    return documents;
  }
  function checkoutEvidence(doc, button) {
    // Scope to the actual checkout, never the whole product page or crossed-out prices.
    const scope = button.closest('[role="dialog"], form, [data-testid="order-summary"], .payment-order-summary') ?? (doc !== document ? doc.body : null);
    if (!scope) return {totals: [], products: []};
    const totals = [];
    for (const row of scope.querySelectorAll('[data-testid*="total"], [class*="total-price"], [class*="totalPrice"], [class*="total-price"], tr, dl, [class*="summary-row"], [class*="summaryRow"]')) {
      if (!visible(row)) continue;
      const amount = C.totalValue(text(row));
      if (amount !== null) totals.push(amount);
    }
    // Some checkouts use a label/value sibling row with no stable class.
    for (const label of scope.querySelectorAll('span, div, dt, th')) {
      if (label.children.length || !visible(label) || !/^(?:total|order total|total price|total due|amount due)$/i.test(text(label))) continue;
      const value = label.nextElementSibling;
      if (visible(value)) totals.push(text(value));
    }
    const selectors = '[data-testid="product-name"], [data-testid="offer-title"], [class*="offer-title"], [class*="product-name"], [class*="productName"], [class*="offerTitle"]';
    const products = [...scope.querySelectorAll(selectors)].filter(visible).map(text);
    return {totals, products};
  }
  async function epicScan() {
    const offers = await ask('offers');
    if (!offers?.ok) return outcome('retry', 'Epic offers could not be loaded.');
    await until(() => epicLogin() !== null, 10000);
    const signedIn = epicLogin();
    return outcome(signedIn === false ? 'signed-out' : 'scanned', signedIn === false ? 'Sign in to Epic Games, then Check now.' : `${offers.games.length} free-to-keep offers found.`, {games: offers.games, ...(signedIn === null ? {} : {signedIn})});
  }
  async function epicClaim() {
    await until(() => epicBuy() || epicLogin() === false || challenge(), 45000);
    if (challenge()) return outcome('action', 'Complete the store security or age check in the waiting tab.');
    if (epicLogin() === false) return outcome('signed-out', 'Sign in to Epic Games in the waiting tab.', {signedIn: false});
    const buy = epicBuy();
    if (!C.titleMatches(job.game.title, pageHeading())) return outcome('action', 'The product title could not be verified. Review the waiting tab.');
    if (text(buy).toLowerCase() === 'in library') return outcome('owned', 'Epic confirms In Library.', {signedIn: true});
    if (job.phase !== 'start') return outcome('action', 'The page reloaded during checkout. Review the waiting tab before retrying.');
    if (text(buy).toLowerCase() !== 'get' || buy.disabled) return outcome('action', 'The free Get button is unavailable.');
    // Get itself can be a quick purchase. Require a currently-free official offer AND a visible zero price beside its CTA.
    const container = buy.closest('aside, [data-testid="purchase-section"], [class*="_sidebar_"]') ?? buy.parentElement?.parentElement;
    const prices = [...(container?.querySelectorAll('[data-testid*="price"], [class*="finalPrice"], [class*="final-price"], [class*="discountedPrice"]') ?? [])]
      .filter(el => visible(el) && !el.closest('del, s')).map(text);
    const explicitFree = [...(container?.querySelectorAll('span, div') ?? [])].some(el => el.children.length === 0 && visible(el) && text(el).toLowerCase() === 'free');
    if ((!prices.length || !prices.every(C.zeroAmount)) && !explicitFree) return outcome('action', 'A zero product price could not be verified. No purchase was submitted.');
    // Refresh the fixed official feed immediately before the first possible purchase.
    const response = await ask('verifyEpic');
    if (!response?.ok) return outcome('retry', 'Epic no longer confirms this offer is free.');
    await checkpoint();
    buy.click();
    let clicked = new Set();
    const result = await until(async () => {
      if (!C.titleMatches(job.game.title, pageHeading())) return outcome('action', 'Product identity changed during checkout.');
      if (text(epicBuy()).toLowerCase() === 'in library') return outcome('owned', 'Epic confirms In Library.', {signedIn: true});
      if (roots().some(doc => challenge(doc))) return outcome('action', 'Complete the security check in the waiting tab.');
      for (const doc of roots()) {
        const confirm = exactButton(doc, ['place order', 'add to library', 'i accept']);
        if (!confirm || clicked.has(text(confirm).toLowerCase())) continue;
        const evidence = checkoutEvidence(doc, confirm);
        if (!C.checkoutSafe(job.game.title, pageHeading(), evidence.totals, evidence.products)) return outcome('action', 'Checkout total or its single product could not be verified. No confirmation was clicked.');
        await checkpoint();
        clicked.add(text(confirm).toLowerCase());
        confirm.click();
        await wait(1500);
      }
      // Wait for the product CTA to become In Library; generic success text alone is insufficient.
      return null;
    }, 90000);
    return result ?? outcome('action', 'Ownership has not been confirmed. Review the waiting tab.');
  }
  function steamLogin() { return document.querySelector('#global_actions') ? !!document.querySelector('#account_pulldown') : null; }
  async function steamOwned(appId) {
    const response = await jsonRequest('/dynamicstore/userdata/');
    const list = response.data?.rgOwnedApps;
    return Array.isArray(list) ? list.some(id => Number(id) === Number(appId)) : null;
  }
  async function steamScan() {
    if (challenge()) return outcome('action', 'Complete the Steam security check.');
    const list = await until(() => document.querySelector('#search_result_container'));
    if (!list) return outcome('retry', 'Steam search results could not be read.');
    const games = [];
    for (const row of list.querySelectorAll('a.search_result_row')) {
      if (text(row.querySelector('.discount_pct, .search_discount span')) !== '-100%') continue;
      const url = new URL(row.href), match = url.pathname.match(/^\/app\/(\d+)\/?$/);
      if (url.origin !== C.STORES.steam.origin || !match) continue;
      const game = C.normalizeGame('steam', {title: text(row.querySelector('.title')), url: `${url.origin}/app/${match[1]}/?l=english`});
      if (game && !games.some(g => g.id === game.id)) games.push(game);
    }
    const signedIn = steamLogin();
    return outcome(signedIn === false ? 'signed-out' : 'scanned', signedIn === false ? 'Sign in to Steam, then Check now.' : `${games.length} free-to-keep offers found.`, {games, ...(signedIn === null ? {} : {signedIn})});
  }
  async function steamClaim() {
    await until(() => document.querySelector('.apphub_AppName, #appHubAppName') || steamLogin() === false || challenge());
    if (challenge()) return outcome('action', 'Complete the Steam security check.');
    if (steamLogin() !== true) return outcome('signed-out', 'Sign in to Steam in the waiting tab.', {signedIn: false});
    if (!C.titleMatches(job.game.title, text(document.querySelector('.apphub_AppName, #appHubAppName')))) return outcome('action', 'Steam product title could not be verified.');
    const appId = new URL(job.game.url).pathname.match(/\/app\/(\d+)/)[1];
    if (await steamOwned(appId)) return outcome('owned', 'Steam confirms ownership.', {signedIn: true});
    if (job.phase !== 'start') return outcome('action', 'Steam reloaded during the claim. Check its waiting tab.');
    const purchase = [...document.querySelectorAll('.game_area_purchase_game')].filter(visible).find(block =>
      text(block.querySelector('.discount_pct')) === '-100%' && C.zeroAmount(text(block.querySelector('.discount_final_price'))) &&
      C.titleMatches(job.game.title, text(block.querySelector('h1')).replace(/^(?:buy|get)\s+/i, '')));
    if (!purchase) return outcome('action', 'Steam no longer shows a 100% discount and zero final price.');
    const anchor = [...purchase.querySelectorAll('a')].find(a => /^javascript:\s*AddFreeLicense\(\s*\d+\s*\)\s*;?$/i.test(a.getAttribute('href') ?? ''));
    if (!anchor) return outcome('action', 'Steam requires a different checkout flow. Finish the zero-price claim in the waiting tab.');
    const packageId = Number(anchor.getAttribute('href').match(/\(\s*(\d+)/)[1]);
    await checkpoint();
    const added = await ask('steamLicense', {packageId});
    if (!added?.ok) return outcome('retry', 'Steam free-license submission could not be verified.');
    const owned = await until(async () => { await wait(1500); return await steamOwned(appId) === true; }, 45000);
    return owned ? outcome('owned', 'Steam confirms the game is in your library.', {signedIn: true}) : outcome('action', 'Steam has not confirmed ownership. A click is not counted as a claim.');
  }
  async function gogCurrent() {
    // Fresh state avoids claiming a replacement giveaway using a stale scan result.
    const response = await fetch('/en/', {credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error('GOG homepage unavailable.');
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const raw = doc.querySelector('script#gogcom-store-state[type="application/json"]')?.textContent;
    if (!raw) throw new Error('GOG giveaway data changed.');
    return C.gogOffer(JSON.parse(raw));
  }
  async function gogStatus() {
    const response = await jsonRequest('/giveaway/status');
    if (response.unauthorized) return response;
    if (typeof response.data?.isClaimed !== 'boolean') throw new Error('GOG returned an unexpected giveaway status.');
    return response;
  }
  async function gog() {
    if (challenge()) return outcome('action', 'Complete the GOG security check.');
    const game = await gogCurrent();
    if (!game) return outcome('scanned', 'No active GOG giveaway.');
    const status = await gogStatus();
    if (status.unauthorized) return outcome('signed-out', 'Sign in to GOG, then Check now.', {signedIn: false, games: job.kind === 'scan' ? [game] : undefined});
    if (job.kind === 'scan') return outcome('scanned', 'GOG giveaway found.', {games: [game], signedIn: true});
    if (game.id !== job.game.id || game.productId !== job.game.productId) return outcome('retry', 'The GOG giveaway changed; a new check is required.');
    if (status.data.isClaimed) return outcome('owned', 'GOG confirms this giveaway was claimed.', {signedIn: true});
    if (job.phase !== 'start') return outcome('action', 'GOG claim was interrupted. Check its waiting tab.');
    await checkpoint();
    const response = await fetch('/giveaway/claim', {method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(15000)});
    if (response.status === 401 || response.status === 403) return outcome('signed-out', 'GOG requires sign-in or a security check.', {signedIn: false});
    if (!response.ok || !C.parseGogClaim(await response.text())) return outcome('retry', 'GOG did not return its expected claim acknowledgement.');
    const verified = await until(async () => (await gogStatus()).data?.isClaimed === true, 20000);
    const current = verified ? await gogCurrent() : null;
    if (verified && current?.id === game.id && current?.productId === game.productId) return outcome('owned', 'GOG confirms the giveaway is claimed.', {signedIn: true});
    return outcome('retry', 'GOG has not confirmed the claim. It will be retried.');
  }
  try {
    let result;
    if (job.store === 'epic') result = await (job.kind === 'scan' ? epicScan() : epicClaim());
    else if (job.store === 'steam') result = await (job.kind === 'scan' ? steamScan() : steamClaim());
    else if (job.store === 'gog') result = await gog();
    else return;
    await ask('result', {result});
  } catch {
    await ask('result', {result: outcome('retry', 'The store could not be checked. No ownership was assumed.')}).catch(() => {});
  }
})();
