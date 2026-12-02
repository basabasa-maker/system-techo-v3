// A separate database: never upgrade, clear or migrate existing memo/outbox data.
const DB_NAME = 'sth_v3_ink';
const STORE = 'documents';
function openDb() {
  return new Promise((resolve,reject)=>{
    if (!globalThis.indexedDB) { reject(new Error('手書き帳の端末保存を利用できません。')); return; }
    const request=indexedDB.open(DB_NAME,1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE,{keyPath:'id'});};
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error('手書き帳を開けません。'));
    request.onblocked=()=>reject(new Error('ほかの手書き帳画面を閉じてから、もう一度保存してください。'));
  });
}
async function read(mode,id) {
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readonly');let value;
    const request=mode==='all'?tx.objectStore(STORE).getAll():tx.objectStore(STORE).get(id);
    request.onsuccess=()=>{value=request.result;};
    tx.oncomplete=()=>{db.close();resolve(value);};
    tx.onerror=tx.onabort=()=>{db.close();reject(tx.error||new Error('手書き帳の保存状況を確認できません。'));};
  });
}
export const inkStore = {
  all:()=>read('all'),get:id=>read('one',id),
  async update(id,mutator) {
    const db=await openDb();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,'readwrite');let next,error;
      const store=tx.objectStore(STORE),request=store.get(id);
      request.onsuccess=()=>{
        try { next=mutator(request.result); if(next!==undefined)store.put({...next,id}); }
        catch(caught){error=caught;tx.abort();}
      };
      tx.oncomplete=()=>{db.close();resolve(next);};
      tx.onerror=tx.onabort=()=>{db.close();reject(error||tx.error||new Error('手書き帳を端末へ保存できません。画面を閉じずに再試行してください。'));};
    });
  },
};
export async function readInkPendingIds() {
  const records=await inkStore.all();
  if(!Array.isArray(records))throw new Error('手書き帳の未送信データを確認できません。');
  const ids=new Set();
  for(const record of records){if(!record?.document?.id || typeof record.dirty!=='boolean')throw new Error('手書き帳の保存情報が不正です。原本は消していません。');if(record.dirty)ids.add(record.document.id);}
  return ids;
}
