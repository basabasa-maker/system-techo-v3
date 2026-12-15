// Synthetic DOM worlds only; no WebKit, microphone, device, or network.
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const source=fs.readFileSync(require('node:path').join(__dirname,'../BasabasaTecho/JournalSpeechBridge.swift'),'utf8');
const script=name=>source.split(`static let ${name} = #\"\"\"\n`)[1].split('\n    \"\"\"#')[0];
class CustomEvent extends Event {constructor(name,{detail}){super(name);this.detail=detail;}}
async function run(){
 const document=new EventTarget(),events=new EventTarget(),calls=[],navigation=new EventTarget();let sequence=0;
 const common={document,CustomEvent,crypto:{randomUUID:()=>`fake-${++sequence}`},Map,JSON,Error,Object,Promise};
 const isolated={...common,navigator:{userActivation:{isActive:false}},addEventListener:navigation.addEventListener.bind(navigation)};
 isolated.window={webkit:{messageHandlers:{systemTechoJournalSpeech:{postMessage:async body=>{calls.push(body);return {ok:true};}}}}};
 const page={...common,window:events};
 vm.runInNewContext(script('isolatedScript'),isolated);vm.runInNewContext(script('pageScript'),page);
 await assert.rejects(page.window.__sthJournalSpeech.start('session'),/gesture_required/);assert.equal(calls.length,0);
 await assert.rejects(page.window.__sthJournalSpeech.prepare(),/gesture_required/);
 await page.window.__sthJournalSpeech.capabilities();assert.equal(calls[0].action,'capabilities');
 isolated.navigator.userActivation.isActive=true;
 await page.window.__sthJournalSpeech.start('session');assert.equal(calls[1].requestId,'session');
 let observed=[];events.addEventListener('system-techo-journal-speech',e=>observed.push(e.detail));
 isolated.window.__sthSpeechDeliver({documentId:'wrong-document',event:{text:'must not leak'}});assert.equal(observed.length,0);
 isolated.window.__sthSpeechDeliver({documentId:calls[1].documentId,event:{type:'partial',requestId:'session',text:'合成の途中'}});assert.equal(observed[0].text,'合成の途中');
 await page.window.__sthJournalSpeech.stop('session');assert.equal(calls[2].action,'stop');
 navigation.dispatchEvent(new Event('pagehide'));await Promise.resolve();assert.equal(calls[3].action,'stop');
 await page.window.__sthJournalSpeech.prepare();assert.equal(calls[4].action,'prepare');
 assert.equal(page.window.webkit,undefined,'native handler is absent in page world');
 console.log('PASS isolated bridge: gesture rejection, capability/start/stop transport, old document suppression, pagehide stop, text event forwarding');
}run().catch(e=>{console.error(e);process.exitCode=1});
