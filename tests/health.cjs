const {openHabitControls}=require('./helpers/habit-controls.cjs');
// Feature regression through a standalone pane; workspace-shell.cjs tests the root host.
// Isolated browser + synthetic GAS only. Never accesses HealthKit or production data.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,webkit}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const vm=require('node:vm');
const root=process.env.APP_ROOT||path.resolve(__dirname,'..'),clone=x=>JSON.parse(JSON.stringify(x)),delay=ms=>new Promise(r=>setTimeout(r,ms));
const TODAY='2027-01-01',PREV='2026-12-31',NEXT='2027-01-02',PAIR_KEY='a'.repeat(43);
const SETTINGS='sth_v3_health_settings',PENDING='sth_v3_health_pending',INSPECTION_PENDING='sth_v3_health_inspection_pending';
const items=[
 {id:'weight',label:'体重',type:'decimal',icon:'•',unit:'kg'},
 {id:'bodyFat',label:'体脂肪率',type:'decimal',icon:'•',unit:'%'},
 {id:'kcal',label:'消費カロリー',type:'integer',icon:'•',unit:'kcal'},
 {id:'steps',label:'歩数',type:'integer',icon:'•',unit:'歩'},
 {id:'water',label:'水分',type:'integer',icon:'•',unit:'ml'},
 {id:'lastMeal',label:'前日の最終食事',type:'time',icon:'•',unit:''},
];
const initialValues={
 [TODAY]:{weight:61.5,bodyFat:20.1,kcal:200,steps:1234,water:500,lastMeal:'18:15',future:{zero:0,keep:false}},
 [PREV]:{weight:59,bodyFat:19.2,kcal:700,steps:9000,unknown:'previous'},
 [NEXT]:{weight:63,kcal:100,steps:500,unknown:'next'},
};
const initialDays={ [PREV]:{朝:{time:'',text:'時刻のない朝食'},unknown:{keep:true}}, [TODAY]:{夕:{time:'',text:'当日の記録'}} };
const headers={'Access-Control-Allow-Origin':'*'};
const server=http.createServer((req,res)=>{
 const rel=decodeURIComponent(new URL(req.url,'http://localhost').pathname),file=path.resolve(root,'.'+(rel==='/'?'/index.html':rel));
 if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
 fs.readFile(file,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.json':'application/json','.zip':'application/zip','.png':'image/png','.jpg':'image/jpeg'})[path.extname(file)]||'text/html');res.end(b);});
});
let browser,base,passed=0,failed=0;
// Exercise the shipped worker's fetch handler with an already cached old ZIP.
// All bytes and network responses here are synthetic and remain inside this VM.
async function assertFreshShortcutDownload(href){
 const scope='https://planner.example/system-techo-v3/';
 const canonical=new URL(href,scope);canonical.search='';const zipURL=canonical.href;
 const stale=Buffer.from('previous signed shortcut ZIP'),fresh=Buffer.from('new signed shortcut ZIP');
 const cached=new Map([[zipURL,stale]]),handlers={},fetches=[];
 const source=fs.readFileSync(path.join(root,'sw.js'),'utf8');
 const caches={async open(){return{
  async match(request){const bytes=cached.get(typeof request==='string'?request:request.url);return bytes&&new Response(bytes);},
  async put(){assert.fail('download must not rewrite cached release or records');},
 };}};
 const fetch=async(request,options)=>{
  assert.equal(new URL(request.url).pathname,new URL(zipURL).pathname);
  fetches.push({url:request.url,cache:options?.cache});return new Response(fresh);
 };
 const self={registration:{scope},addEventListener(name,handler){handlers[name]=handler;}};
 vm.runInNewContext(source,{self,URL,Request,Response,TextEncoder,TextDecoder,AbortController,caches,fetch,setTimeout,clearTimeout});
 const request=relative=>{
  let response;handlers.fetch({request:new Request(new URL(relative,scope)),respondWith(value){response=value;}});
  assert(response,'worker must handle the download request');return response;
 };
 // A normal version query reproduces the old worker's canonical-cache trap.
 assert.deepEqual(Buffer.from(await (await request(zipURL+'?v=new')).arrayBuffer()),stale);
 assert.equal(fetches.length,0,'ordinary version queries still hit the old release cache');
 const response=await request(href);
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),fresh,'the actual setup link must fetch the new ZIP despite a cached old ZIP');
 assert.equal(fetches.length,1);assert.equal(fetches[0].cache,'no-store','bypass must also skip the browser HTTP cache');
 assert.deepEqual(cached.get(zipURL),stale,'download leaves the active release cache unchanged');
}
async function until(check,message,timeout=7000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await delay(30);}assert.fail(message);}
const field=(page,key)=>page.locator(`[data-id="${key}"] input`);
const healthReads=posts=>posts.filter(p=>p.type==='health_bridge_read');
const habitWrites=posts=>posts.filter(p=>p.type==='habit_day_upsert');
const metricWrites=posts=>habitWrites(posts).filter(p=>Object.keys(p.set||{}).some(key=>['bodyFat','kcal','steps'].includes(key)));
async function pending(page){return page.evaluate(keys=>JSON.parse(localStorage.getItem(keys[0])||localStorage.getItem(keys[1])||'null'),[PENDING,INSPECTION_PENDING]);}
async function begin(page,posts){
 assert.equal(await page.evaluate(()=>!!window.navigation),true,'test browser must support cancelling external protocol navigation');
 await page.locator('#btn-refresh').click();await until(async()=>!!await pending(page),'manual refresh must create a pending Health request');
 const request=await pending(page),launches=await page.evaluate(()=>window.testShortcutLaunches);
 assert(launches.length>0,'native Shortcut launch is captured and cancelled at the test OS boundary');
 const url=new URL(launches.at(-1)),input=JSON.parse(url.searchParams.get('text'));
 assert.equal(url.protocol,'shortcuts:');assert.deepEqual(Object.keys(input).sort(),['date','issued_at','request_id']);
 const configuredName=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).shortcutName,SETTINGS);
 const rawName=url.search.slice(1).split('&').find(part=>part.startsWith('name=')).slice(5);
 assert.equal(decodeURIComponent(rawName),configuredName,'native URL scheme receives the exact configured name');
 assert(!rawName.includes('+'),'spaces must not turn into a different Shortcut name');
 assert.equal(input.request_id,request.request_id);assert.equal(input.date,TODAY);assert(!launches.at(-1).includes(PAIR_KEY));
 await until(()=>Promise.resolve(healthReads(posts).length>0),'Health result polling starts');return request;
}
async function openHealthTools(page){
 if(!await page.locator('.app-settings-modal').count())await page.locator('#btn-settings').click();
 await page.locator('#settings-health-status').waitFor();
}
async function closeHealthTools(page){await page.locator('#settings-close').click();}
async function openHealthSettings(page){await openHealthTools(page);await page.locator('#settings-open-health').click();}
async function done(page,posts){await until(async()=>!await pending(page),'Health import finishes');await until(()=>Promise.resolve(posts.some(p=>p.type==='health_bridge_ack')),'temporary result acknowledged');}
async function scenario(name,fn,{enabled=true,verified=true}={}){
 if(process.env.HEALTH_TEST&&!name.includes(process.env.HEALTH_TEST))return;
 let ctx,page;
 try{
  ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  page=await ctx.newPage();page.setDefaultTimeout(4000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const values=clone(initialValues),days=clone(initialDays),posts=[],gets=[];
  const opts={stepsSource:'apple_watch',healthStatus:'ready',readDelay:0,failHealthRead:false,healthValues:{weight:62.3,bodyFat:21.2,kcal:420,steps:8040},healthUnits:{weight:'kg',bodyFat:'%',kcal:'kcal',steps:'count'},resultDate:null,failPosts:false,habitPostDelay:0,habitGetDelay:0,items:clone(items)};
  await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===base)return route.continue();
   if(url.protocol==='shortcuts:')return route.abort();
   if(url.hostname!=='script.google.com')return route.abort();
   const p=req.method()==='POST'?JSON.parse(req.postData()):Object.fromEntries(url.searchParams);
   if(String(p.type||'').startsWith('health_bridge_')){
    assert.equal(req.method(),'POST','Health bridge credentials are sent in a POST body');
    assert(!url.href.includes(PAIR_KEY),'pairing key never appears in the request URL');
    assert.match(p.request_id,/^[A-Za-z0-9_-]{43}$/);assert.equal(p.pair_key,PAIR_KEY);
   }
   if(req.method()==='POST'){
    posts.push(clone(p));
    if(p.type==='health_bridge_read'){
     if(opts.failHealthRead){await delay(opts.readDelay);return route.abort('failed');}
     const data=opts.healthStatus==='ready'?{status:'ready',date:opts.resultDate||p.date,issued_at:p.issued_at,values:clone(opts.healthValues),units:clone(opts.healthUnits),...(opts.stepsSource===undefined?{}:{stepsSource:opts.stepsSource})}:{status:opts.healthStatus,date:p.date,issued_at:p.issued_at};
     await delay(opts.readDelay);return route.fulfill({json:{ok:true,data},headers});
    }
    if(p.type==='health_bridge_ack')return route.fulfill({json:{ok:true,data:{status:'consumed',date:p.date,issued_at:p.issued_at}},headers});
    if(p.type==='habit_day_upsert')await delay(opts.habitPostDelay);
    if(opts.failPosts)return route.fulfill({json:{ok:false,error:'synthetic save failure'},headers});
    if(p.type==='habit_day_upsert'){values[p.date]||={};Object.assign(values[p.date],p.set);for(const key of p.del||[])delete values[p.date][key];}
    if(p.type==='meal_day_upsert')days[p.date]={...days[p.date],...p.set};
    return route.fulfill({json:{ok:true,data:{}},headers});
   }
   gets.push(clone(p));let data={tasks:[],entries:[],events:[],items:[],values:{},days:{}};
   if(p.type==='habit_items')data={items:clone(opts.items)};
   else if(p.type==='habit_day')data={values:clone(values[p.date]||{})};
   else if(p.type==='habit_range')data={days:clone(values)};
   else if(p.type==='meal_month')data={days:clone(Object.fromEntries(Object.entries(days).filter(([date])=>date.startsWith(p.month+'-'))))};
   if(p.type==='habit_day')await delay(opts.habitGetDelay);
   return route.fulfill({json:{ok:true,data},headers});
  });
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00'));
  await page.addInitScript(({values,days,items,enabled,verified,key,settingsKey})=>{
   // Stub the OS handoff boundary only; never launch the host's actual Shortcuts app.
   window.testShortcutLaunches=[];
   window.testHealthListeners=new Set();
   const addListener=document.addEventListener.bind(document),removeListener=document.removeEventListener.bind(document);
   document.addEventListener=function(type,listener,...options){if(type==='system-techo:health-sync')window.testHealthListeners.add(listener);return addListener(type,listener,...options);};
   document.removeEventListener=function(type,listener,...options){if(type==='system-techo:health-sync')window.testHealthListeners.delete(listener);return removeListener(type,listener,...options);};
   window.navigation?.addEventListener('navigate',event=>{
    if(event.destination.url.startsWith('shortcuts:')){
     window.testShortcutLaunches.push(event.destination.url);event.preventDefault();
    }
   });
   if(localStorage.getItem('health-test:seeded'))return;
   localStorage.setItem('health-test:seeded','1');localStorage.setItem('sth_v3_cache_schema','4');localStorage.setItem('sth_v3_active_tab','habit');localStorage.setItem('sth_v3_habit_items',JSON.stringify(items));
   for(const [date,value]of Object.entries(values))localStorage.setItem('sth_v3_habitday_'+date,JSON.stringify(value));
   for(const [date,value]of Object.entries(days))localStorage.setItem('sth_v3_mealday_'+date,JSON.stringify(value));
   localStorage.setItem('preserve:health-test',' { "unchanged":[0,false] } ');
   if(enabled)localStorage.setItem(settingsKey,JSON.stringify({enabled:true,shortcutName:'システム手帳 ヘルスケア同期',pairKey:key,verifiedKeys:verified?['weight','bodyFat','kcal','steps']:[]}));
  },{values:clone(values),days:clone(days),items,enabled,verified,key:PAIR_KEY,settingsKey:SETTINGS});
  await page.goto(base+'?workspace-pane=left');await field(page,'weight').waitFor();await until(()=>Promise.resolve(gets.some(p=>p.type==='habit_day')),'initial habit data');await delay(100);
  await fn({page,values,days,opts,posts,gets});
  assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>localStorage.getItem('preserve:health-test')),' { "unchanged":[0,false] } ');
  assert.equal(await page.evaluate(()=>window.testHealthListeners.size),await page.locator('.app-settings-modal').count(),'Settings removes its Health listener when closed');
  assert.deepEqual(values[PREV],initialValues[PREV],'previous date remains unchanged');assert.deepEqual(values[NEXT],initialValues[NEXT],'next date remains unchanged');assert.deepEqual(days,initialDays,'all meal records remain unchanged');
  passed++;console.log('PASS '+name);
 }catch(e){failed++;console.log('FAIL '+name+': '+e.message);if(process.env.HEALTH_DIAGNOSTICS&&page){console.log('DIAG',await page.evaluate(()=>({status:document.querySelector('#settings-health-status')?.textContent,modals:Array.from(document.querySelectorAll('.health-modal')).map(e=>e.textContent),pending:!!localStorage.getItem('sth_v3_health_pending'),verified:JSON.parse(localStorage.getItem('sth_v3_health_settings')||'{}').verifiedKeys,visibility:document.visibilityState,hasFocus:document.hasFocus(),launches:window.testShortcutLaunches?.length,active:document.activeElement?.outerHTML.slice(0,180)})));}}finally{await ctx?.close();}
}
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 const engine=process.env.BROWSER_ENGINE==='webkit'?webkit:chromium;
 browser=await engine.launch({headless:true,...(engine===chromium?{executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}:{})});
 async function startStepObservation(page) {
  await openHealthTools(page);
  assert.equal(await page.locator('#settings-inspect-steps').isEnabled(),true,'read-only step observation is available from Habit input');
  await page.locator('#settings-inspect-steps').click();
  await until(async()=>!!await pending(page),'observation request exists');
  const request=await pending(page);assert.equal(request.mode,'inspect');
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),PENDING),null,'legacy clients cannot see or import the observation request');
  const launch=await page.evaluate(()=>window.testShortcutLaunches.at(-1)),input=JSON.parse(new URL(launch).searchParams.get('text'));
  assert.deepEqual(Object.keys(input).sort(),['date','issued_at','request_id'],'existing Shortcut input is unchanged');assert(!launch.includes(PAIR_KEY));
  return request;
 }
 async function shownStepObservation(page){await page.locator('.health-step-observation').waitFor();}
 const observedValue=(page,name)=>page.locator('.health-step-observation [data-observation-value="'+name+'"]').textContent();
 const storedHealthSnapshot=page=>page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([key])=>/^(sth_v3_(habitday_|mealday_|health_settings|health_last_sync)|preserve:health-test)/.test(key))));
 await scenario('step observation shows incoming values without saving or marking a real import',async({page,posts,values})=>{
  await page.evaluate(()=>localStorage.setItem('sth_v3_health_last_sync',' { "date":"2026-12-31", "synced_at":7, "keys":["steps"], "skipped":[], "keep":true } '));
  const before=await storedHealthSnapshot(page),server=clone(values);
  await startStepObservation(page);await shownStepObservation(page);
  assert((await observedValue(page,'steps')).replaceAll(',','').includes('8040'));
  assert((await observedValue(page,'current')).replaceAll(',','').includes('1234'));
  const message=await page.locator('.health-step-observation').textContent();
  assert(!message.includes(PAIR_KEY));assert(!message.includes('体脂肪'));assert(!message.includes('体重'));
  assert.equal(await page.locator('#health-confirm').count(),0,'observation never offers an import button');
  await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('pageshow'));document.dispatchEvent(new Event('visibilitychange'));});
  await delay(100);assert.equal(await page.locator('.health-step-observation').count(),1);
  assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,server);assert.deepEqual(await storedHealthSnapshot(page),before);
  await page.locator('#health-step-observation-close').click();await done(page,posts);
  assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,server);assert.deepEqual(await storedHealthSnapshot(page),before,'closing observation preserves last import and all saved values');
 });
 await scenario('step observation survives restart and never marks first-time metrics verified',async({page,posts,opts,values})=>{
  opts.healthStatus='waiting';const before=await storedHealthSnapshot(page),server=clone(values);
  const request=await startStepObservation(page);await until(()=>Promise.resolve(healthReads(posts).length>0),'initial observation waits');
  await page.reload();await field(page,'steps').waitFor();opts.healthStatus='ready';
  await shownStepObservation(page);assert.equal((await pending(page)).request_id,request.request_id);
  assert.equal(await page.locator('#health-confirm').count(),0);
  assert.deepEqual(await storedHealthSnapshot(page),before);assert.deepEqual(values,server);
  await page.locator('#health-step-observation-close').click();await done(page,posts);
  assert.deepEqual(await storedHealthSnapshot(page),before);assert.equal(habitWrites(posts).length,0);
 },{verified:false});
 await scenario('step observation distinguishes no sample and real zero, then ordinary update still saves',async({page,posts,opts,values})=>{
  const before=await storedHealthSnapshot(page);
  for(const step of [undefined,0]){
   opts.healthValues=step===undefined?{}:{steps:step};opts.healthUnits=step===undefined?{}:{steps:'count'};
   await startStepObservation(page);await shownStepObservation(page);
   const text=await observedValue(page,'steps');if(step===undefined)assert(text.includes('未取得'));else assert(text.includes('0')&&!text.includes('未取得'));
   await page.locator('#health-step-observation-close').click();await done(page,posts);
   assert.equal(habitWrites(posts).length,0);assert.deepEqual(await storedHealthSnapshot(page),before);
  }
  opts.healthValues={steps:8040};opts.healthUnits={steps:'count'};
  await begin(page,posts);await done(page,posts);assert.equal(values[TODAY].steps,8040);
  assert.deepEqual(habitWrites(posts).at(-1).set,{steps:8040});
 });
 await scenario('step observation stays read-only even when upstream readings rise between requests',async({page,posts,opts,values})=>{
  const before=await storedHealthSnapshot(page),server=clone(values);
  for(const step of [8040,9040]){
   opts.healthValues={steps:step};opts.healthUnits={steps:'count'};
   await startStepObservation(page);await shownStepObservation(page);
   assert((await observedValue(page,'steps')).replaceAll(',','').includes(String(step)));
   assert((await observedValue(page,'current')).replaceAll(',','').includes('1234'));
   await page.locator('#health-step-observation-close').click();await done(page,posts);
  }
  assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,server);assert.deepEqual(await storedHealthSnapshot(page),before);
 });
 await scenario('step observation cannot replace an existing request or start outside Habit input',async({page,posts,opts})=>{
  await openHabitControls(page);await page.locator('[data-sub="chart"]').click();await openHealthTools(page);
  assert.equal(await page.locator('#settings-inspect-steps').isEnabled(),false);await closeHealthTools(page);
  await openHabitControls(page);await page.locator('[data-sub="input"]').click();opts.healthStatus='waiting';
  const request=await begin(page,posts),launches=await page.evaluate(()=>window.testShortcutLaunches.length);
  await openHealthTools(page);assert.equal(await page.locator('#settings-inspect-steps').isEnabled(),false);
  assert.equal(await page.evaluate(async()=>(await import('/js/habit.js')).inspectHealthSteps()),false);
  assert.equal((await pending(page)).request_id,request.request_id);
  assert.equal(await page.evaluate(()=>window.testShortcutLaunches.length),launches);
  await page.locator('#settings-cancel-health').click();await closeHealthTools(page);
  assert.equal(habitWrites(posts).length,0);
 });
 await scenario('step observation stays disabled until Health pairing is enabled',async({page,posts})=>{
  await openHealthTools(page);assert.equal(await page.locator('#settings-inspect-steps').isEnabled(),false);
  assert.equal(await page.evaluate(async()=>(await import('/js/habit.js')).inspectHealthSteps()),false);
  assert.equal(await pending(page),null);assert.equal(healthReads(posts).length,0);assert.equal(habitWrites(posts).length,0);
  await closeHealthTools(page);
 },{enabled:false});
 await scenario('Health controls live only in Settings and preserve record keys across mobile layouts',async({page,posts,values})=>{
  assert.equal(await page.locator('#health-disclosure,.health-tools').count(),0,'Habit top has no Health panel');
  const saved=await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([key])=>/^(sth_v3_(habitday_|mealday_|health_settings)|preserve:health-test)/.test(key))));
  const shotDir=process.env.HEALTH_UI_SCREENSHOT_DIR;
  if(shotDir)fs.mkdirSync(shotDir,{recursive:true});
  for(const width of [320,390])for(const theme of ['navy','cream']){
   await page.setViewportSize({width,height:844});
   await openHealthTools(page);
   await page.locator(`#settings-theme-grid [data-theme-id="${theme}"]`).click();
   await page.locator('#settings-health-title').scrollIntoViewIfNeeded();
   assert.equal(await page.locator('#settings-health-status').isVisible(),true);
   assert.equal(await page.locator('#settings-open-health').isEnabled(),true);
   assert.equal(await page.locator('#settings-cancel-health').isVisible(),false,'no pending read means no cancel action');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Settings fit viewport');
   if(shotDir)await page.screenshot({path:path.join(shotDir,`settings-${process.env.BROWSER_ENGINE||'chromium'}-${width}-${theme}.png`)});
   await closeHealthTools(page);
   assert.equal(await page.locator('#health-disclosure,.health-tools').count(),0);
   if(shotDir)await page.screenshot({path:path.join(shotDir,`habit-${process.env.BROWSER_ENGINE||'chromium'}-${width}-${theme}.png`)});
  }
  assert.deepEqual(await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([key])=>/^(sth_v3_(habitday_|mealday_|health_settings)|preserve:health-test)/.test(key)))),saved);
  assert.equal(healthReads(posts).length,0);assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
 },{enabled:false});
 await scenario('Watch source gate preserves legacy steps while importing the other three metrics',async({page,posts,values,opts})=>{
  opts.stepsSource=undefined;
  await begin(page,posts);await done(page,posts);
  assert.equal(values[TODAY].steps,initialValues[TODAY].steps,'unmarked old Shortcut steps must never overwrite saved steps');
  assert.equal(values[TODAY].weight,62.3);assert.equal(values[TODAY].bodyFat,21.2);assert.equal(values[TODAY].kcal,420);
  assert(habitWrites(posts).every(p=>!Object.hasOwn(p.set||{},'steps')));
  await openHealthTools(page);assert.match(await page.locator('#settings-health-status').innerText(),/歩数.*変更していません/);
 });
 await scenario('Watch source gate replaces rather than adds, and missing Watch steps preserve the record',async({page,posts,values,opts})=>{
  opts.healthValues={steps:500};opts.healthUnits={steps:'count'};
  await begin(page,posts);await done(page,posts);assert.equal(values[TODAY].steps,500);
  opts.healthValues={steps:300};
  await begin(page,posts);await done(page,posts);assert.equal(values[TODAY].steps,300,'Watch total replaces the day even when it decreases');
  opts.healthValues={weight:63};opts.healthUnits={weight:'kg'};
  await begin(page,posts);await done(page,posts);assert.equal(values[TODAY].steps,300,'no Watch sample does not reset steps');
  assert.equal(values[TODAY].weight,63);
 });
 await scenario('Watch source gate still shows unmarked values in read-only observation without saving',async({page,posts,values,opts})=>{
  opts.stepsSource=undefined;
  await startStepObservation(page);await shownStepObservation(page);
  assert.equal(await page.locator('[data-observation-value="steps"]').innerText(),'8040 歩');
  await page.locator('#health-step-observation-close').click();await done(page,posts);
  assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
 });
 await scenario('setup downloads a ZIP containing the signed shortcut without navigating away',async({page,posts,values})=>{
  await openHealthSettings(page);
  const footer=await page.locator('#health-save').boundingBox();
  assert(footer&&footer.y>=0&&footer.y+footer.height<=844,'save button stays inside the mobile viewport');
  const body=page.locator('.health-modal .modal-body');
  assert.equal(await body.evaluate(el=>el.scrollHeight>el.clientHeight),true,'long instructions scroll inside the dialog');
  if(process.env.HEALTH_SETUP_SCREENSHOT)await page.screenshot({path:process.env.HEALTH_SETUP_SCREENSHOT});
  const link=page.locator('.health-setup-steps a[download]');
  await assertFreshShortcutDownload(await link.getAttribute('href'));
  const [download]=await Promise.all([page.waitForEvent('download'),link.click()]);
  assert.equal(download.suggestedFilename(),'system-techo-health.zip');
  assert.equal(await download.failure(),null);
  const bytes=fs.readFileSync(await download.path());
  assert.deepEqual(bytes,fs.readFileSync(path.join(root,'shortcuts/health-bridge/system-techo-health.zip')));
  assert.equal(await page.locator('#health-save').isVisible(),true,'download keeps setup open');
  assert.equal(healthReads(posts).length,0);assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
 },{enabled:false});
 await scenario('temporary read failure while away retains the explicit request and resumes on return',async({page,values,posts,opts})=>{
  opts.failHealthRead=true;opts.readDelay=650;
  const request=await begin(page,posts);
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
  await delay(850);
  assert.equal((await pending(page))?.request_id,request.request_id,'a temporary failure while away must retain the explicitly requested import');
  assert.equal(habitWrites(posts).length,0,'background response never writes');
  opts.failHealthRead=false;opts.readDelay=0;
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('pageshow'));});
  await page.locator('#health-confirm').waitFor();
  assert.equal(habitWrites(posts).length,0,'first-time values still require confirmation after returning');
  await page.locator('#health-confirm').click();await done(page,posts);
  assert.equal(values[TODAY].weight,62.3);assert.equal(values[TODAY].steps,8040);
 },{verified:false});
 await scenario('interrupted receiving survives a page restart without changing the original request',async({page,values,posts,opts})=>{
  opts.failHealthRead=true;opts.readDelay=650;const request=await begin(page,posts);
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
  await delay(850);opts.failHealthRead=false;opts.readDelay=0;
  await page.reload();await field(page,'weight').waitFor();
  await page.locator('#health-confirm').waitFor();
  assert.equal(habitWrites(posts).length,0,'restarting must not approve first-time values');
  await page.locator('#health-confirm').click();await done(page,posts);
  assert(healthReads(posts).every(p=>p.request_id===request.request_id),'restart resumes the persisted request');
  assert.equal(await page.evaluate(()=>window.testShortcutLaunches.length),0,'page restart never launches a new Health read');
  assert.equal(values[TODAY].weight,62.3);
 },{verified:false});
 await scenario('manual refresh resumes a waiting request without replacing its nonce or launching again',async({page,values,posts,opts})=>{
  opts.healthStatus='waiting';const request=await begin(page,posts);await delay(120);
  opts.healthStatus='ready';await page.locator('#btn-refresh').click();
  await done(page,posts);
  const launches=await page.evaluate(()=>window.testShortcutLaunches);
  assert.equal(launches.length,1,'resuming must not launch a second Shortcut');
  assert(healthReads(posts).every(p=>p.request_id===request.request_id),'the existing upload remains bound to its original request');
  assert.equal(values[TODAY].weight,62.3);
 });
 await scenario('expired request can be replaced only by another explicit update',async({page,values,posts,opts})=>{
  opts.healthStatus='waiting';const request=await begin(page,posts);await delay(120);
  const time=await page.evaluate(()=>Date.now());await page.clock.setFixedTime(new Date(time+600001));
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await until(async()=>!await pending(page),'expired request is cleared without changing saved records');
  assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
  opts.healthStatus='ready';await page.locator('#btn-refresh').click();await done(page,posts);
  const reads=healthReads(posts),newRequest=reads.at(-1);
  assert.notEqual(newRequest.request_id,request.request_id);
  assert.equal(await page.evaluate(()=>window.testShortcutLaunches.length),2,'only the explicit second click launches again');
  assert.equal(values[TODAY].weight,62.3);
 });
 await scenario('settings enable Health import and only requested fields on the selected day change',async({page,values,posts})=>{
  assert.equal(healthReads(posts).length,0,'launch does not query Health');
  await openHealthSettings(page);await page.locator('#health-enabled').check();
  await page.locator('#health-shortcut-name').fill('システム手帳 ヘルスケア同期');await page.locator('#health-pair-key').fill(PAIR_KEY);await page.locator('#health-save').click();
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).enabled,SETTINGS),true);
  await begin(page,posts);
  await page.locator('#health-confirm').waitFor();
  assert.equal(habitWrites(posts).length,0,'initial Health values are not saved before approval');
  const preview=process.env.HEALTH_PREVIEW_SCREENSHOT;
  if(preview){await until(async()=>(await page.locator('.toast').count())===0,'setup notification clears before preview image',5000);fs.mkdirSync(path.dirname(preview),{recursive:true});await page.screenshot({path:preview,fullPage:true});}
  await page.locator('#health-confirm').click();await done(page,posts);
  assert.deepEqual(metricWrites(posts).map(p=>({date:p.date,set:p.set,del:p.del})),[{date:TODAY,set:{weight:62.3,bodyFat:21.2,kcal:420,steps:8040},del:[]}]);
  assert.deepEqual(values[TODAY],{...initialValues[TODAY],weight:62.3,bodyFat:21.2,kcal:420,steps:8040});
  assert.equal(await field(page,'weight').inputValue(),'62.3');assert.equal(await field(page,'steps').inputValue(),'8040');
  assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).verifiedKeys.sort(),SETTINGS),['bodyFat','kcal','steps','weight']);
  await openHealthTools(page);
  await until(async()=>(await page.locator('#settings-health-status').textContent()).includes('取り込みました'),'completed import is announced in Settings');
  await closeHealthTools(page);
  const shot=process.env.HEALTH_SCREENSHOT;
  if(shot){await until(async()=>(await page.locator('.toast').count())===0,'transient messages clear for review',5000);fs.mkdirSync(path.dirname(shot),{recursive:true});await page.screenshot({path:shot,fullPage:true});}
 },{enabled:false});
 await scenario('Health preview and saved measurements use one decimal while steps stay integer',async({page,opts,posts,values})=>{
  opts.healthValues={weight:62.329999999,bodyFat:21.2679,kcal:456.789,steps:8123};
  await begin(page,posts);await page.locator('#health-confirm').waitFor();
  assert.equal(habitWrites(posts).length,0,'long-decimal first import cannot write before confirmation');
  assert.deepEqual(await page.locator('.health-preview dd').allTextContents(),['62.3 kg','21.3 %','456.8 kcal','8123 歩']);
  if(process.env.HEALTH_PRECISION_SCREENSHOT){fs.mkdirSync(path.dirname(process.env.HEALTH_PRECISION_SCREENSHOT),{recursive:true});await page.screenshot({path:process.env.HEALTH_PRECISION_SCREENSHOT,fullPage:true});}
  await page.locator('#health-confirm').click();await done(page,posts);
  const rounded={weight:62.3,bodyFat:21.3,kcal:456.8,steps:8123};
  assert.deepEqual(metricWrites(posts).map(p=>({date:p.date,set:p.set,del:p.del})),[{date:TODAY,set:rounded,del:[]}]);
  assert.deepEqual(values[TODAY],{...initialValues[TODAY],...rounded});
  // A second unverified response checks trailing .0 without rewriting old dates.
  await page.evaluate(key=>{const settings=JSON.parse(localStorage.getItem(key));settings.verifiedKeys=[];localStorage.setItem(key,JSON.stringify(settings));},SETTINGS);
  opts.healthValues={weight:63.000000001,bodyFat:22,kcal:457,steps:8124};
  const writesBefore=habitWrites(posts).length;
  await begin(page,posts);await page.locator('#health-confirm').waitFor();
  assert.equal(habitWrites(posts).length,writesBefore,'integer-equivalent first confirmation remains read-only');
  assert.deepEqual(await page.locator('.health-preview dd').allTextContents(),['63.0 kg','22.0 %','457.0 kcal','8124 歩']);
  await page.locator('#health-confirm').click();await done(page,posts);
  assert.deepEqual(metricWrites(posts).at(-1).set,{weight:63,bodyFat:22,kcal:457,steps:8124});
  assert.deepEqual(values[PREV],initialValues[PREV]);assert.deepEqual(values[NEXT],initialValues[NEXT]);
 },{verified:false});
 await scenario('duplicate Shortcut name with a space and suffix 2 launches unchanged and imports only the selected day',async({page,posts,values})=>{
  await page.evaluate(key=>{const settings=JSON.parse(localStorage.getItem(key));settings.shortcutName='system-techo-health 2';localStorage.setItem(key,JSON.stringify(settings));},SETTINGS);
  const settingsBefore=await page.evaluate(key=>localStorage.getItem(key),SETTINGS);
  await begin(page,posts);await done(page,posts);
  const launch=await page.evaluate(()=>window.testShortcutLaunches.at(-1));
  assert(launch.includes('name=system-techo-health%202'));
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),SETTINGS),settingsBefore,'name and pairing key stay unchanged');
  assert.deepEqual(metricWrites(posts).map(p=>({date:p.date,set:p.set,del:p.del})),[{date:TODAY,set:{weight:62.3,bodyFat:21.2,kcal:420,steps:8040},del:[]}]);
  assert.equal(values[TODAY].water,500);
 });
 await scenario('rejecting first unverified measurements preserves all saved data',async({page,posts,values})=>{
  await begin(page,posts);await page.locator('#health-reject').waitFor();
  assert.equal(habitWrites(posts).length,0,'unverified result waits for user decision');
  await page.locator('#health-reject').click();await until(async()=>!await pending(page),'rejected import is cancelled');
  await delay(200);assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
 },{verified:false});
 await scenario('draft pairing key survives reload before setup is saved without enabling Health',async({page,posts,values})=>{
  await openHealthSettings(page);
  const first=await page.locator('#health-pair-key').inputValue();
  assert.equal(/^[A-Za-z0-9_-]{43}$/.test(first),true,'setup generates a valid local pairing key');
  assert.equal(await page.locator('#health-enabled').isChecked(),false);
  await page.reload();await field(page,'weight').waitFor();await openHealthSettings(page);
  const second=await page.locator('#health-pair-key').inputValue();
  assert.equal(first===second,true,'unsaved initial key must survive the iPhone setup handoff');
  assert.equal(await page.locator('#health-enabled').isChecked(),false,'persisting a draft key does not enable Health');
  await page.locator('#health-enabled').check();await page.locator('#health-save').click();
  await openHealthSettings(page);await page.locator('#health-renew-key').click();
  assert.equal(first===(await page.locator('#health-pair-key').inputValue()),false,'renew changes the form draft');
  await page.reload();await field(page,'weight').waitFor();await openHealthSettings(page);
  assert.equal(first===(await page.locator('#health-pair-key').inputValue()),true,'unsaved renewal must not replace a saved pairing key');
  assert.equal(await page.locator('#health-enabled').isChecked(),true,'existing enabled setting remains saved');
  assert.equal(healthReads(posts).length,0);assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
 },{enabled:false});
 await scenario('disabled by default and still disabled after reload does not query Health',async({page,posts})=>{
  await page.locator('#btn-refresh').click();await delay(300);assert.equal(healthReads(posts).length,0);assert.equal(await pending(page),null);
  await page.reload();await field(page,'weight').waitFor();await delay(200);assert.equal(healthReads(posts).length,0);
 },{enabled:false});
 await scenario('missing metrics are preserved while genuine zero values are imported',async({page,opts,posts,values})=>{
  opts.healthValues={weight:62.3,kcal:0,steps:0};opts.healthUnits={weight:'kg',kcal:'kcal',steps:'count'};
  await begin(page,posts);await done(page,posts);
  assert.deepEqual(metricWrites(posts).map(p=>p.set),[{weight:62.3,kcal:0,steps:0}]);
  assert.equal(values[TODAY].bodyFat,20.1);assert.equal(values[TODAY].steps,0);assert.equal(values[TODAY].kcal,0);
 });
 await scenario('no samples never writes zeros, previous values or an empty replacement day',async({page,opts,posts,values})=>{
  opts.healthValues={};opts.healthUnits={};await begin(page,posts);await done(page,posts);
  assert.deepEqual(values,initialValues);assert.equal(habitWrites(posts).length,0);
  await openHealthTools(page);
  const status=await page.locator('#settings-health-status').textContent();
  assert(status.includes('取得できませんでした'));assert(!status.includes('データはありません'));
 });
 for(const invalid of ['day','unit'])await scenario('invalid Health '+invalid+' cannot mutate any saved habit',async({page,opts,posts,values})=>{
  if(invalid==='day')opts.resultDate=PREV;else opts.healthUnits.steps='kg';
  await begin(page,posts);await delay(500);assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
 });
 await scenario('manual edits after launch win even when changed back to the original value',async({page,opts,posts,values})=>{
  opts.readDelay=650;await begin(page,posts);
  const input=field(page,'weight');await input.fill('63.8');await input.blur();await input.fill('61.5');await input.blur();
  await done(page,posts);assert.equal(values[TODAY].weight,61.5);assert.equal(await input.inputValue(),'61.5');
  assert(!habitWrites(posts).some(p=>p.set?.weight===62.3),'Health must not undo an explicitly edited field');
  assert.deepEqual(metricWrites(posts).map(p=>p.set),[{bodyFat:21.2,kcal:420,steps:8040}]);
 });
 await scenario('late Health result does not write while another date is displayed',async({page,opts,posts,values})=>{
  opts.readDelay=600;await begin(page,posts);await openHabitControls(page,{keyboard:true});await page.locator('#h-next').press('Enter');await delay(900);
  assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
 });
 await scenario('late Health result does not write over another tab',async({page,opts,posts,values})=>{
  opts.readDelay=600;await begin(page,posts);await page.locator('[data-tab="task"]').press('Enter');await delay(900);
  assert.equal(await page.locator('.task-tab').count(),1);assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
 });
 await scenario('disabling pairing cancels a waiting import and ignores its later result',async({page,opts,posts,values})=>{
  opts.healthStatus='waiting';await begin(page,posts);await openHealthSettings(page);await page.locator('#health-enabled').uncheck();await page.locator('#health-save').click();
  assert.equal(await pending(page),null);opts.healthStatus='ready';await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));await delay(1700);
  assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
 });
 await scenario('Health request expiring during normal refresh cannot enter the save queue',async({page,opts,posts,gets,values})=>{
  const initialReads=gets.filter(p=>p.type==='habit_day').length;opts.habitGetDelay=600;
  await begin(page,posts);await until(()=>Promise.resolve(gets.filter(p=>p.type==='habit_day').length>initialReads),'normal habit refresh begins after ready Health result');
  const time=await page.evaluate(()=>Date.now());await page.clock.setFixedTime(new Date(time+600001));
  await delay(1100);
  assert.equal(metricWrites(posts).length,0,'an expired Health result must not enqueue a patch after awaited normal refresh');
  assert.deepEqual(values,initialValues);
 });
 await scenario('Settings opened during saving blocks cancel and shows fresh Habit values after close',async({page,opts,posts,values})=>{
  opts.habitPostDelay=650;
  // Open synchronously at the saving transition, before the durable queue await
  // returns and the Habit DOM can be repainted. Opening after the network POST
  // starts would miss this boundary and would not reproduce stale hidden inputs.
  await page.evaluate(async()=>{
   const {getHealthSyncView,HEALTH_SYNC_EVENT}=await import('/js/habit.js');
   function openAtSave(){if(!getHealthSyncView().saving)return;document.removeEventListener(HEALTH_SYNC_EVENT,openAtSave);document.querySelector('#btn-settings').click();}
   document.addEventListener(HEALTH_SYNC_EVENT,openAtSave);
  });
  await begin(page,posts);
  await page.locator('.app-settings-modal').waitFor();
  await until(()=>Promise.resolve(metricWrites(posts).length===1),'Health save request begins');
  assert.equal(await field(page,'weight').inputValue(),'61.5','underlying input is still the old value while Settings covers it');
  assert.equal(await page.locator('#settings-cancel-health').isDisabled(),true,'cannot cancel after durable saving has begun');
  assert.equal(await page.locator('#settings-open-health').isDisabled(),true,'cannot change pairing while saving');
  await done(page,posts);await until(()=>page.locator('#settings-open-health').isEnabled(),'settings re-enabled after save');
  assert((await page.locator('#settings-health-status').textContent()).includes('取り込みました'));
  await closeHealthTools(page);
  assert.equal(await field(page,'weight').inputValue(),'62.3','deferred Health paint is applied after Settings closes');
  assert.equal(await field(page,'steps').inputValue(),'8040');
  assert.equal(values[TODAY].weight,62.3);assert.equal(metricWrites(posts).length,1,'one Health result saves once');
 });
 await scenario('Settings pauses an arrived result and resumes it after closing without a second launch',async({page,opts,posts,values})=>{
  opts.readDelay=600;const request=await begin(page,posts);
  await openHealthTools(page);await delay(900);
  assert.equal(habitWrites(posts).length,0,'Settings do not let an arrived result overwrite the underlying input');
  assert.equal((await pending(page)).request_id,request.request_id);
  await closeHealthTools(page);await done(page,posts);
  assert.equal(values[TODAY].steps,8040);
  assert.equal(await field(page,'steps').inputValue(),'8040');
  assert.equal(await page.evaluate(()=>window.testShortcutLaunches.length),1);
 });
 await scenario('a pending Health read can be cancelled from Settings on another tab',async({page,opts,posts,values})=>{
  opts.healthStatus='waiting';const request=await begin(page,posts);
  await page.locator('[data-tab="task"]').click();await openHealthTools(page);
  assert((await page.locator('#settings-health-status').textContent()).includes(request.date));
  assert.equal(await page.locator('#settings-cancel-health').isEnabled(),true);
  await page.locator('#settings-cancel-health').click();
  assert.equal(await pending(page),null);
  assert((await page.locator('#settings-health-status').textContent()).includes('中止'));
  await closeHealthTools(page);opts.healthStatus='ready';
  await page.locator('[data-tab="habit"]').click();await delay(500);
  assert.equal(habitWrites(posts).length,0);assert.deepEqual(values,initialValues);
 });
 await scenario('failed pending edits are not replaced by fresh Health values',async({page,opts,posts,values})=>{
  opts.failPosts=true;opts.healthValues={weight:62.3};opts.healthUnits={weight:'kg'};const input=field(page,'weight');await input.fill('64');await input.blur();await delay(150);
  await begin(page,posts);await delay(700);
  assert(!habitWrites(posts).some(p=>p.set?.weight===62.3),'Health cannot replace an unsent manual field');assert.equal(await input.inputValue(),'64');
  const queue=await page.evaluate(async()=>(await import('/js/outbox.js')).listAll());
  assert.equal(queue.length,1,'existing pending edit is retained');assert.equal(queue[0].op.payload.set.weight,64);
  assert.equal(values[TODAY].weight,61.5,'synthetic server was not overwritten');
 });
 await browser.close();await new Promise(r=>server.close(r));console.log('Health browser checks: '+passed+' passed, '+failed+' failed');process.exitCode=failed?1:0;
})().catch(async e=>{console.error(e);await browser?.close();server.close();process.exitCode=1;});
