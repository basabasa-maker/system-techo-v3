// DOM text editors anchored to logical ink coordinates, never the window.
import {paperStyleOf} from './paper.js';
import {readTextBlocks,createTextBlock,updateTextBlock,legacyTextBlock,LEGACY_TEXT_ID,lineHeightOf,fontOf,wrappedTextLines} from './text-model.js';
export function createInkTextLayer(host,options={}){
 if(!host?.ownerDocument)throw new TypeError('文字を置く紙面が必要です。');
 const owner=host.ownerDocument,view=owner.defaultView,canvas=host.querySelector('.ink-canvas');
 if(!canvas)throw new Error('文字を置く描画面がありません。');
 let blocks=readTextBlocks(options.blocks),legacyText=options.legacyText||'',drawing=options.drawing,disabled=!!options.disabled,disposed=false,selected=null,drag=null,frame=0,legacyPresent=!!legacyText;
 if(typeof legacyText!=='string')throw new Error('ノート本文を読み込めません。');
 const infinite=!!options.infinite,mount=infinite?host:(host.querySelector('.ink-canvas-page')||host),oldPosition=mount.style.position;
 if(view.getComputedStyle(mount).position==='static')mount.style.position='relative';
 const root=owner.createElement('div');root.className='ink-text-layer';root.setAttribute('aria-label','紙面の文字');mount.append(root);
 const measure=owner.createElement('canvas').getContext('2d'),nodes=new Map();
 const clone=value=>JSON.parse(JSON.stringify(value));
 const currentCamera=()=>infinite?(options.getView?.()||{x:0,y:0,scale:1}):{x:0,y:0,scale:canvas.getBoundingClientRect().width/(drawing?.width||768)};
 const virtualLegacy=()=>legacyPresent?{...legacyTextBlock(legacyText||' ',drawing),text:legacyText}:null;
 const rowFor=id=>id===LEGACY_TEXT_ID?virtualLegacy():blocks.find(block=>block.id===id);
 let lastSize={width:host.clientWidth,height:host.clientHeight},lastCamera=currentCamera(),restoringView=false;
 const requestHeight=()=>{if(infinite||!options.onRequestHeight)return;let bottom=drawing?.height||1152;for(const node of nodes.values()){const block=rowFor(node.wrap.dataset.textId);if(block)bottom=Math.max(bottom,block.y+parseFloat(node.input.style.height||'32')+32);}options.onRequestHeight(bottom);};
 const report=error=>{if(options.onError)options.onError(error);else throw error;};
 const emit=()=>options.onChange?.(clone(blocks));
 function update(id,patch){
  if(disabled)return;
  if(id===LEGACY_TEXT_ID){if('text'in patch){legacyText=patch.text;options.onLegacyChange?.(legacyText);}return;}
  blocks=updateTextBlock(blocks,id,patch);emit();
 }
 function select(id){selected=id;for(const [key,node]of nodes)node.wrap.classList.toggle('is-selected',key===id);}
 function place(node,block){
  const camera=currentCamera(),scale=camera.scale||1;
  node.wrap.style.transform=`translate(${(block.x-camera.x)*scale}px, ${(block.y-camera.y)*scale}px) scale(${scale})`;
  node.wrap.style.width=block.width+'px';node.controls.style.transform=`scale(${1/scale})`;node.actions.style.transform=`scale(${1/scale})`;node.input.style.font=fontOf(block);node.input.style.setProperty('font-size',(block.fontSize||18)+'px','important');node.input.style.lineHeight=lineHeightOf(block)+'px';node.input.style.color=block.color||'#172b4d';
  const visible=host.clientWidth>0&&host.getClientRects().length>0;
  if(node.measuredText!==block.text||node.measuredWidth!==block.width||node.measuredFont!==block.fontSize||node.measuredVisible!==visible){
   node.lineCount=measure?wrappedTextLines(measure,block).length:block.text.split(/\r?\n/).length;node.measuredText=block.text;node.measuredWidth=block.width;node.measuredFont=block.fontSize;node.measuredVisible=visible;
   // Native Japanese line breaking/emoji can need more rows than Canvas predicts.
   // Measure only when content/layout changes, never on an ordinary camera pan.
   node.input.style.height='0px';node.measuredHeight=Math.max(lineHeightOf(block),node.lineCount*lineHeightOf(block),node.input.scrollHeight);
  }
  const height=node.measuredHeight;node.input.style.height=height+'px';
  const screenY=(block.y-camera.y)*scale-(infinite?0:host.scrollTop);
  let controlTop=-29/scale;
  if(screenY<30){const below=screenY+height*scale,target=below>=4&&below<=host.clientHeight-28?below:Math.max(4,Math.min(host.clientHeight-28,below));controlTop=(target-screenY)/scale;}
  node.controls.style.top=controlTop+'px';node.controls.style.transformOrigin='left top';
 }
 function cancelDrag(){
  if(!drag)return;const operation=drag;drag=null;clearTimeout(operation.timer);try{operation.handle.releasePointerCapture(operation.pointerId);}catch{};operation.node.wrap.classList.remove('is-moving');
 }
 function commitDrag(){
  if(!drag)return;const operation=drag;cancelDrag();
  if(operation.ready&&operation.changed&&!disabled)update(operation.id,{x:operation.x,y:operation.y});
  refresh();if(operation.ready&&operation.changed)requestHeight();
 }
 function makeNode(block){
  const wrap=owner.createElement('div');wrap.className='ink-text-block';wrap.dataset.textId=block.id;
  const controls=owner.createElement('div');controls.className='ink-text-controls';
  const handle=owner.createElement('button');handle.type='button';handle.className='ink-text-move';handle.textContent=block.id===LEGACY_TEXT_ID?'本文':'長押しで移動';handle.setAttribute('aria-label',block.id===LEGACY_TEXT_ID?'前からある本文':'文字を長押しで移動');handle.disabled=disabled||block.id===LEGACY_TEXT_ID;
  const menu=owner.createElement('button');menu.type='button';menu.className='ink-text-menu';menu.textContent='⋯';menu.setAttribute('aria-label','文字の操作');menu.setAttribute('aria-expanded','false');
  const actions=owner.createElement('div');actions.className='ink-text-menu-items';actions.hidden=true;
  const remove=owner.createElement('button');remove.type='button';remove.className='ink-text-remove';remove.textContent='この文字を削除';actions.append(remove);
  menu.addEventListener('click',()=>{select(block.id);actions.hidden=!actions.hidden;menu.setAttribute('aria-expanded',String(!actions.hidden));});
  remove.addEventListener('click',()=>{
   if(disabled)return;
   if(!view.confirm('この文字を削除しますか？筆跡と他の文字は残ります。'))return;
   if(block.id===LEGACY_TEXT_ID){legacyText='';legacyPresent=false;options.onLegacyChange?.('');}else{blocks=blocks.filter(row=>row.id!==block.id);emit();}
   refresh();
  });
  controls.append(handle,menu);const input=owner.createElement('textarea');input.className='ink-text-input';input.setAttribute('aria-label',block.id===LEGACY_TEXT_ID?'前からあるノート本文':'紙面の文字');input.setAttribute('spellcheck','true');input.setAttribute('autocomplete','off');input.setAttribute('wrap','soft');input.value=block.text;input.readOnly=disabled;
  input.addEventListener('input',()=>{if(disabled)return;try{update(block.id,{text:input.value});place(node,rowFor(block.id));requestHeight();}catch(error){report(error);}});
  input.addEventListener('focus',()=>select(block.id));
  // The textarea owns native Scribble/selection. Its touches never become canvas ink.
  wrap.addEventListener('pointerdown',event=>event.stopPropagation());
  handle.addEventListener('pointerdown',event=>{
   if(disabled||block.id===LEGACY_TEXT_ID||event.button>0)return;
   event.preventDefault();event.stopPropagation();select(block.id);cancelDrag();
   const row=rowFor(block.id);drag={id:block.id,node,handle,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,originalX:row.x,originalY:row.y,x:row.x,y:row.y,ready:false,changed:false};
   try{handle.setPointerCapture(event.pointerId);}catch{}
   drag.timer=view.setTimeout(()=>{if(!drag)return;drag.ready=true;node.wrap.classList.add('is-moving');},350);
  });
  handle.addEventListener('pointermove',event=>{
   if(drag?.pointerId!==event.pointerId)return;
   const dx=event.clientX-drag.startX,dy=event.clientY-drag.startY;
   if(!drag.ready){if(Math.hypot(dx,dy)>8)cancelDrag();return;}
   event.preventDefault();const scale=currentCamera().scale||1;
   const x=drag.originalX+dx/scale,y=drag.originalY+dy/scale;
   if(!Number.isFinite(x+y)||Math.abs(x)>1e12||Math.abs(y)>1e12)return;
   drag.x=infinite?x:Math.max(0,Math.min((drawing?.width||768)-rowFor(block.id).width,x));drag.y=infinite?y:Math.max(0,y);drag.changed=dx!==0||dy!==0;
   place(node,{...rowFor(block.id),x:drag.x,y:drag.y});
  },{passive:false});
  for(const type of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(type,event=>{if(drag?.pointerId===event.pointerId)commitDrag();});
  wrap.append(controls,input,actions);root.append(wrap);
  const node={wrap,input,handle,menu,remove,controls,actions};nodes.set(block.id,node);return node;
 }
 function refresh(next={}){
  if(disposed)return;
  const currentSize={width:host.clientWidth,height:host.clientHeight},sizeChanged=currentSize.width!==lastSize.width||currentSize.height!==lastSize.height;
  const editing=root.contains(owner.activeElement)&&owner.activeElement?.tagName==='TEXTAREA';
  if(sizeChanged&&infinite&&editing&&options.setView&&!restoringView){restoringView=true;try{options.setView({...currentCamera(),x:lastCamera.x,y:lastCamera.y});}finally{restoringView=false;}}
  lastSize=currentSize;lastCamera=currentCamera();
  if(next.drawing)drawing=next.drawing;
  if(Object.hasOwn(next,'blocks'))blocks=readTextBlocks(next.blocks);
  if(Object.hasOwn(next,'legacyText')){if(typeof next.legacyText!=='string')throw new Error('ノート本文を確認できません。');legacyText=next.legacyText;if(legacyText)legacyPresent=true;}
  const rows=[virtualLegacy(),...blocks].filter(Boolean),ids=new Set(rows.map(row=>row.id));
  for(const [id,node]of nodes)if(!ids.has(id)){node.wrap.remove();nodes.delete(id);}
  for(const block of rows){
   const node=nodes.get(block.id)||makeNode(block);
   // A redraw from a camera resize must never reset text selection or the caret.
   if(node.input.value!==block.text.replace(/\r\n?/g,'\n'))node.input.value=block.text;
   node.input.readOnly=disabled;node.handle.disabled=disabled||block.id===LEGACY_TEXT_ID;node.menu.disabled=disabled;node.remove.disabled=disabled;place(node,block);
  }
  select(selected);
 }
 function request(){if(!frame)frame=view.requestAnimationFrame(()=>{frame=0;refresh();});}
 const observer=typeof view.ResizeObserver==='function'?new view.ResizeObserver(request):null;observer?.observe(host);observer?.observe(canvas);view.addEventListener('resize',request);
 function finishEditing(){commitDrag();const focused=owner.activeElement;if(focused&&root.contains(focused))focused.blur();}
 function setDisabled(value){if(value)finishEditing();disabled=!!value;refresh();}
 function addBlock(value={}){
  if(disabled||disposed)return null;
  const camera=currentCamera(),scale=camera.scale||1,pageWidth=drawing?.width||768;
  const width=value.width??Math.max(64,Math.min(320,(host.clientWidth-48)/scale,infinite?16384:pageWidth-32));
  let x=value.x??(infinite?camera.x+24/scale:16),y=infinite?camera.y+40/scale:host.scrollTop/scale+40/scale;
  const proposed={width,fontSize:value.fontSize||18,text:value.text||''},proposedHeight=(measure?wrappedTextLines(measure,proposed).length:1)*lineHeightOf(proposed);
  if(value.y===undefined){
   const step=paperStyleOf(drawing)==='plain'?1:32,align=n=>Math.ceil(n/step)*step;y=align(y);
   const obstacles=[virtualLegacy(),...blocks].filter(Boolean);
   // An explicit add finds a free writing area rather than covering old text.
   for(let attempt=0;attempt<=obstacles.length;attempt++){
    let moved=false;
    for(const row of obstacles){const height=Math.max(nodes.get(row.id)?.measuredHeight||0,(measure?wrappedTextLines(measure,row).length:row.text.split(/\r?\n/).length)*lineHeightOf(row));if(x<row.x+row.width&&x+width>row.x&&y<row.y+height+16&&y+proposedHeight>row.y-16){y=align(row.y+height+16);moved=true;}}
    if(!moved)break;
   }
  }
  const next=createTextBlock({x,y,width,...value});
  blocks=readTextBlocks([...blocks,next]);emit();refresh();requestHeight();select(next.id);
  if(infinite&&options.setView){const c=currentCamera(),top=(next.y-c.y)*c.scale;if(top<32||top+proposedHeight*c.scale>host.clientHeight)options.setView({...c,y:next.y-40/c.scale});}
  else if(!infinite){const top=next.y*scale;if(top<host.scrollTop||top+proposedHeight*scale>host.scrollTop+host.clientHeight)host.scrollTop=Math.max(0,top-40);}
  const input=nodes.get(next.id).input;input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);return clone(next);
 }
 function dispose(){if(disposed)return;finishEditing();disposed=true;observer?.disconnect();view.removeEventListener('resize',request);if(frame)view.cancelAnimationFrame(frame);root.remove();mount.style.position=oldPosition;nodes.clear();}
 refresh();return {refresh,addBlock,finishEditing,finalize:finishEditing,setDisabled,getBlocks:()=>clone(blocks),dispose};
}
