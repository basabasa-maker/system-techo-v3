import test from 'node:test';
import assert from 'node:assert/strict';
import { createShoppingRepository } from '../js/shopping/repository.js';
const CACHE='sth_v3_memo_all', MARKERS='sth_v3_memo_recovery';
const doc=(text='☐ 牛乳',archive=[])=>' {\n "format":"system-techo-shopping", "version":1, "body":'+JSON.stringify(text)+', "archive":'+JSON.stringify(archive)+', "future":[0,false] } ';
const shop=(body=doc(),extra={})=>({id:'shopping-a',entry_type:'shopping',body,date:'2030-02-03',created_at:'2029-01-01 01:02',archived:0,future:{keep:[0,false,'保全']},...extra});
const note={id:'ordinary-note',entry_type:'note',body:' \r\n[[att:fake|架空.pdf|application/pdf]]\n[[unknown:keep]]  ',future:{nested:[0,false]},archived:1};
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function store(rows=[note,shop()]){
 const values=new Map([[CACHE,JSON.stringify(rows,null,2)],['other-key',' { "keep": 0 } ']]),writes=[];
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>{writes.push([key,String(value)]);values.set(key,String(value));},values,writes};
 return storage;
}
const all=s=>JSON.parse(s.getItem(CACHE));
const current=s=>all(s).find(entry=>entry?.id==='shopping-a');
const markers=s=>JSON.parse(s.getItem(MARKERS)||'[]');
const repository=(storage,queue=()=>Promise.resolve())=>createShoppingRepository({storage,queue});
function withoutPending(entry){const {_shopping_pending,...payload}=entry;return payload;}

test('loadAll strictly reads the shared memo cache without migrations or writes',()=>{
 const s=store([note,shop(),{id:'future',entry_type:'future_kind',opaque:[false,0]}]);const raw=s.getItem(CACHE);
 const r=repository(s);assert.deepEqual(r.loadAll(),all(s));assert.equal(s.getItem(CACHE),raw);assert.deepEqual(s.writes,[]);
 s.values.delete(CACHE);assert.deepEqual(r.loadAll(),[]);s.values.set(CACHE,'');assert.throws(()=>r.loadAll());
});

test('save synchronously caches whole active/archive body and unique local token before marker or enqueue',async()=>{
 const s=store(),pending=deferred(),calls=[];const before=structuredClone(all(s)),body=doc('☐ 卵',[{id:'done',text:'牛乳',completed_at:'2030-02-03 12:00',unknown:false}]);
 const r=repository(s,(op,delay)=>{calls.push({op,delay});assert.equal(current(s).body,body);assert.equal(typeof current(s)._shopping_pending,'string');assert.equal(markers(s)[0].id,'shopping-a');return pending.promise;});
 const saving=r.save({id:'shopping-a',entry_type:'shopping',body});
 assert.equal(current(s).body,body);assert(current(s)._shopping_pending);assert.equal(s.writes[0][0],CACHE);assert.equal(s.writes[1][0],MARKERS);
 assert.deepEqual(all(s)[0],before[0]);assert.deepEqual(current(s).future,before[1].future);assert.equal(current(s).created_at,before[1].created_at);
 assert.equal(calls.length,1);assert.equal(calls[0].delay,1);assert.equal(calls[0].op.type,'memo_upsert');assert.deepEqual(calls[0].op.payload,withoutPending(current(s)));assert(!Object.hasOwn(calls[0].op.payload,'_shopping_pending'));
 assert.deepEqual([...r.getProtectedIds()],['shopping-a']);pending.resolve('durable');assert.equal(await saving,'durable');
 assert(!Object.hasOwn(current(s),'_shopping_pending'));assert.deepEqual([...r.getProtectedIds()],[]);assert.equal(s.getItem('other-key'),' { "keep": 0 } ');
});

test('new shopping entry appends without changing any existing memo data or body bytes',async()=>{
 const s=store([note]),before=structuredClone(all(s)),r=repository(s);await r.save(shop());
 assert.deepEqual(all(s)[0],before[0]);assert.equal(all(s)[1].body,shop().body);assert.equal(all(s).length,2);
});

test('invalid identity/type/body and collisions with existing normal memos fail before mutation',async()=>{
 const invalid=[null,[],{},shop(undefined,{id:''}),shop(undefined,{id:' \n '}),shop(undefined,{id:'a\nb'}),shop(undefined,{id:5}),shop(undefined,{entry_type:'note'}),shop(undefined,{body:null}),shop(undefined,{body:{}}),shop(undefined,{id:'ordinary-note'})];
 for(const entry of invalid){const s=store(),before=[...s.values],calls=[];assert.throws(()=>repository(s,op=>calls.push(op)).save(entry));assert.deepEqual([...s.values],before);assert.equal(calls.length,0);}
});

test('cache quota failure preserves the exact original raw cache and all recovery markers',async()=>{
 const s=store(),before=[...s.values],set=s.setItem;let calls=0;s.setItem=(key,value)=>{if(key===CACHE)throw Error('cache quota');set(key,value);};
 assert.throws(()=>repository(s,()=>calls++).save(shop(doc('new'))),/cache quota/);assert.deepEqual([...s.values],before);assert.equal(calls,0);
});

test('inline cache survives recovery-marker failure and reload replay recovers the newest body',async()=>{
 const s=store(),set=s.setItem;let attempts=0;s.setItem=(key,value)=>{if(key===MARKERS)throw Error('marker quota');return set(key,value);};
 let saving;assert.doesNotThrow(()=>{saving=repository(s,()=>attempts++).save(shop(doc('new active',[{id:'archive',text:'完了',completed_at:'2030-02-03'}])));});
 await assert.rejects(saving,/marker quota/);assert.equal(attempts,0);assert(current(s)._shopping_pending);assert.equal(markers(s).length,0);
 const latest=doc('さらに新しい本文',[{id:'a',text:'保存済み品目',completed_at:'2030-02-03'}]);const entries=all(s);entries[1].body=latest;s.values.set(CACHE,JSON.stringify(entries));s.setItem=set;
 const sent=[],reloaded=repository(s,op=>{sent.push(op);return Promise.resolve();});assert.deepEqual([...reloaded.getProtectedIds()],['shopping-a']);await reloaded.replay();
 assert.equal(sent.length,1);assert.equal(sent[0].payload.body,latest);assert(!Object.hasOwn(sent[0].payload,'_shopping_pending'));assert.equal(current(s).body,latest);assert.deepEqual([...reloaded.getProtectedIds()],[]);
});

test('synchronous queue throw becomes rejected Promise and leaves both recovery routes',async()=>{
 const s=store(),r=repository(s,()=>{throw Error('closed queue');});let saving;
 assert.doesNotThrow(()=>{saving=r.save(shop(doc('must survive')));});assert(saving instanceof Promise);await assert.rejects(saving,/closed queue/);
 assert.equal(current(s).body,doc('must survive'));assert(current(s)._shopping_pending);assert.equal(markers(s)[0].id,'shopping-a');assert.deepEqual([...r.getProtectedIds()],['shopping-a']);
});

test('async IDB enqueue failure keeps the active/archive document and both markers for reload',async()=>{
 const s=store(),body=doc('☐ active',[{id:'done',text:'done',completed_at:'2030-02-03'}]);
 await assert.rejects(repository(s,()=>Promise.reject(Error('IDB failure'))).save(shop(body)),/IDB failure/);
 assert.equal(current(s).body,body);assert(current(s)._shopping_pending);assert.equal(markers(s).length,1);
 const sent=[];await repository(s,op=>{sent.push(op);}).replay();assert.equal(sent.length,1);assert.equal(sent[0].payload.body,body);assert(!Object.hasOwn(sent[0].payload,'_shopping_pending'));assert(!Object.hasOwn(current(s),'_shopping_pending'));assert.equal(markers(s).length,0);
});

test('older save completion cannot clear a newer inline token or newer marker from another instance',async()=>{
 const s=store(),old=deferred(),latest=deferred(),first=repository(s,()=>old.promise),second=repository(s,()=>latest.promise);
 const a=first.save(shop(doc('old'))),token=current(s)._shopping_pending;
 const b=second.save(shop(doc('new'))),nextToken=current(s)._shopping_pending;assert.notEqual(nextToken,token);
 old.resolve();await a;assert.equal(current(s)._shopping_pending,nextToken);assert.equal(current(s).body,doc('new'));assert.deepEqual([...first.getProtectedIds()],['shopping-a']);assert.equal(markers(s).length,1);
 latest.resolve();await b;assert(!Object.hasOwn(current(s),'_shopping_pending'));assert.deepEqual([...first.getProtectedIds()],[]);
});

test('failed inline cleanup retains protection after successful durable enqueue',async()=>{
 const s=store(),waiting=deferred(),set=s.setItem,r=repository(s,()=>waiting.promise);const saving=r.save(shop(doc('durable body')));
 s.setItem=(key,value)=>{if(key===CACHE)throw Error('cleanup quota');return set(key,value);};waiting.resolve();await saving;
 assert(current(s)._shopping_pending);assert.equal(markers(s).length,0);assert.deepEqual([...r.getProtectedIds()],['shopping-a']);
 s.setItem=set;await repository(s).replay();assert(!Object.hasOwn(current(s),'_shopping_pending'));
});

test('replay sends pending shopping before shared ordinary memo markers and unions protected IDs',async()=>{
 const s=store([note,shop(doc('latest'),{_shopping_pending:'inline-a'})]);s.values.set(MARKERS,JSON.stringify([{id:'ordinary-note',type:'memo_upsert',token:'normal'},{id:'deleted-note',type:'memo_delete',token:'delete'}]));
 const sent=[],r=repository(s,op=>{sent.push(op);});assert.deepEqual([...r.getProtectedIds()].sort(),['deleted-note','ordinary-note','shopping-a']);await r.replay();
 assert.deepEqual(sent.map(op=>[op.type,op.payload.id]),[['memo_upsert','shopping-a'],['memo_upsert','ordinary-note'],['memo_delete','deleted-note']]);
 assert.equal(sent[1].payload.body,note.body);assert.deepEqual(sent[1].payload.future,note.future);assert(!sent.some(op=>Object.hasOwn(op.payload,'_shopping_pending')));assert.deepEqual([...r.getProtectedIds()],[]);assert.deepEqual(all(s)[0],note);
});

test('old replay completion and obsolete snapshot do not erase a new edit',async()=>{
 const s=store([note,shop(doc('replay-old'),{_shopping_pending:'old-inline'})]),waiting=deferred(),newer=deferred(),sent=[];
 const reloaded=repository(s,op=>{sent.push(op);return waiting.promise;}),editing=repository(s,()=>newer.promise);
 const replaying=reloaded.replay();const saving=editing.save(shop(doc('new edit'))),latestToken=current(s)._shopping_pending;
 waiting.resolve();
 // shared replay may retry the newer marker too; keep that newer queue pending
 // so the assertion does not depend on an obsolete completion clearing it.
 await Promise.resolve();assert.equal(current(s)._shopping_pending,latestToken);assert.equal(current(s).body,doc('new edit'));
 newer.resolve();await saving;await replaying;assert.equal(current(s).body,doc('new edit'));
});

test('corrupt/nonarray cache fails closed for load/save/replay/protection without any write or queue',async()=>{
 for(const raw of ['{','null','{}','false','0','""','']){
  const s=store();s.values.set(CACHE,raw);s.values.set(MARKERS,JSON.stringify([{id:'ordinary-note',type:'memo_upsert',token:'keep'}]));const before=[...s.values];let calls=0;const r=repository(s,()=>calls++);
  assert.throws(()=>r.loadAll());assert.throws(()=>r.save(shop()));await assert.rejects(r.replay());assert.throws(()=>r.getProtectedIds());assert.deepEqual([...s.values],before);assert.equal(calls,0);
 }
});

test('corrupt shared recovery markers never erase inline protection or change ordinary cache data',async()=>{
 const s=store([note,shop(doc('protected'),{_shopping_pending:'inline'})]);s.values.set(MARKERS,'{');const before=[...s.values];let calls=0;const r=repository(s,()=>calls++);
 assert.throws(()=>r.getProtectedIds());await assert.rejects(r.replay());assert.deepEqual([...s.values],before);assert.equal(calls,0);
});

test('saveMany commits all reordered metadata in one cache write before enqueue',async()=>{
 const a=shop(),b=shop(doc('☐ 卵'),{id:'shopping-b'}),s=store([note,a,b]),waiting=deferred();let calls=0;
 const r=repository(s,()=>{calls++;assert.equal(all(s)[1].sort_order,20);assert.equal(all(s)[2].sort_order,10);return waiting.promise;});
 const result=r.saveMany([{...a,sort_order:20},{...b,sort_order:10}]);
 assert.equal(s.writes.filter(([key])=>key===CACHE).length,1);assert.equal(calls,2);assert.deepEqual(all(s)[0],note);assert.equal(all(s)[1].body,a.body);assert.equal(all(s)[2].body,b.body);
 waiting.resolve();await result;assert.deepEqual([...r.getProtectedIds()],[]);
});
test('saveMany quota failure leaves the entire previous list order and bodies unchanged',()=>{
 const s=store([note,shop(),shop(doc('☐ 卵'),{id:'shopping-b'})]),before=s.getItem(CACHE);let calls=0;const set=s.setItem;
 s.setItem=(key,value)=>{if(key===CACHE)throw Error('cache quota');set(key,value);};
 assert.throws(()=>repository(s,()=>calls++).saveMany([{...shop(),sort_order:20},{...shop(doc('☐ 卵'),{id:'shopping-b'}),sort_order:10}]),/cache quota/);
 assert.equal(s.getItem(CACHE),before);assert.equal(calls,0);
});
