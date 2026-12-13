// Persistent panes isolate feature DOM while sharing the original record stores.
import {readWorkspacePreferences,saveWorkspacePreferences,WORKSPACE_KEY,WORKSPACE_PAGES} from './preferences.js';
import {initTheme,applyTheme,currentThemeId} from '../theme.js';
import {showAppSettings} from '../settings/ui.js';
import {toast} from '../toast.js';
import {HEALTH_SYNC_EVENT} from '../habit.js';
import {readCoverPreferences,COVER_KEY,COVER_SETTINGS_EVENT} from '../cover/preferences.js';
import {createCoverScreen} from '../cover/screen.js';
import {healthBridge,REQUEST_TTL_MS} from '../health/bridge.js';
import {bindViewportHeight} from '../viewport.js';

function pendingHealthReturn(){
 try{const request=healthBridge.pending();if(!request)return false;const age=Date.now()-request.issued_at;return age>=-120000&&age<REQUEST_TTL_MS;}
 catch{return false;}
}

export const WORKSPACE_MIN_WIDTH=640;
export function initWorkspaceHost(){
 const nativeShell=typeof window.webkit?.messageHandlers?.systemTechoTransfer?.postMessage==='function';
 if(nativeShell)document.documentElement.dataset.nativeShell='true';
 const healthReturn=location.hash==='#health-return'||pendingHealthReturn();
 document.documentElement.dataset.workspaceHost='true';
 const initial=readWorkspacePreferences();let preferences=initial,active='left',split=false;
 const shell=document.getElementById('app-shell'),header=document.getElementById('app-header');
 shell.replaceChildren(header);
 const toggle=document.createElement('button');toggle.id='btn-workspace-toggle';toggle.type='button';toggle.className='btn-settings';
 header.querySelector('.header-btns').prepend(toggle);
 const visible=document.createElement('nav');visible.id='workspace-visible';visible.setAttribute('aria-label','表示する画面');
 visible.innerHTML='<button type="button" id="workspace-visible-left">左画面</button><button type="button" id="workspace-visible-right">右画面</button>';
 const stage=document.createElement('div');stage.id='workspace-stage';
 shell.append(visible,stage);
 const frames=new Map();
 // A camera at an edge reserves space for the top controls, not a full-height
 // empty column beside every page. Keep paper/canvas width independent of it.
 const safeProbe=nativeShell?document.createElement('span'):null;
 if(safeProbe){
  safeProbe.setAttribute('aria-hidden','true');
  safeProbe.style.cssText='position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-left:var(--app-safe-left);padding-right:var(--app-safe-right)';
  document.body.append(safeProbe);
 }
 function updateNativePaneInsets(){
  if(!safeProbe)return;
  const css=getComputedStyle(safeProbe),left=parseFloat(css.paddingLeft)||0,right=parseFloat(css.paddingRight)||0;
  for(const frame of frames.values()){
   if(frame.hidden)continue;
   const root=frame.contentDocument?.documentElement;if(!root)continue;
   const bounds=frame.getBoundingClientRect();
   root.dataset.nativeShell='true';
   for(const [side,value] of Object.entries({left:Math.min(bounds.width,Math.max(0,left-bounds.left)),right:Math.min(bounds.width,Math.max(0,right-(innerWidth-bounds.right)))})){
    const key='--workspace-camera-'+side,next=value+'px';
    if(root.style.getPropertyValue(key)!==next)root.style.setProperty(key,next);
   }
  }
 }
 const paneFocus=new Map();
 let cover;
 const api=side=>frames.get(side)?.contentWindow?.__sthWorkspacePane;
 function activate(side){if(!frames.has(side)||active===side)return;active=side;paint();}
 function routeChanged(side,tab){if(side===active)localStorage.setItem('sth_v3_active_tab',tab);}
 function relayInk(sender,detail){for(const [side,frame]of frames)if(side!==sender&&api(side))frame.contentWindow.dispatchEvent(new frame.contentWindow.CustomEvent('workspace-ink-change',{detail}));}
 function paneReady(side){api(side)?.setLayout(split?'split':'single');paint();updateNativePaneInsets();document.dispatchEvent(new Event(HEALTH_SYNC_EVENT));}
 window.__sthWorkspace={activate,routeChanged,relayInk,paneReady,relayHealth:()=>document.dispatchEvent(new Event(HEALTH_SYNC_EVENT))};
 function createPane(side,page,useDefaults){
  if(frames.has(side))return frames.get(side);
  const frame=document.createElement('iframe');frame.id='workspace-'+side;frame.dataset.workspacePane=side;frame.title=side==='left'?'手帳の左画面':'手帳の右画面';
  frame.addEventListener('load',()=>{
   frame.contentDocument?.addEventListener('focusin',event=>{
    if(event.target.matches('input,textarea,select,[contenteditable="true"]'))paneFocus.set(side,event.target);
   });
   updateNativePaneInsets();
  });
  const url=new URL(location.href);url.search='';url.hash='';url.searchParams.set('workspace-pane',side);url.searchParams.set('workspace-page',page);url.searchParams.set('workspace-default',useDefaults?'1':'0');url.searchParams.set('workspace-layout',split?'split':'single');
  if(side==='left'&&location.hash==='#health-return'){url.hash='health-return';history.replaceState(null,'',location.pathname+location.search);}
  frame.src=url.href;frames.set(side,frame);stage.append(frame);return frame;
 }
 function paint(){
  const wide=window.innerWidth>=WORKSPACE_MIN_WIDTH;
  split=wide&&preferences.enabled;
  if(split&&!frames.has('right'))createPane('right',initial.right,true);
  document.documentElement.dataset.workspaceLayout=split?'split':'single';
  toggle.hidden=!wide;
  const toggleLabel=split?'1画面にする':'2画面にする';
  if(toggle.textContent!==toggleLabel)toggle.textContent=toggleLabel;
  toggle.setAttribute('aria-pressed',String(split));
  document.getElementById('btn-refresh').hidden=split;
  visible.hidden=split||!frames.has('right');
  for(const [side,frame]of frames){
   frame.hidden=!split&&side!==active;frame.classList.toggle('workspace-active',side===active);
   document.getElementById('workspace-visible-'+side).setAttribute('aria-pressed',String(side===active));
   const layout=split?'split':'single';
   if(frame.dataset.layout!==layout){frame.dataset.layout=layout;api(side)?.setLayout(layout);}
  }
  updateNativePaneInsets();
 }
 const wide=innerWidth>=WORKSPACE_MIN_WIDTH;
 split=wide&&initial.enabled;
 let single='task';try{const saved=localStorage.getItem('sth_v3_active_tab');single=WORKSPACE_PAGES.some(p=>p.id===saved)?saved:['daily','weekly'].includes(saved)?'calendar':'task';}catch{}
 createPane('left',healthReturn?'habit':split?initial.left:single,split);
 paint();
 document.getElementById('workspace-visible-left').addEventListener('click',()=>activate('left'));
 document.getElementById('workspace-visible-right').addEventListener('click',()=>activate('right'));
 toggle.addEventListener('click',()=>{
  try{preferences=saveWorkspacePreferences({...readWorkspacePreferences(),enabled:!preferences.enabled});paint();}
  catch(error){toast('表示設定を保存できませんでした：'+error.message,'warn');}
 });
 document.getElementById('btn-refresh').addEventListener('click',()=>{
  const pane=api(active);if(pane)pane.refresh();else toast('画面を準備しています。少し待ってから更新してください。','info');
 });
 function openSettings(){
  const side=active;
  if(cover?.isVisible())cover.suspend();
  showAppSettings({onOpenHealthSettings:()=>{cover?.hide();api(side)?.openHealthSettings();},onInspectHealthSteps:()=>{cover?.hide();api(side)?.inspectSteps();},
   healthAdapter:{getView:()=>api(side)?.getHealthView()||{message:'画面を準備しています…',pending:false,saving:true,enabled:false,inspectAvailable:false},cancel:()=>api(side)?.cancelHealth(),resume:()=>api(side)?.resumeHealth()},
   onOpenCover:options=>cover?.show(options),onClosed:()=>cover?.resume(),
  });
 }
 document.getElementById('btn-settings').addEventListener('click',openSettings);
 let layoutWidth=innerWidth;
 bindViewportHeight(shell,{onResize:()=>{
  // Height/keyboard settling must not rebuild a button during pointer focus.
  if(layoutWidth!==innerWidth){layoutWidth=innerWidth;paint();}
  updateNativePaneInsets();
 }});
 window.addEventListener('workspace-settings-change',()=>{preferences=readWorkspacePreferences();paint();});
 window.addEventListener(COVER_SETTINGS_EVENT,()=>cover?.refresh());
 window.addEventListener('storage',event=>{
  if(event.key===WORKSPACE_KEY){preferences=readWorkspacePreferences();paint();}
  if(event.key==='sth_v3_theme')applyTheme(currentThemeId());
  if(event.key===COVER_KEY)cover?.refresh();
 });
 initTheme();
 cover=createCoverScreen({shell,onSettings:openSettings,getFocusTarget:()=>{
  const remembered=paneFocus.get(active);if(remembered?.isConnected)return remembered;
  const target=frames.get(active)?.contentDocument?.activeElement;
  return target&&!['BODY','HTML'].includes(target.tagName)?target:document.activeElement;
 }});
 window.__sthStartup?.ready();
 if(readCoverPreferences().enabled&&!healthReturn)cover.show();
 if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').catch(error=>console.warn('SW register failed',error));
}
