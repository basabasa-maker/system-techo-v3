import {createJournalRepository,journalTiming,JOURNAL_PREFIX,encryptJournalBackup,decryptJournalBackup} from './model.js';
import {acquireWorkspaceEdit,releaseWorkspaceEdit,canWorkspaceWrite} from '../workspace/session.js';

const repository=createJournalRepository();
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dateLabel=value=>new Date(value).toLocaleString('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const micIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg>';
const pauseIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>';
const resumeIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 4 12 8-12 8Z"/></svg>';
const saveIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 12 5 5L20 6"/></svg>';
const prepareIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/></svg>';
const unavailableMic='この画面からiPhoneの専用マイクへ接続できていません。手帳画面だけの更新では音声機能は追加されません。アプリ本体の接続・更新確認が必要です。文字入力した内容は保存できます。';

let host=null,editor=null,search='',activeRequest=null,speechBusy=false,archiveBusy=false,waitForFinal=null;
const watched=new Map();let clock=null,stopPromise=null;
function api(){return window.__sthJournalSpeech;}
const speechMessage=code=>({speech_permission:'音声認識が許可されていません。iPhoneの設定でバサバサ手帳の音声認識を許可してください。',microphone_permission_or_inactive:'マイクを使えません。アプリを開いた状態で、iPhoneの設定からマイクの許可を確認してください。',busy_or_inactive:'別の音声入力が動作中か、アプリが非表示です。アプリを開き直し、一時停止してから始めてください。',finalization_timeout:'音声の確定に時間がかかったため、ここまでに読み取った文章を残しました。末尾を確認してください。',finalization_failed:'音声の最後を確定できませんでした。読み取れた文章を残しています。末尾を確認してください。',model_missing:'日本語の音声認識データを準備してください。',unsupported:'この端末は日本語の端末内音声認識に対応していません。',unsupported_os:'この音声入力にはiOS 26以降が必要です。',microphone_denied:'マイクの使用が許可されていません。iPhoneの設定でバサバサ手帳のマイクを許可してください。',speech_denied:'音声認識が許可されていません。iPhoneの設定で音声認識を許可してください。',busy:'音声入力を別の画面で使っています。そちらを停止してから始めてください。'}[code]||'音声入力を継続できませんでした。ここまでの文章は残しています。');
function status(message,error=false){const node=host?.querySelector('.journal-status');if(node){node.textContent=message;node.classList.toggle('journal-error',error);}}
function busyMarker(){if(editor?.element)editor.element.dataset.journalBusy=String(speechBusy||!!editor?.preparing);}
function saveDraft(){if(!editor||editor.saved)return;editor.draft.text=editor.field.value;repository.saveDraft(editor.draft);editor.dirty=false;}
function monitor(draft){watched.set(draft.id,draft);if(!clock)clock=setInterval(tick,1000);tick();}
function tick(){
 for(const [id,watchedDraft]of watched){
  let draft=watchedDraft;
  if(editor?.draft.id!==id){try{const latest=repository.drafts().find(x=>x.id===id);if(!latest){watched.delete(id);continue;}draft=latest;watched.set(id,draft);}catch{continue;}}
  const timing=journalTiming(draft);if(editor?.draft.id===id){const node=editor.element.querySelector('.journal-time');if(node){const seconds=Math.floor(timing.elapsed/1000);node.textContent=timing.started?`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`:'00:00';}}
  let visible=!window.frameElement?.hidden;try{if(window.parent!==window&&window.parent.document.querySelector('.modal-backdrop'))visible=false;}catch{}
  if(visible&&timing.due&&canWorkspaceWrite('journal:'+draft.id)&&document.visibilityState!=='hidden'&&!document.querySelector('.modal-backdrop')){
   try{if(repository.claimReminder(draft))showReminder(draft);}catch(error){status('10分経ちました。通知状態を保存できませんでした：'+error.message,true);}
  }
  if(draft.reminded&&editor?.draft.id!==id)watched.delete(id);
 }
 if(!watched.size&&clock){clearInterval(clock);clock=null;}
}
function showReminder(draft){
 const overlay=document.createElement('div');overlay.className='modal-backdrop journal-reminder';
 overlay.innerHTML='<section class="modal" role="dialog" aria-modal="true" aria-label="10分経ちました" tabindex="-1"><header>10分経ちました</header><div class="modal-body"><p>ここで区切りにしますか？ このまま話し続けることもできます。</p><p role="status"></p></div><footer><button type="button" class="btn-ghost" data-continue>続ける</button><button type="button" class="btn-primary" data-finish>完了して保存</button></footer></section>';
 const finish=overlay.querySelector('[data-finish]');if(editor?.draft.id!==draft.id){finish.remove();overlay.querySelector('[data-continue]').textContent='閉じる';overlay.querySelector('.modal-body p').textContent='ジャーナリングを始めて10分経ちました。区切る場合は、途中の原稿を開いて保存してください。';}
 const prior=document.activeElement;
 const close=()=>{overlay.remove();if(prior?.isConnected)prior.focus({preventScroll:true});};
 overlay.querySelector('[data-continue]').onclick=close;
 if(finish.isConnected||finish.parentNode)finish.onclick=async()=>{
  const button=finish;button.disabled=true;
  try{if(editor?.draft.id===draft.id){await stopSpeech();saveDraft();repository.complete(editor.draft);editor.saved=true;closeEditor();}else throw Error('原稿を開き直してから保存してください。');watched.delete(draft.id);close();renderList();}
  catch(error){overlay.querySelector('[role="status"]').textContent=error.message;button.disabled=false;}
 };
 overlay.addEventListener('keydown',event=>{if(event.key==='Escape')close();if(event.key==='Tab'){event.preventDefault();const target=document.activeElement===overlay.querySelector('[data-continue]')?overlay.querySelector('[data-finish]')||overlay.querySelector('[data-continue]'):overlay.querySelector('[data-continue]');target.focus();}});
 document.body.append(overlay);overlay.querySelector('[role="dialog"]').focus({preventScroll:true});
}
function updateControls(){
 if(!editor)return;busyMarker();
 editor.field.readOnly=speechBusy;
 const mic=editor.element.querySelector('[data-mic]');mic.disabled=speechBusy||!!editor.preparing||!!editor.finishing;
 const label=editor.draft.startedAt?'話すのを再開':'話し始める';
 mic.innerHTML=editor.draft.startedAt?resumeIcon:micIcon;mic.setAttribute('aria-label',label);mic.title=label;
 mic.setAttribute('aria-describedby','journal-speech-status');
 editor.element.querySelector('[data-pause]').disabled=!speechBusy;
 editor.element.querySelector('[data-finish]').disabled=!!editor.finishing||!!editor.preparing;
}
function applyTranscript(detail){
 if(!editor||!activeRequest||detail?.requestId!==activeRequest.id||activeRequest.record!==editor.draft.id)return;
 if(typeof detail.text==='string'&&detail.text){editor.field.value=activeRequest.base+(activeRequest.base&&!activeRequest.base.endsWith('\n')?'\n':'')+detail.text;editor.dirty=true;try{saveDraft();status('話した内容を端末に保存中です。');}catch(error){status('端末保存に失敗しました。画面の文章をコピーして残してください：'+error.message,true);}}
 if(detail.type==='error'){activeRequest.error=detail.code||'recognition_failed';status(speechMessage(detail.code),true);}
 if(detail.type==='final'){
  const reason=detail.reason,hadError=activeRequest.error;speechBusy=false;activeRequest=null;waitForFinal?.();waitForFinal=null;
  try{saveDraft();if(reason==='background')status('アプリを離れたため音声入力を一時停止しました。再開できます。');else if(hadError)status(speechMessage(hadError),true);else if(!detail.code)status('一時停止しました。文章は端末に保存しています。');}catch(error){status(error.message,true);}
  updateControls();
 }
}
window.addEventListener('system-techo-journal-speech',event=>applyTranscript(event.detail));
async function startSpeech(){
 if(!editor||speechBusy||editor.finishing||editor.preparing)return;
 if(!api()){status(unavailableMic,true);return;}
 if(editor.modelReady===false){status(editor.modelCode==='model_missing'?'下向き矢印のアイコンで日本語の認識データを準備してから、マイクを押してください。':speechMessage(editor.modelCode),true);return;}
 const requestId=crypto.randomUUID();
 try{saveDraft();repository.startTimer(editor.draft);monitor(editor.draft);}catch(error){status(error.message,true);return;}
 activeRequest={id:requestId,record:editor.draft.id,base:editor.field.value};speechBusy=true;updateControls();status('マイクと端末内の文字起こしを準備しています…');
 try{await api().start(requestId);if(activeRequest?.id===requestId)status('音声入力中です。話した内容をそのまま文字にしています。');}
 catch(error){if(activeRequest?.id!==requestId)return;activeRequest=null;speechBusy=false;waitForFinal?.();waitForFinal=null;updateControls();status(speechMessage(error.message),true);}
}
async function stopSpeech(){
 if(stopPromise)return stopPromise;
 if(!activeRequest)return;
 const id=activeRequest.id;
 stopPromise=(async()=>{
  let timer,finish;
  try{
   const final=new Promise((resolve,reject)=>{finish=resolve;waitForFinal=resolve;timer=setTimeout(()=>reject(Error('音声入力の終了を確認できませんでした。「一時停止」をもう一度押してください。文章は残しています。')),10000);});
   try{await Promise.all([api().stop(id),final]);}
   catch(error){
    if(String(error.message).includes('not_owner')&&activeRequest?.id===id){speechBusy=false;activeRequest=null;saveDraft();updateControls();return;}
    throw error;
   }
  }finally{clearTimeout(timer);if(waitForFinal===finish)waitForFinal=null;}
 })();
 try{return await stopPromise;}finally{stopPromise=null;}
}

function closeEditor(){if(!editor)return;releaseWorkspaceEdit(editor.lease);editor=null;}
async function leaveEditor(){
 if(!editor)return true;if(speechBusy||editor.preparing){status('一時停止してから一覧に戻ってください。');return false;}
 try{saveDraft();closeEditor();renderList();return true;}catch(error){status(error.message,true);return false;}
}
function openEditor(draft,saved=null){
 if(editor||archiveBusy)return;
 const lease='journal:'+(draft.editOf?.id||draft.id);
 if(!acquireWorkspaceEdit(lease)){status('この記録はもう一方の画面で開いています。',true);return;}
 const element=document.createElement('section');element.className='journal-editor';
 element.innerHTML=`<div class="journal-editor-header"><button type="button" class="btn-ghost" data-back>‹ 一覧</button><time>${escape(dateLabel(draft.createdAt))}</time><span class="journal-time" aria-label="最初のマイク開始からの経過時間">00:00</span></div><p id="journal-speech-status" class="journal-status" role="status" aria-live="polite"></p><textarea class="journal-text" aria-label="ジャーナリングの本文" placeholder="思ったことを自由に話してください。文字でも入力できます。" spellcheck="false"></textarea><div class="journal-mic-controls"><button type="button" class="btn-primary journal-icon-button" data-mic aria-label="話し始める" title="話し始める">${micIcon}</button><button type="button" class="btn-ghost journal-icon-button" data-prepare hidden aria-label="日本語の音声認識を準備" title="日本語の音声認識を準備">${prepareIcon}</button><button type="button" class="btn-ghost journal-icon-button" data-pause disabled aria-label="一時停止" title="一時停止">${pauseIcon}</button><button type="button" class="btn-primary journal-icon-button" data-finish aria-label="完了して保存" title="完了して保存">${saveIcon}</button></div><p class="journal-caption">音声ファイルは保存しません。10分は最初のマイク開始から数え、一時停止してもリセットしません。</p>`;
 host.replaceChildren(element);editor={element,draft,lease,field:element.querySelector('textarea'),dirty:false,saved:false,previous:saved};editor.field.value=draft.text;
 editor.field.addEventListener('input',()=>{editor.dirty=true;try{saveDraft();status('原稿を端末に保存しました。');}catch(error){status('端末に保存できません。文章はこの画面に残しています：'+error.message,true);}});
 element.querySelector('[data-back]').onclick=leaveEditor;
 element.querySelector('[data-mic]').onclick=startSpeech;
 element.querySelector('[data-pause]').onclick=async()=>{try{await stopSpeech();}catch(error){status(error.message,true);}};
 element.querySelector('[data-finish]').onclick=async()=>{
  if(!editor||editor.finishing)return;editor.finishing=true;updateControls();
  try{await stopSpeech();saveDraft();repository.complete(editor.draft);editor.saved=true;watched.delete(editor.draft.id);closeEditor();renderList();status('保存しました。');}
  catch(error){if(editor){editor.finishing=false;updateControls();status(error.message,true);}}
 };
 updateControls();if(draft.startedAt&&!saved)monitor(draft);
 function capabilities(result){
  if(!element.isConnected)return;
  editor.modelReady=result?.available!==false&&result?.supported!==false;editor.modelCode=result?.code;
  const prepare=element.querySelector('[data-prepare]');prepare.hidden=result?.code!=='model_missing'||!api()?.prepare;
  updateControls();
  if(editor.modelReady)status('マイクのアイコンで話し始めます。一時停止は2本線、保存はチェックのアイコンです。最初の開始から10分でお知らせします。');
  else status(result?.code==='model_missing'?'初回は下向き矢印のアイコンで日本語の認識データを準備してください。発話は送信しません。':speechMessage(result?.code),true);
 }
 element.querySelector('[data-prepare]').onclick=async()=>{
  if(!editor||editor.preparing)return;
  editor.preparing=true;updateControls();element.querySelector('[data-prepare]').disabled=true;status('日本語の認識データを準備しています…');
  try{capabilities(await api().prepare());}catch(error){status('認識データを準備できませんでした。通信を確認して再度お試しください。',true);}
  finally{if(editor?.element===element){editor.preparing=false;element.querySelector('[data-prepare]').disabled=false;updateControls();}}
 };
 if(!api())status(unavailableMic,true);
 else api().capabilities().then(capabilities).catch(error=>{if(element.isConnected)status(error.message,true);});
}
function openSaved(value){
 // Edit in a separate recoverable draft. The original revision remains immutable.
 const draft=repository.newDraft();draft.text=value.text;draft.editOf={id:value.id,revision:value.revision};repository.saveDraft(draft);
 openEditor(draft,value);
}
function renderList(){
 if(!host?.isConnected||editor)return;
 try{
 const records=repository.entries(),drafts=repository.drafts().filter(x=>x.text||x.startedAt);
 const filtered=records.filter(x=>!search||x.text.toLocaleLowerCase('ja').includes(search.toLocaleLowerCase('ja'))||dateLabel(x.createdAt).includes(search));
 host.innerHTML=`<section class="journal-list"><div class="journal-toolbar"><h2>ジャーナリング</h2><button type="button" class="btn-primary journal-icon-button" data-new aria-label="新しく始める" title="新しく始める">${micIcon}</button></div><p class="journal-caption">右上のマイクのアイコンで入力画面を開きます。入力画面のマイクで話し始め、チェックのアイコンで日時を付けて保存します。</p><label class="journal-search">記録を検索<input type="search" aria-label="ジャーナリングを検索" placeholder="言葉・日時で検索" value="${escape(search)}"></label><p class="journal-status" role="status" aria-live="polite"></p><div class="journal-drafts">${drafts.length?'<h3>途中の原稿</h3>':''}${drafts.map(d=>`<button type="button" class="journal-card" data-draft="${escape(d.id)}"><time>${escape(dateLabel(d.createdAt))}</time><span>${escape(d.text.slice(0,180)||'音声入力を再開できます')}</span><small>原稿を再開</small></button>`).join('')}</div><div class="journal-entries">${filtered.map(d=>`<button type="button" class="journal-card" data-entry="${escape(d.id)}"><time>${escape(dateLabel(d.createdAt))}</time><span>${escape(d.text.slice(0,220))}</span></button>`).join('')||'<p class="journal-empty">'+(search?'一致する記録はありません。':'まだ記録はありません。右上のマイクのアイコンから始めてください。')+'</p>'}</div><details class="journal-backup-details"><summary>バックアップ・復元</summary><p>Googleの自動バックアップには含まれません。暗号化したファイルを「ファイル」に保存できます。パスフレーズを失うと復元できません。</p><button type="button" class="btn-ghost" data-backup>暗号化バックアップ</button></details></section>`;
 host.querySelector('[data-new]').onclick=()=>{try{openEditor(repository.newDraft());}catch(error){status(error.message,true);}};
 host.querySelector('[type="search"]').addEventListener('input',event=>{const value=event.target.value,start=event.target.selectionStart;search=value;renderList();const field=host.querySelector('[type="search"]');field.focus({preventScroll:true});try{field.setSelectionRange(start,start);}catch{}});
 host.querySelectorAll('[data-draft]').forEach(button=>button.onclick=()=>{try{const draft=drafts.find(x=>x.id===button.dataset.draft);openEditor(draft);}catch(error){status(error.message,true);}});
 host.querySelectorAll('[data-entry]').forEach(button=>button.onclick=()=>{try{openSaved(records.find(x=>x.id===button.dataset.entry));}catch(error){status(error.message,true);}});
 host.querySelector('[data-backup]').onclick=openBackup;
 const list=host.querySelector('.journal-list');
 if(!api())status(unavailableMic,true);
 else api().capabilities().then(result=>{
  if(!list.isConnected||editor)return;
  if(result?.code==='model_missing')status('初回準備が必要です。右上のマイクで入力画面を開き、下向き矢印のアイコンから日本語の認識データを準備してください。');
  else if(result?.available===false||result?.supported===false)status(speechMessage(result?.code),true);
 }).catch(()=>{if(list.isConnected&&!editor)status('マイクの利用状態を確認できませんでした。右上のマイクのアイコンから入力画面を開いて確認できます。',true);});
 }catch(error){host.innerHTML='<section class="journal-list"><h2>ジャーナリング</h2><p class="journal-status journal-error" role="alert"></p></section>';status(error.message,true);}
}
function openBackup(){
 if(archiveBusy||document.querySelector('.journal-backup'))return;
 const overlay=document.createElement('div');overlay.className='modal-backdrop journal-backup';overlay.innerHTML='<section class="modal" role="dialog" aria-modal="true" aria-label="ジャーナリングの暗号化バックアップ" tabindex="-1"><header>暗号化バックアップ</header><div class="modal-body"><p>本文と途中の原稿を暗号化します。パスフレーズは記録・送信しません。別の安全な場所で保管してください。</p><label>パスフレーズ（12文字以上）<input type="password" autocomplete="new-password" aria-label="バックアップのパスフレーズ"></label><label>確認用<input type="password" autocomplete="new-password" aria-label="パスフレーズを再入力"></label><button type="button" class="btn-primary" data-export>暗号化してファイルに保存</button><hr><label>復元する暗号化ファイル<input type="file" accept="application/json,.json" aria-label="復元する暗号化ファイル"></label><button type="button" class="btn-ghost" data-import>ファイルから復元</button><p role="status" aria-live="polite"></p><p class="journal-caption">復元時は既存の記録を上書きしません。自動クラウド保存はまだ有効ではありません。</p></div><footer><button type="button" class="btn-ghost" data-close>閉じる</button></footer></section>';
 const passwords=overlay.querySelectorAll('[type="password"]'),message=overlay.querySelector('[role="status"]');
 const setBusy=value=>{archiveBusy=value;overlay.dataset.journalBusy=String(value);overlay.querySelectorAll('input,button').forEach(x=>x.disabled=value);};
 const close=()=>{if(archiveBusy)return;passwords.forEach(x=>x.value='');overlay.remove();};
 const password=()=>{if(passwords[0].value!==passwords[1].value)throw Error('確認用のパスフレーズが一致しません。');return passwords[0].value;};
 overlay.querySelector('[data-export]').onclick=async()=>{
  setBusy(true);message.textContent='暗号化しています…';
  try{const file=await encryptJournalBackup(repository.snapshot(),password());const url=URL.createObjectURL(new Blob([JSON.stringify(file)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='basabasa-journal-encrypted-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);message.textContent='暗号化ファイルの保存を開きました。保存先にファイルがあることを確認してください。';}
  catch(error){message.textContent=error.message;}finally{setBusy(false);}
 };
 overlay.querySelector('[data-import]').onclick=async()=>{
  setBusy(true);message.textContent='復元内容を確認しています…';
  try{const file=overlay.querySelector('[type="file"]').files[0];if(!file||file.size>24000000)throw Error('24MB以内の暗号化ファイルを選んでください。');const archive=await decryptJournalBackup(JSON.parse(await file.text()),password());const count=repository.restore(archive);message.textContent=`復元しました（追加 ${count} 件）。既存の記録は保持しています。`;renderList();}
  catch(error){message.textContent=error.message;}finally{setBusy(false);}
 };
 overlay.querySelector('[data-close]').onclick=close;overlay.addEventListener('keydown',event=>{if(event.key==='Escape')close();if(event.key==='Tab'){const fields=[...overlay.querySelectorAll('input,button')].filter(x=>!x.disabled);if(!fields.length)return;const first=fields[0],last=fields.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}});document.body.append(overlay);overlay.querySelector('[role="dialog"]').focus({preventScroll:true});
}
export function renderJournalTab(container){host=container;renderList();}
export function refreshJournalTab(){if(editor){try{saveDraft();status('原稿は端末に保存しています。');}catch(error){status(error.message,true);}return;}renderList();}
export function disposeJournalTab(){if(archiveBusy||speechBusy||editor?.preparing){status('音声入力を一時停止してから、タブを切り替えてください。');return false;}if(editor){try{saveDraft();closeEditor();}catch(error){status(error.message,true);return false;}}host=null;return true;}
window.addEventListener('storage',event=>{if(event.key?.startsWith(JOURNAL_PREFIX)&&!editor&&!archiveBusy)renderList();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){if(editor)try{saveDraft();}catch{}if(activeRequest)stopSpeech().catch(()=>{});}else tick();});
window.addEventListener('pagehide',()=>{if(editor)try{saveDraft();}catch{}});
