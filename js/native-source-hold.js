// Local migration fence only. Authored records and queued operations stay intact.
export const SOURCE_HOLD_KEY='__sth_native_transfer_source_hold';
export const SOURCE_HOLD_EVENT='sth-native-source-hold-change';
const unavailable=()=>Object.assign(new Error('引き継ぎ元の停止状態を確認できません。記録を送信せず停止しています。'),{code:'NATIVE_SOURCE_HOLD_UNAVAILABLE'});
function storageFor(storage){
 try{const value=storage===undefined?globalThis.localStorage:storage;if(value)return value;if(typeof window==='undefined')return null;}catch{}
 throw unavailable();
}
function valid(value){return value&&value.version===1&&['preparing','exported'].includes(value.state)&&(value.transferId===null||typeof value.transferId==='string'&&value.transferId.length>0&&value.transferId.length<=100)&&typeof value.heldAt==='string'&&Number.isFinite(Date.parse(value.heldAt));}
export function readSourceHold(storage){
 const target=storageFor(storage);if(!target)return null;
 try{const raw=target.getItem(SOURCE_HOLD_KEY);if(raw===null)return null;const value=JSON.parse(raw);if(!valid(value))throw unavailable();return value;}catch{throw unavailable();}
}
export function holdSource({transferId=null,state='preparing'}={},storage){
 const target=storageFor(storage);if(!target)throw unavailable();
 const previous=readSourceHold(target),next={version:1,state,transferId,heldAt:previous?.heldAt||new Date().toISOString()};
 if(!valid(next))throw unavailable();
 try{const raw=JSON.stringify(next);target.setItem(SOURCE_HOLD_KEY,raw);if(target.getItem(SOURCE_HOLD_KEY)!==raw)throw unavailable();}catch{throw unavailable();}
 globalThis.window?.dispatchEvent(new Event(SOURCE_HOLD_EVENT));return next;
}
export function assertSourceCanSend(storage){
 if(readSourceHold(storage))throw Object.assign(new Error('iPhoneアプリ版への引き継ぎ中です。元のWeb版からの送信を停止しています。'),{code:'NATIVE_SOURCE_HELD'});
 return true;
}
let currentScreen=null;
export function renderSourceHoldUI(){
 if(typeof document==='undefined')return null;
 let held=null,error=null;try{held=readSourceHold();}catch(caught){error=caught;}
 if(!held&&!error){currentScreen?.resume();return null;}
 if(currentScreen)return currentScreen;
 const wasInitialized=!!(window.__sthWorkspace||window.__sthWorkspacePane||window.__sthStartup?.isReady?.());
 // Finish the independent loading screen before freezing the existing document.
 if(!window.__sthStartup?.isReady?.())window.__sthStartup?.ready();
 const panel=document.createElement('section');panel.id='native-source-hold';panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','引き継ぎ元の手帳を停止中');
 panel.style.cssText='position:fixed;inset:0;z-index:10001;overflow:auto;display:flex;align-items:flex-start;justify-content:center;padding:calc(env(safe-area-inset-top,0px) + 24px) max(20px,env(safe-area-inset-right,0px)) calc(env(safe-area-inset-bottom,0px) + 24px) max(20px,env(safe-area-inset-left,0px));background:var(--bg,#1e3a5f);color:var(--fg,#fff);font:17px/1.7 -apple-system,BlinkMacSystemFont,sans-serif;';
 panel.innerHTML='<div style="max-width:600px;margin:auto"><h2 style="font-size:24px">元のWeb版を停止しています</h2><p>iPhoneアプリ版への引き継ぎ後に古い記録を再送しないよう、このWeb版の入力と送信を止めています。元の記録・未送信データ・添付は消していません。</p><p>引き継ぎファイルの作成に失敗した場合も、この停止状態は維持します。ファイルを作り直すには、下の確認後にWeb版へ戻り、設定から引き継ぎをやり直してください。</p><p id="native-source-hold-status" role="status"></p><label style="display:flex;gap:12px;align-items:flex-start;margin:24px 0"><input id="native-source-hold-confirm" type="checkbox" style="width:24px;height:24px;flex:none;margin-top:3px"><span>iPhoneアプリ版ではまだこの手帳を使っていません。引き継ぎを中止して、元のWeb版を再開します。</span></label><button id="native-source-hold-resume" type="button" disabled style="font:inherit;min-height:48px;padding:10px 20px;border:1px solid currentColor;border-radius:10px;background:transparent;color:inherit">引き継ぎを中止してWeb版を再開</button><p style="font-size:14px">iPhoneアプリ版で使い始めた後は再開しないでください。古い版を開いたままの別画面も閉じてください。</p></div>';
 const status=panel.querySelector('#native-source-hold-status'),checkbox=panel.querySelector('#native-source-hold-confirm'),button=panel.querySelector('#native-source-hold-resume');
 status.textContent=error?error.message:'引き継ぎ元の保護が有効です。';
 const frozen=new Map();
 const freeze=element=>{if(element===panel||frozen.has(element))return;frozen.set(element,element.inert);element.inert=true;};
 for(const element of document.body.children)freeze(element);
 document.body.append(panel);
 const observer=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1&&node.parentElement===document.body)freeze(node);});observer.observe(document.body,{childList:true});
 let disposed=false;
 const screen={resume(){
  if(disposed)return;disposed=true;observer.disconnect();panel.remove();for(const [element,inert]of frozen)if(element.isConnected)element.inert=inert;currentScreen=null;
  if(!wasInitialized&&!window.__sthWorkspace&&!window.__sthWorkspacePane)window.location.reload();
 }};
 currentScreen=screen;
 checkbox.addEventListener('change',()=>button.disabled=!checkbox.checked);
 button.addEventListener('click',()=>{
  if(!checkbox.checked)return;
  try{const target=storageFor();target.removeItem(SOURCE_HOLD_KEY);if(target.getItem(SOURCE_HOLD_KEY)!==null)throw unavailable();}
  catch{status.textContent='停止状態を解除できませんでした。元の記録を残して、送信を止めています。';return;}
  screen.resume();window.dispatchEvent(new Event(SOURCE_HOLD_EVENT));
 });
 return screen;
}
