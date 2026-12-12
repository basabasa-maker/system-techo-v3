// Feature regression through a standalone pane; workspace-shell.cjs tests the root host.
// External move recovery: actual memo editor/runtime, synthetic APIs only. No user records.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const pw=require(process.env.PLAYWRIGHT_PATH||'playwright'),root=path.resolve(__dirname,'..'),engine=process.env.MEMO_ENGINE||'chromium',clone=x=>JSON.parse(JSON.stringify(x)),delay=ms=>new Promise(r=>setTimeout(r,ms));
const source={id:'original',entry_type:'note',date:'2026-12-01',hour_slot:'10',title:'元のメモ',body:'先頭\r\n☑ 行\r\n[[att:keep|資料.pdf|application/pdf]]\r\n',created_at:'2026-12-01 10:00',updated_at:'2026-12-01 10:00',tags:'タグ',deleted:0,archived:0,pinned:1,claude_taken:'2026-12-02 09:00'},other={...source,id:'other',title:'無関係',body:'保持'};
const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://x').pathname,file=path.resolve(root,'.'+(name==='/'?'/index.html':name));if(!file.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(file,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.json':'application/json'})[path.extname(file)]||'text/html');res.end(b);});});
let browser,base,passed=0;
async function scenario(name,fn){const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});try{const page=await ctx.newPage();page.setDefaultTimeout(6000);let entries=new Map([source,other].map(x=>[x.id,clone(x)])),tasks=new Map(),completed=new Map(),posts=[],opts={lost:false,delay:0,getDelay:0},errors=[];page.on('pageerror',e=>errors.push(e.message));await ctx.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());if(url.origin===base)return route.continue();if(url.hostname!=='script.google.com')return route.abort();const b=req.method()==='POST'?JSON.parse(req.postData()):Object.fromEntries(url.searchParams);let data={entries:[],tasks:[],documents:[],items:[],values:{},days:{}};
if(req.method()==='GET'){if(b.type==='memo_all'){data={entries:clone([...entries.values()])};await delay(opts.getDelay);}if(b.type==='tasks')data={tasks:[...tasks.values()]};}
else {posts.push(clone(b));if(b.type==='record_transfer'){await delay(opts.delay);data=completed.get(b.transferId);if(!data){const edited=b.editedSource||b.source,target={id:b.targetId,title:edited.title,memo:edited.body,tags:edited.tags,status:'todo',priority:'mid',due_date:'',source:'iphone',created_at:edited.created_at,updated_at:'2026-12-08 10:00',pinned:edited.pinned,sort_order:0,deleted:0};const tombstone={...edited,deleted:1,transfer_meta:JSON.stringify({version:1,move_out:{id:b.transferId,targetId:b.targetId,targetKind:'task'}})};entries.set(edited.id,tombstone);tasks.set(target.id,target);data={transferId:b.transferId,sourceKind:'memo',targetKind:'task',source:tombstone,target};completed.set(b.transferId,data);}if(opts.lost){opts.lost=false;return route.abort();}}else if(b.type==='memo_upsert'){entries.set(b.entry.id,clone(b.entry));data=b.entry;}else assert.fail('unexpected '+b.type);}
return route.fulfill({json:{ok:true,data},headers:{'Access-Control-Allow-Origin':'*'}});});await page.addInitScript(seed=>{if(localStorage.getItem('move-seed'))return;localStorage.setItem('move-seed','1');localStorage.setItem('sth_v3_cache_schema','4');localStorage.setItem('sth_v3_active_tab','memo');localStorage.setItem('sth_v3_memo_all',JSON.stringify(seed));},[source,other]);await page.goto(base+'?workspace-pane=left');await page.locator('.memo-row[data-id="original"]').click();await page.locator('#d-text .cm-content').waitFor();await fn({page,opts,posts,entries,tasks,completed});assert.deepEqual(entries.get('other'),other);assert.deepEqual(errors,[]);console.log('PASS '+engine+' '+name);passed++;}finally{await ctx.close();}}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;browser=await pw[engine].launch({headless:true,...(engine==='chromium'?{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}:{})});try{
const recoveryText='未保存の追記\n☑ 残すチェック行\n終端  ';
async function edit(page){const editor=page.locator('#d-text .cm-content');await editor.focus();await editor.press('Meta+a');await page.keyboard.insertText(recoveryText);}
function checkRecovered(copy){assert(copy,'a separate memo is saved');assert.notEqual(copy.id,source.id);assert.equal(copy.entry_type,'note');assert.equal(copy.deleted,0);const token='[[att:keep|資料.pdf|application/pdf]]';assert.equal(copy.body.split(token).length-1,1,'original attachment token preserved once');const text=copy.body.split(/\r\n|\n|\r/).filter(line=>line!==token).join('\n');assert.equal(text,recoveryText,'authored text, checkbox and whitespace remain exact');}
await scenario('external pending leaves unsaved text recoverable as a separate memo before resuming',async({page,posts,entries,tasks})=>{
 await edit(page);
 const journal=JSON.stringify({version:1,request:{transferId:'external-pending',sourceKind:'memo',targetKind:'task',source,targetId:'transfer-external-pending'}});
 await page.evaluate(journal=>{localStorage.setItem('sth_v3_record_transfer',journal);window.dispatchEvent(new StorageEvent('storage',{key:'sth_v3_record_transfer'}));},journal);
 await delay(800);
 assert.equal(await page.locator('#record-transfer-notice').isVisible(),false,'the recovery banner does not cover the active paper');
 await page.locator('#d-back').click();
 assert.equal(await page.locator('#d-recover-copy').count(),1,'failed exit offers a safe independent copy');
 await page.locator('#d-recover-copy').click();
 await page.locator('.memo-detail').waitFor({state:'detached'});
 await page.locator('#memo-body').waitFor();
 const cached=await page.evaluate(()=>JSON.parse(localStorage.getItem('sth_v3_memo_all')));
 const copy=cached.find(entry=>![source.id,other.id].includes(entry.id));checkRecovered(copy);
 assert.deepEqual(cached.find(entry=>entry.id===source.id),source,'external move baseline is untouched');
 assert.equal(await page.evaluate(()=>localStorage.getItem('sth_v3_record_transfer')),journal,'copy does not replace or remove pending move');
 await page.locator('#record-transfer-notice button').click();
 await page.locator('#record-transfer-notice').waitFor({state:'hidden'});
 assert.equal(tasks.size,1,'the original move can now resume');
 assert.equal([...tasks.values()][0].memo,source.body,'original move excludes the independently recovered draft');
 const after=await page.evaluate(()=>JSON.parse(localStorage.getItem('sth_v3_memo_all')));
 checkRecovered(after.find(entry=>entry.id===copy.id));
 assert.equal(after.find(entry=>entry.id===source.id).deleted,1);
 assert.equal(await page.evaluate(()=>localStorage.getItem('sth_v3_record_transfer')),null);
 assert.equal(posts.filter(post=>post.type==='record_transfer').length,1);
});
await scenario('a source already moved or deleted cannot silently discard its unsaved editor text',async({page,entries})=>{
 await edit(page);
 const tombstone={...source,deleted:1,transfer_meta:JSON.stringify({version:1,move_out:{id:'finished-elsewhere',targetKind:'task',targetId:'finished-target'}})};
 entries.set(source.id,clone(tombstone));
 await page.evaluate(tombstone=>{const all=JSON.parse(localStorage.getItem('sth_v3_memo_all'));localStorage.setItem('sth_v3_memo_all',JSON.stringify(all.map(entry=>entry.id===tombstone.id?tombstone:entry)));},tombstone);
 await page.locator('#d-back').click();
 assert.equal(await page.locator('#d-recover-copy').count(),1,'moved source still offers unsaved recovery');
 await page.locator('#d-recover-copy').click();await page.locator('.memo-detail').waitFor({state:'detached'});
 const cached=await page.evaluate(()=>JSON.parse(localStorage.getItem('sth_v3_memo_all')));checkRecovered(cached.find(entry=>![source.id,other.id].includes(entry.id)));
 assert.deepEqual(cached.find(entry=>entry.id===source.id),tombstone,'moved source is not resurrected');
});
console.log('External memo move recovery '+passed+' passed');}finally{await browser.close();server.close();}})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
