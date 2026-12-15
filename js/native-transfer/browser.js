import {hasJournalData,assertJournalTransferSafe} from '../journal/model.js';
// No network calls. The caller pauses the source app, and native owns a fresh
// quarantined WKWebsiteDataStore until the verified receipt is accepted.
export const TRANSFER_JOURNAL='__sth_native_transfer_state_v1';
const related=name=>name==='sth_v3'||name.startsWith('sth_v3_');
function finish(tx,db,read){return new Promise((resolve,reject)=>{tx.oncomplete=()=>{db.close();resolve(read());};tx.onerror=tx.onabort=()=>{db.close();reject(tx.error||Error('端末保存を読み書きできませんでした。'));};});}
function openExisting(idb,name){return new Promise((resolve,reject)=>{const r=idb.open(name);let cancelled=false;r.onupgradeneeded=()=>{r.transaction.abort();};r.onblocked=()=>{cancelled=true;reject(Error('ほかの手帳画面を閉じてから、やり直してください。'));};r.onerror=()=>reject(r.error||Error('保存データを開けません。'));r.onsuccess=()=>{if(cancelled)r.result.close();else resolve(r.result);};});}
async function readDatabase(idb,description){
 const db=await openExisting(idb,description.name),names=[...db.objectStoreNames].sort();
 if(!names.length){const result={name:db.name,version:db.version,stores:[]};db.close();return result;}
 const version=db.version,tx=db.transaction(names,'readonly'),stores=names.map(name=>{
  const store=tx.objectStore(name),entry={name,keyPath:store.keyPath,autoIncrement:store.autoIncrement,indexes:[...store.indexNames].sort().map(name=>{const i=store.index(name);return{name,keyPath:i.keyPath,unique:i.unique,multiEntry:i.multiEntry};}),rows:[]};
  const cursor=store.openCursor();cursor.onsuccess=()=>{const row=cursor.result;if(row){entry.rows.push({key:row.primaryKey,value:row.value});row.continue();}};return entry;
 });
 return finish(tx,db,()=>({name:description.name,version,stores}));
}
async function createDatabase(idb,source){
 const db=await new Promise((resolve,reject)=>{
  const r=idb.open(source.name,source.version);let existed=false,created=false,cancelled=false;
  r.onupgradeneeded=event=>{if(cancelled||event.oldVersion!==0){existed=true;r.transaction.abort();return;}created=true;for(const s of source.stores){const store=r.result.createObjectStore(s.name,{keyPath:s.keyPath,autoIncrement:s.autoIncrement});for(const i of s.indexes)store.createIndex(i.name,i.keyPath,{unique:i.unique,multiEntry:i.multiEntry});}};
  r.onblocked=()=>{cancelled=true;reject(Error('移行先の保存領域を使用中です。'));};
  r.onerror=()=>reject(existed?Error('移行先に既存データがあります。上書きしていません。'):r.error||Error('移行先へ保存できません。'));
  r.onsuccess=()=>{if(existed||!created||cancelled){r.result.close();reject(Error('移行先は空ではありません。'));}else resolve(r.result);};
 });
 if(!source.stores.length){db.close();return;}
 const tx=db.transaction(source.stores.map(s=>s.name),'readwrite');
 try{for(const s of source.stores){const store=tx.objectStore(s.name);for(const row of s.rows){if(s.keyPath===null)store.add(row.value,row.key);else store.add(row.value);}}}catch(error){tx.abort();db.close();throw error;}
 await finish(tx,db,()=>{});
}
export function createBrowserAdapter(options={}){
 const storage=options.localStorage??globalThis.localStorage,idb=options.indexedDB??globalThis.indexedDB,cacheStorage=options.caches??globalThis.caches;
 const origin=options.origin??globalThis.location?.origin;
 const locks=options.locks??globalThis.navigator?.locks;
 async function snapshot(){
  assertJournalTransferSafe(storage);
  if(!storage||!idb?.databases||!cacheStorage?.keys)throw Error('この環境では端末データ全体を安全に移せません。原本は変更していません。');
  const localStorage=[];for(let i=0;i<storage.length;i++){const key=storage.key(i);if(key?.startsWith('sth_v3_'))localStorage.push([key,storage.getItem(key)]);}localStorage.sort((a,b)=>a[0].localeCompare(b[0],'en'));
  const descriptions=(await idb.databases()).filter(d=>related(d.name||'')).sort((a,b)=>a.name.localeCompare(b.name,'en'));
  const databases=[];for(const d of descriptions)databases.push(await readDatabase(idb,d));
  const attachments=[];let attachmentBytes=0;
  if((await cacheStorage.keys()).includes('sth-att')){
   const cache=await cacheStorage.open('sth-att');
   for(const request of (await cache.keys()).sort((a,b)=>a.url.localeCompare(b.url,'en'))){const response=await cache.match(request);if(!response||response.type==='opaque'||response.status!==200)throw Error('読み取れない添付画像があります。原本を残して移行を中止しました。');const blob=await response.blob();attachmentBytes+=blob.size;if(attachmentBytes>48*1024*1024)throw Error('添付画像が移行ファイルの上限を超えます。原本を残して停止しました。');attachments.push({url:request.url,requestHeaders:[...request.headers],status:response.status,statusText:response.statusText,headers:[...response.headers],body:await blob.arrayBuffer()});}
  }
  return {localStorage,databases,attachments};
 }
 async function isEmpty(){
  if(hasJournalData(storage))return false;
  if(storage.getItem(TRANSFER_JOURNAL)!==null)return false;
  for(let i=0;i<storage.length;i++)if(storage.key(i)?.startsWith('sth_v3_'))return false;
  if((await idb.databases()).some(d=>related(d.name||'')))return false;
  return !(await cacheStorage.keys()).includes('sth-att');
 }
 async function writeSnapshot(source,transferId){
  if(!await isEmpty())throw Error('移行先に既存データがあります。上書きしていません。');
  storage.setItem(TRANSFER_JOURNAL,JSON.stringify({version:1,state:'importing',transferId}));
  try{
   for(const db of source.databases)await createDatabase(idb,db);
   if(source.attachments.length){const cache=await cacheStorage.open('sth-att');for(const a of source.attachments)await cache.put(new Request(a.url,{headers:a.requestHeaders}),new Response(a.body,{status:a.status,statusText:a.statusText,headers:a.headers}));}
   for(const [key,value]of source.localStorage){if(storage.getItem(key)!==null)throw Error('移行先が変更されました。原本を残して停止しました。');storage.setItem(key,value);}
  }catch(error){try{storage.setItem(TRANSFER_JOURNAL,JSON.stringify({version:1,state:'failed',transferId}));}catch{}throw error;}
 }
 async function markVerified(transferId){storage.setItem(TRANSFER_JOURNAL,JSON.stringify({version:1,state:'verified',transferId}));}
 async function withLock(name,run){return locks?.request?locks.request(name,{mode:'exclusive',ifAvailable:true},lock=>{if(!lock)throw Error('ほかの手帳で処理中です。完了してからやり直してください。');return run();}):run();}
 return {origin,snapshot,isEmpty,writeSnapshot,markVerified,withImportLock:run=>withLock('sth-native-transfer-v1',run),withExportLock:run=>withLock('sth-v3-outbox-flush',run)};
}
