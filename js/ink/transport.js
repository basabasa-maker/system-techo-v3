import {inkStore} from './storage.js';
import {assertInkDocument,assertInkMetadata,inkId,notifyInkChange} from './record.js';
import {pushInkDocument} from '../gas-client.js';
export function createInkTransport({store=inkStore,push=pushInkDocument,notify=notifyInkChange}={}) {
  return async function send(payload) {
    const id=payload?.id || payload?.document?.id;
    if(!inkId(id))throw new Error('送信する手書き帳の原本IDを確認できません。');
    const current=await store.get(id);
    if(!current)throw new Error('送信する手書き帳の端末原本を確認できません。');
    assertInkMetadata(current.document);
    if(current.document.id!==id || typeof current.dirty!=='boolean' || typeof current.remoteRevision!=='string')throw new Error('送信する手書き帳の原本と復旧情報が一致しません。');
    if (!current.dirty) return current.document; // obsolete outbox row after a newer exact ack
    const document = assertInkDocument(current.document); // recovery must never send an older snapshot over the durable latest edit
    const base=current.remoteRevision||'';
    try {
      const result=await push(document,base);
      assertInkDocument(result);
      if(result.id!==document.id || result.revision!==document.revision || JSON.stringify(result)!==JSON.stringify(document))throw new Error('手書き帳の保存結果が一致しません。原本を保持しています。');
      await store.update(document.id,previous=>{
        if(!previous)return previous;
        // A newer metadata pull must not be regressed by an older completion.
        if((previous.remoteRevision||'')!==base && previous.remoteRevision!==document.revision)return previous;
        return {...previous,remoteRevision:document.revision,dirty:previous.document.revision!==document.revision,error:'',conflict:false};
      });
      notify(document.id);return result;
    } catch(error) {
      await store.update(document.id,previous=>previous?.dirty ? {...previous,error:String(error?.message||error),conflict:/INK_CONFLICT/.test(String(error?.message||error))} : previous);
      notify(document.id);throw error;
    }
  };
}
export const sendInkDocument = createInkTransport();
