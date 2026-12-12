// Shopping lists share the memo editor, ruled surface and durable memo transport.
import { createMemoEditor } from './memo/editor.js';
import { bindMemoViewport } from './memo/viewport.js';
import { createShoppingDocument, archiveShoppingLine, restoreShoppingItem } from './shopping/document.js';
import { createShoppingRepository } from './shopping/repository.js';
import { createShoppingTransferRepository } from './shopping/transfer-repository.js';
import { openShoppingMoveDialog } from './shopping/move-dialog.js';
import { enableLongPressReorder, justDragged } from './reorder.js';
import * as store from './store.js';
import * as gas from './gas-client.js';
import * as sync from './sync.js';
import { nowJst, todayYmd } from './date-util.js';
import { toast, showSpinner, hideSpinner } from './toast.js';
import { acquireWorkspaceEdit, releaseWorkspaceEdit, canWorkspaceWrite } from './workspace/session.js';

const state={detailId:null,draft:null,query:''};
let root=null,session=null,listDisposer=null,listDragging=false,listInteracting=false,moveDialog=null,moveOpening=false;
function disposeList(){const dispose=listDisposer;listDisposer=null;dispose?.();}
const RULED_KEY='sth_v3_shopping_ruled';
const storage={getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key)};
const rawRepository=createShoppingRepository({
  storage,
  queue:(op,delay)=>sync.queue(op,delay,{durableRecovery:true}),
});
function assertShoppingWritable(id){if(!canWorkspaceWrite('memo:'+id))throw new Error('この買い物リストはもう片方の画面で編集中です。そちらを閉じてから変更してください。');}
const repository={...rawRepository,
  save(entry,...args){assertShoppingWritable(entry.id);return rawRepository.save(entry,...args);},
  saveMany(entries,...args){entries.forEach(entry=>assertShoppingWritable(entry.id));return rawRepository.saveMany(entries,...args);},
};
const rawTransfers=createShoppingTransferRepository({storage,repository,flushAll:sync.flushAll,pendingKeys:sync.pendingKeys,readRemoteEntries:()=>gas.pullMemoAll('2000-01-01',2000),isOnline:()=>navigator.onLine});
async function withShoppingMoveLease(pair,action){
  if(!pair)return action();
  assertShoppingWritable(pair.sourceId);
  if(pair.sourceId===pair.targetId)throw new Error('移動元と異なるリストを選択してください。');
  if(!acquireWorkspaceEdit('memo:'+pair.targetId))throw new Error('移動先のリストはもう片方の画面で編集中です。そちらを閉じてから移動してください。');
  try{return await action();}finally{releaseWorkspaceEdit('memo:'+pair.targetId);}
}
const transfers={...rawTransfers,
  move:args=>withShoppingMoveLease(args,()=>rawTransfers.move(args)),
  resume:()=>withShoppingMoveLease(rawTransfers.getPending(),()=>rawTransfers.resume()),
  leaveInPlace(){
    const pending=rawTransfers.getPending();
    if(pending){assertShoppingWritable(pending.sourceId);assertShoppingWritable(pending.targetId);}
    return rawTransfers.leaveInPlace();
  },
};
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const uuid=()=>crypto.randomUUID();
const find=id=>repository.loadAll().find(entry=>entry?.id===id)||null;
const current=()=>find(state.detailId)||(state.draft?.id===state.detailId?state.draft:null);
const countItems=text=>String(text).split('\n').filter(line=>/^[☐☑]/.test(line)&&line.replace(/^[☐☑] ?/,'').trim()).length;
function ruled(){try{return(localStorage.getItem(RULED_KEY)??localStorage.getItem('sth_v3_memo_ruled'))!=='0';}catch(_){return true;}}

export function refreshShoppingFromCache(){if(root?.isConnected&&!session&&!state.detailId&&!listDragging&&!listInteracting)paintCards();}
export function renderShoppingTab(container){
  if(disposeSession()===false)return;
  root=container;paint();quietPull();
}
export function disposeShoppingTab(){if(disposeSession()===false)return false;disposeList();root=null;return true;}
function disposeSession(){
  if(moveOpening||moveDialog?.isBusy()||transfers.isBusy()){toast('品目の移動を確認しています。完了までお待ちください。','warn');return false;}
  moveDialog?.close();moveDialog=null;
  if(!session)return true;
  try{const pending=session.persist(true);session.destroy();session=null;pending.catch(error=>toast('保存待ち：'+error.message,'warn'));return true;}
  catch(error){toast(error.message,'warn');return false;}
}
function back(){if(disposeSession()===false)return;state.detailId=null;state.draft=null;paint();}
function paint(){
  if(!root?.isConnected)return;
  disposeList();
  try{if(state.detailId)paintDetail();else paintList();}
  catch(error){root.innerHTML=`<div class="shopping-tab"><p class="shopping-error" role="alert">${escape(error.message)}</p></div>`;}
}
function paintList(){
  root.innerHTML=`<div class="shopping-tab memo-tab">
    <div class="memo-controls"><div class="memo-search-row"><input id="shopping-search" type="search" placeholder="買い物リストを検索" aria-label="買い物リストを検索" value="${escape(state.query)}"></div></div>
    <div class="shopping-lists"></div>
    <button id="shopping-new" class="fab" aria-label="新しい買い物リスト">＋</button>
  </div>`;
  root.querySelector('#shopping-search').addEventListener('input',event=>{state.query=event.target.value;paintCards();});
  root.querySelector('#shopping-new').addEventListener('click',()=>{
    const now=nowJst();state.draft={id:uuid(),entry_type:'shopping',date:todayYmd(),hour_slot:now.slice(11,13),title:'',body:'',tags:'',created_at:now,updated_at:now,deleted:0,archived:0};state.detailId=state.draft.id;paint();
  });
  paintCards();
}
function paintCards(){
  const target=root?.querySelector('.shopping-lists');if(!target||listDragging||listInteracting)return;
  disposeList();
  const rows=repository.loadAll().filter(entry=>entry?.entry_type==='shopping'&&!entry.deleted);
  rows.sort(compareShoppingLists);
  const needle=state.query.trim().toLowerCase();let html='';
  for(const entry of rows){
    let title=entry.title||'買い物リスト',summary='内容を確認できません',search=title;
    try{const doc=createShoppingDocument(entry.body);title=entry.title||doc.text.split('\n').find(line=>line.replace(/^[☐☑] ?/,'').trim())?.replace(/^[☐☑] ?/,'')||title;summary=`買うもの ${countItems(doc.text)} ・ 購入済み ${doc.archived.length}`;search+='\n'+doc.text+'\n'+doc.archived.map(item=>item.text).join('\n');}catch(_){}
    if(needle&&!search.toLowerCase().includes(needle))continue;
    html+=`<button type="button" class="shopping-card" data-shopping-id="${escape(entry.id)}" data-id="${escape(entry.id)}"><strong>${escape(title)}</strong><span>${escape(summary)}</span><small>${escape(entry.date||'')}</small></button>`;
  }
  target.innerHTML=html||'<p class="empty-hint">'+(needle?'一致する買い物リストはありません。':'買い物リストはまだありません。右下の＋から作れます。')+'</p>';
  target.querySelectorAll('[data-shopping-id]').forEach(button=>{
    button.addEventListener('click',()=>{if(justDragged())return;state.detailId=button.dataset.shoppingId;state.draft=null;paint();});
    button.addEventListener('keydown',event=>{
      if(!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key))return;
      event.preventDefault();const ids=[...target.querySelectorAll('[data-shopping-id]')].map(el=>el.dataset.shoppingId),at=ids.indexOf(button.dataset.shoppingId),next=at+(event.key==='ArrowUp'?-1:1);
      if(next<0||next>=ids.length)return;[ids[at],ids[next]]=[ids[next],ids[at]];reorderLists(ids);target.querySelector(`[data-shopping-id="${CSS.escape(button.dataset.shoppingId)}"]`)?.focus({preventScroll:true});
    });
  });
  listDisposer=enableLongPressReorder(target,{itemSelector:'.shopping-card',restoreOnCancel:true,onInteractionStart(){listInteracting=true;},onInteractionEnd(){listInteracting=false;},onDragStart(){listDragging=true;},onDragEnd(){listDragging=false;},onReorder:reorderLists});
}
function compareShoppingLists(a,b){
  const ao=Number(a.sort_order)||0,bo=Number(b.sort_order)||0;
  if(ao&&bo&&ao!==bo)return ao-bo;
  if(ao&&!bo)return -1;if(!ao&&bo)return 1;
  return String(b.updated_at||b.created_at||'').localeCompare(String(a.updated_at||a.created_at||''))||String(a.id).localeCompare(String(b.id));
}
function reorderLists(ids){
  try{
    if(transfers.getPending()||transfers.isBusy())throw new Error('未完了の品目移動があります。リストを開き、先に移動を再開または終了してください。');
    const rows=repository.loadAll().filter(entry=>entry?.entry_type==='shopping'&&!entry.deleted).sort(compareShoppingLists),byId=new Map(rows.map(entry=>[entry.id,entry]));
    if(new Set(ids).size!==ids.length||ids.some(id=>!byId.has(id)))throw new Error('リストが更新されています。もう一度並べ替えてください。');
    const selected=new Set(ids);let index=0;
    const ordered=rows.map(entry=>selected.has(entry.id)?byId.get(ids[index++]):entry);
    if(ordered.every((entry,i)=>entry.id===rows[i].id)){paintCards();return;}
    const changed=ordered.flatMap((entry,i)=>Number(entry.sort_order)===(i+1)*10?[]:[{...entry,sort_order:(i+1)*10,updated_at:nowJst()}]);
    const pending=repository.saveMany(changed);paintCards();pending.catch(error=>toast('並び順は端末に保存済み・送信待ちです：'+error.message,'warn'));
  }catch(error){paintCards();toast(error.message,'warn');}
}
function paintDetail(){
  const initial=current();if(!initial)throw new Error('買い物リストが見つかりません。');
  let doc;
  try{doc=createShoppingDocument(initial.body);}catch(error){root.innerHTML=`<div class="shopping-tab"><button id="shopping-back" class="btn-ghost">← 一覧</button><p class="shopping-error" role="alert">${escape(error.message)}</p></div>`;root.querySelector('#shopping-back').addEventListener('click',back);return;}
  if(!acquireWorkspaceEdit('memo:'+initial.id)){toast('この買い物リストはもう片方の画面で編集中です。そちらを閉じてから開いてください。','warn');state.detailId=null;state.draft=null;paintList();return;}
  root.innerHTML=`<section class="memo-detail shopping-detail" aria-label="買い物リスト">
    <div class="memo-detail-header shopping-detail-header"><button id="shopping-back" class="btn-back">← 一覧</button><span class="memo-detail-time">買い物リスト</span><button id="shopping-move" class="memo-tool">品目を移動</button></div>
    <input id="shopping-title" class="memo-detail-title-input" value="${escape(initial.title)}" placeholder="リスト名（任意）" aria-label="買い物リスト名" autocomplete="off">
    <div class="shopping-tools"><button id="shopping-active" class="memo-tool" aria-pressed="true">買うもの</button><button id="shopping-completed" class="memo-tool" aria-pressed="false">購入済み</button><button id="shopping-lines" class="memo-tool" aria-pressed="${ruled()}">${ruled()?'罫線あり':'罫線なし'}</button><button id="shopping-undo" class="memo-tool" disabled>元に戻す</button></div>
    <div class="memo-wrap"><div id="shopping-editor" class="memo-editor-host"></div></div>
    <div class="shopping-archive" hidden></div>
    <p class="shopping-status" role="status" aria-live="polite">チェックした品目は購入済みに移ります。</p>
  </section>`;
  const detail=root.querySelector('.shopping-detail'),host=detail.querySelector('#shopping-editor'),titleInput=detail.querySelector('#shopping-title');
  let text=doc.text,archived=doc.archived,title=initial.title||'',lastBody=initial.body,lastTitle=title,entry=initial,active=true,composing=false,timer=0,retry=false,lastEditAt=0,lastKind='',saveRevision=0,wasSaved=!!find(initial.id);
  const undo=[],redo=[];let editor;
  const snapshot=()=>({text,archived});
  const changed=(a,b)=>a.text!==b.text||JSON.stringify(a.archived)!==JSON.stringify(b.archived);
  const pushHistory=(old,kind)=>{const time=Date.now();if(kind!=='typing'||lastKind!==kind||time-lastEditAt>650){undo.push(old);if(undo.length>100)undo.shift();}lastEditAt=time;lastKind=kind;redo.length=0;};
  const status=message=>{if(active)detail.querySelector('.shopping-status').textContent=message;};
  const transferLocked=()=>transfers.getProtectedIds().has(entry.id);
  const editingLocked=()=>moveOpening||transfers.isBusy()||transferLocked();
  function refreshTransferState(){
    if(!active)return;
    const latest=find(entry.id);
    if(latest&&latest.body!==lastBody){
      const updatedDoc=createShoppingDocument(latest.body);doc=updatedDoc;text=doc.text;archived=doc.archived;lastBody=latest.body;lastTitle=latest.title||'';title=lastTitle;entry=latest;state.draft=latest;titleInput.value=title;retry=false;undo.length=0;redo.length=0;editor.replaceText(text);
    }
    const locked=editingLocked();host.inert=locked;titleInput.disabled=locked;detail.dataset.transferLocked=String(locked);
    detail.querySelector('#shopping-move').textContent=transfers.getPending()?'移動を再開':'品目を移動';
    if(moveOpening||transfers.isBusy())status('品目を移動する前の保存を確認しています。');
    else if(locked)status('品目の移動が未完了です。「移動を再開」から続けてください。');
    else if(latest?.body!==initial.body)status('チェックした品目は購入済みに移ります。');
    paintArchive();paintTools();
  }
  function persist(force=false,next=snapshot()){
    clearTimeout(timer);
    if(transfers.isBusy()||transferLocked())return Promise.resolve();
    if(!force&&(composing||editor?.isComposing()))return Promise.resolve();
    const stored=find(entry.id);
    if(wasSaved&&!stored)throw new Error('保存先のリストが見つからないため、変更を保留します。');
    const latest=stored||entry;
    if(latest.deleted)throw new Error('削除されたリストには保存しません。');
    const body=doc.serialize(next.text,doc.atts,next.archived);
    if(!retry&&body===lastBody&&title===lastTitle)return Promise.resolve();
    if(!find(entry.id)&&!title&&body==='')return Promise.resolve();
    const saved={...latest,entry_type:'shopping',body,title,updated_at:nowJst(),deleted:0};
    const pending=repository.save(saved); // Cache write completes synchronously before the editor can remove a row.
    const revision=++saveRevision;lastBody=body;lastTitle=title;entry=saved;state.draft=saved;retry=false;wasSaved=true;
    return pending.catch(error=>{if(saveRevision===revision)retry=true;throw error;});
  }
  const report=promise=>promise.catch(error=>{status('端末に保存済み・送信待ちです。');toast('保存待ち：'+error.message,'warn');});
  function schedule(){clearTimeout(timer);if(composing||editor?.isComposing())return;timer=setTimeout(()=>{try{report(persist());}catch(error){status(error.message);toast(error.message,'warn');}},700);}
  function apply(next,{kind='action',history=true}={}){
    const old=snapshot();if(!changed(old,next))return false;
    const pending=persist(true,next); // Serialization/quota errors leave both the source line and archive untouched.
    if(history)pushHistory(old,kind);
    text=next.text;archived=next.archived;editor.replaceText(text);paintArchive();paintTools();report(pending);return true;
  }
  function undoAction(){if(!undo.length||editingLocked())return;const previous=undo.at(-1),before=snapshot();try{if(apply(previous,{history:false})){undo.pop();redo.push(before);lastKind='';paintTools();status('元に戻しました。');}}catch(error){status(error.message);toast(error.message,'warn');}}
  function redoAction(){if(!redo.length||editingLocked())return;const next=redo.at(-1),before=snapshot();try{if(apply(next,{history:false})){redo.pop();undo.push(before);lastKind='';paintTools();status('やり直しました。');}}catch(error){status(error.message);toast(error.message,'warn');}}
  editor=createMemoEditor(host,{
    text,ruled:ruled(),checklistOnly:true,label:'買い物リスト本文',hint:'買うものを入力',historyHandlers:{undo:undoAction,redo:redoAction},
    onChange(value){if(editingLocked()){editor.replaceText(text);return;}pushHistory(snapshot(),'typing');text=value;paintTools();schedule();},
    onCompositionChange(value){composing=value;if(value)clearTimeout(timer);else schedule();},
    onCheck(line){if(composing||editor.isComposing()||editingLocked())return;try{const next=archiveShoppingLine(text,archived,line.from,{id:uuid(),completedAt:nowJst()});if(apply(next))status('購入済みに移しました。「元に戻す」で戻せます。');}catch(error){status(error.message);toast(error.message,'warn');}},
  });
  function paintTools(){if(!active)return;detail.querySelector('#shopping-active').textContent=`買うもの ${countItems(text)}`;detail.querySelector('#shopping-completed').textContent=`購入済み ${archived.length}`;detail.querySelector('#shopping-undo').disabled=!undo.length||editingLocked();}
  function paintArchive(){
    if(!active)return;const box=detail.querySelector('.shopping-archive');box.innerHTML=archived.length?archived.slice().reverse().map(item=>`<div class="shopping-archive-item"><div><span>${escape(item.text)}</span><small>${escape(item.completed_at)}</small></div><button class="btn-ghost" data-shopping-restore="${escape(item.id)}" ${editingLocked()?'disabled':''}>戻す</button></div>`).join(''):'<p class="empty-hint">購入済みの品目はありません。</p>';
    box.querySelectorAll('[data-shopping-restore]').forEach(button=>button.addEventListener('click',()=>{if(editingLocked())return;try{if(apply(restoreShoppingItem(text,archived,button.dataset.shoppingRestore)))status('買うものへ戻しました。');}catch(error){status(error.message);toast(error.message,'warn');}}));
  }
  function showArchive(value){detail.querySelector('.memo-wrap').hidden=value;detail.querySelector('.shopping-archive').hidden=!value;detail.querySelector('#shopping-active').setAttribute('aria-pressed',String(!value));detail.querySelector('#shopping-completed').setAttribute('aria-pressed',String(value));if(value){const focused=globalThis.document.activeElement;if(host.contains(focused))focused.blur();}paintArchive();}
  detail.querySelector('#shopping-back').addEventListener('click',back);
  titleInput.addEventListener('input',()=>{if(editingLocked())return;title=titleInput.value;schedule();});
  detail.querySelector('#shopping-move').addEventListener('click',async()=>{
    if(moveOpening||moveDialog||composing||editor.isComposing())return;
    moveOpening=true;detail.querySelector('#shopping-move').disabled=true;
    try{
      const saving=persist(true);
      refreshTransferState();
      await saving;
      if(!transfers.getPending())await sync.flushAll();
      if(!active)return;
      moveDialog=openShoppingMoveDialog({sourceId:entry.id,sourceBody:find(entry.id)?.body||lastBody,lists:repository.loadAll().filter(row=>row?.entry_type==='shopping'&&!row.deleted),transfer:transfers,onChange:refreshTransferState,onClose(){moveDialog=null;refreshTransferState();}});
    }catch(error){status(error.message);toast(error.message,'warn');}
    finally{moveOpening=false;if(active){detail.querySelector('#shopping-move').disabled=false;refreshTransferState();}}
  });
  detail.querySelector('#shopping-active').addEventListener('click',()=>showArchive(false));
  detail.querySelector('#shopping-completed').addEventListener('click',()=>showArchive(true));
  detail.querySelector('#shopping-undo').addEventListener('click',undoAction);
  detail.querySelector('#shopping-lines').addEventListener('click',event=>{const next=event.currentTarget.getAttribute('aria-pressed')!=='true';editor.setRuled(next);event.currentTarget.setAttribute('aria-pressed',String(next));event.currentTarget.textContent=next?'罫線あり':'罫線なし';try{localStorage.setItem(RULED_KEY,next?'1':'0');}catch(_){}});
  const cleanViewport=bindMemoViewport(detail);
  const onLeave=()=>{try{report(persist(true));}catch(error){status(error.message);}};
  const onVisibility=()=>{if(globalThis.document.visibilityState==='hidden')onLeave();};
  window.addEventListener('pagehide',onLeave);globalThis.document.addEventListener('visibilitychange',onVisibility);
  session={id:entry.id,persist,destroy(){active=false;clearTimeout(timer);cleanViewport();window.removeEventListener('pagehide',onLeave);globalThis.document.removeEventListener('visibilitychange',onVisibility);editor.destroy();releaseWorkspaceEdit('memo:'+entry.id);}};
  paintTools();paintArchive();refreshTransferState();
}
function revisions(){return new Map(repository.loadAll().map(entry=>[entry.id,sync.revision('memo:'+entry.id)]));}
async function pull(){
  const baseline=revisions();await repository.replay();await sync.flushAll().catch(()=>{});
  const result=await gas.pullMemoAll('2000-01-01',2000);
  if(!Array.isArray(result?.entries)||result.entries.some(entry=>!entry||typeof entry.id!=='string'))throw new Error('受信したリストの形式を確認できません。保存内容は変更していません。');
  const protectedKeys=await sync.pendingKeys();for(const id of [...repository.getProtectedIds(),...transfers.getProtectedIds()])protectedKeys.add('memo:'+id);
  const local=repository.loadAll(),keep=local.filter(entry=>protectedKeys.has('memo:'+entry.id)||sync.revision('memo:'+entry.id)!==(baseline.get(entry.id)||0)||session?.id===entry.id),ids=new Set(keep.map(entry=>entry.id));
  store.saveMemoAll([...keep,...result.entries.filter(entry=>!ids.has(entry.id)&&!protectedKeys.has('memo:'+entry.id)&&sync.revision('memo:'+entry.id)===(baseline.get(entry.id)||0))]);
}
async function quietPull(){try{await pull();if(root?.isConnected&&!state.detailId)paintCards();}catch(error){console.warn('shopping sync deferred:',error.message);}}
export async function pullAndRender(quiet=false){const target=root;if(!quiet)showSpinner();try{if(session)await session.persist(true);await pull();if(root===target&&root?.isConnected&&!state.detailId)paintCards();if(!quiet)toast('最新化しました'+await sync.pendingNote(),'success');}catch(error){if(!quiet)toast('取得待ち：'+error.message,'warn');else console.warn('shopping sync deferred:',error.message);}finally{if(!quiet)hideSpinner();}}
