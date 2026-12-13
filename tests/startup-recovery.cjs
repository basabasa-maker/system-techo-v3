// The public entry point, deliberately failed modules and transient viewport values.
// All storage and API responses are synthetic; no personal browser profile is used.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,webkit}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const engine=process.env.STARTUP_ENGINE||'chromium',root=path.resolve(__dirname,'..');
const out=process.env.STARTUP_ARTIFACT_DIR||'/tmp/system-techo-startup-recovery';fs.mkdirSync(out,{recursive:true});
const original={id:'startup-original',entry_type:'note',title:'保持するメモ',body:'原文\r\n☐ 保持する項目',date:'2026-12-13',created_at:'2026-12-13 00:00',updated_at:'2026-12-13 00:00',deleted:0,archived:0,pinned:1,unknown:false};
const queue={id:999,op:{type:'future_unrecognized',payload:{keep:false,text:'未送信原稿'}},enqueued_at:123};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let base,browser;const results=[];
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://local');if(u.pathname==='/seed')return res.end('<!doctype html><body>synthetic seed');const file=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':u.pathname));if(!file.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(file,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png'})[path.extname(file)]||'text/html; charset=utf-8');res.end(b);});});
async function pane(page,side){const frame=await(await page.locator('#workspace-'+side).elementHandle()).contentFrame();await frame.waitForFunction(()=>!!window.__sthWorkspacePane);await frame.waitForFunction(()=>!document.getElementById('app-startup'));return frame;}
async function scenario(name,fn,{failed='',cover=false,viewport=false}={}){
 const context=await browser.newContext({viewport:{width:951,height:650},serviceWorkers:'block',timezoneId:'Asia/Tokyo',hasTouch:true,isMobile:true});
 let fail=failed;const posts=[];
 try{
  const page=await context.newPage();page.setDefaultTimeout(7000);
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.origin===base){
    if(fail==='entry'&&u.pathname==='/js/app.js'||fail==='host'&&u.pathname==='/js/workspace/host.js'||fail==='child'&&u.pathname==='/js/app-runtime.js'&&req.frame().url().includes('workspace-pane=right'))return route.abort();
    return route.continue();
   }
   if(u.hostname!=='script.google.com')return route.abort();
   const body=req.method()==='POST'?JSON.parse(req.postData()):Object.fromEntries(u.searchParams);
   if(req.method()==='POST'){posts.push(body);return route.fulfill({json:{ok:true,data:body.entry||{}}});}
   let data={entries:[],tasks:[],documents:[],items:[],values:{},days:{},events:[]};
   if(body.type==='memo_all')data={entries:[original]};
   if(body.type==='calendar_week')data={week_start:body.date,events:[],calendar_status:[]};
   return route.fulfill({json:{ok:true,data}});
  });
  await page.goto(base+'/seed');
  await page.evaluate(async({original,queue,cover})=>{
   localStorage.setItem('sth_v3_cache_schema','4');localStorage.setItem('sth_v3_cover',JSON.stringify({enabled:cover,color:'black'}));localStorage.setItem('sth_v3_workspace',JSON.stringify({enabled:true,left:'memo',right:'memo'}));
   localStorage.setItem('sth_v3_memo_all',JSON.stringify([original]));localStorage.setItem('startup-raw',' {"keep":false,"zero":0} ');
   const db=await new Promise(r=>{const q=indexedDB.open('sth_v3',1);q.onupgradeneeded=()=>q.result.createObjectStore('outbox',{keyPath:'id',autoIncrement:true});q.onsuccess=()=>r(q.result);});
   await new Promise((r,j)=>{const tx=db.transaction('outbox','readwrite');tx.objectStore('outbox').put(queue);tx.oncomplete=r;tx.onerror=j;});db.close();
  },{original,queue,cover});
  if(viewport)await context.addInitScript(()=>{window.syntheticHeight=0;Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>window.syntheticHeight});});
  await page.goto(base);
  await fn({page,context,restore:()=>{fail='';}});
  assert.equal(posts.length,0,'geometry/startup never writes records');
  assert.equal(await page.evaluate(()=>localStorage.getItem('startup-raw')),' {"keep":false,"zero":0} ');
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('sth_v3_memo_all'))),[original]);
  const stored=await page.evaluate(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('sth_v3',1);q.onsuccess=()=>r(q.result);});return new Promise(r=>{const q=db.transaction('outbox','readonly').objectStore('outbox').get(999);q.onsuccess=()=>{db.close();r(q.result);};});});
  assert.deepEqual(stored,queue);results.push({name,passed:true});console.log('PASS '+engine+' '+name);
 }catch(error){results.push({name,passed:false,error:error.stack});console.error('FAIL '+engine+' '+name+' '+error.stack);}finally{await context.close();}
}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;browser=await(engine==='webkit'?webkit:chromium).launch({headless:true,...(engine==='chromium'?{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}:{})});try{
 await scenario('zero viewport falls back and recovers without resize or remount',async({page})=>{
  const left=await pane(page,'left');await pane(page,'right');
  await left.locator('.memo-row[data-id="startup-original"]').waitFor();await left.locator('.memo-row[data-id="startup-original"]').evaluate(el=>el.dataset.originalNode='kept');
  assert.equal((await page.locator('#app-shell').boundingBox()).height,650);assert((await page.locator('#workspace-stage').boundingBox()).height>500);
  await page.evaluate(()=>{window.syntheticHeight=120;dispatchEvent(new Event('pageshow'));});
  await page.evaluate(()=>{window.syntheticHeight=650;});
  await page.waitForFunction(()=>document.getElementById('app-shell').getBoundingClientRect().height===650);
  await page.evaluate(()=>{window.syntheticHeight=300;visualViewport.dispatchEvent(new Event('resize'));});
  assert.equal((await page.locator('#app-shell').boundingBox()).height,300);
  await page.evaluate(()=>{window.syntheticHeight=650;document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForFunction(()=>document.getElementById('app-shell').getBoundingClientRect().height===650);
  assert.equal(await left.locator('.memo-row[data-id="startup-original"]').getAttribute('data-original-node'),'kept');
  await page.screenshot({path:path.join(out,engine+'-restored-viewport.png')});
 },{viewport:true});
 await scenario('cover survives zero viewport and visibility-only restore',async({page})=>{
  await pane(page,'left');await page.locator('#cover-open').waitFor();assert.equal((await page.locator('#notebook-cover').boundingBox()).height,650);
  await page.evaluate(()=>{window.syntheticHeight=100;dispatchEvent(new Event('pageshow'));});await page.evaluate(()=>{window.syntheticHeight=650;});
  await page.waitForFunction(()=>document.getElementById('notebook-cover').getBoundingClientRect().height===650);await page.locator('#cover-open').click();
  assert.equal(await page.locator('#app-shell').evaluate(el=>el.inert),false);
 },{viewport:true,cover:true});
 for(const failed of ['entry','host'])await scenario(failed+' failure shows a safe retry and recovers',async({page,restore})=>{
  await page.locator('#app-startup-retry').waitFor({state:'visible'});assert.match(await page.locator('#app-startup-message').innerText(),/保存済みの記録は消しません/);
  await page.screenshot({path:path.join(out,engine+'-'+failed+'-failure.png')});restore();await page.locator('#app-startup-retry').click();await pane(page,'left');await pane(page,'right');
 },{failed});
 await scenario('retry failed right pane preserves ready left editor DOM and text',async({page,restore})=>{
  const left=await pane(page,'left'),right=await(await page.locator('#workspace-right').elementHandle()).contentFrame();await right.locator('#app-startup-retry').waitFor({state:'visible'});
  await left.locator('.memo-row[data-id="startup-original"]').click();const edit=left.locator('#d-text .cm-content[contenteditable="true"]');await edit.waitFor();await edit.evaluate(el=>el.dataset.originalNode='editor');
  const before=await edit.innerText();restore();await right.locator('#app-startup-retry').click();const resumed=await pane(page,'right');await resumed.locator('.memo-tab').waitFor();
  assert.equal(await edit.getAttribute('data-original-node'),'editor');assert.equal(await edit.innerText(),before);assert.equal(await page.locator('#app-shell').evaluate(el=>el.inert),false);
  await page.screenshot({path:path.join(out,engine+'-one-pane-recovered.png')});
 },{failed:'child'});
}finally{await browser.close();server.close();fs.writeFileSync(path.join(out,engine+'-results.json'),JSON.stringify({results,productionDataRequests:0,physicalDevice:false,cleanup:'isolated contexts and browser closed'},null,2));}if(results.some(r=>!r.passed))process.exitCode=1;})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
