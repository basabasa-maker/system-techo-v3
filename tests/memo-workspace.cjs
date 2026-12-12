// Feature regression through a standalone pane; workspace-shell.cjs tests the root host.
// Real tab entry points, synthetic records and fake GAS only. No production access.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,webkit}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..'),clone=x=>JSON.parse(JSON.stringify(x)),delay=ms=>new Promise(r=>setTimeout(r,ms));
const note={id:'ordinary',entry_type:'note',date:'2026-11-01',title:'既存メモ',body:'☐ 維持する原文\r\n☑ 完了した行\r\n[[att:photo-old|写真.jpg|image/jpeg]]',tags:'保持',deleted:0,archived:0,future:{keep:false,zero:0}};
const shopping={...note,id:'shop',entry_type:'shopping',title:'買い物',body:'{"format":"system-techo-shopping","version":1,"body":"☐ 保存","archive":[]}'};
const ink=kind=>({id:kind+'-old',kind,title:kind==='sketch'?'既存の絵':'手書き原本',pinned:false,archived:false,deleted:false,created_at:'2026-12-03T00:00:00.000Z',updated_at:'2026-12-03T00:00:00.000Z',revision:'r-original',content:{version:1,inputMode:kind==='sketch'?'ink':'text',text:kind==='handwriting'?'元の文字\n2行目':'',drawing:{version:1,width:768,height:1152,ruled:kind==='handwriting',...(kind==='sketch'?{space:'infinite'}:{}),strokes:kind==='sketch'?[{id:'stroke-old',color:'#111111',width:4,points:[{x:-30,y:10},{x:70,y:90}]}]:[]}},future:{keep:false}});
const server=http.createServer((req,res)=>{const file=path.resolve(root,'.'+(new URL(req.url,'http://localhost').pathname==='/'?'/index.html':decodeURIComponent(new URL(req.url,'http://localhost').pathname)));if(!file.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(file,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.json':'application/json'})[path.extname(file)]||'text/html');res.end(b);});});
let browser,base,passed=0,failed=0;
const categories=page=>page.locator('[data-memo-category]');
const choose=(page,category)=>page.locator('[data-memo-category="'+category+'"]').click();
const records=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('sth_v3_memo_all')||'[]'));
async function until(fn,label){for(let i=0;i<200;i++){if(await fn())return;await delay(25);}assert.fail(label);}
async function scenario(name,fn,active='memo',category='memo'){
 if(process.env.MEMO_WORKSPACE_TEST&&!name.includes(process.env.MEMO_WORKSPACE_TEST))return;
 let ctx;
 try{
  ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});const page=await ctx.newPage();page.setDefaultTimeout(5000);
  const posts=[],gets=[],errors=[],remote=new Map([ink('sketch'),ink('handwriting')].map(x=>[x.id,x])),memoRemote=new Map([note,shopping].map(x=>[x.id,clone(x)])),opts={getDelay:0,offline:false};page.on('pageerror',error=>errors.push(error.message));
  await ctx.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());if(url.origin===base)return route.continue();if(url.hostname!=='script.google.com'||opts.offline)return route.abort();const body=req.method()==='POST'?JSON.parse(req.postData()):Object.fromEntries(url.searchParams);let data={entries:[],tasks:[],items:[],values:{},days:{},events:[]};
   if(req.method()==='POST'){posts.push(clone(body));if(body.type==='memo_upsert'){memoRemote.set(body.entry.id,clone(body.entry));data=body.entry;}if(body.type==='ink_upsert'){remote.set(body.document.id,clone(body.document));data={document:body.document};}}
   else{gets.push(clone(body));if(body.type==='memo_all')data={entries:clone([...memoRemote.values()])};if(body.type==='memo_attach_get')data={mime:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5ioAAAAASUVORK5CYII='};if(body.type==='ink_documents')data={documents:clone([...remote.values()]).map(({content,...meta})=>meta)};if(body.type==='ink_document')data={document:clone(remote.get(body.id)||null)};if(opts.getDelay)await delay(opts.getDelay);}
   return route.fulfill({json:{ok:true,data},headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.addInitScript(({active,category,note,shopping})=>{if(localStorage.getItem('memo-workspace-seed'))return;localStorage.setItem('memo-workspace-seed','1');localStorage.setItem('sth_v3_cache_schema','4');localStorage.setItem('sth_v3_active_tab',active);localStorage.setItem('sth_v3_memo_category',category);localStorage.setItem('sth_v3_memo_all',JSON.stringify([note,shopping]));localStorage.setItem('memo-workspace-unrelated',' {"keep":[0,false]} ');},{active,category,note,shopping});
  await page.goto(base+'?workspace-pane=left');await categories(page).first().waitFor();await delay(100);await fn({page,posts,gets,remote,memoRemote,opts});
  assert.deepEqual((await records(page)).find(x=>x.id==='shop'),shopping,'shopping record unchanged');assert.equal(await page.evaluate(()=>localStorage.getItem('memo-workspace-unrelated')),' {"keep":[0,false]} ');assert.deepEqual(errors,[]);console.log('PASS '+name);passed++;
 }catch(error){console.error('FAIL '+name+': '+error.stack);failed++;}finally{await ctx?.close();}
}
(async()=>{
 // The new feature must exist before integration/UI checks: first RED is unambiguous.
 assert(fs.existsSync(path.join(root,'js/memo-workspace.js')),'memo workspace module exists');
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;browser=await(process.env.MEMO_WORKSPACE_ENGINE==='webkit'?webkit:chromium).launch({headless:true,...(process.env.MEMO_WORKSPACE_ENGINE==='webkit'?{}:{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'})});
 try{
 await scenario('three categories reuse records without writes or a migration',async({page,posts})=>{
  assert.deepEqual(await categories(page).allTextContents(),['メモ','自由帳','手書き']);assert.equal(await page.locator('[data-tab="sketch"],[data-tab="handwriting"]').count(),0);
  assert.equal(await page.locator('.memo-row[data-id="ordinary"]').count(),1);assert.equal(await page.locator('.memo-row[data-id="shop"]').count(),0);
  const original=clone((await records(page)).find(x=>x.id==='ordinary'));
  await page.locator('#memo-q').fill('存在しない');await delay(250);assert.equal(await page.locator('.memo-row').count(),0);await page.locator('#memo-q').fill('');await delay(250);
  await choose(page,'sketch');await page.locator('[data-ink-id="sketch-old"]').waitFor();await choose(page,'handwriting');await page.locator('[data-ink-id="handwriting-old"]').waitFor();await choose(page,'memo');await page.locator('.memo-row[data-id="ordinary"]').waitFor();
  assert.deepEqual((await records(page)).find(x=>x.id==='ordinary'),original);assert.equal(posts.length,0);
 });
 for(const mode of ['sketch','handwriting'])await scenario('legacy '+mode+' route selects matching category',async({page,posts})=>{
  assert.equal(await page.locator('[data-tab="memo"]').evaluate(el=>el.classList.contains('active')),true);assert.equal(await page.locator('[data-memo-category="'+mode+'"]').getAttribute('aria-selected'),'true');
  await page.locator('[data-ink-id="'+mode+'-old"]').click();await page.locator('.ink-detail').waitFor();assert.equal(await categories(page).first().isVisible(),false);
  const doc=await page.evaluate(async({mode})=>(await(await import('/js/ink/repository.js')).createInkRepository({kind:mode}).get(mode+'-old')),{mode});assert.deepEqual(doc,ink(mode));
  if(mode==='handwriting')assert.equal(await page.locator('#ink-text').inputValue(),'元の文字\n2行目');
  await page.locator('#ink-back').click();await categories(page).first().waitFor({state:'visible'});assert.equal(posts.length,0);await page.reload();await page.locator('[data-memo-category="'+mode+'"][aria-selected="true"]').waitFor();
 },mode);
 await scenario('memo route remembers the last notebook without treating it as a legacy reset',async({page,posts})=>{
  assert.equal(await page.locator('[data-memo-category="handwriting"]').getAttribute('aria-selected'),'true');await page.locator('[data-ink-id="handwriting-old"]').waitFor();await choose(page,'memo');await page.locator('.memo-tab').waitFor();await page.reload();await page.locator('[data-memo-category="memo"][aria-selected="true"]').waitFor();assert.equal(posts.length,0);
 },'memo','handwriting');
 await scenario('drawing and pin/archive use the existing source and preserve old strokes',async({page})=>{
  await choose(page,'sketch');await page.locator('[data-ink-id="sketch-old"]').click();await page.locator('.ink-canvas').waitFor();
  await page.locator('.ink-canvas').evaluate(canvas=>{const r=canvas.getBoundingClientRect();for(const [type,x,y]of[['pointerdown',40,60],['pointermove',90,95],['pointerup',120,110]])canvas.dispatchEvent(new PointerEvent(type,{pointerId:9,pointerType:'pen',isPrimary:true,button:0,buttons:type==='pointerup'?0:1,clientX:r.x+x,clientY:r.y+y,bubbles:true,cancelable:true}));});
  const drawing=()=>page.evaluate(async()=>(await(await import('/js/ink/repository.js')).createInkRepository({kind:'sketch'}).get('sketch-old')));
  await until(async()=>(await drawing()).content.drawing.strokes.length===2,'new pencil line is durable');assert.deepEqual((await drawing()).content.drawing.strokes[0],ink('sketch').content.drawing.strokes[0]);assert.deepEqual((await drawing()).future,{keep:false});
  await page.locator('.ink-actions summary').click();await page.locator('#ink-pin').click();await until(async()=>(await drawing()).pinned,'pin saved');await page.locator('#ink-archive').click();await page.locator('#ink-filter').selectOption('archived');await page.locator('[data-ink-id="sketch-old"]').waitFor();await choose(page,'memo');await choose(page,'sketch');await page.locator('[data-ink-id="sketch-old"]').click();await page.locator('.ink-canvas').waitFor();assert.equal((await drawing()).content.drawing.strokes.length,2);
 });
 await scenario('late refresh paints only its own category and update dispatch stays scoped',async({page,gets,opts})=>{
  opts.getDelay=350;await page.evaluate(()=>{window.workspaceUpdate=import('/js/memo-workspace.js').then(m=>m.refreshMemoWorkspace(true));});await choose(page,'sketch');await page.locator('.ink-tab').waitFor();await page.evaluate(()=>window.workspaceUpdate);await delay(400);assert.equal(await page.locator('.memo-tab').count(),0);assert.equal(await page.locator('.ink-tab').count(),1);
  opts.getDelay=0;const before=gets.length;await page.locator('#btn-refresh').click();await until(()=>Promise.resolve(gets.slice(before).some(x=>x.type==='ink_documents')),'active ink refresh is dispatched');assert.equal(gets.slice(before).filter(x=>x.type==='memo_all').length,0);
 });
 await scenario('memo detail preserves text, attachments, checkbox and refuses failed local disposal',async({page})=>{
  await page.locator('.memo-row[data-id="ordinary"]').click();await page.locator('#d-text .cm-content').waitFor();assert.equal(await categories(page).first().isVisible(),false);
  const initial=(await records(page)).find(x=>x.id==='ordinary').body;await page.locator('#d-back').click();await categories(page).first().waitFor({state:'visible'});assert.equal((await records(page)).find(x=>x.id==='ordinary').body,initial);
  await page.locator('#btn-new-memo').click();const editor=page.locator('#d-text .cm-content');await editor.waitFor();await editor.click();await page.keyboard.insertText('先頭から書ける新規メモ');
  await page.evaluate(()=>{window.realMemoSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='sth_v3_memo_all')throw Error('synthetic full');return window.realMemoSetItem.call(this,key,value);};});
  assert.equal(await page.evaluate(async()=>(await import('/js/memo-workspace.js')).disposeMemoWorkspace()),false);assert.equal(await editor.innerText(),'先頭から書ける新規メモ');
  await page.evaluate(()=>Storage.prototype.setItem=window.realMemoSetItem);await page.locator('#d-back').click();await categories(page).first().waitFor({state:'visible'});assert((await records(page)).some(x=>x.body==='先頭から書ける新規メモ'));
 });
 await scenario('handwriting draft survives failed local save and guarded category or header exit',async({page})=>{
  await choose(page,'handwriting');await page.locator('[data-ink-id="handwriting-old"]').click();await page.locator('#ink-text').waitFor();
  await page.evaluate(async()=>{const store=(await import('/js/ink/storage.js')).inkStore;window.realInkUpdate=store.update;store.update=async()=>{throw Error('synthetic device full');};});await page.locator('#ink-text').fill('未保存の文字を消さない');await delay(80);
  await page.locator('[data-memo-category="sketch"]').evaluate(el=>el.click());assert.equal(await page.locator('#ink-text').inputValue(),'未保存の文字を消さない');assert.equal(await page.locator('[data-memo-category="handwriting"]').getAttribute('aria-selected'),'true');
  await page.locator('[data-tab="task"]').click();assert.equal(await page.locator('#ink-text').inputValue(),'未保存の文字を消さない');assert.equal(await page.locator('[data-tab="memo"]').evaluate(el=>el.classList.contains('active')),true);
  await page.evaluate(async()=>{(await import('/js/ink/storage.js')).inkStore.update=window.realInkUpdate;});await page.locator('#ink-save').click();await page.locator('#ink-back').click();await choose(page,'sketch');await page.locator('[data-ink-id="sketch-old"]').waitFor();await choose(page,'handwriting');await page.locator('[data-ink-id="handwriting-old"]').click();assert.equal(await page.locator('#ink-text').inputValue(),'未保存の文字を消さない');
 });
 await scenario('five viewport layouts retain sticky controls and full paper without overflow',async({page})=>{
  for(const [width,height]of[[382,580],[594,368],[669,867],[951,585],[385,571]]){
   await page.setViewportSize({width,height});await delay(70);const boxes=await page.evaluate(()=>{const cat=document.querySelector('.memo-categories').getBoundingClientRect(),controls=document.querySelector('.memo-controls').getBoundingClientRect();return{bottom:cat.bottom,top:controls.top,overflow:document.documentElement.scrollWidth>innerWidth};});assert(Math.abs(boxes.bottom-boxes.top)<2,'list control offset '+width);assert.equal(boxes.overflow,false);
   await page.locator('#btn-new-memo').click();await page.locator('#d-text .cm-content').waitFor();assert.equal(await categories(page).first().isVisible(),false);assert.equal(await page.locator('#d-text .cm-scroller').evaluate(el=>el.scrollTop),0);await page.locator('#d-back').click();await categories(page).first().waitFor({state:'visible'});
  }
  await page.evaluate(()=>document.documentElement.dataset.kind='light');assert.equal(await page.locator('[data-memo-category="memo"]').evaluate(el=>getComputedStyle(el).color),'rgb(255, 255, 255)');
 });
 }finally{await browser.close();server.close();}
 console.log(JSON.stringify({passed,failed}));if(failed)process.exitCode=1;
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
