// Cover appearance is a local view preference; authored records are never read.
export const COVER_KEY='sth_v3_cover';
export const COVER_SETTINGS_EVENT='cover-settings-change';
const validColor=color=>color==='black'||color==='white';
export function readCoverPreferences(storage=globalThis.localStorage){
 const defaults={enabled:true,color:'black'};
 try{
  const value=JSON.parse(storage?.getItem(COVER_KEY)||'null');
  if(!value||typeof value!=='object'||Array.isArray(value))return defaults;
  return {enabled:typeof value.enabled==='boolean'?value.enabled:true,color:validColor(value.color)?value.color:'black'};
 }catch{return defaults;}
}
export function saveCoverPreferences(value,storage=globalThis.localStorage){
 if(!value||typeof value.enabled!=='boolean'||!validColor(value.color))throw new Error('表紙の表示と色を選択してください。');
 const next={enabled:value.enabled,color:value.color};
 storage.setItem(COVER_KEY,JSON.stringify(next));return next;
}
