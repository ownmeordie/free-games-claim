// Signed-out, read-only smoke checks. Never opens an account or submits a claim.
const fs=require('node:fs'),path=require('node:path'),C=require('./extension/core.js');
async function check(store,url) {
  try {
    const response=await fetch(url,{credentials:'omit',redirect:'follow',signal:AbortSignal.timeout(20000)});
    if(!response.ok)return {store,status:response.status,result:'blocked-or-unavailable'};
    const body=await response.text();
    if(store==='epic')return {store,status:response.status,result:'parsed',offers:C.epicOffers(JSON.parse(body)).map(g=>({title:g.title,url:g.url}))};
    if(store==='steam')return {store,status:response.status,result:body.includes('search_result_container')?'search-container-present':'layout-or-challenge',zeroDiscountRows:(body.match(/-100%/g)||[]).length};
    const raw=body.match(/<script\b[^>]*id="gogcom-store-state"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    return {store,status:response.status,result:raw?'parsed':'layout-or-challenge',offer:raw?C.gogOffer(JSON.parse(raw)):null};
  }catch(error){return {store,result:'failed',reason:C.clean(error.message)};}
}
(async()=>{
  const results=await Promise.all([check('epic',C.API),check('steam',C.STORES.steam.scan),check('gog',C.STORES.gog.scan)]);
  const output=path.resolve(__dirname,'../data');fs.mkdirSync(output,{recursive:true});
  fs.writeFileSync(path.join(output,'public-smoke-check.json'),JSON.stringify({checkedAt:new Date().toISOString(),results},null,2));
  console.log(JSON.stringify(results,null,2));
})();
