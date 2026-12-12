// Confirmed text only: ink originals and images never leave the device here.
import {createMemoDocument} from '../memo/document.js';
import {nowJst,todayYmd} from '../date-util.js';

export function createInkMemoImport({write,queue,uuid=()=>crypto.randomUUID(),now=nowJst,date=todayYmd}) {
  let id=null,inflight=null,saved=null;
  function save(input) {
    if(inflight)return inflight;
    const work=async()=>{
      const text=input?.text,title=input?.title;
      if(typeof text!=='string'||!text.trim())throw new Error('メモに保存する文字を入力・貼り付けしてください。');
      if(typeof title!=='string'||title.length>1000||text.length>50000)throw new Error('タイトルまたは本文が長すぎます。分けて保存してください。');
      const body=createMemoDocument('').serialize(text,[]);
      id ||= uuid();
      const timestamp=now();
      const entry={id,entry_type:'note',date:date(),hour_slot:String(Number(timestamp.slice(11,13))),title,body,tags:'',created_at:saved?.created_at||timestamp,updated_at:timestamp,deleted:0,claude_taken:0,pinned:0,archived:0};
      // Local storage completes before enqueue; retries retain one identity.
      write(entry);saved=entry;
      await queue({type:'memo_upsert',payload:entry},1);
      return structuredClone(entry);
    };
    inflight=work().finally(()=>{inflight=null;});return inflight;
  }
  return {save};
}

export async function showInkTextToMemo({title='',text='',exportImage,exportInfo}={}) {
  const [{createMemoRepository},store,sync]=await Promise.all([import('../memo/repository.js'),import('../store.js'),import('../sync.js')]);
  const repository=createMemoRepository({storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value)},queue:(op,delay)=>sync.queue(op,delay,{durableRecovery:true}),loadMemo:id=>store.loadMemoAll().find(entry=>entry.id===id)});
  const importer=createInkMemoImport({write:entry=>store.upsertMemoAllLocal(entry),queue:repository.queue});
  const modal=document.createElement('div');modal.className='modal-backdrop ink-text-to-memo-modal';
  modal.innerHTML=`<section class="modal ink-text-import-dialog" role="dialog" aria-modal="true" aria-labelledby="ink-import-heading"><header id="ink-import-heading">文字をメモへ</header><div class="modal-body"><p class="ink-import-help">内容を確認してメモに保存します。元の筆跡は残ります。</p><div class="ink-import-image-area"><p>画像の文字を長押しして「コピー」し、下の本文欄に貼り付けてください。</p><details class="ink-import-native-help"><summary>文字を選べないとき</summary><p>「画像を共有・保存」を押し、共有メニューの「画像を保存」を選びます。「写真」でその画像の文字をコピーし、この画面に戻って貼り付けてください。</p><p>共有できない場合は「画像をダウンロード」で保存し、「ファイル」で画像を開き、共有メニューの「画像を保存」から「写真」に保存できます。読み取れない文字は本文欄で入力・修正できます。</p></details><div id="ink-import-image-status" role="status">確認用の画像を準備しています…</div><img id="ink-text-preview" alt="自由帳の文字をコピーするための画像" hidden><button type="button" id="ink-import-image-share" class="btn-ghost" hidden>画像を共有・保存</button><a id="ink-import-image-save" class="btn-ghost" hidden>画像をダウンロード</a></div><label>タイトル<input id="ink-import-title" type="text" maxlength="1000" autocomplete="off"></label><label>本文<textarea id="ink-import-text" rows="6" placeholder="コピーした文字をここに貼り付けて確認してください"></textarea></label><p id="ink-import-status" role="status" aria-live="polite"></p></div><footer><button type="button" class="btn-ghost" id="ink-import-cancel">キャンセル</button><button type="button" class="btn-primary" id="ink-import-save">メモに保存</button></footer></section>`;
  document.body.appendChild(modal);
  const inputTitle=modal.querySelector('#ink-import-title'),inputText=modal.querySelector('#ink-import-text'),save=modal.querySelector('#ink-import-save'),cancel=modal.querySelector('#ink-import-cancel'),status=modal.querySelector('#ink-import-status');
  inputTitle.value=title;inputText.value=text;
  // Native textareas normalize CRLF. Compare the displayed initial value so
  // cancelling an untouched legacy page does not report an invented edit.
  const initialTitle=inputTitle.value,initialText=inputText.value;
  let imageUrl=null,shareFile=null,busy=false,closed=false;
  const imageArea=modal.querySelector('.ink-import-image-area'),imageStatus=modal.querySelector('#ink-import-image-status');
  if(text.trim()&&!exportImage)imageArea.hidden=true;
  const setBusy=value=>{busy=value;save.disabled=value;cancel.disabled=value;inputTitle.readOnly=value;inputText.readOnly=value;};
  modal.querySelector('#ink-import-image-share').addEventListener('click',async event=>{
    if(!shareFile||busy)return;event.currentTarget.disabled=true;
    try{await navigator.share({files:[shareFile]});}
    catch(error){if(error?.name!=='AbortError')imageStatus.textContent='共有できませんでした。「画像をダウンロード」から保存できます。';}
    finally{if(!closed)modal.querySelector('#ink-import-image-share').disabled=false;}
  });
  const completion=new Promise(resolve=>{
    const close=result=>{if(closed)return;closed=true;window.removeEventListener('keydown',onKey);modal.remove();if(imageUrl)URL.revokeObjectURL(imageUrl);resolve(result);};
    const dismiss=()=>{if(busy)return;const changed=inputTitle.value!==initialTitle||inputText.value!==initialText;if(changed&&!confirm('入力中の文字を保存せず閉じますか？元の筆跡は残ります。'))return;close(null);};
    const onKey=event=>{if(event.key==='Escape'){event.preventDefault();dismiss();}};
    window.addEventListener('keydown',onKey);cancel.addEventListener('click',dismiss);
    save.addEventListener('click',async()=>{
      if(busy)return;setBusy(true);status.textContent='メモを保存しています…';
      try{const entry=await importer.save({title:inputTitle.value,text:inputText.value});close(entry);}
      catch(error){status.textContent='保存できませんでした：'+(error?.message||String(error))+' 入力内容はこの画面に残しています。';setBusy(false);}
    });
  });
  if(typeof exportImage==='function'){
    Promise.resolve().then(exportImage).then(blob=>{
      if(closed)return;
      if(!(blob instanceof Blob)||!blob.size)throw new Error('画像を用意できませんでした。');
      imageUrl=URL.createObjectURL(blob);const image=modal.querySelector('#ink-text-preview'),download=modal.querySelector('#ink-import-image-save');
      image.src=imageUrl;image.hidden=false;download.href=imageUrl;download.download=(title||'自由帳')+'.png';download.hidden=false;
      if(typeof File==='function'&&typeof navigator.share==='function'&&typeof navigator.canShare==='function'){
        const candidate=new File([blob],(title||'自由帳')+'.png',{type:'image/png'});
        try{if(navigator.canShare({files:[candidate]})){shareFile=candidate;modal.querySelector('#ink-import-image-share').hidden=false;}}catch{/* The download path remains available. */}
      }
      imageStatus.textContent=exportInfo?.reduced?'広い範囲を縮小した画像です。小さい文字が読み取れない場合は、元の紙面を拡大して必要な部分をスクリーンショットに撮り、「写真」からコピーしてください。':'';
    }).catch(error=>{if(!closed)imageStatus.textContent='画像を用意できませんでした：'+error.message+' 原本は残っています。文字を直接入力することもできます。';});
  }else imageStatus.textContent=text.trim()?'':'この紙面には筆跡がありません。本文欄に入力してメモへ保存できます。';
  return completion;
}
