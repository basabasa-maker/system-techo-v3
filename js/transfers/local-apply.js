// A second editor may have changed local data while the server response was in flight.
const flag=v=>v===true||v===1||v==='1'||v==='true';
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
function fingerprint(kind,row){
 const out={};const strings=kind==='memo'?['id','entry_type','title','body','tags','date','hour_slot','created_at','transfer_meta']:['id','title','memo','tags','status','due_date','priority','source','created_at','transfer_meta'];
 for(const key of strings)out[key]=String(row[key]??'');for(const key of kind==='memo'?['deleted','pinned','archived']:['deleted','pinned'])out[key]=flag(row[key]);out.sort_order=Number(row.sort_order)||0;
 const known=new Set([...strings,'deleted','pinned','archived','sort_order','updated_at','_isNew']);
 out.extra=Object.fromEntries(Object.keys(row).filter(key=>!known.has(key)).sort().map(key=>[key,stable(row[key])]));
 return JSON.stringify(out);
}
function ownTombstone(row,request){if(!flag(row.deleted))return false;try{return JSON.parse(row.transfer_meta||'{}').move_out?.id===request.transferId;}catch{return false;}}
export function createLocalTransferApplier(store){return(result,request)=>{
 const rows=kind=>kind==='memo'?store.loadMemoAll():store.loadTasks();
 const source=rows(request.sourceKind).find(r=>r.id===request.source.id),target=rows(request.targetKind).find(r=>r.id===request.targetId);
 if(source&&!ownTombstone(source,request)&&fingerprint(request.sourceKind,source)!==fingerprint(request.sourceKind,request.source))throw new Error('移動中に端末の元の記録が変更されました。追記と復旧情報を残しています。');
 if(target&&fingerprint(request.targetKind,target)!==fingerprint(request.targetKind,result.target))throw new Error('端末の移動先が変更されました。追記と復旧情報を残しています。');
 const next={...target,...result.target};if(result.targetKind==='memo')store.upsertMemoAllLocal(next);else store.upsertLocal(next);
 if(result.sourceKind==='memo')store.upsertMemoAllLocal({...source,...result.source});else store.deleteLocal(result.source.id);
};}
