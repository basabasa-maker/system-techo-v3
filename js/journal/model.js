// Journaling is private, local text. Never enter the GAS/outbox or generic plaintext transfer.
export const JOURNAL_PREFIX='basabasa_private_journal_v1:';
// Presence only: even an unreadable private draft must not be silently omitted.
export function hasJournalData(storage=globalThis.localStorage){
 if(!storage||typeof storage.key!=='function'||!Number.isInteger(storage.length))throw Error('ジャーナリングの保存状況を確認できません。原本を残して停止しました。');
 for(let i=0;i<storage.length;i++)if(storage.key(i)?.startsWith(JOURNAL_PREFIX))return true;
 return false;
}
export function assertJournalTransferSafe(storage=globalThis.localStorage){
 if(hasJournalData(storage))throw Error('ジャーナリングの原稿・記録は、この引き継ぎには含められません。原本を残して停止しました。「ジャーナリング」の「暗号化バックアップ」で別に保存し、復元方法を確認してから端末を移行してください。');
}

const TEN_MINUTES=600000,MAX_TEXT=1000000,MAX_ARCHIVE=16000000;
const idOK=x=>typeof x==='string'&&/^[a-zA-Z0-9-]{1,100}$/.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>0;
function validate(value,kind){
 if(!value||value.schema!==1||!idOK(value.id)||typeof value.text!=='string'||value.text.length>MAX_TEXT||!stamp(value.createdAt)||!stamp(value.updatedAt))throw Error('ジャーナリングの保存内容を確認できません。原本は残しています。');
 if(kind==='entry'&&(!idOK(value.revision)||!Number.isSafeInteger(value.version)||value.version<1))throw Error('記録の版を確認できません。');
 if(kind==='draft'&&value.editOf!==undefined&&(!idOK(value.editOf.id)||!idOK(value.editOf.revision)))throw Error('編集元の記録を確認できません。');
 if(kind==='draft'&&(value.startedAt!==null&&!stamp(value.startedAt)||typeof value.reminded!=='boolean'))throw Error('原稿の時刻を確認できません。');
 return value;
}
function decode(key,raw){
 const match=key.slice(JOURNAL_PREFIX.length).match(/^(entry|draft):([a-zA-Z0-9-]+)(?::([a-zA-Z0-9-]+))?$/);
 if(!key.startsWith(JOURNAL_PREFIX)||!match)throw Error('ジャーナリングの保存形式が不正です。');
 let value;try{value=JSON.parse(raw);}catch{throw Error('ジャーナリングの保存内容を読み取れません。原本は残しています。');}
 validate(value,match[1]);if(value.id!==match[2]||(match[1]==='entry'?value.revision!==match[3]:!!match[3]))throw Error('記録の識別子が一致しません。');
 return {kind:match[1],value};
}
export function journalTiming(draft,now=Date.now()){
 const started=stamp(draft?.startedAt);const elapsed=started?Math.max(0,now-draft.startedAt):0;
 return {started,elapsed,remaining:Math.max(0,TEN_MINUTES-elapsed),due:started&&!draft.reminded&&elapsed>=TEN_MINUTES};
}
export function createJournalRepository({storage=globalThis.localStorage,now=()=>Date.now(),uuid=()=>globalThis.crypto.randomUUID()}={}){
 function rows(){const out=[];for(let i=0;i<storage.length;i++){const key=storage.key(i);if(key?.startsWith(JOURNAL_PREFIX)){const raw=storage.getItem(key);decode(key,raw);out.push([key,raw]);}}return out.sort((a,b)=>a[0].localeCompare(b[0]));}
 function entries(){const latest=new Map();for(const [key,raw]of rows()){const {kind,value}=decode(key,raw);if(kind!=='entry')continue;const old=latest.get(value.id);if(!old||value.version>old.version||value.version===old.version&&value.revision>old.revision)latest.set(value.id,value);}return [...latest.values()].sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id));}
 function put(key,value){const raw=JSON.stringify(value);decode(key,raw);storage.setItem(key,raw);if(storage.getItem(key)!==raw)throw Error('端末への保存を確認できません。画面の文章を残しています。');return value;}
 function saveDraft(draft){
  validate(draft,'draft');const key=JOURNAL_PREFIX+'draft:'+draft.id,raw=storage.getItem(key);
  if(raw!==null&&decode(key,raw).value.draftRevision!==draft.draftRevision)throw Error('別の画面で原稿が変更されています。画面の文章を残して停止しました。');
  const next={...draft,updatedAt:now(),draftRevision:uuid()};put(key,next);Object.assign(draft,next);return draft;
 }
 function newDraft(){const createdAt=now();return saveDraft({schema:1,id:uuid(),createdAt,updatedAt:createdAt,text:'',startedAt:null,reminded:false});}
 function drafts(){const completed=new Set(entries().map(x=>x.id));return rows().map(([k,v])=>decode(k,v)).filter(x=>x.kind==='draft'&&!x.value.resolved&&!completed.has(x.value.id)).map(x=>x.value).sort((a,b)=>b.createdAt-a.createdAt);}
 function complete(draft){validate(draft,'draft');if(draft.editOf){
  saveDraft(draft);const previous=entries().find(x=>x.id===draft.editOf.id);if(!previous)throw Error('編集元の記録を確認できません。');
  const ownCommit=previous.sourceDraftId===draft.id;
  if(!ownCommit&&previous.revision!==draft.editOf.revision)throw Error('別の画面で変更されています。文章は原稿に残しています。');
  const result=ownCommit&&previous.text===draft.text?previous:revise(previous,draft.text,draft.id);
  const resolved={...draft,resolved:true};saveDraft(resolved);Object.assign(draft,resolved);return result;
 }if(!draft.text.trim())throw Error('話した内容か文章が入ってから保存してください。');const existing=entries().find(x=>x.id===draft.id);if(existing){if(existing.text!==draft.text)throw Error('この記録は別の画面で保存されています。文章は原稿に残しています。');return existing;}
  // First persist the recoverable draft, then append the immutable completed revision.
  saveDraft(draft);const revision=uuid();return put(JOURNAL_PREFIX+'entry:'+draft.id+':'+revision,{schema:1,id:draft.id,revision,version:1,text:draft.text,createdAt:draft.createdAt,updatedAt:now()});
 }
 function revise(previous,text,sourceDraftId){validate(previous,'entry');const latest=entries().find(x=>x.id===previous.id);if(!latest||latest.revision!==previous.revision)throw Error('別の画面で変更されています。入力を残して停止しました。');if(typeof text!=='string'||!text.trim()||text.length>MAX_TEXT)throw Error('保存する文章を確認してください。');const next={...previous,text,revision:uuid(),version:previous.version+1,updatedAt:now(),...(sourceDraftId?{sourceDraftId}: {})};return put(JOURNAL_PREFIX+'entry:'+next.id+':'+next.revision,next);}
 function startTimer(draft){if(!stamp(draft.startedAt)){draft.startedAt=now();saveDraft(draft);}return draft;}
 function claimReminder(draft){const saved=storage.getItem(JOURNAL_PREFIX+'draft:'+draft.id);if(saved&&decode(JOURNAL_PREFIX+'draft:'+draft.id,saved).value.reminded){draft.reminded=true;return false;}if(!journalTiming(draft,now()).due)return false;draft.reminded=true;saveDraft(draft);return true;}
 function snapshot(){return {format:'basabasa-journal',schema:1,exportedAt:now(),rows:rows()};}
 function restore(archive){
  if(archive?.format!=='basabasa-journal'||archive.schema!==1||!Array.isArray(archive.rows)||archive.rows.length>20000||JSON.stringify(archive).length>MAX_ARCHIVE)throw Error('ジャーナリングのバックアップ形式が違います。');
  const seen=new Set(),add=[];for(const row of archive.rows){if(!Array.isArray(row)||row.length!==2||typeof row[0]!=='string'||typeof row[1]!=='string'||seen.has(row[0]))throw Error('バックアップの項目が不正です。');seen.add(row[0]);decode(...row);const old=storage.getItem(row[0]);if(old!==null&&old!==row[1])throw Error('同じ記録の異なる原本があります。上書きせず停止しました。');if(old===null)add.push(row);}
  for(const [key,value]of add){storage.setItem(key,value);if(storage.getItem(key)!==value)throw Error('復元を完了できませんでした。元の記録は変更していません。');}return add.length;
 }
 return {entries,drafts,newDraft,saveDraft,complete,revise,startTimer,claimReminder,snapshot,restore};
}
function to64(bytes){let s='';for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(s);}
function from64(s){if(typeof s!=='string'||s.length>MAX_ARCHIVE*2||s.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(s))throw Error('暗号化ファイルが不正です。');return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
async function keyFor(password,salt,crypto){if(typeof password!=='string'||password.length<12||password.length>1024)throw Error('バックアップのパスフレーズを12文字以上で入力してください。');const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
export async function encryptJournalBackup(snapshot,password,crypto=globalThis.crypto){const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));const plaintext=new TextEncoder().encode(JSON.stringify(snapshot));if(plaintext.length>MAX_ARCHIVE)throw Error('バックアップのサイズが上限を超えています。');const key=await keyFor(password,salt,crypto);const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode('basabasa-journal-encrypted-v1')},key,plaintext);return {format:'basabasa-journal-encrypted',schema:1,kdf:'PBKDF2-SHA256',iterations:600000,cipher:'AES-256-GCM',salt:to64(salt),iv:to64(iv),data:to64(new Uint8Array(data))};}
export async function decryptJournalBackup(file,password,crypto=globalThis.crypto){
 if(file?.format!=='basabasa-journal-encrypted'||file.schema!==1||file.kdf!=='PBKDF2-SHA256'||file.iterations!==600000||file.cipher!=='AES-256-GCM')throw Error('このファイルは対応する暗号化バックアップではありません。');
 const salt=from64(file.salt),iv=from64(file.iv),data=from64(file.data);if(salt.length!==16||iv.length!==12||data.length<16)throw Error('暗号化ファイルが不正です。');const key=await keyFor(password,salt,crypto);
 let plain;try{plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode('basabasa-journal-encrypted-v1')},key,data);}catch{throw Error('パスフレーズが違うか、ファイルが破損しています。記録は変更していません。');}return JSON.parse(new TextDecoder().decode(plain));
}
