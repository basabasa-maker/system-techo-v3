import {createRecordTransferRepository} from './repository.js';
import {createLocalTransferApplier} from './local-apply.js';
import {pushRecordTransfer} from '../gas-client.js';
import * as store from '../store.js';
import {invalidateRecordReads} from '../sync.js';
const applyLocal=createLocalTransferApplier(store);
const core=createRecordTransferRepository({
 storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key)},
 send:pushRecordTransfer,
 apply:async(result,request)=>{
  applyLocal(result,request);
  invalidateRecordReads([result.sourceKind+':'+result.source.id,result.targetKind+':'+result.target.id]);
 },
});
const notify=()=>globalThis.dispatchEvent?.(new Event('record-transfer-state'));
async function run(method,...args){try{const result=await core[method](...args);if(result)globalThis.dispatchEvent?.(new CustomEvent('record-transfer-complete',{detail:{sourceKind:result.sourceKind,sourceId:result.source.id,targetKind:result.targetKind,targetId:result.target.id}}));return result;}finally{notify();}}
export const recordTransfers={move:(...args)=>run('move',...args),resume:()=>run('resume'),pending:core.pending,isBusy:core.isBusy};
