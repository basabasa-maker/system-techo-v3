// Export real ink and text together, including blocks outside the current camera.
import {paintPaperPattern,paperStyleOf} from './paper.js';
import {readTextBlocks,legacyTextBlock,wrappedTextLines,lineHeightOf,fontOf} from './text-model.js';
const MAX_PIXELS=8_000_000,MAX_SIDE=8192;
const textRows=({blocks,legacyText='',drawing})=>[legacyTextBlock(legacyText,drawing),...readTextBlocks(blocks)].filter(block=>block&&block.text);
function canvasContext(ownerDocument){
 const canvas=ownerDocument.createElement('canvas'),context=canvas.getContext('2d');
 if(!context)throw new Error('文字を含む画像を書き出せませんでした。');
 return {canvas,context};
}
export function getMixedInkExportInfo({drawing,blocks,legacyText='',infinite=false,ownerDocument=globalThis.document}={}){
 if(!drawing||!Array.isArray(drawing.strokes))throw new Error('紙面を読み込めませんでした。');
 const {context}=canvasContext(ownerDocument),rows=textRows({blocks,legacyText,drawing});
 let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
 const include=(x1,y1,x2,y2)=>{left=Math.min(left,x1);top=Math.min(top,y1);right=Math.max(right,x2);bottom=Math.max(bottom,y2);};
 if(!infinite||(!drawing.strokes.length&&!rows.length))include(0,0,drawing.width,drawing.height);
 for(const stroke of drawing.strokes){const radius=stroke.width/2;for(const point of stroke.points)include(point.x-radius,point.y-radius,point.x+radius,point.y+radius);}
 for(const block of rows){const lines=wrappedTextLines(context,block);include(block.x,block.y,block.x+block.width,block.y+Math.max(1,lines.length)*lineHeightOf(block));}
 if(!Number.isFinite(left+top+right+bottom))throw new Error('書き出し範囲を確認できません。元のページは保持しています。');
 const padding=infinite?16:0,bounds={x:left-padding,y:top-padding,width:Math.max(1,right-left)+padding*2,height:Math.max(1,bottom-top)+padding*2};
 const scale=Math.min(1,Math.sqrt(MAX_PIXELS/(bounds.width*bounds.height)),MAX_SIDE/bounds.width,MAX_SIDE/bounds.height);
 return {bounds,scale,width:Math.max(1,Math.floor(bounds.width*scale)),height:Math.max(1,Math.floor(bounds.height*scale)),reduced:scale<1};
}
export async function exportMixedInkPNG(options={}){
 const ownerDocument=options.ownerDocument||globalThis.document,{canvas,context}=canvasContext(ownerDocument),info=getMixedInkExportInfo({...options,ownerDocument});
 canvas.width=info.width;canvas.height=info.height;context.fillStyle='#fff';context.fillRect(0,0,info.width,info.height);context.setTransform(info.scale,0,0,info.scale,0,0);
 const {drawing}=options,{bounds:b}=info;
 paintPaperPattern(context,paperStyleOf(drawing),{left:b.x,top:b.y,right:b.x+b.width,bottom:b.y+b.height},info.scale,b.x,b.y);
 for(const stroke of drawing.strokes){
  const first=stroke.points[0];if(!first)continue;context.strokeStyle=stroke.color;context.fillStyle=stroke.color;context.lineWidth=stroke.width;context.lineCap='round';context.lineJoin='round';context.beginPath();
  if(stroke.points.length===1){context.arc(first.x-b.x,first.y-b.y,stroke.width/2,0,Math.PI*2);context.fill();}
  else {context.moveTo(first.x-b.x,first.y-b.y);for(const point of stroke.points.slice(1))context.lineTo(point.x-b.x,point.y-b.y);context.stroke();}
 }
 for(const block of textRows(options)){
  const lines=wrappedTextLines(context,block),lineHeight=lineHeightOf(block);context.font=fontOf(block);context.fillStyle=block.color||'#172b4d';context.textBaseline='top';
  lines.forEach((line,index)=>context.fillText(line,block.x-b.x,block.y-b.y+index*lineHeight+(lineHeight-(block.fontSize||18))/2));
 }
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>{canvas.width=1;canvas.height=1;blob?resolve(blob):reject(new Error('文字を含む画像を書き出せませんでした。'));},'image/png'));
}
