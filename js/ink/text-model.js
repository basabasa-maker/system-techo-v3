// Text blocks use the same logical page/world coordinates as vector ink.
// Unknown JSON fields survive every known-field edit; legacy text stays separate.
const clone=value=>JSON.parse(JSON.stringify(value));
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const MAX_COORD=1e12;
export const LEGACY_TEXT_ID='__legacy-text__';
export function readTextBlocks(input){
 if(input===undefined)return [];
 if(!Array.isArray(input)||input.length>5000)throw new Error('紙面の文字を読み込めません。元のページは変更していません。');
 const ids=new Set();
 for(const b of input){
  if(!b||typeof b!=='object'||Array.isArray(b)||typeof b.id!=='string'||!b.id||b.id===LEGACY_TEXT_ID||ids.has(b.id)||!finite(b.x)||!finite(b.y)||Math.abs(b.x)>MAX_COORD||Math.abs(b.y)>MAX_COORD||!finite(b.width)||b.width<64||b.width>16384||typeof b.text!=='string'||b.text.length>2_000_000||(b.fontSize!==undefined&&(!finite(b.fontSize)||b.fontSize<12||b.fontSize>64))||(b.color!==undefined&&(typeof b.color!=='string'||b.color.length>100)))throw new Error('紙面の文字の形式を確認できません。元のページを保持しています。');
  ids.add(b.id);
 }
 return clone(input);
}
export function createTextBlock({x=16,y=16,width=320,text='',color='#172b4d',fontSize=18}={}){
 const id=globalThis.crypto?.randomUUID?.()||'text-'+Date.now()+'-'+Math.random().toString(36).slice(2);
 return readTextBlocks([{id,x,y,width,text,color,fontSize}])[0];
}
export function updateTextBlock(blocks,id,patch){
 const result=readTextBlocks(blocks).map(block=>block.id===id?{...block,...patch,id:block.id}:block);
 return readTextBlocks(result);
}
export function legacyTextBlock(text,drawing){
 if(typeof text!=='string'||!text)return null;
 return {id:LEGACY_TEXT_ID,x:16,y:0,width:Math.max(64,(drawing?.width||768)-32),text,fontSize:17,color:'#172b4d'};
}
export function plainTextForMemo({legacyText='',blocks}={}){
 const values=readTextBlocks(blocks).filter(block=>block.text.trim()).map(block=>block.text);
 return [legacyText,...values].filter(value=>typeof value==='string'&&value.length).join('\n\n');
}
export function lineHeightOf(block){return Math.max(32,Math.ceil((block.fontSize||18)*1.5));}
export function fontOf(block){return `${block.fontSize||18}px -apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP",sans-serif`;}
// Shared line wrapping keeps DOM auto-height and PNG export at the same width.
export function wrappedTextLines(context,block){
 context.font=fontOf(block);
 const rows=[];
 for(const paragraph of block.text.replace(/\r\n?/g,'\n').split('\n')){
  let line='';
  for(const char of Array.from(paragraph)){
   if(line&&context.measureText(line+char).width>block.width){rows.push(line);line=char;}else line+=char;
  }
  rows.push(line);
 }
 return rows;
}
