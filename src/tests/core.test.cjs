const {test} = require('node:test');
const assert = require('node:assert/strict');
const C = require('../extension/core.js');
test('allowlists reject foreign hosts, credentials, unsafe schemes, redirects and wrong products', () => {
  for (const url of ['https://store.epicgames.com.evil.test/en-US/p/foo', 'http://store.epicgames.com/en-US/p/foo', 'https://x@store.epicgames.com/en-US/p/foo', 'javascript:alert(1)', 'https://store.epicgames.com/en-US/p/foo?redirect=https://evil.test', 'https://store.epicgames.com/en-US/p/foo#token']) assert.equal(C.urlAllowed('epic',url),false,url);
  assert.equal(C.urlAllowed('epic','https://store.epicgames.com/en-US/p/foo?lang=en-US'),true);
  assert.equal(C.urlAllowed('steam','https://store.steampowered.com/app/123/?l=english'),true);
  assert.equal(C.urlAllowed('steam','https://store.steampowered.com/checkout/'),false);
  assert.equal(C.urlAllowed('gog','https://www.gog.com/en/game/foo'),true);
});
test('only unambiguous zero amounts pass, including comma decimal prices', () => {
  for (const amount of ['Free','$0.00','0,00 €','0.00 USD','USD 0.00','0','€0,00']) {
    if (amount === '0,00 €') assert.equal(C.zeroAmount(amount), false);
    else assert.equal(C.zeroAmount(amount),true,amount);
  }
  for (const amount of ['-$0.00','$10.00','$0.00 $5.00','0.01','FREE trial','0-1','0.00 per month','', 'Total $0.00']) assert.equal(C.zeroAmount(amount),false,amount);
});
test('checkout rejects paid, unknown and mixed carts, wrong titles, and multiple line items', () => {
  assert.equal(C.checkoutSafe('Game','Game',['$0.00'],['Game']),true);
  for (const [heading,totals,products] of [['Other',['0'],['Game']],['Game',[],['Game']],['Game',['0','1'],['Game']],['Game',['0'],['Game','Addon']],['Game',['0'],['Game','Game']],['Game',['0'],[]]]) assert.equal(C.checkoutSafe('Game',heading,totals,products),false);
  assert.equal(C.totalValue('Subtotal $0.00'),null);
  assert.equal(C.totalValue('TOTAL\n$0.00'),'$0.00');
});
const now = Date.parse('2026-12-12T15:00:00Z');
function epic(overrides = {}) { return {title:'Test Game',categories:[{path:'games'}],productSlug:'test-game/home',price:{totalPrice:{discountPrice:0,originalPrice:1999}},promotions:{promotionalOffers:[{promotionalOffers:[{startDate:'2026-12-11T00:00:00Z',endDate:'2026-12-13T00:00:00Z',discountSetting:{discountPercentage:0}}]}]},...overrides}; }
const payload = rows => ({data:{Catalog:{searchStore:{elements:rows}}}});
test('Epic accepts active free-to-keep giveaways and normalizes product slugs', () => {
  assert.equal(C.epicOffers(payload([epic()]),now)[0].url,'https://store.epicgames.com/en-US/p/test-game?lang=en-US');
  assert.equal(C.epicOffers(payload([epic(),epic()]),now).length,1);
  assert.equal(C.epicOffers(payload([epic({productSlug:'../evil'})]),now).length,0);
});
test('Epic rejects paid, upcoming, expired, permanently-free and malformed offers', () => {
  for (const row of [epic({price:{totalPrice:{discountPrice:1,originalPrice:1999}}}),epic({categories:[{path:'addons'}]}),epic({promotions:{}})]) assert.deepEqual(C.epicOffers(payload([row]),now),[]);
  assert.deepEqual(C.epicOffers(payload([epic()]),now+10*86400_000),[]);
  assert.deepEqual(C.epicOffers(payload([epic()]),now-10*86400_000),[]);
  assert.throws(() => C.epicOffers({}));
});
test('Epic live-feed regression: timed giveaways with originalPrice zero remain claimable', () => {
  assert.equal(C.epicOffers(payload([epic({price:{totalPrice:{discountPrice:0,originalPrice:0}}})]),now).length,1);
});
function gog(product = {id:'123',slug:'test_game',title:'Test Game'}) { return {'x/v1/pages/home':{body:{sections:[{sectionType:'GIVEAWAY_SECTION',sectionId:'a'}]}},'x/v1/pages/home/sections/a?q=1':{body:{properties:{product,endDate:'2026-12-13T00:00:00Z'}}}}; }
test('GOG identifies exact giveaway product and expiration, and refuses unknown layout', () => {
  assert.equal(C.gogOffer(gog(),now).productId,'123');
  assert.equal(C.gogOffer(gog(),now+10*86400_000),null);
  assert.throws(() => C.gogOffer({}));
  const state=gog(); state['x/v1/pages/home/sections/ab']=state['x/v1/pages/home/sections/a?q=1']; delete state['x/v1/pages/home/sections/a?q=1'];
  assert.throws(() => C.gogOffer(state));
});
test('GOG never treats malformed or ambiguous HTTP-200 bodies as success', () => {
  for (const value of ['', 'null', '[]', 'true', '0', '<html>login</html>', '{bad}', '{"error":"failed"}']) assert.equal(C.parseGogClaim(value),false,value);
  assert.equal(C.parseGogClaim(' {} '),true);
});
test('failed and signed-out claims retry; seen titles and old ownership do not block a new account', () => {
  assert.equal(C.retryDue({status:'retry',attemptedAt:now-3600001},now),true);
  assert.equal(C.retryDue({status:'owned',attemptedAt:now-3600001},now),true);
  assert.equal(C.retryDue({status:'signed-out',attemptedAt:now},now),false);
  assert.equal(C.retryDue({status:'signed-out',attemptedAt:now},now,true),true);
  assert.equal(C.retryDue({pendingTabId:1},now,true),false);
});
test('messages require exact tab, top frame, origin, current product, and nonce', () => {
  const game=C.normalizeGame('steam',{title:'Game',url:'https://store.steampowered.com/app/123/'});
  const job={store:'steam',kind:'claim',game,tabId:3,token:'secret',deadline:Date.now()+10000};
  const sender={tab:{id:3},frameId:0,url:game.url};
  assert.equal(C.jobSender(sender,job,'secret'),true);
  for (const bad of [{...sender,frameId:1},{...sender,tab:{id:4}},{...sender,url:'https://evil.test/app/123/'},{...sender,url:'https://store.steampowered.com/app/456/'}]) assert.equal(C.jobSender(bad,job,'secret'),false);
  assert.equal(C.jobSender(sender,job,'wrong'),false);
  assert.equal(C.jobSender(sender,{...job,deadline:1},'secret'),false);
});
test('settings and diagnostics reject unexpected data without exporting private URLs', () => {
  assert.deepEqual(Object.keys(C.settings({stores:{prime:true}}).stores),['epic','steam','gog']);
  assert.equal(C.settings({enabled:1,hours:0}).enabled,false);
  assert.equal(C.settings({hours:0}).hours,24);
  assert.equal(C.clean('https://host.test/?token=secret private@example.com'),'[redacted] [redacted]');
});
