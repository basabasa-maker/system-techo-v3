import {readSourceHold,renderSourceHoldUI,SOURCE_HOLD_KEY,SOURCE_HOLD_EVENT} from './native-source-hold.js';
// One persistent workspace; a pane loads the existing feature runtime once.
const updateSourceHold=()=>renderSourceHoldUI();
window.addEventListener('storage',event=>{if(event.key===SOURCE_HOLD_KEY||event.key===null)updateSourceHold();});
window.addEventListener(SOURCE_HOLD_EVENT,updateSourceHold);
let sourcePaused=false;try{sourcePaused=!!readSourceHold();}catch{sourcePaused=true;}
if(sourcePaused){renderSourceHoldUI();}else try{
  const params=new URL(location.href).searchParams;
  if(['left','right'].includes(params.get('workspace-pane'))){
    await import('./app-runtime.js');
  }else{
    const {initWorkspaceHost}=await import('./workspace/host.js');
    initWorkspaceHost();
  }
}catch(error){
  console.error('App startup failed',error);
  window.__sthStartup?.fail();
}
