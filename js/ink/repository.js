import {inkStore} from './storage.js';
import {assertInkMetadata,assertInkDocument,cloneJson,metadataOf,inkId,notifyInkChange} from './record.js';
import {queue as queueOperation} from '../sync.js';
import {pullInkDocuments,pullInkDocument} from '../gas-client.js';
const defaultUuid=()=>crypto.randomUUID();
export function createInkRepository({kind,store=inkStore,queue=queueOperation,api={pullInkDocuments,pullInkDocument},now=()=>new Date(),uuid=defaultUuid,notify=notifyInkChange}={}) {
  if(!['sketch','handwriting'].includes(kind))throw new Error('手書き帳の種類を指定してください。');
  function checked(record) {
    if(!record)return record;
    assertInkMetadata(record.document);
    if(typeof record.dirty!=='boolean'||typeof record.loaded!=='boolean'||typeof record.remoteRevision!=='string')throw new Error('手書き帳の復旧情報を確認できません。');
    if(record.loaded||record.dirty)assertInkDocument(record.document);
    return record;
  }
  function emit(id) { try { notify(id); } catch (_) { /* observers cannot invalidate a durable commit */ } }
  async function enqueue(document) {
    try {
      await queue({type:'ink_upsert',payload:{id:document.id,revision:document.revision}},1200,{durableRecovery:true});
      try {
        await store.update(document.id,previous=>previous && previous.document.revision===document.revision ? {...previous,error:'',conflict:false} : previous);
      } catch (_) { /* the original dirty marker already protects this revision */ }
    } catch(error) {
      try {
        await store.update(document.id,previous=>previous && previous.document.revision===document.revision ? {...previous,error:String(error?.message||error)} : previous);
      } catch (_) { /* keep the original durable dirty snapshot for recovery */ }
    }
    emit(document.id);
  }
  async function list({archived=false,includeDeleted=false}={}) {
    return (await store.all()).map(checked).map(record=>record.document)
      .filter(document=>document.kind===kind && (includeDeleted||!document.deleted) && (includeDeleted||document.archived===archived))
      .sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.updated_at.localeCompare(a.updated_at)||a.id.localeCompare(b.id)).map(metadataOf);
  }
  async function get(id) {
    if(!inkId(id))throw new Error('手書き帳のIDが不正です。');
    const before=checked(await store.get(id));
    if(before && before.document.kind!==kind)throw new Error('別の種類の手書き帳です。');
    if(before?.loaded || before?.dirty)return cloneJson(before.document);
    const incoming=cloneJson(assertInkDocument(await api.pullInkDocument(id)));
    if(incoming.id!==id || incoming.kind!==kind)throw new Error('読み込んだ手書き帳が一致しません。');
    const record=await store.update(id,previous=>{
      checked(previous);
      if(previous?.dirty)return previous;
      if(previous && previous.remoteRevision!==before?.remoteRevision && previous.remoteRevision!==incoming.revision)throw new Error('別の更新が届きました。もう一度手書き帳を開いてください。');
      return {document:incoming,loaded:true,dirty:false,remoteRevision:incoming.revision,error:'',conflict:false};
    });
    emit(id);return cloneJson(record.document);
  }
  async function save(snapshot) {
    if(!snapshot || typeof snapshot!=='object' || Array.isArray(snapshot))throw new Error('保存する手書き帳がありません。');
    const id=snapshot.id||`ink-${uuid()}`;
    if(!inkId(id))throw new Error('手書き帳のIDが不正です。');
    const record=await store.update(id,previous=>{
      checked(previous);
      if(previous && (!previous.loaded || previous.document.kind!==kind))throw new Error('手書き帳を開いて本文を読み込んでから保存してください。');
      if(previous && snapshot.revision!==previous.document.revision)throw new Error('別の画面で手書き帳が変更されています。この画面の内容を残し、最新版を開き直してください。');
      const time=now().toISOString();
      const document={...snapshot,id,kind:snapshot.kind||kind,created_at:previous?.document.created_at||snapshot.created_at||time,updated_at:time,revision:`r-${uuid()}`};
      if(document.kind!==kind)throw new Error('別の種類の手書き帳には保存できません。');
      const safe=cloneJson(assertInkDocument(document));
      return {document:safe,loaded:true,dirty:true,remoteRevision:previous?.remoteRevision||'',error:'',conflict:false};
    });
    emit(id);
    // The original is already durable. Failure of the secondary outbox is
    // visible via status and recoverable on the next startup/update.
    await enqueue(record.document);
    return cloneJson(record.document);
  }
  async function refresh() {
    const incoming=await api.pullInkDocuments();
    if(!Array.isArray(incoming))throw new Error('手書き帳の一覧を確認できません。');
    const metadata=incoming.map(item=>metadataOf(assertInkMetadata(item)));
    for(const document of metadata){
      await store.update(document.id,previous=>{
        checked(previous);
        if(previous?.dirty || previous?.document.revision===document.revision)return previous;
        return {document,loaded:false,dirty:false,remoteRevision:document.revision,error:'',conflict:false};
      });
    }
    emit(null);return list();
  }
  async function recover() {
    const records=(await store.all()).map(checked).filter(record=>record.document.kind===kind&&record.dirty);
    for(const record of records)await enqueue(record.document);
    return pendingIds();
  }
  async function pendingIds() {return new Set((await store.all()).map(checked).filter(record=>record.document.kind===kind&&record.dirty).map(record=>record.document.id));}
  async function status(id) {
    const record=checked(await store.get(id));
    if(!record)return {state:'saved',message:''};
    if(record.conflict)return {state:'conflict',message:'別の端末で変更されています。この端末の原本を保持し、上書きを止めています。'};
    if(record.error)return {state:'error',message:'この端末には保存済みです。同期できていないため、画面の更新から再試行してください。'};
    return record.dirty ? {state:'pending',message:'端末に保存済み・同期待ち'} : {state:'saved',message:'保存済み'};
  }
  return {list,get,save,refresh,recover,pendingIds,status};
}
export async function recoverInkDocuments() {
  const results=[];
  for(const kind of ['sketch','handwriting'])results.push(await createInkRepository({kind}).recover());
  return new Set(results.flatMap(set=>[...set]));
}
