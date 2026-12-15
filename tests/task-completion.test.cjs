const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const original={id:'synthetic-task',title:'架空の確認用',status:'todo',memo:'本文\r\n保持',unknown:{keep:false},updated_at:'2026-12-14 09:00',deleted:0};
function fixture({confirmation=true,queueError=false}={}){
 let tasks=[structuredClone(original)],resolveConfirm;const writes=[],notices=[];
 const source=fs.readFileSync(path.join(__dirname,'../js/task.js'),'utf8').replace(/^import[\s\S]*?from\s*["'][^"']+["'];\s*$/gm,'').replace(/\bexport\s+/g,'');
 const ctx={localStorage:{getItem:()=>null},document:{querySelector:()=>null},crypto:{randomUUID:()=> 'fake'},console,setTimeout,clearTimeout,
 store:{loadTasks:()=>structuredClone(tasks),upsertLocal:value=>{tasks=tasks.map(x=>x.id===value.id?structuredClone(value):x);}},
 sync:{invalidateRecordReads:()=>{},queue:async op=>{if(queueError)throw Error('synthetic queue failure');writes.push(structuredClone(op));},pendingKeys:async()=>new Set()},
 outbox:{},gas:{},LS_KEY_TASK_SORT:'sort',nowJst:()=> '2026-12-15 10:00',todayYmd:()=> '2026-12-15',toast:m=>notices.push(m),
 getWorkspacePaneId:()=> 'left',canWorkspaceWrite:()=>true,acquireWorkspaceEdit:()=>true,releaseWorkspaceEdit:()=>{},readRecordTransferProtectedKeys:()=>new Set(),
 confirm:()=>{throw Error('WK native confirm must not be used');},confirmAction:()=>new Promise(resolve=>{resolveConfirm=resolve;if(confirmation!==null)resolve(confirmation);})};
 vm.createContext(ctx);vm.runInContext(source+'\nthis.api={toggleDone,bindTaskSwipe,isSwipedOrSwiping};',ctx);
 return {ctx,writes,notices,run:()=>ctx.api.toggleDone(original.id),resolve:value=>resolveConfirm(value),setTasks:value=>{tasks=structuredClone(value);},getTasks:()=>tasks};
}
test('completion uses app dialog, preserves all fields, queues one full snapshot',async()=>{const f=fixture();await f.run();assert.equal(f.writes.length,1);assert.equal(f.getTasks()[0].status,'done');assert.deepEqual(f.getTasks()[0].unknown,original.unknown);assert.equal(f.getTasks()[0].memo,original.memo);});
test('cancel does not alter local task or enqueue anything',async()=>{const f=fixture({confirmation:false});await f.run();assert.deepEqual(f.getTasks(),[original]);assert.equal(f.writes.length,0);});
test('dialog confirmation reads latest text rather than restoring the old captured snapshot',async()=>{const f=fixture({confirmation:null});const pending=f.run();f.setTasks([{...original,memo:'他画面の追記',unknown:{keep:'latest'}}]);f.resolve(true);await pending;assert.equal(f.getTasks()[0].memo,'他画面の追記');assert.equal(f.getTasks()[0].unknown.keep,'latest');assert.equal(f.getTasks()[0].status,'done');});
test('task removed or status changed while dialog open is not resurrected or undone',async()=>{for(const changed of [[],[{...original,status:'done'}],[{...original,deleted:1}]]){const f=fixture({confirmation:null});const pending=f.run();f.setTasks(changed);f.resolve(true);await pending;assert.deepEqual(f.getTasks(),changed);assert.equal(f.writes.length,0);}});
test('repeated activation while dialog awaits produces only one state write',async()=>{const f=fixture({confirmation:null});const first=f.run();const second=f.run();f.resolve(true);await Promise.all([first,second]);assert.equal(f.writes.length,1);});
test('queue failure is reported and local completed snapshot remains for recovery',async()=>{const f=fixture({queueError:true});await f.run();assert.equal(f.getTasks()[0].status,'done');assert(f.notices.some(m=>m.includes('synthetic queue failure')));});

test('cancelled touch gesture does not leave the completion button in a permanently blocked row',()=>{const f=fixture();const classes=new Set(),events=new Map();const wrap={dataset:{id:original.id},classList:{add:(...v)=>v.forEach(x=>classes.add(x)),remove:(...v)=>v.forEach(x=>classes.delete(x)),contains:v=>classes.has(v)}};const row={style:{},addEventListener:(type,listener)=>events.set(type,listener)};f.ctx.api.bindTaskSwipe(wrap,row);events.get('touchstart')({touches:[{clientX:30,clientY:40}]});assert.equal(f.ctx.api.isSwipedOrSwiping(wrap),true);events.get('touchcancel')();assert.equal(f.ctx.api.isSwipedOrSwiping(wrap),false);assert.equal(row.style.transform,'');});
test('reopening a completed task retains text and queues todo only after confirmation',async()=>{const f=fixture();f.setTasks([{...original,status:'done'}]);await f.run();assert.equal(f.getTasks()[0].status,'todo');assert.equal(f.getTasks()[0].memo,original.memo);assert.equal(f.writes.length,1);});
