import test from 'node:test';
import assert from 'node:assert/strict';
import {createInkRepository} from '../js/ink/repository.js';
import {createInkTransport} from '../js/ink/transport.js';
const copy=x=>x===undefined?undefined:structuredClone(x);
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function memory(records=[]){const rows=new Map(records.map(row=>[row.document.id,copy(row)]));return {rows,all:async()=>copy([...rows.values()]),get:async id=>copy(rows.get(id)),async update(id,mutator){const next=mutator(copy(rows.get(id)));if(next!==undefined)rows.set(id,copy(next));return copy(next);}};}
const content={version:1,drawing:{version:1,width:768,height:1152,ruled:false,strokes:[]},text:'架空\r\n本文',inputMode:'ink',future:[0,false]};
const doc=(extra={})=>({id:'synthetic-doc',kind:'sketch',title:'架空',pinned:false,archived:false,deleted:false,created_at:'2030-01-01T00:00:00.000Z',updated_at:'2030-01-01T00:00:00.000Z',revision:'remote-a',content:copy(content),...extra});
function fixture(options={}){const store=options.store||memory(),sent=[];let serial=0;const r=createInkRepository({kind:'sketch',store,queue:async(op,delay)=>sent.push(copy(op)),now:()=>new Date('2030-01-02T03:04:00.000Z'),uuid:()=>`fake-${++serial}`,notify:()=>{},...options});return {store,r,sent};}

test('save durably commits full drawing before enqueue, leaves other records untouched and does not await network',async()=>{
 const other={document:doc({id:'other',kind:'handwriting'}),loaded:true,dirty:false,remoteRevision:'remote-a'},store=memory([other]);let sawLocal=false;
 const {r}=fixture({store,queue:async op=>{const local=await store.get(op.payload.id);assert(local.dirty);assert.equal(local.document.revision,op.payload.revision);assert.equal(JSON.stringify(op).includes("架空\\r"),false);sawLocal=true;}});
 const saved=await r.save(doc({revision:undefined}));assert(sawLocal);assert.notEqual(saved.revision,'remote-a');assert.equal(saved.created_at,doc().created_at);assert.deepEqual(saved.content,content);assert.deepEqual(await store.get('other'),other);assert.deepEqual([...await r.pendingIds()],['synthetic-doc']);assert.equal((await r.status(saved.id)).state,'pending');
});
test('local storage failure rejects without queueing; queue failure retains original across reload and recover',async()=>{
 const failing={...memory(),update:async()=>{throw Error('disk full');}};const {r,sent}=fixture({store:failing});await assert.rejects(r.save(doc()),/disk full/);assert.equal(sent.length,0);
 const f=fixture({queue:async()=>{throw Error('outbox unavailable');}}),saved=await f.r.save(doc());assert.equal((await f.r.status(saved.id)).state,'error');assert.deepEqual((await f.store.get(saved.id)).document.content,content);
 const reloaded=fixture({store:f.store});await reloaded.r.recover();assert.equal(reloaded.sent.length,1);assert.deepEqual(reloaded.sent[0].payload,{id:saved.id,revision:saved.revision});assert((await reloaded.r.pendingIds()).has(saved.id));
});
test('refresh protects dirty drawings and never infers deletion from missing list entries',async()=>{
 const f=fixture({api:{pullInkDocuments:async()=>[{...doc({revision:'remote-z',title:'other device'}),content:undefined}]}});const saved=await f.r.save(doc());await f.r.refresh();assert.deepEqual(await f.r.get(saved.id),saved);
 f.r=createInkRepository({kind:'sketch',store:f.store,queue:async()=>{},api:{pullInkDocuments:async()=>[]}});await f.r.refresh();assert.deepEqual(await f.r.get(saved.id),saved);
});
test('metadata-only refresh lazily fetches content, and cannot save an unread remote document',async()=>{
 const remote=doc(),metadata={...remote};delete metadata.content;let gets=0;const f=fixture({api:{pullInkDocuments:async()=>[metadata],pullInkDocument:async()=>{gets++;return remote;}}});
 await f.r.refresh();assert.equal(gets,0);const list=await f.r.list();assert.equal(list.length,1);assert(!Object.hasOwn(list[0],'content'));
 await assert.rejects(f.r.save({...metadata,content}),/開いて|未読|読み込/);assert.deepEqual(await f.r.get(remote.id),remote);assert.equal(gets,1);await f.r.get(remote.id);assert.equal(gets,1);
});
test('inflight remote body cannot replace a locally saved edit or a newer metadata revision',async()=>{
 const waiting=deferred(),remote=doc(),metadata={...remote};delete metadata.content;const f=fixture({api:{pullInkDocuments:async()=>[metadata],pullInkDocument:()=>waiting.promise}});await f.r.refresh();
 const reading=f.r.get(remote.id);await Promise.resolve();await f.store.update(remote.id,previous=>({...previous,document:doc({revision:'local-new',title:'keep local'}),loaded:true,dirty:true}));waiting.resolve(remote);assert.equal((await reading).title,'keep local');assert.equal((await f.r.get(remote.id)).revision,'local-new');
});
test('transport advances remote base while a newer edit stays dirty; exact ack alone clears its revision',async()=>{
 const f=fixture(),first=await f.r.save(doc()),request=deferred(),calls=[];const transport=createInkTransport({store:f.store,notify:()=>{},push:async(document,base)=>{calls.push({document,base});return request.promise;}});
 const sending=transport({document:first});await Promise.resolve();const second=await f.r.save({...first,title:'newer'});request.resolve(first);await sending;
 let local=await f.store.get(first.id);assert(local.dirty);assert.equal(local.document.revision,second.revision);assert.equal(local.remoteRevision,first.revision);
 const latest=createInkTransport({store:f.store,notify:()=>{},push:async(document,base)=>{assert.equal(base,first.revision);return document;}});await latest({document:second});local=await f.store.get(first.id);assert.equal(local.dirty,false);assert.equal(local.remoteRevision,second.revision);
});
test('conflicts retain local document and expose explicit status instead of silently replacing data',async()=>{
 const f=fixture(),saved=await f.r.save(doc());const transport=createInkTransport({store:f.store,notify:()=>{},push:async()=>{throw Error('INK_CONFLICT: stale');}});await assert.rejects(transport({document:saved}),/INK_CONFLICT/);assert.deepEqual((await f.store.get(saved.id)).document,saved);assert((await f.r.pendingIds()).has(saved.id));assert.equal((await f.r.status(saved.id)).state,'conflict');
});
test('pin, archive, restore and logical deletion preserve exact content; listing excludes other kinds',async()=>{
 const f=fixture();let saved=await f.r.save(doc());saved=await f.r.save({...saved,pinned:true,archived:true});assert.deepEqual(saved.content,content);assert.equal((await f.r.list()).length,0);assert.equal((await f.r.list({archived:true})).length,1);
 saved=await f.r.save({...saved,archived:false,deleted:true});assert.deepEqual(saved.content,content);assert.equal((await f.r.list()).length,0);assert.equal((await f.r.list({includeDeleted:true})).length,1);
});
test('invalid identity, content and corrupt metadata fail closed without changing saved originals',async()=>{
 const f=fixture(),saved=await f.r.save(doc()),before=copy([...f.store.rows]);
 for(const bad of [{...saved,kind:'handwriting'},{...saved,content:null},{...saved,id:'bad\nid'},{...saved,pinned:'false'}])await assert.rejects(f.r.save(bad));assert.deepEqual([...f.store.rows],before);
});

test('a stale snapshot from another same-origin window cannot replace the newest local revision',async()=>{
 const f=fixture(),opened=await f.r.save(doc());const second=fixture({store:f.store});const latest=await f.r.save({...opened,title:'newest local edit'}),before=copy([...f.store.rows]);
 await assert.rejects(second.r.save({...opened,title:'stale split window edit'}),/別の画面|最新|変更/);assert.deepEqual([...f.store.rows],before);assert.equal((await second.r.get(opened.id)).revision,latest.revision);assert.equal(second.sent.length,0);
});

test('an old recovery enqueue sends the latest durable local snapshot, never rolls it back',async()=>{
 const f=fixture(),older=await f.r.save(doc()),latest=await f.r.save({...older,title:'latest durable'});let sent;
 const transport=createInkTransport({store:f.store,notify:()=>{},push:async document=>{sent=document;return document;}});await transport({document:older});assert.deepEqual(sent,latest);assert.equal((await f.store.get(latest.id)).dirty,false);
 let called=false;const stale=createInkTransport({store:f.store,notify:()=>{},push:async()=>{called=true;throw Error('obsolete snapshot must not be sent');}});await stale({document:older});assert.equal(called,false);assert.equal((await f.store.get(latest.id)).document.title,'latest durable');
});
test('a mismatched successful response cannot clear the local recovery copy',async()=>{
 const f=fixture(),saved=await f.r.save(doc());const transport=createInkTransport({store:f.store,notify:()=>{},push:async document=>({...document,title:'not what was sent'})});await assert.rejects(transport({document:saved}),/一致/);assert.equal((await f.store.get(saved.id)).dirty,true);assert.deepEqual((await f.store.get(saved.id)).document,saved);
});

test('secondary IDB status failures after durable commit cannot hide the new revision from the editor',async()=>{
 for(const queueFails of [false,true]){
  const store=memory(),update=store.update;let count=0;store.update=async(id,mutator)=>{if(++count>1)throw Error('secondary storage failure');return update(id,mutator);};
  const f=fixture({store,queue:async()=>{if(queueFails)throw Error('queue unavailable');}});const saved=await f.r.save(doc());assert(saved.revision);assert.equal((await store.get(saved.id)).document.revision,saved.revision);assert.equal((await store.get(saved.id)).dirty,true);
  store.update=update;const next=await f.r.save({...saved,title:'can save again'});assert.notEqual(next.revision,saved.revision);assert.equal(next.title,'can save again');
 }
});
test('notification failures after commit cannot prevent the caller from receiving its durable revision',async()=>{
 const f=fixture({notify:()=>{throw Error('listener unavailable');}});const saved=await f.r.save(doc());assert.equal((await f.store.get(saved.id)).document.revision,saved.revision);
});

test('large offline edits enqueue only lightweight references, never repeated full drawings',async()=>{
 const f=fixture();let saved=await f.r.save(doc({content:{...content,text:'原本'.repeat(50000)}}));
 for(let i=0;i<30;i++)saved=await f.r.save({...saved,title:'edit '+i});
 assert.equal(f.sent.length,31);assert(f.sent.every(op=>JSON.stringify(op).length<150));assert.equal((await f.store.get(saved.id)).document.content.text,'原本'.repeat(50000));
});
test('lightweight transport reference resolves latest durable original; absent originals fail closed',async()=>{
 const f=fixture(),saved=await f.r.save(doc());let sent;const transport=createInkTransport({store:f.store,notify:()=>{},push:async document=>{sent=document;return document;}});
 await transport({id:saved.id,revision:saved.revision});assert.deepEqual(sent,saved);
 await assert.rejects(transport({id:'missing-original',revision:'missing-revision'}),/原本|確認/);
});

test('corrupt local reference records fail closed before any cloud write or ack',async()=>{
 for(const record of [{document:doc(),dirty:'false',remoteRevision:''},{document:doc({id:'wrong-document'}),dirty:true,remoteRevision:''}]){
  const store={get:async()=>record};let writes=0;const transport=createInkTransport({store,notify:()=>{},push:async()=>{writes++;}});await assert.rejects(transport({id:'synthetic-doc',revision:'reference-revision'}),/原本|復旧|一致/);assert.equal(writes,0);
 }
});
