import test from 'node:test';
import assert from 'node:assert/strict';
import { createShoppingRepository } from '../js/shopping/repository.js';
import { createShoppingTransferRepository, readShoppingTransferProtectedIds, SHOPPING_TRANSFER_KEY } from '../js/shopping/transfer-repository.js';
const CACHE='sth_v3_memo_all';
const copy=value=>structuredClone(value);
const document=text=>JSON.stringify({format:'system-techo-shopping',version:1,body:text,archive:[],future:{keep:false}});
const entry=(id,text)=>({id,entry_type:'shopping',title:id,body:document(text),date:'2030-02-03',hour_slot:'9',tags:'fake',created_at:'2029-01-01 01:02',updated_at:'2030-02-03 10:00',deleted:0,pinned:0,archived:0,sort_order:0,future_entry:{keep:[0,false]}});
const sourceEntry=entry('source','☐ 牛乳\n☐ パン\n☐ 卵'),targetEntry=entry('target','☐ 石けん');
const note={id:'note',entry_type:'note',body:' \r\n[[unknown:keep]]  ',future:[0,false],deleted:0};
function fixture(){
 const map=new Map([[CACHE,JSON.stringify([note,sourceEntry,targetEntry],null,2)]]),writes=[],pending=[],events=[],remote=new Map([sourceEntry,targetEntry].map(e=>[e.id,copy(e)]));
 const opts={online:true,failTarget:false,failSource:false,queueSourceFailure:false,failCacheSource:false,failClear:false,failConfirmedMarker:false,readFailure:0,readHook:null,pauseRead:null};
 const storage={getItem:key=>map.get(key)??null,setItem(key,value){
  if(key===CACHE&&opts.failCacheSource&&JSON.parse(value).find(e=>e.id==='source').body!==sourceEntry.body)throw Error('fake source quota');
  if(key===SHOPPING_TRANSFER_KEY&&opts.failConfirmedMarker&&JSON.parse(value).phase==='target_confirmed')throw Error('fake phase quota');
  writes.push([key,String(value)]);map.set(key,String(value));
 },removeItem(key){if(opts.failClear)throw Error('fake cleanup quota');writes.push([key,null]);map.delete(key);}};
 const queue=(op)=>{events.push('queue:'+op.payload.id);if(opts.queueSourceFailure&&op.payload.id==='source')return Promise.reject(Error('fake IDB'));pending.push(copy(op));return Promise.resolve();};
 const repository=createShoppingRepository({storage,queue});
 const flushAll=async()=>{events.push('flush');const byId=new Map(pending.map(op=>[op.payload.id,op]));pending.length=0;for(const [id,op]of byId){if((id==='target'&&opts.failTarget)||(id==='source'&&opts.failSource)){pending.push(op);continue;}events.push('ack:'+id);remote.set(id,copy(op.payload));}return pending.length;};
 const pendingKeys=async()=>new Set(pending.map(op=>'memo:'+op.payload.id));
 let reads=0;
 const readRemoteEntries=async()=>{events.push('read');reads++;if(opts.pauseRead){const wait=opts.pauseRead;opts.pauseRead=null;await wait;}if(reads===opts.readFailure)throw Error('fake network');await opts.readHook?.(reads);return {entries:copy([...remote.values()])};};
 const options={storage,repository,flushAll,pendingKeys,readRemoteEntries,isOnline:()=>opts.online};
 const transfer=createShoppingTransferRepository(options);
 const rows=()=>JSON.parse(map.get(CACHE));const local=id=>rows().find(e=>e.id===id);
 const setLocal=(id,patch)=>map.set(CACHE,JSON.stringify(rows().map(e=>e.id===id?{...e,...patch}:e)));
 const move=()=>transfer.move({sourceId:'source',targetId:'target',fromOffsets:[0,5],expectedSourceBody:sourceEntry.body});
 return {transfer,options,map,writes,pending,events,remote,opts,rows,local,setLocal,move};
}
const body=entry=>JSON.parse(entry.body).body;
const rejects=(promise,code)=>assert.rejects(promise,error=>error.code===code);

test('offline refuses a new move without cache/journal/network changes',async()=>{
 const f=fixture();f.opts.online=false;const before=[...f.map];await rejects(f.move(),'OFFLINE');assert.deepEqual([...f.map],before);assert.deepEqual(f.events,[]);
});
test('initial network failure and source/target remote disagreement never begin a move',async()=>{
 for(const mode of ['network','source','target']){
  const f=fixture();if(mode==='network')f.opts.readFailure=1;else f.remote.get(mode).title='他端末の題名';const raw=f.map.get(CACHE);
  await assert.rejects(f.move());assert.equal(f.transfer.getPending(),null);assert.equal(f.map.get(CACHE),raw);assert(!f.events.some(e=>e.startsWith('queue:')));
 }
});
test('target is saved and read back before source removal; multi-selection moves exactly once',async()=>{
 const f=fixture(),result=await f.move();assert.equal(result.status,'complete');assert.equal(result.count,2);
 assert.equal(body(f.remote.get('source')),'☐ 卵');assert.equal(body(f.remote.get('target')),'☐ 石けん\n☐ 牛乳\n☐ パン');
 const ack=f.events.indexOf('ack:target'),remove=f.events.indexOf('queue:source');assert(ack>=0&&ack<remove);assert(f.events.slice(ack+1,remove).includes('read'));
 assert.equal(f.transfer.getPending(),null);assert.deepEqual(f.local('note'),note);assert.deepEqual(f.local('source').future_entry,sourceEntry.future_entry);assert.deepEqual(JSON.parse(f.local('target').body).future,{keep:false});
 assert(![...f.remote.values()].some(e=>Object.hasOwn(e,'_shopping_pending')));
});
test('target POST failure preserves original source and durable journal; resume does not append twice',async()=>{
 const f=fixture();f.opts.failTarget=true;await assert.rejects(f.move());assert.equal(f.local('source').body,sourceEntry.body);assert.equal(f.remote.get('source').body,sourceEntry.body);assert.equal(f.transfer.getPending().phase,'target_pending');
 const targetAfter=f.local('target').body;assert.deepEqual([...readShoppingTransferProtectedIds(f.options.storage)].sort(),['source','target']);
 await rejects(f.move(),'UNFINISHED');f.opts.failTarget=false;const reloaded=createShoppingTransferRepository(f.options);await reloaded.resume();assert.equal(f.remote.get('target').body,targetAfter);assert.equal(body(f.remote.get('source')),'☐ 卵');assert.equal(reloaded.getPending(),null);
});
test('lost target confirmation keeps source; remote-after resume only confirms without reappend',async()=>{
 const f=fixture();f.opts.readHook=async()=>{if(f.events.includes('ack:target'))throw Error('lost readback');};await assert.rejects(f.move());assert.equal(f.local('source').body,sourceEntry.body);assert.equal(body(f.remote.get('target')),'☐ 石けん\n☐ 牛乳\n☐ パン');
 f.opts.readHook=null;const before=f.events.filter(e=>e==='queue:target').length;await createShoppingTransferRepository(f.options).resume();assert.equal(f.events.filter(e=>e==='queue:target').length,before);
});
test('source local quota failure leaves both copies; resume finishes the same planned bodies',async()=>{
 const f=fixture();f.opts.failCacheSource=true;await assert.rejects(f.move());assert.equal(f.local('source').body,sourceEntry.body);assert.equal(f.remote.get('source').body,sourceEntry.body);assert.equal(body(f.remote.get('target')),'☐ 石けん\n☐ 牛乳\n☐ パン');assert.equal(f.transfer.getPending().phase,'source_pending');
 f.opts.failCacheSource=false;const before=f.events.filter(e=>e==='queue:target').length;await createShoppingTransferRepository(f.options).resume();assert.equal(f.events.filter(e=>e==='queue:target').length,before);assert.equal(body(f.remote.get('source')),'☐ 卵');
});
test('source IDB or server failure resumes from the already saved source-after cache',async()=>{
 for(const mode of ['queueSourceFailure','failSource']){
  const f=fixture();f.opts[mode]=true;await assert.rejects(f.move());assert.equal(body(f.local('source')),'☐ 卵');assert.equal(f.remote.get('source').body,sourceEntry.body);assert.equal(f.transfer.getPending().phase,'source_pending');
  f.opts[mode]=false;await createShoppingTransferRepository(f.options).resume();assert.equal(body(f.remote.get('source')),'☐ 卵');assert.equal(body(f.remote.get('target')).split('牛乳').length-1,1);
 }
});
test('journal phase write failure after target ack retains source and can safely resume',async()=>{
 const f=fixture();f.opts.failConfirmedMarker=true;await assert.rejects(f.move());assert.equal(f.local('source').body,sourceEntry.body);assert.equal(f.transfer.getPending().phase,'target_pending');f.opts.failConfirmedMarker=false;await f.transfer.resume();assert.equal(body(f.remote.get('source')),'☐ 卵');assert.equal(f.events.filter(e=>e==='queue:target').length,1);
});
test('completed journal cleanup failure resumes cleanup only, including while offline',async()=>{
 const f=fixture();f.opts.failClear=true;const result=await f.move();assert.equal(result.status,'cleanup_pending');assert.equal(f.transfer.getPending().phase,'complete');const events=[...f.events];f.opts.failClear=false;f.opts.online=false;assert.equal((await createShoppingTransferRepository(f.options).resume()).status,'complete');assert.deepEqual(f.events,events);assert.equal(f.transfer.getPending(),null);
});
test('source concurrent local edit before target confirmation stops source removal',async()=>{
 const f=fixture();f.opts.readHook=async()=>{if(f.events.includes('ack:target'))f.setLocal('source',{body:document('☐ 後続編集')});};await rejects(f.move(),'CONFLICT');assert.equal(body(f.local('source')),'☐ 後続編集');assert.equal(f.remote.get('source').body,sourceEntry.body);assert(!f.events.includes('queue:source'));
});
test('newer remote target metadata is never overwritten by a pending transfer',async()=>{
 const f=fixture();f.opts.readHook=async reads=>{if(reads===2)f.remote.get('target').title='別端末の新しい題名';};await rejects(f.move(),'CONFLICT');assert.equal(f.remote.get('target').title,'別端末の新しい題名');assert(!f.events.includes('queue:source'));assert(!f.events.includes('queue:target'));
});
test('busy move, resume and leave are rejected without a second operation',async()=>{
 const f=fixture();let resolve;f.opts.pauseRead=new Promise(r=>resolve=r);const running=f.move();assert.equal(f.transfer.isBusy(),true);await rejects(f.move(),'BUSY');await rejects(f.transfer.resume(),'BUSY');assert.throws(()=>f.transfer.leaveInPlace(),error=>error.code==='BUSY');resolve();await running;
});
test('leaveInPlace clears only journal and never rolls back cache or changes queued operations',async()=>{
 const f=fixture();f.opts.failTarget=true;await assert.rejects(f.move());const raw=f.map.get(CACHE),pending=copy(f.pending),remote=copy([...f.remote]),events=[...f.events];const result=f.transfer.leaveInPlace();assert.equal(result.status,'left_in_place');assert.equal(f.transfer.getPending(),null);assert.equal(f.map.get(CACHE),raw);assert.deepEqual(f.pending,pending);assert.deepEqual([...f.remote],remote);assert.deepEqual(f.events,events);
});
test('invalid identity, ordinary memo, stale selection or empty move changes nothing',async()=>{
 for(const patch of [{sourceId:'note'},{targetId:'note'},{targetId:'source'},{expectedSourceBody:'stale'},{fromOffsets:[]},{fromOffsets:[1]}]){
  const f=fixture(),raw=f.map.get(CACHE);await assert.rejects(f.transfer.move({sourceId:'source',targetId:'target',fromOffsets:[0],expectedSourceBody:sourceEntry.body,...patch}));assert.equal(f.map.get(CACHE),raw);assert.equal(f.transfer.getPending(),null);assert(!f.events.some(e=>e.startsWith('queue:')));
 }
});
test('corrupt journal fails closed in factory methods and pure protected-id helper',async()=>{
 for(const raw of ['{','{}','null','[]','{"version":1,"phase":"unexpected"}']){
  const f=fixture();f.map.set(SHOPPING_TRANSFER_KEY,raw);const before=[...f.map];assert.throws(()=>f.transfer.getPending());assert.throws(()=>readShoppingTransferProtectedIds(f.options.storage));await assert.rejects(f.transfer.resume());await assert.rejects(f.move());assert.deepEqual([...f.map],before);assert.deepEqual(f.events,[]);
 }
});

test('source edit arriving during the final target readback is never overwritten',async()=>{
 const f=fixture();f.opts.readHook=async reads=>{if(reads===4)f.setLocal('source',{body:document('☐ 最後の取得中の編集')});};
 await rejects(f.move(),'CONFLICT');assert.equal(body(f.local('source')),'☐ 最後の取得中の編集');assert(!f.events.includes('queue:source'));assert.equal(f.remote.get('source').body,sourceEntry.body);
});
test('source enqueue failures explicitly report target already saved, not that source was untouched',async()=>{
 const f=fixture();f.opts.queueSourceFailure=true;await assert.rejects(f.move(),error=>error.code==='QUEUE_PENDING'&&error.message.includes('移動先は保存済み'));
 assert.equal(body(f.local('source')),'☐ 卵');assert.equal(body(f.remote.get('target')),'☐ 石けん\n☐ 牛乳\n☐ パン');
});
test('a different successful target body is not accepted as acknowledgment of this transfer',async()=>{
 const f=fixture();f.opts.readHook=async()=>{if(f.events.includes('ack:target'))f.remote.get('target').body=document('☐ 別の保存結果');};
 await rejects(f.move(),'CONFLICT');assert.equal(f.local('source').body,sourceEntry.body);assert(!f.events.includes('queue:source'));
});

test('hour-slot numeric zero padding is semantically equal across GAS roundtrip',async()=>{
 const f=fixture();f.setLocal('source',{hour_slot:'09'});f.setLocal('target',{hour_slot:'09'});
 assert.equal((await f.move()).status,'complete');assert.equal(body(f.remote.get('source')),'☐ 卵');
});

test('stale pre-existing target outbox is not flushed before initial remote conflict check',async()=>{
 const f=fixture();f.pending.push({type:'memo_upsert',payload:copy(targetEntry)});f.remote.get('target').body=document('☐ 他端末で増えた品目');
 await rejects(f.move(),'CONFLICT');assert.equal(body(f.remote.get('target')),'☐ 他端末で増えた品目');assert(!f.events.includes('ack:target'));assert.equal(f.local('source').body,sourceEntry.body);assert.equal(f.transfer.getPending(),null);
});
