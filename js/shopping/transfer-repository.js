// Two confirmed per-memo writes, not a cross-row transaction. Keep snapshots local.
import { transferShoppingItems } from './transfer.js';
import { nowJst } from '../date-util.js';

export const SHOPPING_TRANSFER_KEY = 'sth_v3_shopping_transfer';
const phases = new Set(['target_pending','target_confirmed','source_pending','complete']);
const active = new WeakSet();
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = value => typeof value === 'string' && !!value && value.trim() === value && !/[\r\n]/.test(value);
const hour = value => { const text=value == null ? '' : String(value); return /^\d{1,2}$/.test(text) && Number(text)<=23 ? String(Number(text)) : text; };
const flag = value => value === true || value === 1 || ['1','true'].includes(String(value ?? '').trim().toLowerCase());
function error(code, message) { const failure = new Error(message); failure.name = 'ShoppingTransferError'; failure.code = code; return failure; }
const conflict = () => error('CONFLICT','移動中にリストの内容が変わりました。これ以上の更新は進めず、内容の確認が必要です。移動先に複製が残る場合があります。');
const badJournal = () => error('BAD_JOURNAL','未完了の移動情報を確認できないため、リストは変更しません。');
function readJournal(storage) {
  const raw = storage.getItem(SHOPPING_TRANSFER_KEY);
  if (raw === null) return null;
  let value;
  try { value = JSON.parse(raw); } catch (_) { throw badJournal(); }
  const keys = ['version','id','phase','sourceId','targetId','fromOffsets','count','sourceBeforeHash','targetBeforeHash','sourceAfterHash','targetAfterHash','sourceAfterBody','targetAfterBody'];
  if (!record(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value,key))
      || value.version !== 1 || !validId(value.id) || !phases.has(value.phase)
      || !validId(value.sourceId) || !validId(value.targetId) || value.sourceId === value.targetId
      || !Number.isInteger(value.count) || value.count < 1
      || !Array.isArray(value.fromOffsets) || !value.fromOffsets.length
      || value.fromOffsets.some(offset => !Number.isInteger(offset) || offset < 0) || new Set(value.fromOffsets).size !== value.fromOffsets.length
      || ['sourceBeforeHash','targetBeforeHash','sourceAfterHash','targetAfterHash'].some(key => !/^[a-f0-9]{64}$/.test(value[key]))
      || typeof value.sourceAfterBody !== 'string' || typeof value.targetAfterBody !== 'string') throw badJournal();
  return value;
}
const summary = journal => journal ? {id:journal.id,phase:journal.phase,sourceId:journal.sourceId,targetId:journal.targetId,count:journal.count} : null;
export function readShoppingTransferProtectedIds(storage) {
  const journal = readJournal(storage);
  return new Set(journal ? [journal.sourceId,journal.targetId] : []);
}
function writable(entry) {
  if (!record(entry) || !validId(entry.id) || entry.entry_type !== 'shopping' || typeof entry.body !== 'string' || flag(entry.deleted)) throw conflict();
  // Compare every client-writable server field, not only text. Server-owned
  // timestamps/taken markers and local-only metadata are deliberately excluded.
  return {id:entry.id,entry_type:'shopping',body:entry.body,title:String(entry.title || ''),
    date:String(entry.date || ''),hour_slot:hour(entry.hour_slot),tags:String(entry.tags || ''),
    pinned:flag(entry.pinned)?1:0,sort_order:Number(entry.sort_order)||0,archived:flag(entry.archived)?1:0,deleted:0};
}
async function hash(entry) {
  if (!globalThis.crypto?.subtle) throw error('UNSUPPORTED','移動内容の確認に必要な機能が使えないため、移動しません。');
  const bytes = new TextEncoder().encode(JSON.stringify(writable(entry)));
  const digest = await globalThis.crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),value => value.toString(16).padStart(2,'0')).join('');
}
function pair(entries, sourceId, targetId) {
  if (!Array.isArray(entries)) throw conflict();
  const find = id => { const found = entries.filter(entry => entry?.id === id); if (found.length !== 1) throw conflict(); writable(found[0]); return found[0]; };
  return {source:find(sourceId),target:find(targetId)};
}

export function createShoppingTransferRepository({storage,repository,flushAll,pendingKeys,readRemoteEntries,isOnline}) {
  const currentJournal = journal => { const current=readJournal(storage); if (!current || current.id !== journal.id) throw conflict(); return current; };
  const getPending = () => summary(readJournal(storage));
  const getProtectedIds = () => readShoppingTransferProtectedIds(storage);
  const isBusy = () => active.has(storage);
  const online = () => { if (!isOnline()) throw error('OFFLINE','オフラインでは移動を開始・再送しません。保存済みの内容と未完了情報は変更していません。'); };
  const localPair = journal => pair(repository.loadAll(),journal.sourceId,journal.targetId);
  async function remotePair(journal) {
    const response=await readRemoteEntries();
    return pair(Array.isArray(response)?response:response?.entries,journal.sourceId,journal.targetId);
  }
  async function pending(id) {
    return (await pendingKeys()).has('memo:'+id) || repository.getProtectedIds().has(id);
  }
  function writePhase(journal,phase) {
    currentJournal(journal);
    const next={...journal,phase};storage.setItem(SHOPPING_TRANSFER_KEY,JSON.stringify(next));return next;
  }
  async function inspect(journal,{sourceAfter=false,targetAfter=false}={}) {
    currentJournal(journal);
    const remote=await remotePair(journal),local=localPair(journal);
    const [ls,lt,rs,rt]=await Promise.all([hash(local.source),hash(local.target),hash(remote.source),hash(remote.target)]);
    const allowedSource=sourceAfter?[journal.sourceBeforeHash,journal.sourceAfterHash]:[journal.sourceBeforeHash];
    const allowedTarget=targetAfter?[journal.targetAfterHash]:[journal.targetBeforeHash,journal.targetAfterHash];
    if (![ls,rs].every(value=>allowedSource.includes(value)) || ![lt,rt].every(value=>allowedTarget.includes(value))) throw conflict();
    // Verify snapshot bodies against their original fingerprints before a save.
    if (await hash({...local.source,body:journal.sourceAfterBody})!==journal.sourceAfterHash
        || await hash({...local.target,body:journal.targetAfterBody})!==journal.targetAfterHash) throw badJournal();
    const fresh=localPair(journal);
    if (JSON.stringify(writable(fresh.source))!==JSON.stringify(writable(local.source)) || JSON.stringify(writable(fresh.target))!==JSON.stringify(writable(local.target))) throw conflict();
    return {local:fresh,remote,ls,lt,rs,rt};
  }
  async function saveAfter(journal,side) {
    currentJournal(journal);online();
    const latest=localPair(journal)[side],body=journal[side+'AfterBody'];
    if (![journal[side+'BeforeHash'],journal[side+'AfterHash']].includes(await hash(latest)) || await hash({...latest,body})!==journal[side+'AfterHash']) throw conflict();
    currentJournal(journal);
    const fresh=localPair(journal)[side];
    if (JSON.stringify(writable(fresh))!==JSON.stringify(writable(latest))) throw conflict();
    let queued;
    try { queued=repository.save({...fresh,body,updated_at:nowJst(),deleted:0}); }
    catch (_) { throw error(side==='source'?'SOURCE_LOCAL_FAILED':'TARGET_LOCAL_FAILED',side==='source'
      ?'移動先は保存済みですが、元リストの保存に失敗しました。両方に品目が残っています。再開か内容確認を選んでください。'
      :'移動先を端末に保存できませんでした。元の品目は削除していません。'); }
    try { await queued; }
    catch (_) { throw error('QUEUE_PENDING',side==='source'?'移動先は保存済みです。元の更新は送信待ちのため、再開時に同じ内容を確認します。複製が残る場合があります。':'移動先の送信が未完了です。元の品目は削除していません。複製が残る場合があります。'); }
    currentJournal(journal);
    if (await hash(localPair(journal)[side])!==journal[side+'AfterHash']) throw conflict();
    await flushAll();
    if (await pending(journal[side+'Id'])) throw error('SEND_PENDING',side==='source'?'移動先は保存済みですが、元の更新の送信を確認できません。未完了情報を保持しています。複製が残る場合があります。':'移動先の送信を確認できないため、元の品目は削除していません。複製が残る場合があります。');
  }
  function finish(journal) {
    currentJournal(journal);
    try { storage.removeItem(SHOPPING_TRANSFER_KEY); }
    catch (_) { return {...summary(journal),status:'cleanup_pending'}; }
    return {...summary(journal),status:'complete'};
  }
  async function process(journal) {
    if (journal.phase==='complete') return finish(journal);
    online();
    if (journal.phase==='target_pending') {
      let state=await inspect(journal);
      if (state.lt!==journal.targetAfterHash || state.rt!==journal.targetAfterHash || await pending(journal.targetId)) {
        await saveAfter(journal,'target');
        state=await inspect(journal);
      }
      if (state.lt!==journal.targetAfterHash || state.rt!==journal.targetAfterHash || await pending(journal.targetId) || await pending(journal.sourceId)) throw conflict();
      journal=writePhase(journal,'target_confirmed');
    }
    // Recheck target's remote acknowledgment before any source mutation.
    let state=await inspect(journal,{sourceAfter:journal.phase==='source_pending',targetAfter:true});
    if (await pending(journal.targetId)) throw conflict();
    if (journal.phase==='target_confirmed') {
      if (await pending(journal.sourceId)) throw conflict();
      journal=writePhase(journal,'source_pending');
    }
    if (state.ls!==journal.sourceAfterHash || state.rs!==journal.sourceAfterHash || await pending(journal.sourceId)) {
      await saveAfter(journal,'source');
      state=await inspect(journal,{sourceAfter:true,targetAfter:true});
    }
    if (state.ls!==journal.sourceAfterHash || state.rs!==journal.sourceAfterHash || await pending(journal.sourceId) || await pending(journal.targetId)) throw conflict();
    journal=writePhase(journal,'complete');return finish(journal);
  }
  function run(work) {
    if (isBusy()) return Promise.reject(error('BUSY','移動の処理中です。完了までお待ちください。'));
    active.add(storage);
    return Promise.resolve().then(work).catch(failure=>{
      if (failure?.name==='ShoppingTransferError') throw failure;
      const unfinished=readJournal(storage);
      throw error(unfinished?'TRANSFER_PENDING':'REMOTE_UNAVAILABLE',unfinished
        ?'移動は未完了です。移動先に複製が残る場合があります。再開または内容確認を選んでください。'
        :'通信と保存状態を確認できないため、移動を開始しません。');
    }).finally(()=>active.delete(storage));
  }
  function move({sourceId,targetId,fromOffsets,expectedSourceBody}={}) {
    return run(async()=>{
      if (readJournal(storage)) throw error('UNFINISHED','未完了の移動があります。先に再開または内容確認を行ってください。');
      online();
      if (!validId(sourceId)||!validId(targetId)||sourceId===targetId||typeof expectedSourceBody!=='string') throw conflict();
      const initial=pair(repository.loadAll(),sourceId,targetId);
      if (initial.source.body!==expectedSourceBody) throw conflict();
      const next=transferShoppingItems(initial.source.body,initial.target.body,fromOffsets);
      if (!next.count) throw error('EMPTY','移動する品目を選んでください。');
      const [sourceBeforeHash,targetBeforeHash,sourceAfterHash,targetAfterHash]=await Promise.all([
        hash(initial.source),hash(initial.target),hash({...initial.source,body:next.sourceBody}),hash({...initial.target,body:next.targetBody})]);
      // Do not flush stale queued bodies into a newer remote row merely to
      // make the startup comparison appear equal. Compare before any drain.
      const remoteBefore=await remotePair({sourceId,targetId});
      if (await hash(remoteBefore.source)!==sourceBeforeHash || await hash(remoteBefore.target)!==targetBeforeHash) throw conflict();
      // These replay/flush calls drain existing authorized operations only.
      await repository.replay();await flushAll();
      if (await pending(sourceId)||await pending(targetId)) throw conflict();
      const local=pair(repository.loadAll(),sourceId,targetId),remote=await remotePair({sourceId,targetId});
      const current=await Promise.all([hash(local.source),hash(local.target),hash(remote.source),hash(remote.target)]);
      if (current[0]!==sourceBeforeHash||current[2]!==sourceBeforeHash||current[1]!==targetBeforeHash||current[3]!==targetBeforeHash) throw conflict();
      const fresh=pair(repository.loadAll(),sourceId,targetId);
      if (JSON.stringify(writable(fresh.source))!==JSON.stringify(writable(local.source)) || JSON.stringify(writable(fresh.target))!==JSON.stringify(writable(local.target))) throw conflict();
      if (readJournal(storage)) throw error('UNFINISHED','未完了の移動があります。');
      const journal={version:1,id:globalThis.crypto.randomUUID(),phase:'target_pending',sourceId,targetId,fromOffsets:[...fromOffsets],count:next.count,
        sourceBeforeHash,targetBeforeHash,sourceAfterHash,targetAfterHash,sourceAfterBody:next.sourceBody,targetAfterBody:next.targetBody};
      storage.setItem(SHOPPING_TRANSFER_KEY,JSON.stringify(journal));
      return process(journal);
    });
  }
  function resume() { return run(async()=>{ const journal=readJournal(storage);return journal?process(journal):{status:'complete',count:0}; }); }
  function leaveInPlace() {
    if (isBusy()) throw error('BUSY','移動の処理中は終了できません。');
    const journal=readJournal(storage);if (!journal) return {status:'left_in_place',count:0};
    storage.removeItem(SHOPPING_TRANSFER_KEY);
    return {...summary(journal),status:'left_in_place'};
  }
  return {move,resume,getPending,getProtectedIds,isBusy,leaveInPlace};
}
