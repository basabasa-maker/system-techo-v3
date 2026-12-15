// View preferences only. Never read, migrate or remove authored data.
export const WORKSPACE_KEY='sth_v3_workspace';
export const WORKSPACE_PAGES=Object.freeze([
 {id:'calendar',label:'週間カレンダー'},{id:'task',label:'タスク'},
 {id:'shopping',label:'買い物'},{id:'habit',label:'習慣'},{id:'meal',label:'食事'},
 {id:'memo',label:'メモ'},{id:'ideas',label:'アイデア'},{id:'sketch',label:'自由帳'},
 {id:'handwriting',label:'手書き'},{id:'goals',label:'目標'},{id:'journaling',label:'ジャーナリング'},
].map(Object.freeze));
const valid=id=>WORKSPACE_PAGES.some(page=>page.id===id);
export function readWorkspacePreferences(storage=globalThis.localStorage){
 const defaults={enabled:true,left:'calendar',right:'memo'};
 try{const saved=JSON.parse(storage?.getItem(WORKSPACE_KEY)||'null');if(!saved||typeof saved!=='object')return defaults;
 return {enabled:typeof saved.enabled==='boolean'?saved.enabled:true,left:valid(saved.left)?saved.left:'calendar',right:valid(saved.right)?saved.right:'memo'};
 }catch{return defaults;}
}
export function saveWorkspacePreferences(value,storage=globalThis.localStorage){
 if(!value||typeof value.enabled!=='boolean'||!valid(value.left)||!valid(value.right))throw new Error('左右の初期ページを選択してください。');
 const next={enabled:value.enabled,left:value.left,right:value.right};storage.setItem(WORKSPACE_KEY,JSON.stringify(next));return next;
}
