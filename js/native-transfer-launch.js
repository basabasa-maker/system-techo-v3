import {assertJournalTransferSafe} from './journal/model.js';
import {assertTransferFrame} from './native-transfer-guard.js';
import {hasPendingWrites} from './gas-client.js';
import {hasPendingUploads} from './memo/attachments.js';
import {hasPendingGoalPhotos} from './goals.js';
import {hasUnsavedHabitText} from './habit.js';
import {healthBridge} from './health/bridge.js';
import {sharedDataSafety} from './workspace/data-safety.js';

export const TRANSFER_INTENT='sth-native-export-intent';
export function inspectTransferFrame(){
 assertJournalTransferSafe();
 return assertTransferFrame({doc:document,ready:window.__sthStartup?.isReady?.()??true,writing:hasPendingWrites(),uploading:hasPendingUploads(),goalUploading:hasPendingGoalPhotos(),unsavedText:hasUnsavedHabitText(),staged:sharedDataSafety.stagedKeys(),healthPending:!!healthBridge.pending()});
}
if(typeof window!=='undefined')window.__sthNativeTransferReady=inspectTransferFrame;
function inspectTree(win){
 if(typeof win.__sthNativeTransferReady!=='function')throw Error('読み込み中の画面があります。完了してから、引き継いでください。');
 win.__sthNativeTransferReady();
 for(const frame of win.document.querySelectorAll('iframe[data-workspace-pane]')){
  try{inspectTree(frame.contentWindow);}catch(error){throw Error((frame.dataset.workspacePane==='right'?'右画面：':'左画面：')+error.message);}
 }
}
export async function openNativeTransfer(){
 const root=window.top;
 if(root.location.origin!==location.origin)throw Error('元の手帳で引き継ぎを開いてください。');
 inspectTree(root);await new Promise(resolve=>setTimeout(resolve,200));inspectTree(root);
 const target=new URL('native-transfer.html',root.document.baseURI);target.searchParams.set('mode','export');
 root.sessionStorage.setItem(TRANSFER_INTENT,String(Date.now()));root.location.assign(target.href);
}
