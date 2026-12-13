import {CACHE_SCHEMA_VERSION} from '../config.js';
import {encodeClone,decodeClone} from './codec.js';
import {createBrowserAdapter} from './browser.js';
export {createBrowserAdapter};
export const MAX_TRANSFER_BYTES=64*1024*1024;
const FORMAT='basabasa-techo-device-transfer';
const fail=message=>{throw Error(message);};
export async function sha256Text(text){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
const jsonBytes=text=>new TextEncoder().encode(text).byteLength;
const related=name=>name==='sth_v3'||name.startsWith('sth_v3_');
function validateSnapshot(s,origin){
 if(!s||!Array.isArray(s.localStorage)||!Array.isArray(s.databases)||!Array.isArray(s.attachments))return fail('移行ファイルの保存構造が不正です。');
 const unique=(rows,key)=>{const keys=new Set();for(const row of rows){const k=key(row);if(keys.has(k))return fail('移行ファイルに重複があります。');keys.add(k);}};
 unique(s.localStorage,row=>{if(!Array.isArray(row)||row.length!==2||typeof row[0]!=='string'||!row[0].startsWith('sth_v3_')||typeof row[1]!=='string')return fail('設定・本文の保存形式が不正です。');return row[0];});
 if(s.localStorage.find(([key])=>key==='sth_v3_cache_schema')?.[1]!==String(CACHE_SCHEMA_VERSION))return fail('移行元の保存形式が現在のアプリと一致しません。元データを残して停止しました。');
 unique(s.databases,d=>{if(!d||typeof d.name!=='string'||!related(d.name)||!Number.isSafeInteger(d.version)||d.version<1||!Array.isArray(d.stores)||d.stores.length>100)return fail('保存DBの情報が不正です。');return d.name;});
 const validPath=path=>path===null||typeof path==='string'||Array.isArray(path)&&path.every(p=>typeof p==='string');
 for(const d of s.databases){unique(d.stores,t=>{if(!t||typeof t.name!=='string'||!validPath(t.keyPath)||typeof t.autoIncrement!=='boolean'||!Array.isArray(t.indexes)||t.indexes.length>100||!Array.isArray(t.rows)||t.rows.length>100000)return fail('保存DBの項目が不正です。');return t.name;});for(const t of d.stores){unique(t.indexes,i=>{if(!i||typeof i.name!=='string'||!validPath(i.keyPath)||typeof i.unique!=='boolean'||typeof i.multiEntry!=='boolean')return fail('保存DBの索引が不正です。');return i.name;});for(const row of t.rows)if(!row||!Object.hasOwn(row,'key')||!Object.hasOwn(row,'value'))return fail('保存DBの記録が不正です。');}}
 const headers=h=>Array.isArray(h)&&h.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(x=>typeof x==='string'));
 unique(s.attachments,a=>{let u;try{u=new URL(a.url);}catch{return fail('添付の場所が不正です。');}if(u.origin!==origin||!u.pathname.startsWith('/_att/')||a.status!==200||typeof a.statusText!=='string'||!headers(a.headers)||!headers(a.requestHeaders)||!(a.body instanceof ArrayBuffer))return fail('添付の保存形式が不正です。');return a.url;});
 return s;
}
function counts(s){return {settings:s.localStorage.length,databases:s.databases.length,records:s.databases.reduce((n,d)=>n+d.stores.reduce((m,t)=>m+t.rows.length,0),0),queuedWrites:s.databases.filter(d=>d.name==='sth_v3').reduce((n,d)=>n+d.stores.filter(t=>t.name==='outbox').reduce((m,t)=>m+t.rows.length,0),0),attachments:s.attachments.length,attachmentBytes:s.attachments.reduce((n,a)=>n+a.body.byteLength,0)};}
async function parse(text){
 if(typeof text!=='string'||jsonBytes(text)>MAX_TRANSFER_BYTES)return fail('移行ファイルが大きすぎます（64MiBまで）。原本を変更せず停止しました。');
 let e;try{e=JSON.parse(text);}catch{return fail('移行ファイルを読み取れません。');}
 if(e?.format!==FORMAT||e.version!==1||typeof e.id!=='string'||!/^[a-f0-9-]{36}$/.test(e.id)||typeof e.createdAt!=='string'||!Number.isFinite(Date.parse(e.createdAt))||typeof e.sourceOrigin!=='string'||!/^https?:\/\//.test(e.sourceOrigin)||!e.payload||typeof e.sha256!=='string'||!/^[a-f0-9]{64}$/.test(e.sha256))return fail('対応していない移行ファイルです。');
 if(await sha256Text(JSON.stringify(e.payload))!==e.sha256)return fail('移行ファイルが破損しています。原本を変更せず停止しました。');
 const snapshot=validateSnapshot(decodeClone(e.payload),e.sourceOrigin);
 return {envelope:e,snapshot,rawFileSha256:await sha256Text(text)};
}
export async function inspectTransfer(text){const {envelope:e,snapshot,rawFileSha256}=await parse(text);return {id:e.id,transferId:e.id,createdAt:e.createdAt,sourceOrigin:e.sourceOrigin,bytes:jsonBytes(text),sha256:e.sha256,rawFileSha256,counts:counts(snapshot)};}
export async function exportTransfer({adapter=createBrowserAdapter(),quiesce}={}){
 if(typeof quiesce!=='function')return fail('入力内容の保存を確認してから移行ファイルを作ってください。');
 const release=await quiesce();if(typeof release!=='function')return fail('編集中の内容を確認できません。原本を変更せず停止しました。');
 try{return await adapter.withExportLock(async()=>{
  const first=validateSnapshot(await adapter.snapshot(),adapter.origin),payload=await encodeClone(first),hash=await sha256Text(JSON.stringify(payload));
  const second=await encodeClone(await adapter.snapshot());
  if(await sha256Text(JSON.stringify(second))!==hash)return fail('移行ファイルの作成中に記録が変更されました。ほかの手帳画面を閉じてからやり直してください。');
  const text=JSON.stringify({format:FORMAT,version:1,id:crypto.randomUUID(),createdAt:new Date().toISOString(),sourceOrigin:adapter.origin,payload,sha256:hash});
  if(jsonBytes(text)>MAX_TRANSFER_BYTES)return fail('移行データが64MiBを超えています。原本を残して停止しました。');
  return text;
 });}finally{await release();}
}
export async function importTransfer(text,{adapter=createBrowserAdapter()}={}){
 const {envelope:e,snapshot,rawFileSha256}=await parse(text);
 if(adapter.origin!==e.sourceOrigin)return fail('移行元と移行先のアプリの場所が違います。原本を変更せず停止しました。');
 return adapter.withImportLock(async()=>{
  if(!await adapter.isEmpty())return fail('移行先に既存データがあります。上書きしていません。');
  await adapter.writeSnapshot(snapshot,e.id);
  const written=await encodeClone(await adapter.snapshot());
  if(await sha256Text(JSON.stringify(written))!==e.sha256)return fail('移行先の保存確認に失敗しました。元の手帳を残し、新しい移行先でやり直してください。');
  await adapter.markVerified(e.id);
  return {format:'system-techo-native-import-receipt',version:1,verified:true,transferId:e.id,sha256:e.sha256,rawFileSha256,counts:counts(snapshot)};
 });
}
