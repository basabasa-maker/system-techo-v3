// Feature regression through a standalone pane; workspace-shell.cjs tests the root host.
// Calendar routing and preservation through the real app entry point.
// Every API response is synthetic; no live calendar or authored data is accessed.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium,webkit}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..'),START='2026-11-29';
const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname;
 if(pathname==='/__seed')return res.end('<!doctype html><title>Isolated synthetic fixtures</title>');
 const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':decodeURIComponent(pathname)));
 if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
 fs.readFile(file,(error,body)=>{if(error)return res.writeHead(404).end();res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.json':'application/json'})[path.extname(file)]||'text/html');res.end(body);});
});
const records={
 sth_v3_cache_schema:'4',
 sth_v3_tasks_cache:' [{"id":"task-original","title":"消さないタスク","completed":false,"unknown":[0,false]}] ',
 sth_v3_memo_all:'[{"id":"note-original","entry_type":"note","body":"既存のメモ\\r\\n残す","unknown":false},{"id":"journal-original","entry_type":"journal","date":"2026-11-28","body":"日記を保持"}]',
 'sth_v3_cal_2026-11-28':' [{"id":"daily-original","summary":"日別キャッシュを保持"}] ',
 'sth_v3_journal_2026-11-28':'[{"id":"daily-journal","body":"既存の日記"}]',
 'sth_v3_memoday_2026-11-28':'[{"id":"daily-note","body":"既存の日別メモ"}]',
};
const ink={id:'sketch-original',document:{id:'sketch-original',kind:'sketch',title:'既存の自由帳',pinned:true,archived:false,deleted:false,created_at:'2026-11-28T10:00:00.000Z',updated_at:'2026-11-28T10:00:00.000Z',revision:'r-original',content:{version:1,strokes:[{points:[{x:0,y:0},{x:20,y:20}],color:'#112233',width:2}],unknown:{preserve:true}}},loaded:true,dirty:false,remoteRevision:'r-original',error:'',conflict:false};
let browser,base,passed=0;
(async()=>{
 const calendars=(await import(pathToFileURL(path.join(root,'js/config.js')).href)).CALENDAR_DEFS;
 records['sth_v3_calendar_week_'+START]=JSON.stringify({week_start:START,events:[{id:'week-original',calendar_id:calendars[0].id,calendar_label:calendars[0].label,all_day:false,start:'2026-12-03 09:00',end:'2026-12-03 10:00',summary:'保持する週間予定'}],calendar_status:calendars.map(c=>({calendar_id:c.id,label:c.label,ok:true})),cached_calendars:[],updated_at:'2026-12-01T03:00:00.000Z'});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port;
 const engine=process.env.CALENDAR_ENGINE==='webkit'?webkit:chromium;
 browser=await engine.launch({headless:true,...(engine===chromium?{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}:{})});
 try{
  for(const active of ['daily','weekly','calendar']){
   const context=await browser.newContext({viewport:{width:951,height:585},timezoneId:'Asia/Tokyo',serviceWorkers:'block'});
   try{
    const gets=[],posts=[],errors=[];
    await context.route('**/*',async route=>{
     const req=route.request(),url=new URL(req.url());if(url.origin===base)return route.continue();if(url.hostname!=='script.google.com')return route.abort();
     const body=req.method()==='POST'?JSON.parse(req.postData()):Object.fromEntries(url.searchParams);
     if(req.method()==='POST'){posts.push(body);return route.fulfill({json:{ok:true,data:{}},headers:{'Access-Control-Allow-Origin':'*'}});}
     gets.push(body);
     // Failure makes preservation of the old cached week observable byte for byte.
     if(body.type==='calendar_week')return route.abort();
     return route.fulfill({json:{ok:true,data:{tasks:[],entries:[],events:[],documents:[]}},headers:{'Access-Control-Allow-Origin':'*'}});
    });
    const page=await context.newPage();page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-12-03T03:00:00Z'));
    await page.goto(base+'/__seed');
    await page.evaluate(async({records,active,ink})=>{
     for(const [key,value]of Object.entries(records))localStorage.setItem(key,value);
     if(active)localStorage.setItem('sth_v3_active_tab',active);
     const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('sth_v3_ink',1);request.onupgradeneeded=()=>request.result.createObjectStore('documents',{keyPath:'id'});request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
     await new Promise((resolve,reject)=>{const tx=db.transaction('documents','readwrite');tx.objectStore('documents').put(ink);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();
    },{records,active,ink});
    await page.goto(base+'?workspace-pane=left');
    await page.locator('#tab-content > div').waitFor();
    assert.equal(await page.locator('#tab-bar [data-tab="daily"],#tab-bar [data-tab="weekly"]').count(),0,'retired daily/weekly tabs are absent');
    assert.equal(await page.locator('#tab-bar [data-tab="calendar"]').count(),1,'one calendar entry');
    assert.equal((await page.locator('#tab-bar [data-tab="calendar"]').innerText()).trim(),'カレンダー');
    await page.locator('[data-tab-view="calendar"] .weekly-tab').waitFor();
    assert.equal(await page.locator('.weekly-tab').getAttribute('aria-label'),'カレンダー');
    assert.equal(await page.locator('.weekly-day-header').count(),7);
    await page.locator('.weekly-event').filter({hasText:'保持する週間予定'}).waitFor();
    await page.waitForFunction(()=>/前回|再試行/.test(document.querySelector('#weekly-status')?.textContent||''));
    assert.equal(await page.evaluate(()=>localStorage.getItem('sth_v3_active_tab')),'calendar');
    await page.locator('#btn-refresh').click();
    assert(gets.length>=2,'startup and refresh request the calendar');
    assert(gets.every(request=>request.type==='calendar_week'&&request.date===START),'only the weekly endpoint is read');
    assert.deepEqual(posts,[],'calendar entry and refresh never write authored records');
    for(const [key,raw]of Object.entries(records))assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),raw,'raw record retained: '+key);
    const after=await page.evaluate(async()=>{const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('sth_v3_ink',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});return new Promise((resolve,reject)=>{const request=db.transaction('documents','readonly').objectStore('documents').get('sketch-original');request.onsuccess=()=>{db.close();resolve(request.result);};request.onerror=()=>reject(request.error);});});
    assert.deepEqual(after,ink,'existing ink document is untouched');assert.deepEqual(errors,[]);
    console.log('PASS '+active+' opens calendar and preserves daily/week/task/memo/ink records');passed++;
   }finally{await context.close();}
  }
  console.log('Calendar navigation checks: '+passed+' passed');
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
