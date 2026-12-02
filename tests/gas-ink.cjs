'use strict';
// Public handlers, synthetic Sheets only; no Google or personal records.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function fixture() {
  const sheets = new Map([['memo', [['id','body'],['old-note','Existing\r\n [[att:keep]]']]], ['習慣', [['date','steps'],['2030-01-02',1234]]]]);
  const original = structuredClone([...sheets]);
  let failData = false, failMetadata = false;
  const maxRows=new Map();
  const sheet = name => ({
    getName:()=>name,getMaxRows:()=>maxRows.get(name)||1,insertRowsAfter(after,count){assert.equal(after,this.getMaxRows());maxRows.set(name,after+count);},getLastRow:()=>sheets.get(name).length,
    getLastColumn:()=>Math.max(0,...sheets.get(name).map(row=>row.length)),
    getRange(row,col,height=1,width=1){return {
      getValues:()=>Array.from({length:height},(_,r)=>Array.from({length:width},(_,c)=>sheets.get(name)[row-1+r]?.[col-1+c]??'')),
      setValues(values){
        if(row+height-1>(maxRows.get(name)||1))throw Error('synthetic row capacity exceeded');
        if ((name==='手書き帳データ'&&failData)||(name==='手書き帳'&&row>1&&failMetadata)) throw Error('synthetic write failure');
        for(let r=0;r<height;r++){const target=sheets.get(name)[row-1+r] ||= [];for(let c=0;c<width;c++)target[col-1+c]=values[r][c];}
        return this;
      },setNumberFormat(){return this;}
    };},appendRow(values){sheets.get(name).push([...values]);}
  });
  const ss={getSheetByName:name=>sheets.has(name)?sheet(name):null,insertSheet(name){sheets.set(name,[]);return sheet(name);}};
  const context={console,SpreadsheetApp:{openById:()=>ss},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},Utilities:{formatDate:()=> '2030-01-02 12:00',getUuid:()=> 'unused'},ContentService:{MimeType:{JSON:'json'},createTextOutput(text){return {text,setMimeType(){return this;}};}}};
  vm.createContext(context);vm.runInContext(fs.readFileSync('gas/Code.gs','utf8'),context);
  if(fs.existsSync('gas/Ink.gs'))vm.runInContext(fs.readFileSync('gas/Ink.gs','utf8'),context);
  const post=(document,base_revision='')=>JSON.parse(context.doPost({postData:{contents:JSON.stringify({type:'ink_upsert',document,base_revision})}}).text);
  const get=(type,id)=>JSON.parse(context.doGet({parameter:{type,id}}).text);
  return {sheets,original,post,get,failData:()=>{failData=true;},failMetadata:()=>{failMetadata=true;},resume:()=>{failData=false;failMetadata=false;}};
}
const drawing = {version:1,width:768,height:1152,ruled:false,strokes:[{id:'stroke',color:'#123456',width:3,points:[{x:5,y:10},{x:15,y:22}]}]};
const doc = (overrides={})=>({id:'synthetic-ink',kind:'sketch',title:'架空の自由帳',pinned:false,archived:false,deleted:false,created_at:'2030-01-02T00:00:00.000Z',updated_at:'2030-01-02T01:00:00.000Z',revision:'rev-a',content:{version:1,drawing,text:'',inputMode:'ink',future:{keep:[0,false]}},...overrides});
const ok=r=>{assert.equal(r.ok,true,r.error);return r.data;};

test('new ink snapshot round trips independently without touching any existing sheet',()=>{
 const f=fixture(),snapshot=doc();assert.deepEqual(ok(f.post(snapshot)).document,snapshot);
 assert.deepEqual(ok(f.get('ink_document',snapshot.id)).document,snapshot);
 const list=ok(f.get('ink_documents')).documents;assert.equal(list.length,1);assert(!Object.hasOwn(list[0],'content'));assert.equal(list[0].revision,'rev-a');
 for(const [name,rows] of f.original)assert.deepEqual(f.sheets.get(name),rows);
});
test('large vector/text body is chunked losslessly below Sheets cell limit and tombstones retain contents',()=>{
 const f=fixture(),snapshot=doc({content:{...doc().content,text:'架空の文章\r\n'.repeat(15000)}});ok(f.post(snapshot));
 assert.deepEqual(ok(f.get('ink_document',snapshot.id)).document,snapshot);
 const chunks=f.sheets.get('手書き帳データ').slice(1);assert(chunks.length>1);assert(chunks.every(row=>row.every(value=>String(value).length<=40000)));
 const next=doc({...snapshot,revision:'rev-b',pinned:true,archived:true,deleted:true});ok(f.post(next,'rev-a'));
 assert.deepEqual(ok(f.get('ink_document',snapshot.id)).document,next);assert.equal(ok(f.get('ink_documents')).documents[0].deleted,true);
 assert(f.sheets.get('手書き帳データ').some(row=>row.includes('rev-a')),'previous immutable revision remains available');
});
test('stale writer and unread existing id cannot overwrite the current revision',()=>{
 const f=fixture(),a=doc();ok(f.post(a));const before=structuredClone([...f.sheets]);
 for(const base of ['', 'older']){const result=f.post(doc({revision:'rev-b',title:'must not win'}),base);assert.equal(result.ok,false);assert.match(result.error,/INK_CONFLICT/);assert.deepEqual([...f.sheets],before);}
 assert.deepEqual(ok(f.post(a,'')).document,a,'retry after lost response is idempotent');
});
test('failed chunk or metadata writes retain previous visible document; retry is recoverable',()=>{
 for(const stage of ['failData','failMetadata']){
  const f=fixture();ok(f.post(doc()));f[stage]();const next=doc({revision:'rev-b',title:'new',content:{...doc().content,text:'new body'}});
  assert.equal(f.post(next,'rev-a').ok,false);assert.deepEqual(ok(f.get('ink_document',next.id)).document,doc());
  f.resume();assert.deepEqual(ok(f.post(next,'rev-a')).document,next);assert.deepEqual(ok(f.get('ink_document',next.id)).document,next);
 }
});
test('incomplete/corrupt chunk set fails closed instead of returning a blank document',()=>{
 const f=fixture();ok(f.post(doc()));const rows=f.sheets.get('手書き帳データ');rows.pop();
 const result=f.get('ink_document','synthetic-ink');assert.equal(result.ok,false);assert.match(result.error,/INCOMPLETE|CORRUPT/);
});
test('invalid document, kind mutation, revision reuse and payload limits never truncate or replace originals',()=>{
 const f=fixture();ok(f.post(doc()));const before=structuredClone([...f.sheets]);
 for(const snapshot of [doc({kind:'memo',revision:'rev-b'}),doc({content:null,revision:'rev-b'}),doc({id:'bad\nid',revision:'rev-b'}),doc({pinned:'false',revision:'rev-b'}),doc({title:'changed same revision'})]){
  const result=f.post(snapshot,'rev-a');assert.equal(result.ok,false);assert.deepEqual([...f.sheets],before);
 }
});

test('user titles and chunk contents cannot be interpreted as spreadsheet formulas',()=>{
 const f=fixture(),snapshot=doc({title:'=IMPORTDATA("https://example.invalid")',content:{version:1,text:'='.repeat(90000)}});ok(f.post(snapshot));
 assert.equal(ok(f.get('ink_documents')).documents[0].title,snapshot.title);assert.deepEqual(ok(f.get('ink_document',snapshot.id)).document,snapshot);
 for(const name of ['手書き帳','手書き帳データ'])for(const row of f.sheets.get(name))for(const cell of row)assert(!String(cell).startsWith('='));
});
test('cloud-size rejection keeps all old revisions unchanged without truncation',()=>{
 const f=fixture();ok(f.post(doc()));const before=structuredClone([...f.sheets]);const result=f.post(doc({revision:'rev-large',content:{version:1,text:'x'.repeat(8000001)}}),'rev-a');assert.equal(result.ok,false);assert.match(result.error,/INK_TOO_LARGE/);assert.deepEqual([...f.sheets],before);
});
