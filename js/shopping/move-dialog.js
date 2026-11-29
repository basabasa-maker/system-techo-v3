// Native form controls select existing shopping rows; the editor stays unchanged.
import { createShoppingDocument } from './document.js';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

export function openShoppingMoveDialog({sourceId, sourceBody, lists, transfer, onChange = () => {}, onClose = () => {}}) {
  const doc = createShoppingDocument(sourceBody);
  transfer.getPending(); // Fail before mounting if recovery information is corrupt.
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop shopping-move-backdrop';
  backdrop.innerHTML = `<section class="modal shopping-move-dialog" role="dialog" aria-modal="true" aria-labelledby="shopping-move-heading">
    <header><h3 id="shopping-move-heading">品目を別のリストへ移動</h3></header>
    <div class="modal-body"><div id="shopping-move-form"></div><div id="shopping-move-pending" hidden></div><p id="shopping-move-progress" role="status" hidden>保存先を確認しています。完了するまでお待ちください。</p><p class="shopping-move-error" role="alert" hidden></p></div>
    <footer><button id="shopping-move-close" class="btn-ghost">キャンセル</button><button id="shopping-move-submit" class="btn-primary">移動</button><button id="shopping-move-resume" class="btn-primary" hidden>移動を再開</button></footer>
  </section>`;
  const shell = document.getElementById('app-shell'), wasInert = shell?.inert, previous = document.activeElement;
  document.body.appendChild(backdrop);
  if(shell) shell.inert = true;
  let busy = false, closed = false;
  const form = backdrop.querySelector('#shopping-move-form'), pendingBox = backdrop.querySelector('#shopping-move-pending');
  const errorBox = backdrop.querySelector('.shopping-move-error'), submit = backdrop.querySelector('#shopping-move-submit'), resume = backdrop.querySelector('#shopping-move-resume'), closeButton = backdrop.querySelector('#shopping-move-close');
  const title = id => lists.find(entry => entry.id === id)?.title || '買い物リスト';
  let offset = 0;
  const rows = doc.text.split('\n').flatMap(line => {
    const from = offset; offset += line.length + 1;
    const label = line.replace(/^[☐☑] ?/, '');
    return /^[☐☑]/.test(line) && label.trim() ? [{from, label}] : [];
  });
  const targets = lists.filter(entry => entry.id !== sourceId && entry.entry_type === 'shopping' && !entry.deleted);
  form.innerHTML = `<p>移動する品目と移動先を選んでください。</p><div class="shopping-move-choices">${rows.map(row => `<label class="shopping-move-choice"><input type="checkbox" value="${row.from}"><span>${esc(row.label)}</span></label>`).join('') || '<p>移動できる品目がありません。</p>'}</div>
    <label class="shopping-move-destination">移動先<select id="shopping-move-target"><option value="">リストを選択</option>${targets.map(entry => `<option value="${esc(entry.id)}">${esc(entry.title || '買い物リスト')}</option>`).join('')}</select></label>
    ${targets.length ? '' : '<p>先に移動先の買い物リストを作成してください。</p>'}<p class="shopping-move-hint">移動先への保存を確認してから、元のリストから外します。通信できる状態で操作してください。</p>`;
  function getPending(){return transfer.getPending();}
  function update(){
    const pending = getPending();
    form.hidden = !!pending;pendingBox.hidden = !pending;submit.hidden = !!pending;resume.hidden = !pending;
    submit.disabled = busy || !targets.length || !rows.length;
    resume.disabled = busy;closeButton.disabled = busy;
    backdrop.setAttribute('aria-busy',String(busy));
    backdrop.querySelector('#shopping-move-progress').hidden=!busy;
    form.querySelectorAll('input,select').forEach(control => control.disabled = busy);
    if(pending){
      closeButton.textContent = '閉じる';
      pendingBox.innerHTML = `<p>「${esc(title(pending.sourceId))}」から「${esc(title(pending.targetId))}」への${pending.count}品目の移動が未完了です。</p><p>再開しても、同じ品目を重ねて追加しません。</p><button id="shopping-move-leave" class="btn-ghost" ${busy?'disabled':''}>移動を終了して内容を確認</button><p class="shopping-move-hint">終了しても品目は消しません。保存状況により、両方のリストに同じ品目が残る場合があります。すでに保存待ちの変更は、通信が戻ると反映されます。</p>`;
      pendingBox.querySelector('#shopping-move-leave').addEventListener('click',()=>{if(busy)return;try{transfer.leaveInPlace();onChange();close();}catch(error){showError(error);}});
    }
  }
  function showError(error){errorBox.hidden = false;errorBox.textContent = error.message || '移動を完了できませんでした。元と移動先の内容を保持しています。';}
  function close(){
    if(busy || closed)return false;
    closed = true;document.removeEventListener('keydown',onKey,true);backdrop.remove();
    if(shell)shell.inert = wasInert;
    onClose();if(previous?.isConnected)previous.focus({preventScroll:true});return true;
  }
  async function run(action){
    if(busy)return;busy = true;errorBox.hidden = true;update();
    try{
      const result = await action();onChange();
      if(result.status === 'cleanup_pending')throw new Error('品目の移動は完了しています。確認情報の片付けを再開してください。');
      busy = false;close();
    }catch(error){busy = false;update();showError(error);onChange();}
  }
  submit.addEventListener('click',()=>{
    const fromOffsets = [...form.querySelectorAll('input:checked')].map(input => Number(input.value)), targetId = form.querySelector('select').value;
    if(!fromOffsets.length || !targetId){showError(new Error('移動する品目と移動先を選んでください。'));return;}
    run(()=>transfer.move({sourceId,targetId,fromOffsets,expectedSourceBody:sourceBody}));
  });
  resume.addEventListener('click',()=>run(()=>transfer.resume()));
  closeButton.addEventListener('click',close);
  backdrop.addEventListener('click',event=>{if(event.target===backdrop)close();});
  function onKey(event){
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}
    if(event.key==='Tab'){
      const controls=[...backdrop.querySelectorAll('button,input,select')].filter(el=>!el.disabled && !el.hidden && el.getClientRects().length),first=controls[0],last=controls.at(-1);
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus({preventScroll:true});}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus({preventScroll:true});}
    }
  }
  document.addEventListener('keydown',onKey,true);update();closeButton.focus({preventScroll:true});
  return {close,isBusy:()=>busy};
}
