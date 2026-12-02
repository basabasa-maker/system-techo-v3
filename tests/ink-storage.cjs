// Actual IndexedDB/outbox/transport integration. Isolated browser profile and fake
// GAS only. Does not launch the user's normal browser or read production data.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,webkit}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..'),clone=value=>JSON.parse(JSON.stringify(value));
let browser,server;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,message){for(let i=0;i<100;i++){if(await fn())return;await wait(30);}assert.fail(message);}
(async()=>{
 server=http.createServer((request,response)=>{
  const name=new URL(request.url,'http://localhost').pathname;
  if(name==='/storage-test'){response.setHeader('Content-Type','text/html');return response.end('<!doctype html><title>Isolated ink storage test</title>');}
  const file=path.resolve(root,'.'+decodeURIComponent(name));if(!file.startsWith(root+path.sep))return response.writeHead(403).end();
  fs.readFile(file,(error,bytes)=>{if(error)return response.writeHead(404).end();response.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':'text/plain');response.end(bytes);});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 browser=await(process.env.INK_ENGINE==='webkit'?webkit:chromium).launch({headless:true,...(process.env.INK_ENGINE==='webkit'?{}:{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'})});
 const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();const remote=new Map(),posts=[];let offline=true;
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());if(url.origin===base)return route.continue();
  assert.equal(url.hostname,'script.google.com','every external request must be intercepted');
  if(offline)return route.abort();
  const payload=request.method()==='POST'?JSON.parse(request.postData()):Object.fromEntries(url.searchParams);let result;
  if(payload.type==='ink_upsert'){
   posts.push(clone(payload));const current=remote.get(payload.document.id);
   if(current?.revision===payload.document.revision)result={ok:true,data:{document:current}};
   else if((current?.revision||'')!==payload.base_revision)result={ok:false,error:'INK_CONFLICT: synthetic other device'};
   else{remote.set(payload.document.id,clone(payload.document));result={ok:true,data:{document:payload.document}};}
  }else if(payload.type==='ink_documents')result={ok:true,data:{documents:[...remote.values()].map(({content,...meta})=>meta)}};
  else if(payload.type==='ink_document')result={ok:true,data:{document:remote.get(payload.id)}};
  else throw Error('unexpected fake API '+payload.type);
  return route.fulfill({json:result,headers:{'Access-Control-Allow-Origin':'*'}});
 });
 await page.goto(base+'/storage-test');
 await page.evaluate(async()=>{
  localStorage.setItem('sth_v3_memo_all',' [ { "id":"old-note", "body":"保全\\r\\n" } ] ');
  const outbox=await import('/js/outbox.js');await outbox.enqueue({type:'future_unknown',payload:{keep:[0,false]}});
  window.repository=(await import('/js/ink/repository.js')).createInkRepository({kind:'sketch'});
  const document={id:'synthetic-idb',kind:'sketch',title:'実IDBで保管する架空図形',pinned:false,archived:false,deleted:false,content:{version:1,drawing:{version:1,width:768,height:1152,ruled:false,strokes:[{id:'fake-stroke',color:'#112233',width:3,points:[{x:10,y:20},{x:30,y:40}]}]},text:'架空の行\r\n保全',inputMode:'ink'}};
  window.saved=await repository.save(document);
 });
 await page.evaluate(async()=>{for(let i=0;i<12;i++)window.saved=await repository.save({...window.saved,title:'offline edit '+i,content:{...window.saved.content,text:'架空の長い手書き本文'.repeat(10000)}});});
 const queueShape=await page.evaluate(async()=>{const rows=(await(await import('/js/outbox.js')).listAll()).filter(row=>row.op.type==='ink_upsert');return {count:rows.length,maxBytes:Math.max(...rows.map(row=>JSON.stringify(row).length)),allReferences:rows.every(row=>typeof row.op.payload.id==='string'&&!Object.hasOwn(row.op.payload,'document'))};});
 assert(queueShape.count>=1);assert(queueShape.maxBytes<300);assert(queueShape.allReferences);console.log('PASS repeated large offline edits queue lightweight references, not duplicate drawings');
 const original=await page.evaluate(()=>window.saved);
 await until(()=>page.evaluate(async()=>(await repository.status('synthetic-idb')).state==='error'),'offline send failure is exposed');
 await page.reload();
 const restored=await page.evaluate(async()=>{window.repository=(await import('/js/ink/repository.js')).createInkRepository({kind:'sketch'});return repository.get('synthetic-idb');});
 assert.deepEqual(restored,original);console.log('PASS offline snapshot survives actual IndexedDB reload byte-for-byte');
 offline=false;await page.evaluate(async()=>{await repository.recover();await(await import('/js/sync.js')).flushAll();});
 await until(()=>page.evaluate(async()=>(await repository.pendingIds()).size===0),'exact remote ack clears dirty marker');
 assert.deepEqual(remote.get(original.id),original);assert.equal(posts[0].base_revision,'');console.log('PASS global outbox sends snapshot and ack clears only its exact dirty revision');
 const foreign={...remote.get(original.id),title:'別端末の保存済み版',revision:'foreign-revision'};remote.set(original.id,foreign);
 await page.evaluate(async()=>{const doc=await repository.get('synthetic-idb');await repository.save({...doc,title:'この端末の競合原本'});await(await import('/js/sync.js')).flushAll();});
 await until(()=>page.evaluate(async()=>(await repository.status('synthetic-idb')).state==='conflict'),'conflict is exposed');
 assert.equal(remote.get(original.id).revision,'foreign-revision');assert.equal(await page.evaluate(async()=>(await repository.get('synthetic-idb')).title),'この端末の競合原本');
 await page.reload();assert.equal(await page.evaluate(async()=>{const repo=(await import('/js/ink/repository.js')).createInkRepository({kind:'sketch'});return(await repo.get('synthetic-idb')).title;}),'この端末の競合原本');console.log('PASS cross-device conflict preserves both cloud and local originals across reload');
 await page.evaluate(async()=>{await(await import('/js/outbox.js')).enqueue({type:'ink_upsert',payload:{id:'missing-original',revision:'missing-revision'}});await(await import('/js/sync.js')).flushAll();});
 assert.equal(await page.evaluate(async()=>(await(await import('/js/outbox.js')).listAll()).some(row=>row.op.type==='ink_upsert'&&row.op.payload.id==='missing-original')),true);console.log('PASS a missing original fails closed and its queue reference is retained');
 const preserved=await page.evaluate(async()=>({cache:localStorage.getItem('sth_v3_memo_all'),unknown:(await(await import('/js/outbox.js')).listAll()).filter(row=>row.op.type==='future_unknown').map(row=>row.op)}));
 assert.equal(preserved.cache,' [ { "id":"old-note", "body":"保全\\r\\n" } ] ');assert.deepEqual(preserved.unknown,[{type:'future_unknown',payload:{keep:[0,false]}}]);console.log('PASS unrelated memo cache and unknown old outbox records remain untouched');
 await context.close();await browser.close();server.close();
})().catch(async error=>{console.error(error);process.exitCode=1;await browser?.close();server?.close();});
