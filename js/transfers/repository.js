// Durable, single outstanding move. Authored rows are untouched until server confirmation.
export const RECORD_TRANSFER_KEY='sth_v3_record_transfer';
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(x);
const clone=x=>JSON.parse(JSON.stringify(x));
const corrupt=()=>new Error('移動の復旧情報を確認できません。元の記録は変更していません。');
function read(storage){
 const raw=storage.getItem(RECORD_TRANSFER_KEY);if(raw===null)return null;let journal;try{journal=JSON.parse(raw);}catch{throw corrupt();}
 const r=journal?.request;
 if(!object(journal)||journal.version!==1||!object(r)||!validId(r.transferId)||!['memo','task'].includes(r.sourceKind)||r.targetKind!==(r.sourceKind==='memo'?'task':'memo')||!validId(r.targetId)||!object(r.source)||!validId(r.source.id)||r.source.id===r.targetId||(r.editedSource!==undefined&&(!object(r.editedSource)||r.editedSource.id!==r.source.id)))throw corrupt();
 return journal;
}
const summary=j=>j?{transferId:j.request.transferId,sourceKind:j.request.sourceKind,sourceId:j.request.source.id,targetKind:j.request.targetKind,targetId:j.request.targetId}:null;
export function readRecordTransferProtectedKeys(storage){const j=read(storage);return new Set(j?[j.request.sourceKind+':'+j.request.source.id,j.request.targetKind+':'+j.request.targetId]:[]);}
export function createRecordTransferRepository({storage,send,apply,uuid=()=>globalThis.crypto.randomUUID(),isOnline=()=>globalThis.navigator?.onLine!==false}){
 let busy=false;
 const pending=()=>summary(read(storage));
 async function resume(){
  if(busy)throw new Error('移動中です。完了をお待ちください。');
  const journal=read(storage);if(!journal)return null;if(!isOnline())throw new Error('通信が戻ってから移動を再開してください。原文は残っています。');
  busy=true;
  try{const request=clone(journal.request),result=await send(request);
   if(!object(result)||result.transferId!==request.transferId||result.sourceKind!==request.sourceKind||result.targetKind!==request.targetKind||result.source?.id!==request.source.id||result.target?.id!==request.targetId||!result.source.deleted||result.target.deleted===true||result.target.deleted===1||result.target.deleted==='1')throw new Error('移動の保存結果を確認できません。復旧情報を残しています。');
   // Another tab changing the journal must never have its recovery information erased.
   if(JSON.stringify(read(storage))!==JSON.stringify(journal))throw corrupt();
   await apply(clone(result),clone(request));
   if(JSON.stringify(read(storage))!==JSON.stringify(journal))throw corrupt();
   storage.removeItem(RECORD_TRANSFER_KEY);return result;
  }catch(error){
   if(error.safeToDiscardTransfer===true&&JSON.stringify(read(storage))===JSON.stringify(journal))storage.removeItem(RECORD_TRANSFER_KEY);
   throw error;
  }finally{busy=false;}
 }
 async function move({sourceKind,source,editedSource}={}){
  if(busy||read(storage))throw new Error('未完了の移動があります。先に再開してください。');
  if(!['memo','task'].includes(sourceKind)||!object(source)||!validId(source.id))throw new Error('移動する記録を確認できません。');
  if(editedSource!==undefined&&(!object(editedSource)||editedSource.id!==source.id))throw new Error('編集中の記録を確認できません。');
  if(!isOnline())throw new Error('移動には通信が必要です。元の記録は残っています。');
  const transferId=uuid();if(!validId(transferId))throw new Error('移動番号を作成できません。');
  const request={transferId,sourceKind,targetKind:sourceKind==='memo'?'task':'memo',source:clone(source),targetId:'transfer-'+transferId,...(editedSource===undefined?{}:{editedSource:clone(editedSource)})};
  storage.setItem(RECORD_TRANSFER_KEY,JSON.stringify({version:1,request}));return resume();
 }
 return {move,resume,pending,isBusy:()=>busy};
}
