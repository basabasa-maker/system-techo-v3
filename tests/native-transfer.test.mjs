import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeClone,decodeClone} from '../js/native-transfer/codec.js';
import {exportTransfer,inspectTransfer,importTransfer,sha256Text} from '../js/native-transfer/index.js';
const origin='https://planner.example';
const source=()=>({localStorage:[['sth_v3_cache_schema','4'],['sth_v3_future',' {"zero":0,"flag":false} '],['sth_v3_memo_all','[{"body":"原文\\r\\n残す"}]']],databases:[{name:'sth_v3',version:1,stores:[{name:'outbox',keyPath:'id',autoIncrement:true,indexes:[],rows:[{key:77,value:{id:77,op:{type:'future_operation',payload:{unknown:false,zero:0}},enqueued_at:1}}]}]}],attachments:[{url:origin+'/_att/photo',requestHeaders:[],status:200,statusText:'OK',headers:[['content-type','image/png']],body:new Uint8Array([0,1,127,255]).buffer}]});
function adapter(initial=source()){
 let state=initial,marker=false,reads=0,writes=0;return {origin,get state(){return state;},get writes(){return writes;},get reads(){return reads;},snapshot:async()=>{reads++;return structuredClone(state);},isEmpty:async()=>!marker&&!state.localStorage.length&&!state.databases.length&&!state.attachments.length,writeSnapshot:async s=>{writes++;marker=true;state=structuredClone(s);},markVerified:async()=>{marker=true;},withExportLock:async run=>run(),withImportLock:async run=>run()};
}
const empty=()=>adapter({localStorage:[],databases:[],attachments:[]});
async function file(snapshot=source()){return exportTransfer({adapter:adapter(snapshot),quiesce:async()=>()=>{}});}

test('codec preserves unknown fields, cyclic values, binary views, dates, map/set and sparse arrays',async()=>{
 const b=new ArrayBuffer(8),u=new Uint16Array(b,2,2);u[0]=513;
 const a=new Array(3);a[1]=undefined;a.extra=false;
 const original={zero:0,neg:-0,nan:NaN,inf:Infinity,large:2n,b,u,d:new DataView(b,1,4),a,date:new Date('2026-12-13T00:00:00Z'),badDate:new Date(NaN),blob:new Blob([new Uint8Array([0,255])],{type:'image/png'}),regex:/abc/giu,map:new Map(),set:new Set()};
 original.self=original;original.map.set(original,original.blob);original.set.add(original);Object.defineProperty(original,'__proto__',{value:{kept:true},enumerable:true});
 const copied=decodeClone(await encodeClone(original));assert.equal(copied.self,copied);assert.equal(copied.u.buffer,copied.b);assert.equal(copied.d.buffer,copied.b);assert.equal(copied.u[0],513);assert.equal(copied.map.get(copied),copied.blob);assert(copied.set.has(copied));assert.equal(Object.is(copied.neg,-0),true);assert(Number.isNaN(copied.nan));assert.equal(copied.inf,Infinity);assert.equal(copied.large,2n);assert.equal(0 in copied.a,false);assert.equal(1 in copied.a,true);assert.equal(copied.a.extra,false);assert.deepEqual(new Uint8Array(await copied.blob.arrayBuffer()),new Uint8Array([0,255]));assert.equal(copied.__proto__.kept,true);assert.equal({}.kept,undefined);
 assert.deepEqual(await encodeClone(copied),await encodeClone(original),'encoding is deterministic for readback verification');
});

test('unsupported types and malformed graph fail instead of trimming data',async()=>{
 await assert.rejects(encodeClone({function(){}}),/転送できない/);
 assert.throws(()=>decodeClone({nodes:[],root:['ref',5]}),/不正/);
 assert.throws(()=>decodeClone({nodes:[['ArrayBuffer','not base64']],root:['ref',0]}),/バイナリ/);
});

test('export is read-only, retains unknown queued writes and releases its source pause',async()=>{
 const a=adapter(),before=structuredClone(a.state);let released=0;
 const text=await exportTransfer({adapter:a,quiesce:async()=>()=>{released++;}});const info=await inspectTransfer(text);
 assert.equal(info.counts.queuedWrites,1);assert.equal(info.counts.attachments,1);assert.equal(info.counts.attachmentBytes,4);assert.equal(released,1);assert.deepEqual(a.state,before);assert.equal(a.writes,0);assert.equal(a.reads,2);assert.equal(info.rawFileSha256,await sha256Text(text));assert.notEqual(info.rawFileSha256,info.sha256);
});

test('source changes during snapshot reject the export without modifying the source',async()=>{
 const a=adapter();const read=a.snapshot;let n=0,released=0;a.snapshot=async()=>{const s=await read();if(++n===2)s.localStorage[1][1]='changed';return s;};
 await assert.rejects(exportTransfer({adapter:a,quiesce:async()=>()=>released++}),/変更され/);assert.equal(released,1);assert.equal(a.writes,0);
 await assert.rejects(exportTransfer({adapter:a}),/保存を確認/);
});

test('import into an empty quarantine returns only a verified receipt and preserves every field',async()=>{
 const text=await file(),target=empty(),receipt=await importTransfer(text,{adapter:target});
 assert.equal(receipt.format,'system-techo-native-import-receipt');assert.equal(receipt.verified,true);assert.equal(receipt.counts.queuedWrites,1);assert.deepEqual(target.state,source());assert.equal(receipt.rawFileSha256,await sha256Text(text));
 const before=structuredClone(target.state);await assert.rejects(importTransfer(text,{adapter:target}),/既存データ/);assert.deepEqual(target.state,before);assert.equal(target.writes,1);
});

test('existing target, corruption, wrong origin and unsafe scope are rejected before writes',async()=>{
 const text=await file(),populated=adapter(),before=structuredClone(populated.state);await assert.rejects(importTransfer(text,{adapter:populated}),/既存データ/);assert.deepEqual(populated.state,before);assert.equal(populated.writes,0);
 const target=empty(),e=JSON.parse(text);e.payload.nodes[0][0]='Set';await assert.rejects(importTransfer(JSON.stringify(e),{adapter:target}),/破損/);assert.equal(target.writes,0);
 const wrong=empty();wrong.origin='https://other.example';await assert.rejects(importTransfer(text,{adapter:wrong}),/場所が違/);assert.equal(wrong.writes,0);
 const invalid=source();invalid.attachments[0].url=origin+'/js/app.js';await assert.rejects(file(invalid),/添付/);
 const malicious=source();malicious.localStorage[1][0]='other-app-secret';await assert.rejects(file(malicious),/保存形式/);
});

test('failed write and failed readback never return an activation receipt',async()=>{
 const text=await file(),failing=empty();let verified=false;failing.writeSnapshot=async()=>{throw Error('synthetic transaction abort');};failing.markVerified=async()=>{verified=true;};await assert.rejects(importTransfer(text,{adapter:failing}),/transaction abort/);assert.equal(verified,false);
 const corrupt=empty(),write=corrupt.writeSnapshot;corrupt.writeSnapshot=async s=>{await write(s);corrupt.state.localStorage[1][1]='wrong';};corrupt.markVerified=async()=>{verified=true;};await assert.rejects(importTransfer(text,{adapter:corrupt}),/保存確認/);assert.equal(verified,false);
});

test('the raw file digest covers original UTF8 whitespace as well as payload',async()=>{
 const text=await file(),a=await inspectTransfer(text),b=await inspectTransfer(text+'\n');assert.equal(a.sha256,b.sha256);assert.notEqual(a.rawFileSha256,b.rawFileSha256);
});

 test('cache schema mismatch fails before import can trigger destructive legacy boot normalization',async()=>{
  const old=source();old.localStorage[0][1]='5';await assert.rejects(file(old),/保存形式/);
  const missing=source();missing.localStorage.shift();await assert.rejects(file(missing),/保存形式/);
 });
