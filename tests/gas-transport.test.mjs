// Characterization through the public GAS API. Synthetic fetch only; no HTTP.
import test, {afterEach} from 'node:test';
import assert from 'node:assert/strict';
import * as gas from '../js/gas-client.js';
import {GAS_URL} from '../js/config.js';
import {SOURCE_HOLD_KEY} from '../js/native-source-hold.js';

const originals = Object.fromEntries(['fetch','localStorage','AbortController','setTimeout','clearTimeout'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
afterEach(()=>{for(const [key,descriptor]of Object.entries(originals)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}assert.equal(gas.hasPendingWrites(),false);});
const reply=value=>({ok:true,text:async()=>JSON.stringify(value)});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const installFetch=fn=>Object.defineProperty(globalThis,'fetch',{configurable:true,writable:true,value:fn});

test('GET keeps endpoint/query, CORS/redirect options and uses fetch replaced after import',async()=>{
 const calls=[];installFetch(async(url,options)=>{calls.push({url:String(url),options});return reply({ok:true,data:{tasks:[{id:'synthetic'}]}});});
 assert.deepEqual(await gas.pullTasks('2026-12-15'),[{id:'synthetic'}]);
 const expected=new URL(GAS_URL);expected.searchParams.set('type','tasks');expected.searchParams.set('since','2026-12-15');
 assert.equal(calls[0].url,expected.href);assert.deepEqual(calls[0].options,{mode:'cors',redirect:'follow',method:'GET'});
 installFetch(async()=>reply({ok:true,data:{tasks:[{id:'replacement'}]}}));assert.deepEqual(await gas.pullTasks(''),[{id:'replacement'}]);
});

test('identical overlapping GETs remain separate and never mark writes pending',async()=>{
 const gate=deferred();let calls=0;installFetch(async()=>{calls++;await gate.promise;return reply({ok:true,data:{tasks:[]}});});
 const first=gas.pullTasks(''),second=gas.pullTasks('');assert.equal(calls,2);assert.equal(gas.hasPendingWrites(),false);gate.resolve();await Promise.all([first,second]);
});

test('POST preserves endpoint, plain-text JSON and pending write until body decode completes',async()=>{
 const body=deferred(),entered=deferred();let captured;const record={id:'synthetic',title:'原文\r\n保持',unknown:{zero:0,keep:false}};
 installFetch(async(url,options)=>{captured={url,options};return{ok:true,text(){entered.resolve();return body.promise;}};});
 const pending=gas.pushTaskUpsert(record);await entered.promise;assert.equal(gas.hasPendingWrites(),true);
 assert.equal(captured.url,GAS_URL);assert.deepEqual(captured.options,{mode:'cors',redirect:'follow',method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({type:'task_upsert',task:record})});
 body.resolve(JSON.stringify({ok:true,data:{saved:true}}));assert.deepEqual(await pending,{saved:true});assert.equal(gas.hasPendingWrites(),false);
});

test('overlapping POST count remains busy until every decode, including failed one, settles',async()=>{
 const first=deferred(),second=deferred();let count=0;installFetch(async()=>({ok:true,text:()=>++count===1?first.promise:second.promise}));
 const one=gas.pushTaskDelete('one'),two=gas.pushTaskDelete('two');await Promise.resolve();await Promise.resolve();
 assert.equal(gas.hasPendingWrites(),true);first.resolve('{"ok":true,"data":1}');assert.equal(await one,1);assert.equal(gas.hasPendingWrites(),true);
 const failed=assert.rejects(two,/body interrupted/);second.reject(new Error('body interrupted'));await failed;assert.equal(gas.hasPendingWrites(),false);
});

test('migration hold blocks POST before fetch/count, while GET remains available',async()=>{
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>key===SOURCE_HOLD_KEY?JSON.stringify({version:1,state:'exported',transferId:'synthetic',heldAt:'2026-12-15T00:00:00Z'}):null}});
 let calls=0;installFetch(async()=>{calls++;return reply({ok:true,data:{tasks:[]}});});
 await assert.rejects(gas.pushTaskDelete('retained'),error=>error.code==='NATIVE_SOURCE_HELD');assert.equal(calls,0);assert.equal(gas.hasPendingWrites(),false);
 assert.deepEqual(await gas.pullTasks(''),[]);assert.equal(calls,1);
});

test('HTTP error rejects before body decoding and clears POST busy state',async()=>{
 let decoded=false;installFetch(async()=>({ok:false,status:503,text:async()=>{decoded=true;return 'unused';}}));
 await assert.rejects(gas.pushTaskDelete('retained'),/^Error: HTTP 503$/);assert.equal(decoded,false);assert.equal(gas.hasPendingWrites(),false);
});

test('invalid JSON and transport rejection keep exact error semantics and clear busy state',async()=>{
 installFetch(async()=>({ok:true,text:async()=>'<html>access denied</html>'}));await assert.rejects(gas.pushTaskDelete('retained'),/^Error: Invalid JSON response \(GAS access denied\?\)$/);
 const originalError=new TypeError('synthetic offline');installFetch(async()=>{throw originalError;});await assert.rejects(gas.pushTaskDelete('retained'),error=>error===originalError);
});

test('valid server error remains an endpoint error, independent of transport JSON decoding',async()=>{
 installFetch(async()=>reply({ok:false,error:'synthetic server message'}));await assert.rejects(gas.pushTaskDelete('retained'),/^Error: synthetic server message$/);
 installFetch(async()=>reply({ok:false}));await assert.rejects(gas.pullTasks(''),/^Error: pullTasks failed$/);
});

test('Health keeps its exact AbortSignal, 15000ms timer and timer cleanup',async()=>{
 const BaseAbort=globalThis.AbortController;let controller;Object.defineProperty(globalThis,'AbortController',{configurable:true,writable:true,value:class extends BaseAbort{constructor(){super();controller=this;}}});
 const timers=[],cleared=[];Object.defineProperty(globalThis,'setTimeout',{configurable:true,writable:true,value:(callback,ms)=>{const timer={callback,ms};timers.push(timer);return timer;}});Object.defineProperty(globalThis,'clearTimeout',{configurable:true,writable:true,value:timer=>cleared.push(timer)});
 const response=deferred(),entered=deferred();let options;
 installFetch(async(url,opts)=>{options=opts;entered.resolve();return response.promise;});
 const pending=gas.readHealthBridge({request_id:'synthetic',date:'2026-12-15'});await entered.promise;
 assert.equal(options.signal,controller.signal);assert.equal(timers.length,1);assert.equal(timers[0].ms,15000);assert.equal(gas.hasPendingWrites(),true);
 timers[0].callback();assert.equal(options.signal.aborted,true);
 response.reject(new DOMException('synthetic abort','AbortError'));await assert.rejects(pending,error=>error.name==='AbortError');assert.deepEqual(cleared,timers);assert.equal(gas.hasPendingWrites(),false);
});
