/* Free Games Claim. GPL-3.0. Store parsing adapted from spin311/epic-free-games-claim. */
(function (root) {
  'use strict';
  const STORES = Object.freeze({
    epic: {name: 'Epic Games', origin: 'https://store.epicgames.com', scan: 'https://store.epicgames.com/en-US/free-games?lang=en-US', login: 'https://store.epicgames.com/en-US/'},
    steam: {name: 'Steam', origin: 'https://store.steampowered.com', scan: 'https://store.steampowered.com/search/?sort_by=Price_ASC&maxprice=free&category1=998&specials=1&ndl=1&l=english', login: 'https://store.steampowered.com/login/'},
    gog: {name: 'GOG', origin: 'https://www.gog.com', scan: 'https://www.gog.com/en/', login: 'https://www.gog.com/en/'},
  });
  const API = 'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US';
  const DEFAULTS = Object.freeze({enabled: false, hours: 6, stores: {epic: true, steam: true, gog: true}});
  const OUTCOMES = ['owned', 'action', 'signed-out', 'retry', 'error', 'scanned'];
  function clean(value, limit = 160) {
    return String(value ?? '').replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[redacted]')
      .replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
  }
  function settings(value) {
    return {enabled: value?.enabled === true, hours: [1, 6, 12, 24].includes(value?.hours) ? value.hours : 6,
      stores: Object.fromEntries(Object.keys(STORES).map(key => [key, value?.stores?.[key] !== false]))};
  }
  function urlAllowed(store, value, kind = 'claim') {
    try {
      const url = new URL(value);
      if (!STORES[store] || url.origin !== STORES[store].origin || url.username || url.password || url.hash) return false;
      if (kind === 'scan') return url.href === STORES[store].scan;
      if (store === 'epic') return /^\/en-US\/(?:p|bundle)\/[a-zA-Z0-9_-]+$/.test(url.pathname) && [...url.searchParams].every(([k,v]) => k === 'lang' && v === 'en-US');
      if (store === 'steam') return /^\/app\/\d+\/?$/.test(url.pathname) && [...url.searchParams].every(([k,v]) => k === 'l' && v === 'english');
      return /^\/en\/game\/[a-zA-Z0-9_-]+$/.test(url.pathname) && !url.search;
    } catch { return false; }
  }
  function identity(store, value) {
    if (!urlAllowed(store, value)) return null;
    return `${store}:${new URL(value).pathname.replace(/\/$/, '')}`;
  }
  function normalizeGame(store, value) {
    if (!value || !urlAllowed(store, value.url)) return null;
    const id = identity(store, value.url), title = clean(value.title, 180);
    if (!id || !title) return null;
    return {id, store, title, url: value.url, ...(typeof value.productId === 'string' && /^\d+$/.test(value.productId) ? {productId: value.productId} : {}),
      ...(Number.isFinite(Date.parse(value.ends)) ? {ends: new Date(value.ends).toISOString()} : {})};
  }
  function epicOffers(payload, now = Date.now()) {
    const elements = payload?.data?.Catalog?.searchStore?.elements;
    if (!Array.isArray(elements)) throw new Error('Epic returned an unexpected offer list.');
    const games = [];
    for (const item of elements) {
      const price = item.price?.totalPrice;
      // Curated giveaways can report originalPrice=0 during the promotion.
      // The active timed promotion, not the original-price field, proves this is a giveaway.
      const categories = (item.categories ?? []).map(c => c.path);
      if (price?.discountPrice !== 0 || !categories.some(c => c === 'games' || c === 'bundles' || c.startsWith('games/')) || categories.some(c => /addons|dlc|demo|trial/i.test(c))) continue;
      const promotions = item.promotions?.promotionalOffers?.flatMap(group => group.promotionalOffers ?? []) ?? [];
      const promo = promotions.find(p => p.discountSetting?.discountPercentage === 0 && Date.parse(p.startDate) <= now && Date.parse(p.endDate) > now);
      if (!promo) continue;
      const slugs = [...(item.catalogNs?.mappings ?? []).map(m => m.pageSlug), ...(item.offerMappings ?? []).map(m => m.pageSlug), item.productSlug];
      const slug = slugs.find(s => typeof s === 'string' && /^[a-zA-Z0-9_-]+(?:\/home)?$/.test(s))?.split('/')[0];
      if (!slug) continue;
      const type = item.categories?.some(c => c.path === 'bundles') ? 'bundle' : 'p';
      const game = normalizeGame('epic', {title: item.title, url: `${STORES.epic.origin}/en-US/${type}/${slug}?lang=en-US`, ends: promo.endDate});
      if (game && !games.some(g => g.id === game.id)) games.push(game);
    }
    return games;
  }
  function gogOffer(state, now = Date.now()) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('GOG store data changed.');
    const page = Object.entries(state).find(([key, entry]) => /\/v1\/pages\/[^/]+$/.test(key.split('?')[0]) && Array.isArray(entry?.body?.sections));
    if (!page) throw new Error('GOG page sections are unavailable.');
    const section = page[1].body.sections.find(s => s.sectionType === 'GIVEAWAY_SECTION');
    if (!section) return null;
    const data = Object.entries(state).find(([key]) => key.split('?')[0].endsWith(`/sections/${section.sectionId}`))?.[1]?.body?.properties;
    if (!data) throw new Error('GOG giveaway details are unavailable.');
    if (!data.product) return null;
    if (!Number.isFinite(Date.parse(data.endDate))) throw new Error('GOG giveaway expiry could not be verified.');
    if (Date.parse(data.endDate) <= now) return null;
    const product = data.product;
    const game = normalizeGame('gog', {title: product.title, url: `${STORES.gog.origin}/en/game/${product.slug}`, productId: String(product.id ?? ''), ends: data.endDate});
    if (!game) throw new Error('GOG giveaway product could not be verified.');
    return game;
  }
  function parseGogClaim(text) {
    // Only the observed empty JSON object is an acknowledgement, never null/HTML/empty content.
    try { const data = JSON.parse(text); return !!data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length === 0; } catch { return false; }
  }
  function normalizedTitle(value) { return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); }
  function titleMatches(expected, actual) { const a = normalizedTitle(expected), b = normalizedTitle(actual); return a.length > 1 && a === b; }
  function zeroAmount(value) {
    const text = String(value ?? '').trim().replace(/\u00a0/g, ' ');
    if (/^free$/i.test(text)) return true;
    return /^(?:(?:US\$|CA\$|AU\$|[$€£¥₩₹]|USD|EUR|GBP|CAD|AUD|JPY|KRW)\s*)?0(?:[.,]0{1,3})?(?:\s*(?:USD|EUR|GBP|CAD|AUD|JPY|KRW))?$/.test(text);
  }
  function totalValue(label) {
    const match = String(label ?? '').trim().match(/^(?:total|order total|total price|total due|amount due)\s*[:\n]?\s*(.+)$/i);
    return match ? match[1].trim() : null;
  }
  function checkoutSafe(expected, heading, totals, lineItems) {
    return titleMatches(expected, heading) && lineItems.length === 1 && titleMatches(expected, lineItems[0]) && totals.length > 0 && totals.every(zeroAmount);
  }
  function retryDue(record, now = Date.now(), force = false) {
    if (record?.pendingTabId != null) return false;
    return force || !record?.attemptedAt || now - record.attemptedAt >= 60 * 60 * 1000;
  }
  function jobSender(sender, job, token) {
    if (!job || sender?.frameId !== 0 || sender?.tab?.id !== job.tabId || token !== job.token || Date.now() > job.deadline) return false;
    try {
      const url = new URL(sender.url);
      if (url.origin !== STORES[job.store].origin) return false;
      if (job.kind === 'claim' && job.store !== 'gog') return identity(job.store, `${url.origin}${url.pathname}${job.store === 'epic' ? '?lang=en-US' : ''}`) === job.game.id;
      return url.pathname === new URL(STORES[job.store].scan).pathname;
    } catch { return false; }
  }
  const api = {STORES, API, DEFAULTS, OUTCOMES, clean, settings, urlAllowed, identity, normalizeGame, epicOffers, gogOffer, parseGogClaim, titleMatches, zeroAmount, totalValue, checkoutSafe, retryDue, jobSender};
  root.FGC = Object.freeze(api);
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
