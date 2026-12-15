// Actual journal controller, synthetic DOM/native bridge. No device or user stores.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
class CustomEvent extends Event {constructor(type,{detail}){super(type);this.detail=detail;}}
function fixture({bridge=true,ready=true,code='ready',startError=null,finalBeforeReject=false,deferStart=false}={}){
 const source=fs.readFileSync(process.env.JOURNAL_CONTROLLER_SOURCE||path.join(__dirname,'../js/journal/ui.js'),'utf8')
  .replace(/^import[^\n]*\n/gm,'').replace(/\bexport\s+/g,'');
 const writes=[],starts=[],stops=[],notices=[];let timerStarts=0,sequence=0,releaseStart;
 const startGate=deferStart?new Promise(resolve=>{releaseStart=resolve;}):null;
 const node=()=>({disabled:false,innerHTML:'',textContent:'',title:'',attributes:{},
  classList:{toggle(){}},setAttribute(k,v){this.attributes[k]=v;}});
 const nodes=new Map(['[data-mic]','[data-pause]','[data-finish]','.journal-time','.journal-status'].map(k=>[k,node()]));
 const status=nodes.get('.journal-status');Object.defineProperty(status,'textContent',{get(){return notices.at(-1)||'';},set(v){notices.push(v);}});
 const draft={id:'synthetic-draft',text:'元の文章\r\n0と☐を保持',createdAt:'2026-12-15T00:00:00Z',startedAt:null};
 const editor={draft,field:{value:draft.text,readOnly:false},element:{dataset:{},querySelector:k=>nodes.get(k)},saved:false,dirty:false,modelReady:ready,modelCode:code};
 const window=new EventTarget(),document=new EventTarget();window.parent=window;document.visibilityState='visible';document.querySelector=()=>null;
 const repository={saveDraft:d=>writes.push(structuredClone(d)),startTimer:d=>{if(!d.startedAt){d.startedAt='2026-12-15T01:00:00Z';timerStarts++;}},claimReminder:()=>false};
 const emit=(type,text,requestId=starts.at(-1),extra={})=>window.dispatchEvent(new CustomEvent('system-techo-journal-speech',{detail:{type,text,requestId,...extra}}));
 if(bridge)window.__sthJournalSpeech={start:async id=>{starts.push(id);if(startGate)await startGate;if(startError){if(finalBeforeReject){emit('error','',id,{code:startError});emit('final','',id,{reason:'error'});}throw Error(startError);}},stop:async id=>{stops.push(id);emit('final','',id);}};
 const context={window,document,CustomEvent,console,crypto:{randomUUID:()=>`synthetic-${++sequence}`},setTimeout,clearTimeout,setInterval:()=>1,clearInterval(){},
  createJournalRepository:()=>repository,journalTiming:d=>({started:!!d.startedAt,elapsed:0,due:false}),JOURNAL_PREFIX:'synthetic:',
  acquireWorkspaceEdit:()=>true,releaseWorkspaceEdit(){},canWorkspaceWrite:()=>true};
 vm.createContext(context);vm.runInContext(source+'\nthis.controls={install:(e,h)=>{editor=e;host=h;},startSpeech,stopSpeech,updateControls,isBusy:()=>speechBusy};',context);
 context.controls.install(editor,{querySelector:k=>nodes.get(k)});context.controls.updateControls();
 return {editor,nodes,writes,starts,stops,notices,emit,releaseStart,controls:context.controls,timerStarts:()=>timerStarts};
}
test('unavailable mic reports a reason on activation without starting timer or changing text',async()=>{
 const f=fixture({bridge:false});assert.equal(f.nodes.get('[data-mic]').disabled,false);
 await f.controls.startSpeech();assert.match(f.notices.at(-1),/専用マイクへ接続できていません/);
 assert.equal(f.timerStarts(),0);assert.equal(f.writes.length,0);assert.equal(f.editor.field.value,'元の文章\r\n0と☐を保持');
});
test('missing model reports explicit preparation step without native start or timer',async()=>{
 const f=fixture({ready:false,code:'model_missing'});await f.controls.startSpeech();
 assert.match(f.notices.at(-1),/下向き矢印/);assert.equal(f.starts.length,0);assert.equal(f.timerStarts(),0);assert.equal(f.writes.length,0);
});
test('ready mic preserves draft then starts one native session and prevents repeated start',async()=>{
 const f=fixture({deferStart:true});const pending=f.controls.startSpeech();await f.controls.startSpeech();
 assert.equal(f.starts.length,1,'second press while native response is pending is ignored');
 f.releaseStart();await pending;await f.controls.startSpeech();
 assert.equal(f.starts.length,1);assert.equal(f.timerStarts(),1);assert.equal(f.writes[0].text,'元の文章\r\n0と☐を保持');
 assert.equal(f.editor.field.readOnly,true);assert.equal(f.nodes.get('[data-pause]').disabled,false);assert.match(f.notices.at(-1),/音声入力中/);
});
test('pause and resume retain the first timer, cumulative partials and original text',async()=>{
 const f=fixture();await f.controls.startSpeech();const first=f.starts[0];
 f.emit('partial','話した内容');f.emit('partial','話した内容の続き');await f.controls.stopSpeech();
 const preserved=f.editor.field.value;assert.equal(preserved,'元の文章\r\n0と☐を保持\n話した内容の続き');
 await f.controls.startSpeech();f.emit('partial','次の話');f.emit('final','古い結果',first);
 assert.equal(f.editor.field.value,preserved+'\n次の話');assert.equal(f.timerStarts(),1);assert.equal(f.controls.isBusy(),true);
 await f.controls.stopSpeech();assert.equal(f.controls.isBusy(),false);assert.equal(f.editor.field.readOnly,false);
});
test('native permission rejection restores input and retains the original draft',async()=>{
 for(const finalBeforeReject of [false,true]){
  const f=fixture({startError:'speech_permission',finalBeforeReject});await f.controls.startSpeech();
  assert.equal(f.controls.isBusy(),false);assert.equal(f.editor.field.readOnly,false);assert.equal(f.nodes.get('[data-mic]').disabled,false);
  assert.match(f.notices.at(-1),/音声認識が許可されていません/);assert.equal(f.editor.field.value,'元の文章\r\n0と☐を保持');
 }
});
test('mic and resume controls use icon markup with accessible action names',async()=>{
 const f=fixture();const mic=f.nodes.get('[data-mic]');assert.match(mic.innerHTML,/<svg/);assert(!mic.innerHTML.includes('<span>'));
 assert.equal(mic.attributes['aria-label'],'話し始める');await f.controls.startSpeech();await f.controls.stopSpeech();
 assert.equal(mic.attributes['aria-label'],'話すのを再開');assert.equal(mic.title,'話すのを再開');assert.match(mic.innerHTML,/<svg/);
});
