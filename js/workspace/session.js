// A same-origin host holds view-local leases; records remain in existing stores.
export function getWorkspacePaneId(){
 try{const id=new URL(globalThis.location.href).searchParams.get('workspace-pane');
 if(!['left','right'].includes(id)||window.parent===window||window.parent.document.documentElement.dataset.workspaceHost!=='true')return null;return id;
 }catch{return null;}
}
export function scopedViewKey(key){const pane=getWorkspacePaneId();return pane?key+'__pane_'+pane:key;}
function leases(){try{const host=window.parent;return host.__sthWorkspaceEdits ||= new Map();}catch{return null;}}
export function acquireWorkspaceEdit(key){const pane=getWorkspacePaneId();if(!pane)return true;const map=leases();if(!map)return false;const owner=map.get(key);if(owner&&owner!==pane)return false;map.set(key,pane);return true;}
export function releaseWorkspaceEdit(key){const pane=getWorkspacePaneId();if(!pane)return;const map=leases();if(map?.get(key)===pane)map.delete(key);}
export function canWorkspaceWrite(key){const pane=getWorkspacePaneId();if(!pane)return true;const owner=leases()?.get(key);return !owner||owner===pane;}
// Unlike editor leases, an operation cannot re-enter even from the owning pane.
export async function withWorkspaceOperation(key,run){
 const pane=getWorkspacePaneId();if(!pane)return run();
 const host=window.parent,operations=host.__sthWorkspaceOperations ||= new Set();
 if(operations.has(key))throw new Error('別の画面で処理しています。完了してから再度お試しください。');
 operations.add(key);try{return await run();}finally{operations.delete(key);}
}
