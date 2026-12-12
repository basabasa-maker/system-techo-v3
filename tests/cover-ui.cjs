// Actual application entry point. Synthetic APIs only; no personal records or shortcuts.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const pw=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..'),engine=process.env.COVER_ENGINE||'chromium',sleep=ms=>new Promise(r=>setTimeout(r,ms));
const note={id:'cover-note',entry_type:'note',title:'表紙の間も保持する原稿',body:'元の本文\r\n☐ 消さない記録',created_at:'2026-12-13 09:00',updated_at:'2026-12-13 09:00',deleted:0,archived:0,pinned:0};
const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://local').pathname;
 if(pathname==='/__seed')return res.end('<!doctype html><title>Cover fixture seed</title>');
 const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':decodeURIComponent(pathname)));
 if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
 fs.readFile(file,(error,bytes)=>{if(error)return res.writeHead(404).end();res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png'})[path.extname(file)]||'text/html; charset=utf-8');res.end(bytes);});
});
let browser,base,passed=0;const out=process.env.COVER_ARTIFACT_DIR||'/tmp/system-techo-cover-ui';fs.mkdirSync(out,{recursive:true});
async function frame(page,id='right'){
 const element=await page.locator('#workspace-'+id).elementHandle();assert(element,'workspace pane exists');const child=await element.contentFrame();await child.waitForFunction(()=>!!window.__sthWorkspacePane);return child;
}
async function scenario(name,run,{preferences,hash='',width=951,height=650,requestAgeMs}={}){
 if(process.env.COVER_TEST&&!name.includes(process.env.COVER_TEST))return;
 const context=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,serviceWorkers:'block',timezoneId:'Asia/Tokyo'});
 try{
  const page=await context.newPage(),errors=[],posts=[];page.setDefaultTimeout(7000);page.on('pageerror',error=>{errors.push(error.message);console.error('PAGE ERROR '+error.message);});
  await context.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url());if(url.origin===base)return route.continue();if(url.hostname!=='script.google.com')return route.abort();
   const body=request.method()==='POST'?JSON.parse(request.postData()):Object.fromEntries(url.searchParams);
   let data={entries:[],tasks:[],documents:[],items:[],values:{},days:{},events:[],enabled:false,hasBackups:false};
   if(request.method()==='POST'){posts.push(body);assert.equal(body.type,'memo_upsert');data=body.entry;}
   else if(body.type==='memo_all')data={entries:[note]};
   else if(body.type==='calendar_week')data={week_start:body.date,events:[],calendar_status:[]};
   return route.fulfill({json:{ok:true,data},headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.goto(base+'/__seed');await page.evaluate(({preferences,note,requestAgeMs})=>{
   localStorage.setItem('sth_v3_cache_schema','4');localStorage.setItem('sth_v3_memo_all',JSON.stringify([note]));
   if(preferences)localStorage.setItem('sth_v3_cover',JSON.stringify(preferences));if(typeof requestAgeMs==='number')localStorage.setItem('sth_v3_health_pending',JSON.stringify({request_id:'r'.repeat(43),date:'2026-12-13',issued_at:Date.now()-requestAgeMs,baseline:{},editedKeys:[]}));
  },{preferences,note,requestAgeMs});
  await page.goto(base+'/'+hash);await page.waitForFunction(()=>!!window.__sthWorkspace);
  await run({page,context,posts});assert.deepEqual(errors,[]);passed++;console.log('PASS '+engine+' '+name);
 }finally{await context.close();}
}
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 browser=await pw[engine].launch({headless:true,...(engine==='chromium'?{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}:{})});
 try{
  await scenario('new launch shows black cover, blocks hidden app controls, and opens without remounting',async({page,posts})=>{
   await page.locator('#notebook-cover').waitFor();assert.equal(await page.locator('#notebook-cover').getAttribute('data-cover-color'),'black');
   assert.equal(await page.locator('#app-shell').evaluate(el=>el.inert),true);assert.equal(await page.locator('#app-shell').getAttribute('aria-hidden'),'true');
   await page.waitForFunction(()=>document.querySelector('.cover-art').naturalWidth>0);
   const child=await frame(page);await child.locator('.memo-row[data-id="cover-note"]').waitFor();
   await page.locator('#workspace-right').evaluate(el=>el.dataset.coverProbe='same-pane');
   await page.locator('#cover-open').click();assert.equal(await page.locator('#notebook-cover').isHidden(),true);assert.equal(await page.locator('#app-shell').evaluate(el=>el.inert),false);
   assert.equal(await page.locator('#workspace-right').getAttribute('data-cover-probe'),'same-pane');await child.locator('.memo-row[data-id="cover-note"]').waitFor();assert.equal(posts.length,0);
  });
  await scenario('cover is fully framed in portrait landscape and short windows with safe controls',async({page})=>{
   await page.locator('#notebook-cover').waitFor();await page.waitForFunction(()=>document.querySelector('.cover-art').naturalWidth>0);
   for(const [width,height]of[[466,678],[669,867],[951,650],[844,390],[320,260]]){
    await page.setViewportSize({width,height});await sleep(100);const cover=await page.locator('#notebook-cover').boundingBox();assert.equal(cover.x,0);assert.equal(cover.y,0);assert.equal(cover.width,width);assert.equal(cover.height,height);
    assert.equal(await page.locator('.cover-art').evaluate(el=>getComputedStyle(el).objectFit),'contain','whole title and paper band remain visible');
    for(const selector of ['#cover-open','#cover-settings']){const box=await page.locator(selector).boundingBox();assert(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height);}
   }
   await page.setViewportSize({width:466,height:678});await page.screenshot({path:path.join(out,engine+'-black-outer-ratio.png')});
  });
  await scenario('settings save keeps color and off option; quota failure preserves previous preferences',async({page})=>{
   await page.locator('#cover-settings').click();await page.locator('#settings-cover-title').waitFor();assert.equal(await page.locator('#notebook-cover').evaluate(el=>el.inert),true);
   await page.locator('#settings-cover-enabled').uncheck();await page.locator('#settings-cover-white').check();
   await page.evaluate(()=>{window.originalCoverSet=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='sth_v3_cover')throw Error('synthetic quota');return window.originalCoverSet.call(this,key,value);};});
   await page.locator('#settings-save-cover').click();await page.locator('#settings-cover-status').filter({hasText:'synthetic quota'}).waitFor();
   assert.equal(await page.evaluate(()=>localStorage.getItem('sth_v3_cover')),null);assert.equal(await page.locator('#settings-cover-white').isChecked(),true);assert.equal(await page.locator('#settings-cover-enabled').isChecked(),false);
   await page.evaluate(()=>Storage.prototype.setItem=window.originalCoverSet);await page.locator('#settings-save-cover').click();await page.locator('#settings-cover-status').filter({hasText:'保存しました'}).waitFor();
   assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('sth_v3_cover'))),{enabled:false,color:'white'});
   await page.locator('#settings-close').click();assert.equal(await page.locator('#notebook-cover').getAttribute('data-cover-color'),'white');assert.equal(await page.locator('#notebook-cover').evaluate(el=>el.inert),false);
   await page.screenshot({path:path.join(out,engine+'-white-cover.png')});await page.locator('#cover-open').click();await page.reload();await page.waitForFunction(()=>!!window.__sthWorkspace);assert.equal(await page.locator('#notebook-cover').isHidden(),true);
  });
  await scenario('manual preview preserves an open memo and caret and does not reappear on resume',async({page})=>{
   const child=await frame(page);await child.locator('.memo-row[data-id="cover-note"]').click();const editor=child.locator('#d-text .cm-content[contenteditable="true"]');await editor.waitFor();
   await editor.evaluate(el=>{el.dataset.coverProbe='same-editor';el.focus({preventScroll:true});const range=el.ownerDocument.createRange();range.selectNodeContents(el);range.collapse(false);const selection=el.ownerDocument.getSelection();selection.removeAllRanges();selection.addRange(range);});
   const before=await editor.evaluate(el=>({text:el.innerText,offset:el.ownerDocument.getSelection().anchorOffset}));
   await page.locator('#btn-settings').click();await page.locator('#settings-cover-white').check();await page.locator('#settings-preview-cover').click();await page.locator('#notebook-cover').waitFor();
   assert.equal(await page.locator('#notebook-cover').getAttribute('data-cover-color'),'white');assert.equal(await editor.getAttribute('data-cover-probe'),'same-editor');assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('sth_v3_cover')).color),'black','preview alone never saves preferences');
   await page.locator('#cover-open').click();assert.equal(await editor.getAttribute('data-cover-probe'),'same-editor');assert.deepEqual(await editor.evaluate(el=>({text:el.innerText,offset:el.ownerDocument.getSelection().anchorOffset})),before);assert.equal(await editor.evaluate(el=>el===el.ownerDocument.activeElement),true);
   await page.evaluate(()=>{dispatchEvent(new Event('pageshow'));dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});await page.setViewportSize({width:390,height:844});await page.setViewportSize({width:951,height:650});assert.equal(await page.locator('#notebook-cover').isHidden(),true);
  },{preferences:{enabled:false,color:'black'}});
  await scenario('health return bypasses the enabled cover and keeps the habit destination',async({page})=>{
   assert.equal(await page.locator('#notebook-cover').isHidden(),true);const child=await frame(page,'left');await child.locator('.habit-tab').waitFor();assert.equal(await page.locator('#app-shell').evaluate(el=>el.inert),false);
  },{hash:'#health-return'});
  await scenario('health settings opened from the cover are visible and operable in the original pane',async({page})=>{
   const child=await frame(page,'left');await page.locator('#cover-settings').click();await page.locator('#settings-open-health').click();
   await child.locator('.health-modal').waitFor();assert.equal(await page.locator('#notebook-cover').isHidden(),true);assert.equal(await page.locator('#app-shell').evaluate(el=>el.inert),false);
   assert.equal(await child.locator('.health-modal input').first().isEnabled(),true);
  });
  await scenario('cover supports swipe and keyboard opening without changing memo data',async({page,posts})=>{
   await page.locator('#notebook-cover').waitFor();await page.locator('#cover-open-surface').evaluate(el=>{for(const [type,x]of[['pointerdown',200],['pointerup',80]])el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:4,pointerType:'touch',button:0,clientX:x,clientY:200}));});assert.equal(await page.locator('#notebook-cover').isHidden(),true);
   await page.locator('#btn-settings').click();await page.locator('#settings-preview-cover').click();await page.locator('#cover-open').press('Escape');assert.equal(await page.locator('#notebook-cover').isHidden(),true);assert.equal(posts.length,0);assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('sth_v3_memo_all'))),[note]);
  });
  await scenario('cold icon launch with a fresh pending health request bypasses the cover',async({page})=>{
   assert.equal(await page.locator('#notebook-cover').isHidden(),true);const child=await frame(page,'left');await child.locator('.habit-tab').waitFor();assert.equal(await page.locator('#app-shell').evaluate(el=>el.inert),false);
  },{requestAgeMs:1000});
  await scenario('an expired request does not suppress the cover or erase the request',async({page})=>{
   await page.locator('#notebook-cover').waitFor();assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('sth_v3_health_pending')).request_id),'r'.repeat(43));
  },{requestAgeMs:600001});
  console.log('Cover UI '+engine+': '+passed+' passed');
 }finally{await browser.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
