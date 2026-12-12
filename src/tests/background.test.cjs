const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const extension = path.resolve(__dirname,'../extension');
function event() { return {listeners:[],addListener(fn){this.listeners.push(fn);}}; }
async function harness(existing) {
  const disk=existing?.disk ?? {local:{settings:{enabled:false,hours:6,stores:{epic:true,steam:true,gog:true}}},session:{}};
  const tabs=existing?.tabs ?? new Map();
  let nextId=Math.max(99,...tabs.keys())+1, injected=0;
  function area(name) { return {async get(keys){return Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(k=>k in disk[name]).map(k=>[k,structuredClone(disk[name][k])]))}, async set(value){Object.assign(disk[name],structuredClone(value));},async setAccessLevel(){}}; }
  const chrome={
    storage:{local:area('local'),session:area('session')},
    runtime:{id:'unit-test',getURL:file=>`chrome-extension://unit-test/${file}`,onMessage:event(),onStartup:event(),onInstalled:event(),async setUninstallURL(){},async openOptionsPage(){}},
    alarms:{onAlarm:event(),async get(){return {name:'check'}},async create(){}},
    action:{async setBadgeBackgroundColor(){},async setBadgeText(){}},
    scripting:{async executeScript(){injected++;return [{result:true}]}},
    tabs:{onRemoved:event(),async create(info){const tab={id:nextId++,...info};tabs.set(tab.id,tab);return tab;},async update(id,changes){if(!tabs.has(id))throw new Error('missing');Object.assign(tabs.get(id),changes);return tabs.get(id);},async get(id){if(!tabs.has(id))throw new Error('missing');return tabs.get(id);},async remove(id){tabs.delete(id);}},
  };
  let context;
  context=vm.createContext({chrome,crypto:webcrypto,URL,AbortSignal,console,fetch:async()=>{throw new Error('Unexpected network request in worker test');},importScripts(file){vm.runInContext(fs.readFileSync(path.join(extension,file),'utf8'),context);}});
  vm.runInContext(fs.readFileSync(path.join(extension,'background.js'),'utf8'),context);
  const settle=async()=>{await vm.runInContext('serial',context);};
  await settle();
  const ui={id:'unit-test',url:chrome.runtime.getURL('dashboard.html')};
  const sender=job=>({id:'unit-test',tab:{id:job.tabId},frameId:0,url:tabs.get(job.tabId)?.url});
  const send=(message,from=ui)=>new Promise(resolve=>chrome.runtime.onMessage.listeners[0](message,from,resolve));
  const invoke=code=>vm.runInContext(`locked(async()=>{${code}})`,context);
  return {disk,tabs,chrome,ui,sender,send,invoke,settle,get injected(){return injected;}};
}
const game={title:'Test Game',url:'https://store.epicgames.com/en-US/p/test-game?lang=en-US'};
test('manual checks work while automatic is paused; scans authorize only their own top-level tab',async()=>{
  const h=await harness();
  assert.equal(h.disk.session.run,undefined);
  assert.equal((await h.send({action:'check'})).ok,true);
  const job=h.disk.session.run.active;
  assert.equal(job.store,'epic');
  assert.equal((await h.send({action:'hello'},h.sender(job))).job.token,job.token);
  assert.equal((await h.send({action:'hello'},{...h.sender(job),frameId:1})).ok,false);
  assert.equal((await h.send({action:'state'},{...h.ui,url:'https://store.epicgames.com/'})).ok,false);
  assert.equal((await h.send({action:'save',settings:{enabled:true}},{...h.ui,id:'external-extension'})).ok,false);
});
test('discovered URL injection is rejected and seen-but-failed offers are retried',async()=>{
  const h=await harness();
  await h.send({action:'save',settings:{stores:{epic:true,steam:false,gog:false}}});
  await h.send({action:'check'});
  const job=h.disk.session.run.active;
  await h.send({action:'result',token:job.token,result:{status:'scanned',games:[game,{...game,url:'https://evil.test/steal'}]}},h.sender(job));
  assert.equal(h.disk.session.run.active.kind,'claim');
  assert.equal(Object.keys(h.disk.local.records).length,1);
  const claim=h.disk.session.run.active;
  await h.send({action:'result',token:claim.token,result:{status:'retry',note:'No ownership confirmed.'}},h.sender(claim));
  assert.equal(h.disk.local.records['epic:/en-US/p/test-game'].status,'retry');
  assert.equal(h.disk.session.run.running,false);
  await h.send({action:'check'});
  const scan=h.disk.session.run.active;
  await h.send({action:'result',token:scan.token,result:{status:'scanned',games:[game]}},h.sender(scan));
  assert.equal(h.disk.session.run.active.kind,'claim');
});
test('signed-out scans list offers without spawning one login tab per game',async()=>{
  const h=await harness();
  await h.send({action:'check'});
  const scan=h.disk.session.run.active;
  await h.send({action:'result',token:scan.token,result:{status:'signed-out',signedIn:false,games:[game]}},h.sender(scan));
  assert.equal(h.disk.session.run.active.store,'steam');
  assert.equal(h.disk.session.run.queue.some(t=>t.kind==='claim'),false);
  assert.equal(h.tabs.has(scan.tabId),false);
});
test('pause cancels the queue and revokes checkout authorization even for the active tab',async()=>{
  const h=await harness();
  await h.send({action:'check'});const scan=h.disk.session.run.active;
  await h.send({action:'result',token:scan.token,result:{status:'scanned',games:[game]}},h.sender(scan));
  // Steam/GOG scans precede the queued Epic claim. Skip them here.
  for(let i=0;i<2;i++){const s=h.disk.session.run.active;await h.send({action:'result',token:s.token,result:{status:'scanned',games:[]}},h.sender(s));}
  const claim=h.disk.session.run.active;
  assert.equal(claim.kind,'claim');
  await h.send({action:'save',settings:{enabled:false}});
  assert.equal((await h.send({action:'checkpoint',token:claim.token},h.sender(claim))).ok,false);
  assert.equal(h.disk.session.run.queue.length,0);
});
test('worker restart retains its current job and does not duplicate claim tabs',async()=>{
  const h=await harness();await h.send({action:'check'});
  const before=structuredClone(h.disk.session.run.active), count=h.tabs.size;
  const resumed=await harness(h);
  assert.deepEqual(resumed.disk.session.run.active,before);
  assert.equal(resumed.tabs.size,count);
});
test('timeouts preserve a waiting tab and later checks do not pile up duplicate tabs',async()=>{
  const h=await harness();await h.send({action:'save',settings:{stores:{epic:true,steam:false,gog:false}}});await h.send({action:'check'});
  h.disk.session.run.active.deadline=1;
  const tabId=h.disk.session.run.active.tabId;
  await h.invoke('await maintain();');
  assert.equal(h.disk.local.health.epic.status,'action');
  assert.equal(h.disk.local.health.epic.pendingTabId,tabId);
  assert.equal(h.tabs.has(tabId),true);
  await h.send({action:'check'});
  assert.equal(h.tabs.size,1);
  assert.equal(h.disk.session.run.running,false);
});
test('forged Steam injection and job results have no effect',async()=>{
  const h=await harness();await h.send({action:'check'});const job=h.disk.session.run.active;
  assert.equal((await h.send({action:'steamLicense',token:job.token,packageId:123},h.sender(job))).ok,false);
  const foreign={...h.sender(job),url:'https://evil.test/'};
  assert.equal((await h.send({action:'result',token:job.token,result:{status:'owned'}},foreign)).ok,false);
  assert.equal(h.injected,0);
  assert.equal(h.disk.session.run.active.token,job.token);
});
test('scheduled checks catch up after a missed due time, but respect the configured interval',async()=>{
  const h=await harness();
  h.disk.local.settings={enabled:true,hours:6,stores:{epic:true,steam:false,gog:false}};
  h.disk.local.lastRun=Date.now()-7*3600000;
  await h.invoke('await maintain();');
  assert.equal(h.disk.session.run.running,true);
  const scan=h.disk.session.run.active;
  await h.send({action:'result',token:scan.token,result:{status:'scanned',games:[]}},h.sender(scan));
  await h.invoke('await maintain();');
  assert.equal(h.disk.session.run.running,false);
});
test('browser restart catches up an unfinished run and resets unverified attempts',async()=>{
  const h=await harness();
  h.disk.local.settings={enabled:true,hours:6,stores:{epic:true,steam:false,gog:false}};
  h.disk.local.lastRun=Date.now()-1000;h.disk.local.lastFinished=Date.now()-7200000;
  h.disk.local.records={'epic:/en-US/p/test-game':{store:'epic',status:'attempting',attemptedAt:Date.now()}};
  h.disk.session={};
  const resumed=await harness(h);
  assert.equal(resumed.disk.session.run.running,true);
  assert.equal(resumed.disk.local.records['epic:/en-US/p/test-game'].status,'retry');
  assert.equal(resumed.disk.local.records['epic:/en-US/p/test-game'].attemptedAt,0);
});
