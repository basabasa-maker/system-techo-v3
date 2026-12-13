import {exportTransfer,inspectTransfer,importTransfer} from './native-transfer/index.js';
import {holdSource} from './native-source-hold.js';

const $=id=>document.getElementById(id),bridge=window.webkit?.messageHandlers?.systemTechoTransfer;
let text=null,receipt=null,busy=false;
const status=(message,error=false)=>{$('status').textContent=message;$('status').classList.toggle('error',error);};
function setBusy(value){busy=value;for(const id of ['pick','export','import','activate'])$(id).disabled=value;}
const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),v=>v.toString(16).padStart(2,'0')).join('');
function showCounts(counts){
 const labels={settings:'端末内の設定・記録',databases:'保存領域',records:'保存データ',queuedWrites:'保存待ちの操作',attachments:'添付',attachmentBytes:'添付のサイズ'};
 const fragment=document.createDocumentFragment();
 for(const [key,value] of Object.entries(counts)){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=labels[key]||key;dd.textContent=String(value)+(key==='attachmentBytes'?' bytes':' 件');fragment.append(dt,dd);}
 $('counts').replaceChildren(fragment);$('counts').hidden=false;
}
// The source app has navigated away after its input preflight. The adapter
// owns the one outbox lock; acquiring it here again would be non-reentrant.
async function quiesce(){return ()=>{};}
async function pick(){
 if(busy||!bridge||receipt)return;
 setBusy(true);
 try{
  const result=await bridge.postMessage({action:'pickImportFile'});if(result.cancelled){status('ファイルの選択を中止しました。');return;}
  if(typeof result.text!=='string')throw Error('引き継ぎファイルを読み込めませんでした。');
  const inspected=await inspectTransfer(result.text);text=result.text;showCounts(inspected.counts);$('import').hidden=false;status('内容を確認して、「取り込む」を押してください。まだ記録を取り込んでいません。');
 }catch(error){text=null;$('import').hidden=true;status(error.message,true);}finally{setBusy(false);}
}
$('pick').addEventListener('click',pick);window.addEventListener('system-techo-native-import-request',pick);
$('import').addEventListener('click',async()=>{
 if(busy||!text||!bridge)return;setBusy(true);$('pick').hidden=true;
 try{
  status('新しい保存領域へ取り込み、内容を照合しています…');
  const imported=await importTransfer(text);receipt={...imported,rawFileSha256:await digest(text)};text=null;
  $('import').hidden=true;$('activate').hidden=false;status('取り込みと照合が完了しました。「手帳を開く」を押してください。');
 }catch(error){$('import').hidden=true;status('取り込みを採用していません。元の手帳はそのままです。アプリの管理から新しい取り込みをやり直してください。\n'+error.message,true);}finally{setBusy(false);}
});
$('activate').addEventListener('click',async()=>{
 if(busy||!receipt||!bridge)return;setBusy(true);
 try{await bridge.postMessage({action:'activate',receipt});status('確認済みのデータで手帳を開いています…');}catch(error){status('保存先を切り替えられませんでした。確認済みのデータは残しています。もう一度「手帳を開く」を押してください。',true);}finally{setBusy(false);}
});
$('export').addEventListener('click',async()=>{
 if(busy)return;setBusy(true);
 try{
  status('この端末にある記録をファイルへまとめています…');
  holdSource({state:'preparing'});
  const serialized=await exportTransfer({quiesce});
  holdSource({state:'exported',transferId:JSON.parse(serialized).id});
  const file=new Blob([serialized],{type:'application/json'}),url=URL.createObjectURL(file),a=document.createElement('a');
  a.href=url;a.download='basabasa-techo-transfer-v1.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  status('引き継ぎファイルの保存を開始しました。元の記録は残し、元の手帳の送信を一時停止しています。ファイルを保存したことを確認してください。');
 }catch(error){status(error.message,true);}finally{setBusy(false);}
});
if(bridge){$('intro').textContent='元の手帳で保存した引き継ぎファイルを選びます。';$('target').hidden=false;status('ファイルを選んでください。');await bridge.postMessage({action:'ready'});}
else{
 const intent=Number(sessionStorage.getItem('sth-native-export-intent'));sessionStorage.removeItem('sth-native-export-intent');
 if(new URL(location.href).searchParams.get('mode')==='export'&&intent>0&&Date.now()-intent>=0&&Date.now()-intent<60000){$('intro').textContent='iPhoneアプリ版へ、この端末のデータを引き継ぎます。';$('source').hidden=false;status('引き継ぎファイルを保存してください。');}
 else{$('intro').textContent='元の手帳の「設定」から、引き継ぎファイルを作ってください。';status('この画面から元の記録へ書き込むことはありません。');const a=document.createElement('a');a.href='./';a.textContent='手帳へ戻る';$('status').after(a);}
}
