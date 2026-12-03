import test from 'node:test';
import assert from 'node:assert/strict';
import {pullCalendarWeek,hasPendingWrites} from '../js/gas-client.js';
const snapshot={week_start:'2026-11-29',events:[{id:'synthetic-only',all_day:false,start:'2026-12-01 09:00',end:'2026-12-01 10:00',summary:'架空予定'}],calendar_status:[{calendar_id:'synthetic-calendar',label:'架空',ok:true}]};

test('weekly client performs one read-only request and retains the whole completion envelope',async()=>{
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url:new URL(url),options});assert.equal(hasPendingWrites(),false);return{ok:true,text:async()=>JSON.stringify({ok:true,data:snapshot})};};
 try{assert.deepEqual(await pullCalendarWeek('2026-12-03'),snapshot);assert.equal(calls.length,1);assert.equal(calls[0].url.searchParams.get('type'),'calendar_week');assert.equal(calls[0].url.searchParams.get('date'),'2026-12-03');assert.equal(calls[0].options.method,'GET');assert.equal(hasPendingWrites(),false);}finally{globalThis.fetch=original;}
});
test('weekly client rejects server errors instead of reporting an empty week',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>({ok:true,text:async()=>JSON.stringify({ok:false,error:'synthetic calendar failure'})});
 try{await assert.rejects(pullCalendarWeek('2026-12-03'),/synthetic calendar failure/);assert.equal(hasPendingWrites(),false);}finally{globalThis.fetch=original;}
});
test('weekly client rejects incomplete response envelopes rather than destroying cached events',async()=>{
 const original=globalThis.fetch;
 try{for(const data of[null,{}, {week_start:'2026-11-29',events:[]},{week_start:'2026-11-29',events:{},calendar_status:[]},{week_start:29,events:[],calendar_status:[]}]){globalThis.fetch=async()=>({ok:true,text:async()=>JSON.stringify({ok:true,data})});await assert.rejects(pullCalendarWeek('2026-12-03'),/応答を確認/);}}finally{globalThis.fetch=original;}
});
test('weekly read transport failures leave the write tracker idle',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error('synthetic offline');};
 try{await assert.rejects(pullCalendarWeek('2026-12-03'),/synthetic offline/);assert.equal(hasPendingWrites(),false);}finally{globalThis.fetch=original;}
});
