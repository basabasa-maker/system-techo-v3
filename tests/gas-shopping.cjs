'use strict';
// Public GAS handlers with in-memory Sheets only. No Google, Drive or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.resolve(__dirname, '../gas/Code.gs'), 'utf8');
const HEADERS = ['id','entry_type','date','hour_slot','title','body','tags','created_at','updated_at','deleted','claude_taken','pinned','sort_order','archived'];
const DAY = '2030-02-03', NOW = '2030-02-04 12:34';
const opaque = ' \r\n[[att:fake-id|架空資料.pdf|application/pdf]]\r\n[[unknown:preserve]]\n{ "future": [0, false] }  ';
const shoppingBody = ' {\n "schema": "synthetic-shopping", "active": {"body":"牛乳\\n卵"},\n "archive": [{"id":"fake-item","body":"紙","done":true}], "future":[0,false]\n} ';
function fixture() {
  const writes = [], sheetTouches = [], formatCalls = [];
  let failNextWrite = false, serial = 0;
  const make = (id,type,extra={}) => HEADERS.map(key => ({id,entry_type:type,date:DAY,hour_slot:'9',title:'架空 '+id,body:opaque,tags:'fake',created_at:'2029-01-01 01:02',updated_at:'2030-02-03 11:00',deleted:'0',claude_taken:0,pinned:'0',sort_order:'0',archived:'0',...extra})[key]);
  const rows = [HEADERS.concat('future_column'),
    make('note','note',{claude_taken:'2029-02-01 03:04',pinned:'1',sort_order:'7'}).concat('note-extra'),
    make('read','read_later',{body:' https://example.invalid/\r\nunknown reading body ',archived:'1'}).concat('read-extra'),
    make('journal','journal',{hour_slot:'5',body:'日記だけ\r\n終端  '}).concat('journal-extra'),
    make('archived','note',{archived:'1',body:'不明形式の旧body { "keep": false }'}).concat('archive-extra'),
    make('deleted','note',{deleted:'1'}).concat('deleted-extra'),
    make('unknown','future_type',{body:'UNKNOWN TYPE BODY'}).concat('unknown-extra')];
  class Range {
    constructor(row,col,height=1,width=1){Object.assign(this,{row,col,height,width});}
    getValues(){return Array.from({length:this.height},(_,r)=>Array.from({length:this.width},(_,c)=>rows[this.row-1+r]?.[this.col-1+c]??''));}
    setValues(values){
      writes.push({row:this.row,col:this.col,height:this.height,width:this.width,values:structuredClone(values)});
      if(failNextWrite){failNextWrite=false;throw Error('synthetic single-row write failure');}
      for(let r=0;r<this.height;r++){const target=rows[this.row-1+r]||=[];for(let c=0;c<this.width;c++)target[this.col-1+c]=values[r][c];}
      return this;
    }
    setNumberFormat(value){formatCalls.push(value);return this;}
  }
  const sheet={getRange(...args){return new Range(...args);},getMaxRows(){return 100;},getLastRow(){return rows.length;},getLastColumn(){return Math.max(...rows.map(row=>row.length));},appendRow(row){writes.push({append:true,values:structuredClone(row)});if(failNextWrite){failNextWrite=false;throw Error('synthetic single-row write failure');}rows.push([...row]);}};
  const ss={getSheetByName(name){sheetTouches.push(name);assert.equal(name,'memo','new feature must use only existing memo sheet');return sheet;},insertSheet(){throw Error('no new sheets');}};
  const context={console,SpreadsheetApp:{openById(){return ss;}},Utilities:{formatDate(){return NOW;},getUuid(){return 'synthetic-id-'+(++serial);}},ContentService:{MimeType:{JSON:'json'},createTextOutput(text){return {text,setMimeType(){return this;}};}},UrlFetchApp:{fetch(){throw Error('no network');}},DriveApp:{getFolderById(){throw Error('no Drive');}}};
  vm.createContext(context);vm.runInContext(source,context);
  const post=(type,body={})=>JSON.parse(context.doPost({postData:{contents:JSON.stringify({type,...body})}}).text);
  const get=(type,params={})=>JSON.parse(context.doGet({parameter:{type,...params}}).text);
  const row=id=>rows.find((row,index)=>index>0&&row[0]===id);
  const seedShopping=(extra={})=>{rows.push(make('shopping','shopping',{body:shoppingBody,archived:'1',...extra}).concat('shopping-extra'));};
  return {post,get,rows,writes,row,seedShopping,sheetTouches,formatCalls,failWrite(){failNextWrite=true;}};
}
function ok(response){assert.equal(response.ok,true,response.error);return response.data;}
function bad(response){assert.equal(response.ok,false);assert.equal(typeof response.error,'string');}

test('shopping body round-trips byte-for-byte through memo_upsert and memo_all in one existing row',()=>{
  const f=fixture(),before=structuredClone(f.rows);
  const saved=ok(f.post('memo_upsert',{entry:{id:'shopping-new',entry_type:'shopping',date:DAY,title:'買い物',body:shoppingBody,archived:0,pinned:1,sort_order:0}}));
  assert.equal(saved.body,shoppingBody);assert.equal(saved.entry_type,'shopping');assert.equal(saved.archived,0);assert.equal(saved.pinned,1);assert.equal(saved.sort_order,0);
  assert.deepEqual(f.rows.slice(0,before.length),before,'all existing rows/header/extra columns must remain byte-identical');
  assert.equal(f.writes.length,1);assert.equal(f.writes[0].append,true);assert.equal(f.writes[0].values.length,HEADERS.length);
  const pulled=ok(f.get('memo_all')).entries.find(row=>row.id==='shopping-new');assert.deepEqual(pulled,saved);
  assert(f.sheetTouches.every(name=>name==='memo'));
});

test('shopping update atomically replaces its whole opaque body while retaining metadata and other rows',()=>{
  const f=fixture();f.seedShopping({claude_taken:'2029-02-01 02:03',pinned:'1',sort_order:'23'});const before=structuredClone(f.rows);
  const next=' { "schema":"synthetic-shopping", "active":{"body":"新しい本文"}, "archive":[{"id":"moved","body":"牛乳\\r\\n"}], "unknown":false } ';
  const saved=ok(f.post('memo_upsert',{entry:{id:'shopping',entry_type:'shopping',body:next}}));
  assert.equal(saved.body,next);assert.equal(saved.created_at,'2029-01-01 01:02');assert.equal(saved.claude_taken,'2029-02-01 02:03');assert.equal(saved.archived,1);assert.equal(saved.pinned,1);assert.equal(saved.sort_order,23);
  assert.deepEqual(f.rows.slice(0,-1),before.slice(0,-1));assert.equal(f.row('shopping')[HEADERS.length],'shopping-extra');
  assert.equal(f.writes.length,1);assert.equal(f.writes[0].height,1);assert.equal(f.writes[0].width,HEADERS.length);
  assert.equal(ok(f.get('memo_all')).entries.find(row=>row.id==='shopping').body,next);
});

test('failed single-row body/archive write leaves the previous shopping document intact',()=>{
  const f=fixture();f.seedShopping();const before=structuredClone(f.rows);f.failWrite();
  const result=f.post('memo_upsert',{entry:{id:'shopping',entry_type:'shopping',body:'{"active":{},"archive":["new"]}'}});
  bad(result);assert.match(result.error,/single-row write failure/);assert.deepEqual(f.rows,before);assert.equal(f.writes.length,1);
});

test('memo_all includes live/archived shopping with existing since and deleted semantics',()=>{
  const f=fixture();f.seedShopping();
  const result=ok(f.get('memo_all',{since:DAY}));assert(result.entries.some(row=>row.id==='shopping'&&row.archived===1));
  assert(!result.entries.some(row=>row.id==='deleted'||row.id==='unknown'));
  assert(!ok(f.get('memo_all',{since:'2030-02-04'})).entries.some(row=>row.id==='shopping'));
  assert.equal(ok(f.get('memo_all',{limit:'1'})).entries.length,1);
});

test('journal, memo_notes and memo_day never expose shopping JSON in legacy views',()=>{
  const f=fixture();f.seedShopping();const before=structuredClone(f.rows);
  assert.deepEqual(ok(f.get('memo_journal',{date:DAY})).entries.map(row=>row.id),['journal']);
  const notes=ok(f.get('memo_notes'));assert.equal(notes.total,3);assert(notes.entries.every(row=>['note','read_later'].includes(row.entry_type)));
  const day=ok(f.get('memo_day',{date:DAY})).entries;assert.equal(day.length,4);assert(!day.some(row=>row.entry_type==='shopping'));
  assert.deepEqual(f.rows,before);assert.equal(f.writes.length,0);
});

test('date-bulk inbox preserves shopping body/archive/flags and still marks the original memo types',()=>{
  const f=fixture();f.seedShopping();const shoppingBefore=structuredClone(f.row('shopping'));
  const inbox=ok(f.post('memo_inbox_write',{date:DAY}));assert.equal(inbox.ok,true);assert.equal(inbox.taken,4);assert.equal(inbox.drive_written,0);
  assert.deepEqual(f.row('shopping'),shoppingBefore);assert.equal(f.row('unknown')[10],0);assert.equal(f.row('deleted')[10],0);
  assert(f.writes.every(write=>write.row!==f.rows.indexOf(f.row('shopping'))+1));
});

test('explicit shopping id retains inbox and delete contracts without date-bulk inclusion',()=>{
  const f=fixture();f.seedShopping();const before=structuredClone(f.row('shopping'));
  const inbox=ok(f.post('memo_inbox_write',{entry_id:'shopping',date:'1999-01-01'}));assert.equal(inbox.taken,1);assert.equal(f.row('shopping')[10],NOW);assert.equal(f.row('shopping')[5],before[5]);assert.equal(f.row('shopping')[13],before[13]);
  assert.deepEqual(ok(f.post('memo_delete',{id:'shopping'})),{id:'shopping',deleted:true});assert.equal(f.row('shopping')[5],before[5]);assert.equal(f.row('shopping')[13],before[13]);
  assert(!ok(f.get('memo_all')).entries.some(row=>row.id==='shopping'));
  assert.equal(ok(f.post('memo_delete',{id:'nonexistent'})).not_found,true);
});

test('legacy note/read_later/journal partial updates keep opaque bodies, attachments, archives and chronology',()=>{
  const f=fixture();
  for(const id of ['note','read','journal','archived']){
    const before=structuredClone(f.row(id));const result=ok(f.post('memo_upsert',{entry:{id,entry_type:before[1],title:'更新した題名'}}));
    assert.equal(result.body,before[5]);assert.equal(result.created_at,before[7]);assert.equal(result.updated_at,NOW);assert.equal(result.claude_taken,before[10]);
    assert.equal(result.archived,before[13]==='1'?1:0);assert.equal(result.pinned,before[11]==='1'?1:0);assert.equal(result.sort_order,Number(before[12]));
    assert.equal(f.row(id)[HEADERS.length],before[HEADERS.length]);
  }
  assert.equal(f.row('note')[5],opaque);assert.deepEqual(f.rows[0],HEADERS.concat('future_column'));
  const before=structuredClone(f.rows);bad(f.post('memo_upsert',{entry:{id:'bad',entry_type:'unsupported',body:'opaque'}}));assert.deepEqual(f.rows,before);
});
