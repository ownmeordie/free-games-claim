const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const C = require('../extension/core.js');
const code = fs.readFileSync(path.join(__dirname,'../extension/content.js'),'utf8');
class El {
  constructor(value='',single={},multi={}) {this.innerText=value;this.textContent=value;this.single=single;this.multi=multi;this.children=[];this.disabled=false;this.clicked=0;}
  querySelector(selector){return this.single[selector]??null;}
  querySelectorAll(selector){return this.multi[selector]??[];}
  getClientRects(){return [1];}
  getBoundingClientRect(){return {width:300,height:200};}
  closest(selector){return this.closestMap?.[selector]??null;}
  getAttribute(name){return this.attributes?.[name]??null;}
  click(){this.clicked++;this.onClick?.();}
}
async function execute({job,doc,fetchImpl,answers={}}={}) {
  const requests=[];let clock=Date.now();
  const NativeDate=Date;
  class Clock extends NativeDate {static now(){return clock;}}
  const context=vm.createContext({FGC:C,document:doc??new El(),Date:Clock,URL,AbortSignal,DOMParser:class {parseFromString(value){return {querySelector(){return {textContent:value}}};}},getComputedStyle:()=>({visibility:'visible',display:'block'}),setTimeout(fn,ms){clock+=ms;fn();},fetch:fetchImpl??(async()=>{throw new Error('Unexpected network request');}),chrome:{runtime:{async sendMessage(request){requests.push(request);if(request.action==='hello')return job?{ok:true,job}: {ok:false};if(request.action==='result')return {ok:true};const answer=answers[request.action];return typeof answer==='function'?answer(request):answer??{ok:true};}}}});
  await vm.runInContext(code,context);
  return {requests,result:requests.find(r=>r.action==='result')?.result};
}
const epicSelector='button[class*="_sidebarBuyButton_"], [data-testid="purchase-cta-button"]';
function epicFixture({price='$0.00',heading='Test Game',total='$0.00',products=['Test Game'],signedIn=true}={}) {
  const buy=new El('Get'),h1=new El(heading),login=new El();login.attributes={isloggedin:String(signedIn)};
  const confirm=new El('Place Order');
  const row=new El(`Total\n${total}`),scope=new El('',{}, {'[data-testid*="total"], [class*="total-price"], [class*="totalPrice"], [class*="total-price"], tr, dl, [class*="summary-row"], [class*="summaryRow"]':[row],'[data-testid="product-name"], [data-testid="offer-title"], [class*="offer-title"], [class*="product-name"], [class*="productName"], [class*="offerTitle"]':products.map(t=>new El(t))});
  confirm.closestMap={'[role="dialog"], form, [data-testid="order-summary"], .payment-order-summary':scope};
  const container=new El('',{}, {'[data-testid*="price"], [class*="finalPrice"], [class*="final-price"], [class*="discountedPrice"]':[new El(price)]});
  buy.closestMap={'aside, [data-testid="purchase-section"], [class*="_sidebar_"]':container};
  const doc=new El('',{'h1':h1,'egs-navigation':login},{[epicSelector]:[buy]});doc.title='Test Game';
  buy.onClick=()=>{doc.multi['button, a[role="button"], input[type="submit"]']=[confirm];};
  confirm.onClick=()=>{buy.innerText='In Library';};
  const job={store:'epic',kind:'claim',token:'nonce',phase:'start',deadline:Date.now()+180000,game:{id:'epic:/en-US/p/test-game',title:'Test Game',url:'https://store.epicgames.com/en-US/p/test-game?lang=en-US'}};
  return {job,doc,buy,confirm};
}
test('ordinary tabs never claim, query page data, or fetch',async()=>{
  const run=await execute();assert.equal(run.requests.length,1);assert.equal(run.result,undefined);
});
test('Epic title mismatch, paid price and signed-out page never click Get',async()=>{
  for(const options of [{heading:'Different Game'},{price:'$9.99'},{signedIn:false}]) {
    const fixture=epicFixture(options);const run=await execute(fixture);
    assert.equal(fixture.buy.clicked,0);assert.notEqual(run.result.status,'owned');
  }
});
test('Epic refreshes the current offer and refuses expired or changed promotions',async()=>{
  const fixture=epicFixture();const run=await execute({...fixture,answers:{verifyEpic:{ok:false}}});
  assert.equal(fixture.buy.clicked,0);assert.equal(run.result.status,'retry');
});
test('an unrelated Free label never overrides an explicit nonzero Epic price',async()=>{
  const fixture=epicFixture({price:'$1.00'});
  const container=fixture.buy.closestMap['aside, [data-testid="purchase-section"], [class*="_sidebar_"]'];
  container.multi['span, div']=[new El('Free')];
  const run=await execute(fixture);
  assert.equal(fixture.buy.clicked,0);assert.equal(run.result.status,'action');
});
test('Epic checkout refuses paid, unknown, wrong-product or multiple-product totals',async()=>{
  for(const options of [{total:'$2.00'},{total:'Unknown'},{products:['Other']},{products:['Test Game','Add-on']},{products:[]}]) {
    const fixture=epicFixture(options);const run=await execute(fixture);
    assert.equal(fixture.buy.clicked,1);assert.equal(fixture.confirm.clicked,0);assert.equal(run.result.status,'action');
  }
});
test('Epic clicks a verified zero checkout once and only reports success after In Library',async()=>{
  const fixture=epicFixture();const run=await execute(fixture);
  assert.equal(fixture.confirm.clicked,1);assert.equal(run.result.status,'owned');
  assert.equal(run.requests.filter(r=>r.action==='checkpoint').length,2);
});
test('interrupted Epic checkout is not submitted a second time after navigation',async()=>{
  const fixture=epicFixture();fixture.job.phase='purchase-started';const run=await execute(fixture);
  assert.equal(fixture.buy.clicked,0);assert.equal(run.result.status,'action');
});
test('revoked authorization stops the final Epic confirmation',async()=>{
  const fixture=epicFixture();let checks=0;
  const run=await execute({...fixture,answers:{checkpoint:()=>({ok:++checks===1})}});
  assert.equal(fixture.buy.clicked,1);assert.equal(fixture.confirm.clicked,0);assert.notEqual(run.result.status,'owned');
});
function gogFixture() {
  const state={'x/v1/pages/home':{body:{sections:[{sectionId:'a',sectionType:'GIVEAWAY_SECTION'}]}},'x/v1/pages/home/sections/a':{body:{properties:{endDate:'2099-01-01T00:00:00Z',product:{id:'123',slug:'test_game',title:'Test Game'}}}}};
  const job={store:'gog',kind:'claim',token:'nonce',phase:'start',deadline:Date.now()+180000,game:{id:'gog:/en/game/test_game',title:'Test Game',productId:'123'}};
  const response=body=>({ok:true,status:200,json:async()=>body,text:async()=>typeof body==='string'?body:JSON.stringify(body)});
  return {state,job,doc:Object.assign(new El(),{title:'GOG'}),response};
}
test('GOG malformed claim responses never become confirmed ownership',async()=>{
  for(const body of ['null','<html>login</html>','', '[]']) {
    const f=gogFixture();const run=await execute({...f,fetchImpl:async url=>url==='/en/'?f.response(f.state):url==='/giveaway/status'?f.response({isClaimed:false}):f.response(body)});
    assert.equal(run.result.status,'retry',body);
  }
});
test('GOG verifies claim status after its acknowledgement before counting ownership',async()=>{
  const f=gogFixture();let claimed=false;
  const run=await execute({...f,fetchImpl:async url=>{if(url==='/en/')return f.response(f.state);if(url==='/giveaway/status')return f.response({isClaimed:claimed});claimed=true;return f.response({});}});
  assert.equal(run.result.status,'owned');
});
test('GOG stale product identity prevents any claim request',async()=>{
  const f=gogFixture();f.job.game.productId='456';let submissions=0;
  const run=await execute({...f,fetchImpl:async url=>{if(url==='/en/')return f.response(f.state);if(url==='/giveaway/claim')submissions++;return f.response({isClaimed:false});}});
  assert.equal(submissions,0);assert.equal(run.result.status,'retry');
});
function steamFixture({price='$0.00',purchaseTitle='Buy Test Game',confirmOwnership=true}={}) {
  const heading=new El('Test Game'),anchor=new El('Add to Account');anchor.attributes={href:'javascript:AddFreeLicense(321);'};
  const purchase=new El('',{'.discount_pct':new El('-100%'),'.discount_final_price':new El(price),'h1':new El(purchaseTitle)},{a:[anchor]});
  const doc=Object.assign(new El('',{'.apphub_AppName, #appHubAppName':heading,'#global_actions':new El(),'#account_pulldown':new El()},{'.game_area_purchase_game':[purchase]}),{title:'Test Game on Steam'});
  const job={store:'steam',kind:'claim',phase:'start',token:'nonce',deadline:Date.now()+180000,game:{title:'Test Game',url:'https://store.steampowered.com/app/123/'}};
  let submitted=false;
  return {job,doc,answers:{steamLicense:()=>{submitted=true;return {ok:true}}},fetchImpl:async()=>({ok:true,status:200,json:async()=>({rgOwnedApps:submitted&&confirmOwnership?[123]:[]})})};
}
test('Steam submits only the matching zero-price free license and polls actual ownership',async()=>{
  const run=await execute(steamFixture());
  assert.equal(run.result.status,'owned');
  assert.equal(run.requests.find(r=>r.action==='steamLicense').packageId,321);
});
test('Steam paid prices and different purchase packages prevent any license submission',async()=>{
  for(const options of [{price:'$1.00'},{purchaseTitle:'Buy Test Game Deluxe Bundle'}]) {
    const run=await execute(steamFixture(options));
    assert.equal(run.requests.some(r=>r.action==='steamLicense'),false);assert.equal(run.result.status,'action');
  }
});
test('Steam never counts successful submission without ownership confirmation',async()=>{
  const run=await execute(steamFixture({confirmOwnership:false}));
  assert.equal(run.result.status,'action');assert.notEqual(run.result.status,'owned');
});
