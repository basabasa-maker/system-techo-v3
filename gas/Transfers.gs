// Crash-recoverable cross-sheet move. Target is durable before source tombstone.
// Script lock is shared with ordinary task/memo writes in Code.gs.
const RECORD_TRANSFER_HEADERS=['id','json','updated_at'];
function rtId(v){if(typeof v!=='string'||!/^[-A-Za-z0-9_.:]{1,160}$/.test(v))throw new Error('移動番号を確認できません。');return v;}
function rtObject(v){return v!==null&&typeof v==='object'&&!Array.isArray(v);}
function rtMeta(value){if(value==null||value==='')return {version:1,roots:{}};let m;try{m=typeof value==='string'?JSON.parse(value):value;}catch(e){throw new Error('移動情報の形式を確認できません。');}if(!rtObject(m)||m.version!==1||(m.roots!==undefined&&!rtObject(m.roots)))throw new Error('移動情報の形式を確認できません。');return {...m,roots:{...(m.roots||{})}};}
function rtStable(v){if(Array.isArray(v))return v.map(rtStable);if(rtObject(v)){const out={};Object.keys(v).sort().forEach(k=>{out[k]=rtStable(v[k]);});return out;}return v;}
function rtHash(v){return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(rtStable(v)),Utilities.Charset.UTF_8).map(n=>('0'+((n+256)%256).toString(16)).slice(-2)).join('');}
function rtNormalize(kind,row){return kind==='memo'?normalizeMemoOut(row):normalizeTaskOut(row);}
function rtFingerprint(kind,row){const value=rtNormalize(kind,row);if(!value.transfer_meta)value.transfer_meta='';return rtHash(value);}
function rtTable(kind){return kind==='memo'?{sheet:getSheet(MEMO_SHEET,MEMO_HEADERS),headers:MEMO_HEADERS}:{sheet:getSheet(TASKS_SHEET,TASKS_HEADERS),headers:TASKS_HEADERS};}
function rtRead(table,id){const row=findRowIndexById(table.sheet,id);return row?readRowAt(table.sheet,row,table.headers):null;}
function rtWrite(table,record){const row=findRowIndexById(table.sheet,record.id),values=table.headers.map(h=>record[h]==null?'':record[h]);if(values.some(v=>String(v).length>49000))throw new Error('移動する記録が大きいため、元の記録を残して中止しました。');if(row)table.sheet.getRange(row,1,1,table.headers.length).setValues([values]);else table.sheet.appendRow(values);SpreadsheetApp.flush();}
function rtDestination(request,now){
 const kind=request.sourceKind,targetKind=request.targetKind,source=request.editedSource||request.source;
 if(!rtObject(source)||source.id!==request.source.id||isDeletedTruthy(source.deleted))throw new Error('移動する本文を確認できません。');
 const text=kind==='memo'?source.body:source.memo;if(typeof text!=='string')throw new Error('本文を文字列として保持できません。');
 const meta=rtMeta(request.source.transfer_meta),roots={...meta.roots};
 const sourceMeta={...source};delete sourceMeta.transfer_meta;delete sourceMeta.body;delete sourceMeta.memo;delete sourceMeta._isNew;roots[kind]=sourceMeta;
 const prior=rtObject(roots[targetKind])?roots[targetKind]:{};
 const common={...prior,id:request.targetId,title:String(source.title||'').trim()||text.split(/\r\n|\n|\r/).find(line=>line.trim())?.slice(0,160)||'(無題)',tags:String(source.tags||''),pinned:isDeletedTruthy(source.pinned)?1:0,sort_order:Number(source.sort_order)||0,created_at:prior.created_at||source.created_at||now,updated_at:now,deleted:0};
 const capsule={...meta,version:1,roots,move:{id:request.transferId,sourceKind:kind,sourceId:source.id,targetId:request.targetId}};delete capsule.move_out;
 const serialized=JSON.stringify(capsule);if(serialized.length>45000)throw new Error('移動の復元情報が大きいため、元の記録を残して中止しました。');
 const destination=targetKind==='memo'?{...common,entry_type:['note','read_later','idea'].indexOf(prior.entry_type)>=0?prior.entry_type:'note',date:prior.date||String(now).slice(0,10),hour_slot:prior.hour_slot||String(now).slice(11,13),body:text,claude_taken:prior.claude_taken||0,archived:isDeletedTruthy(prior.archived)?1:0}:{...common,memo:text,status:prior.status||'todo',due_date:prior.due_date||'',priority:prior.priority||'mid',source:prior.source||'iphone'};
 destination.transfer_meta=serialized;return destination;
}
function recordTransfer(request){let started=false,inspectedAbsent=false;try{return recordMutationWithLock(function(){
 if(!rtObject(request)||!['memo','task'].includes(request.sourceKind)||request.targetKind!==(request.sourceKind==='memo'?'task':'memo')||!rtObject(request.source))throw new Error('移動する記録を確認できません。');
 rtId(request.transferId);rtId(request.source.id);rtId(request.targetId);if(request.targetId!=='transfer-'+request.transferId||request.source.id===request.targetId)throw new Error('移動先の番号を確認できません。');
 if(request.sourceKind==='memo'&&['note','read_later','idea'].indexOf(request.source.entry_type)<0)throw new Error('この種類のメモは移動できません。');
 if(isDeletedTruthy(request.source.deleted))throw new Error('削除済みの記録は移動できません。');
 const sourceTable=rtTable(request.sourceKind),targetTable=rtTable(request.targetKind),journalTable={sheet:getSheet('record_transfers',RECORD_TRANSFER_HEADERS),headers:RECORD_TRANSFER_HEADERS};
 const requestHash=rtHash({transferId:request.transferId,sourceKind:request.sourceKind,targetKind:request.targetKind,targetId:request.targetId,source:request.source,editedSource:request.editedSource||null});
 const saved=rtRead(journalTable,request.transferId);let journal;
 if(saved){started=true;try{journal=JSON.parse(saved.json);}catch(e){throw new Error('保存済みの移動情報を確認できません。');}if(journal.version!==1||journal.requestHash!==requestHash)throw new Error('移動番号が別の操作に使われています。');}
 const existing=rtRead(targetTable,request.targetId);inspectedAbsent=!saved&&!existing;
 const now=journal?.created_at||nowJstString(),source=rtRead(sourceTable,request.source.id);if(!source)throw new Error('移動元の記録が見つかりません。');
 const moved=rtMeta(source.transfer_meta).move_out;
 const result=()=>{const currentSource=rtRead(sourceTable,request.source.id),currentTarget=rtRead(targetTable,request.targetId);if(!currentSource||!currentTarget||isDeletedTruthy(currentTarget.deleted))throw new Error('移動先が削除済みか見つかりません。復旧情報を残しています。');return{transferId:request.transferId,sourceKind:request.sourceKind,targetKind:request.targetKind,source:rtNormalize(request.sourceKind,currentSource),target:rtNormalize(request.targetKind,currentTarget)};};
 if(journal?.phase==='complete'){if(!isDeletedTruthy(source.deleted)||moved?.id!==request.transferId)throw new Error('移動元の状態が変わっています。');return result();}
 const alreadyRemoved=isDeletedTruthy(source.deleted)&&moved?.id===request.transferId&&moved?.targetId===request.targetId;
 if(!alreadyRemoved&&rtFingerprint(request.sourceKind,source)!==rtFingerprint(request.sourceKind,request.source))throw new Error('移動中に元の記録が変わりました。内容を確認してから再度お試しください。');
 const target=rtDestination(request,now),targetHash=rtFingerprint(request.targetKind,target);
 if(existing&&(!journal||rtFingerprint(request.targetKind,existing)!==journal.targetHash))throw new Error('移動先の記録が変わりました。元の記録を残しています。');
 if(journal&&journal.targetHash!==targetHash)throw new Error('移動内容を復元できません。元の記録を残しています。');
 if(!journal){if(existing)throw new Error('移動先の番号は既に使われています。');started=true;journal={version:1,phase:'prepared',requestHash,targetHash,sourceHash:rtFingerprint(request.sourceKind,source),created_at:now};rtWrite(journalTable,{id:request.transferId,json:JSON.stringify(journal),updated_at:now});}
 if(!existing)rtWrite(targetTable,target);
 const confirmed=rtRead(targetTable,request.targetId);if(!confirmed||rtFingerprint(request.targetKind,confirmed)!==targetHash)throw new Error('移動先の保存を確認できません。元の記録は残っています。');
 // The lock prevents ordinary task/memo writers from changing this row between check and tombstone.
 const fresh=rtRead(sourceTable,request.source.id);
 if(!alreadyRemoved){if(rtFingerprint(request.sourceKind,fresh)!==journal.sourceHash)throw new Error('移動元が変わりました。両方の記録を残しています。');const meta=rtMeta(fresh.transfer_meta);rtWrite(sourceTable,{...fresh,deleted:1,updated_at:now,transfer_meta:JSON.stringify({...meta,move_out:{id:request.transferId,targetKind:request.targetKind,targetId:request.targetId}})});}
 rtWrite(journalTable,{id:request.transferId,json:JSON.stringify({...journal,phase:'complete'}),updated_at:now});return result();
});}catch(error){if(inspectedAbsent&&!started)error.recordTransferUnstarted=true;throw error;}}
