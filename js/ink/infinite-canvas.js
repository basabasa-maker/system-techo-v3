// A bounded raster viewport over an unbounded vector document. Moving the
// camera never rewrites vectors, page dimensions, metadata or save revisions.
export const MAX_WORLD_COORD = 1e12;
export const MIN_VIEW_SCALE = 1e-6;
export const MAX_VIEW_SCALE = 16;
const MAX_PIXELS = 8_000_000, MAX_SIDE = 8192, HISTORY_LIMIT = 50;
const clone = value => JSON.parse(JSON.stringify(value));
const finite = value => typeof value === 'number' && Number.isFinite(value);
const uid = () => globalThis.crypto?.randomUUID?.() || `stroke-${Date.now()}-${Math.random().toString(36).slice(2)}`;
function coordinate(value) {
  if (!finite(value) || Math.abs(value) > MAX_WORLD_COORD) throw new Error('移動できる座標の範囲を超えています。保存済みの筆跡は保持しています。');
  return value;
}
function checkedView(input) {
  if (!input || !finite(input.scale) || input.scale < MIN_VIEW_SCALE || input.scale > MAX_VIEW_SCALE) throw new Error('表示倍率の範囲を超えています。');
  return { x: coordinate(input.x), y: coordinate(input.y), scale: input.scale };
}
function readDocument(input) {
  const value = input || {version:1,width:768,height:1152,ruled:false,strokes:[]};
  if (value.version !== 1 || !finite(value.width) || value.width < 64 || value.width > 16384 || !finite(value.height) || value.height < 64 || value.height > 65536 || !Array.isArray(value.strokes)) throw new Error('自由帳の形式を読み込めません。元のデータは変更していません。');
  for (const stroke of value.strokes) {
    if (!stroke || typeof stroke.id !== 'string' || typeof stroke.color !== 'string' || !finite(stroke.width) || stroke.width <= 0 || stroke.width > MAX_WORLD_COORD || !Array.isArray(stroke.points) || !stroke.points.length) throw new Error('自由帳の筆跡を読み込めません。');
    for (const point of stroke.points) { coordinate(point?.x); coordinate(point?.y); }
  }
  return clone(value);
}
function strokeBounds(stroke) {
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for (const point of stroke.points) { left=Math.min(left,point.x);top=Math.min(top,point.y);right=Math.max(right,point.x);bottom=Math.max(bottom,point.y); }
  const radius=stroke.width/2;
  return {left:left-radius,top:top-radius,right:right+radius,bottom:bottom+radius};
}
const intersects = (a,b) => a.left<=b.right && a.right>=b.left && a.top<=b.bottom && a.bottom>=b.top;
function paintStroke(ctx,stroke,originX=0,originY=0) {
  ctx.strokeStyle=stroke.color;ctx.fillStyle=stroke.color;ctx.lineWidth=stroke.width;ctx.lineCap='round';ctx.lineJoin='round';
  const first=stroke.points[0];
  if(stroke.points.length===1){ctx.beginPath();ctx.arc(first.x-originX,first.y-originY,stroke.width/2,0,Math.PI*2);ctx.fill();return;}
  ctx.beginPath();ctx.moveTo(first.x-originX,first.y-originY);for(let i=1;i<stroke.points.length;i++)ctx.lineTo(stroke.points[i].x-originX,stroke.points[i].y-originY);ctx.stroke();
}
function distanceToSegment(p,a,b) {
  const dx=b.x-a.x,dy=b.y-a.y,ratio=dx||dy?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy))):0;
  return Math.hypot(p.x-a.x-ratio*dx,p.y-a.y-ratio*dy);
}
function touches(stroke,point,radius) {
  if(stroke.points.length===1)return Math.hypot(point.x-stroke.points[0].x,point.y-stroke.points[0].y)<=radius+stroke.width/2;
  for(let i=1;i<stroke.points.length;i++)if(distanceToSegment(point,stroke.points[i-1],stroke.points[i])<=radius+stroke.width/2)return true;
  return false;
}

export function createInfiniteInkCanvas(host,options={}) {
  if(!host?.ownerDocument)throw new TypeError('描画先が必要です。');
  let document=readDocument(options.document);
  const owner=host.ownerDocument,view=owner.defaultView,canvas=owner.createElement('canvas');
  canvas.className='ink-canvas ink-infinite-canvas';canvas.setAttribute('role','img');canvas.setAttribute('aria-label','上下左右に移動できる自由帳');
  Object.assign(canvas.style,{display:'block',width:'100%',height:'100%',touchAction:'none',userSelect:'none',WebkitUserSelect:'none',cursor:'crosshair'});
  const oldStyles={overflow:host.style.overflow,overscrollBehavior:host.style.overscrollBehavior};
  host.style.overflow='hidden';host.style.overscrollBehavior='contain';host.append(canvas);
  const ctx=canvas.getContext('2d',{alpha:false});if(!ctx){canvas.remove();Object.assign(host.style,oldStyles);throw new Error('このブラウザでは手書き描画を利用できません。');}
  let camera=options.view?checkedView(options.view):{x:0,y:0,scale:1},initialized=!!options.view;
  let cssWidth=0,cssHeight=0,backingScale=1,frame=0,disposed=false,active=null,navigation=null;
  let disabled=!!options.disabled,fingerDrawing=!!options.fingerDrawing,tool='pen',color='#243247',width=3;
  let undoStack=[],redoStack=[];
  const boundsCache=new WeakMap(),touchesMap=new Map(),listeners=[];
  const bounds=stroke=>{let result=boundsCache.get(stroke);if(!result){result=strokeBounds(stroke);boundsCache.set(stroke,result);}return result;};
  const state=()=>options.onStateChange?.({canUndo:undoStack.length>0,canRedo:redoStack.length>0,drawing:!!active,disabled,fingerDrawing,tool});
  const report=error=>{options.onError?.(error);};
  const getView=()=>({...camera});
  const notifyView=()=>options.onViewChange?.(getView());
  const viewportBounds=()=>({left:camera.x,top:camera.y,right:camera.x+cssWidth/camera.scale,bottom:camera.y+cssHeight/camera.scale});
  function paintRules(context,area,scale,originX=0,originY=0) {
    if(!document.ruled)return;
    // At distant zoom levels skip crowded lines while retaining world alignment.
    const step=32*Math.max(1,Math.ceil(6/(32*scale)));
    context.beginPath();context.lineWidth=1/scale;context.strokeStyle='#d9e2eb';
    for(let y=Math.ceil(area.top/step)*step;y<=area.bottom;y+=step){context.moveTo(area.left-originX,y-originY);context.lineTo(area.right-originX,y-originY);}
    context.stroke();
  }
  function render() {
    if(disposed||!cssWidth||!cssHeight)return;
    ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
    const scale=backingScale*camera.scale;
    ctx.setTransform(scale,0,0,scale,0,0);
    const area=viewportBounds();paintRules(ctx,area,camera.scale,camera.x,camera.y);
    for(const stroke of document.strokes)if(intersects(bounds(stroke),area))paintStroke(ctx,stroke,camera.x,camera.y);
    if(active?.kind==='pen')paintStroke(ctx,active.stroke,camera.x,camera.y);
  }
  function requestRender(){if(!frame)frame=view.requestAnimationFrame(()=>{frame=0;render();});}
  function resize(){
    if(disposed)return;
    const nextWidth=host.clientWidth,nextHeight=host.clientHeight;if(!nextWidth||!nextHeight)return;
    if(!initialized){camera={x:0,y:0,scale:nextWidth/document.width};checkedView(camera);initialized=true;}
    else if(cssWidth&&cssHeight){
      const next={...camera,x:camera.x+(cssWidth-nextWidth)/(2*camera.scale),y:camera.y+(cssHeight-nextHeight)/(2*camera.scale)};
      try{camera=checkedView(next);}catch(error){report(error);}
    }
    cssWidth=nextWidth;cssHeight=nextHeight;
    backingScale=Math.min(view.devicePixelRatio||1,2,Math.sqrt(MAX_PIXELS/(cssWidth*cssHeight)),MAX_SIDE/cssWidth,MAX_SIDE/cssHeight);
    canvas.width=Math.max(1,Math.floor(cssWidth*backingScale));canvas.height=Math.max(1,Math.floor(cssHeight*backingScale));
    render();notifyView();
  }
  function getDocument(){return clone(document);}
  function history(before){undoStack.push(before);if(undoStack.length>HISTORY_LIMIT)undoStack.shift();redoStack=[];}
  function changed(){render();state();options.onChange?.(getDocument());}
  function edit(next){document={...next,space:'infinite'};}
  function local(event){const box=canvas.getBoundingClientRect();return{x:event.clientX-box.left,y:event.clientY-box.top};}
  function world(event){const point=local(event);return{x:coordinate(camera.x+point.x/camera.scale),y:coordinate(camera.y+point.y/camera.scale)};}
  function capture(id){try{canvas.setPointerCapture(id);}catch{}}
  function release(id){try{if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);}catch{}}
  function finish(){
    if(!active)return false;
    const completed=active;active=null;release(completed.pointerId);
    if(completed.kind==='pen'){history(document);edit({...document,strokes:[...document.strokes,completed.stroke]});changed();return true;}
    if(completed.changed){history(completed.before);edit(document);changed();return true;}
    render();state();return false;
  }
  function cancelTouchDraft(){
    if(!active||active.pointerType!=='touch')return;
    const old=active;active=null;
    if(old.kind==='eraser')document=old.before;
    // Keep capture: this first finger now belongs to the two-finger pan.
    render();state();
  }
  function append(event){
    if(active?.kind!=='pen')return;
    let samples;try{samples=event.getCoalescedEvents?.();}catch{}
    for(const sample of samples?.length?samples:[event]){
      const point=world(sample),last=active.stroke.points.at(-1);
      if(!last||Math.hypot(point.x-last.x,point.y-last.y)>=Math.min(.15,.15/camera.scale))active.stroke.points.push(point);
    }
    requestRender();
  }
  function erase(point){
    const radius=14/camera.scale,probe={left:point.x-radius,top:point.y-radius,right:point.x+radius,bottom:point.y+radius};
    const remaining=document.strokes.filter(stroke=>!intersects(bounds(stroke),probe)||!touches(stroke,point,radius));
    if(remaining.length!==document.strokes.length){document={...document,strokes:remaining};active.changed=true;requestRender();}
  }
  function touchGeometry(){
    const points=[...touchesMap.values()];
    if(!points.length)return null;
    const center=points.reduce((sum,p)=>({x:sum.x+p.x/points.length,y:sum.y+p.y/points.length}),{x:0,y:0});
    return {...center,distance:points.length>1?Math.hypot(points[1].x-points[0].x,points[1].y-points[0].y):0};
  }
  function updateNavigation(next){
    if(!navigation){navigation=next;return;}
    const anchor={x:camera.x+navigation.x/camera.scale,y:camera.y+navigation.y/camera.scale};
    let scale=camera.scale;
    if(navigation.distance>0&&next.distance>0)scale=Math.max(MIN_VIEW_SCALE,Math.min(MAX_VIEW_SCALE,scale*next.distance/navigation.distance));
    camera=checkedView({x:anchor.x-next.x/scale,y:anchor.y-next.y/scale,scale});navigation=next;requestRender();notifyView();
  }
  function down(event){
    if(disposed)return;
    const touch=event.pointerType==='touch';
    if(active&&active.pointerType!=='touch')return; // a palm cannot move a Pencil stroke
    if(!touch){
      cancelTouchDraft();
      const priorTouches=[...touchesMap.keys()];touchesMap.clear();navigation=null;
      for(const id of priorTouches)release(id);
    }
    if(touch){
      touchesMap.set(event.pointerId,local(event));capture(event.pointerId);
      if(touchesMap.size>1||!fingerDrawing||disabled){
        if(touchesMap.size>1)cancelTouchDraft();
        event.preventDefault();navigation=touchGeometry();return;
      }
      if(navigation)return;
    }
    if(active)return;
    if((event.button===1||event.altKey)&&!touch){event.preventDefault();capture(event.pointerId);navigation={...local(event),distance:0,pointerId:event.pointerId};return;}
    if(disabled||event.button>0)return;
    event.preventDefault();capture(event.pointerId);
    const point=world(event);
    if(tool==='eraser'){active={kind:'eraser',pointerId:event.pointerId,pointerType:event.pointerType,before:document,changed:false};erase(point);}
    else active={kind:'pen',pointerId:event.pointerId,pointerType:event.pointerType,stroke:{id:uid(),color,width,points:[point]}};
    state();requestRender();
  }
  function move(event){
    if(active&&active.pointerType!=='touch'&&event.pointerType==='touch')return;
    if(active?.pointerId===event.pointerId){event.preventDefault();if(active.kind==='eraser')erase(world(event));else append(event);return;}
    if(touchesMap.has(event.pointerId)){
      touchesMap.set(event.pointerId,local(event));if(navigation){event.preventDefault();updateNavigation(touchGeometry());}return;
    }
    if(navigation?.pointerId===event.pointerId){event.preventDefault();updateNavigation({...local(event),distance:0,pointerId:event.pointerId});}
  }
  function up(event){
    if(active?.pointerId===event.pointerId){
      let failure;try{if(event.type==='pointerup'&&active.kind==='pen')append(event);}catch(error){failure=error;}
      finish();if(failure)report(failure);
    }
    if(touchesMap.has(event.pointerId)){
      touchesMap.delete(event.pointerId);release(event.pointerId);
      if(navigation)navigation=touchGeometry();
    }else if(navigation?.pointerId===event.pointerId){navigation=null;release(event.pointerId);}
  }
  function wheel(event){
    if(disposed||active)return;
    event.preventDefault();
    const factor=event.deltaMode===1?16:event.deltaMode===2?cssHeight:1;
    let dx=event.deltaX*factor,dy=event.deltaY*factor;
    if(event.shiftKey&&dx===0){dx=dy;dy=0;}
    camera=checkedView({...camera,x:camera.x+dx/camera.scale,y:camera.y+dy/camera.scale});requestRender();notifyView();
  }
  function listen(type,fn,opts){const safe=event=>{try{fn(event);}catch(error){report(error);}};canvas.addEventListener(type,safe,opts);listeners.push([type,safe,opts]);}
  listen('pointerdown',down,{passive:false});listen('pointermove',move,{passive:false});listen('pointerup',up);listen('pointercancel',up);listen('lostpointercapture',up);listen('wheel',wheel,{passive:false});listen('contextmenu',event=>event.preventDefault());
  const observer=typeof view.ResizeObserver==='function'?new view.ResizeObserver(resize):null;
  observer?.observe(host);view.addEventListener('resize',resize);resize();state();

  function setView(next){finish();camera=checkedView(next);initialized=true;navigation=null;requestRender();notifyView();return getView();}
  function resetView(){return setView({x:0,y:0,scale:cssWidth/document.width});}
  function allBounds(){
    if(!document.strokes.length)return {left:0,top:0,right:document.width,bottom:document.height};
    const result={left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity};
    for(const stroke of document.strokes){const b=bounds(stroke);result.left=Math.min(result.left,b.left);result.top=Math.min(result.top,b.top);result.right=Math.max(result.right,b.right);result.bottom=Math.max(result.bottom,b.bottom);}
    return result;
  }
  function fitContent(){
    finish();if(!document.strokes.length)return resetView();
    const b=allBounds(),padding=24,scale=Math.min(MAX_VIEW_SCALE,(cssWidth-padding*2)/Math.max(1,b.right-b.left),(cssHeight-padding*2)/Math.max(1,b.bottom-b.top));
    return setView({x:(b.left+b.right)/2-cssWidth/(2*scale),y:(b.top+b.bottom)/2-cssHeight/(2*scale),scale});
  }
  function setTool(next={}){
    finish();
    if(next.tool!=null){if(!['pen','eraser'].includes(next.tool))throw new TypeError('描画ツールが不正です。');tool=next.tool;}
    if(next.color!=null){if(typeof next.color!=='string'||!view.CSS?.supports('color',next.color))throw new TypeError('色が不正です。');color=next.color;}
    if(next.width!=null){if(!finite(next.width)||next.width<=0||next.width>64)throw new TypeError('線の太さが不正です。');width=next.width;}
    if(next.fingerDrawing!=null)fingerDrawing=!!next.fingerDrawing;
    canvas.style.cursor=tool==='eraser'?'cell':'crosshair';state();
  }
  function setRuled(ruled){if(disabled)return;finish();if(document.ruled===!!ruled)return;history(document);edit({...document,ruled:!!ruled});changed();}
  function undo(){if(disabled)return;finish();if(!undoStack.length)return;redoStack.push(document);document=undoStack.pop();changed();}
  function redo(){if(disabled)return;finish();if(!redoStack.length)return;undoStack.push(document);document=redoStack.pop();changed();}
  function clear(){if(disabled)return;finish();if(!document.strokes.length)return;history(document);edit({...document,strokes:[]});changed();}
  function setDisabled(value){finish();disabled=!!value;state();}
  function getExportInfo(){
    const b=allBounds(),padding=16,box={x:b.left-padding,y:b.top-padding,width:Math.max(1,b.right-b.left)+padding*2,height:Math.max(1,b.bottom-b.top)+padding*2};
    const scale=Math.min(1,Math.sqrt(MAX_PIXELS/(box.width*box.height)),MAX_SIDE/box.width,MAX_SIDE/box.height);
    return {bounds:box,scale,width:Math.max(1,Math.floor(box.width*scale)),height:Math.max(1,Math.floor(box.height*scale)),reduced:scale<1};
  }
  async function exportPNG(){
    finish();const info=getExportInfo(),surface=owner.createElement('canvas');surface.width=info.width;surface.height=info.height;
    const context=surface.getContext('2d',{alpha:false});if(!context)throw new Error('画像を書き出せませんでした。');
    context.fillStyle='#fff';context.fillRect(0,0,info.width,info.height);context.setTransform(info.scale,0,0,info.scale,0,0);
    paintRules(context,{left:info.bounds.x,top:info.bounds.y,right:info.bounds.x+info.bounds.width,bottom:info.bounds.y+info.bounds.height},info.scale,info.bounds.x,info.bounds.y);
    for(const stroke of document.strokes)paintStroke(context,stroke,info.bounds.x,info.bounds.y);
    return new Promise((resolve,reject)=>surface.toBlob(blob=>{surface.width=1;surface.height=1;blob?resolve(blob):reject(new Error('画像を書き出せませんでした。'));},'image/png'));
  }
  function finalize(){finish();return getDocument();}
  function dispose(){if(disposed)return;finish();disposed=true;observer?.disconnect();view.removeEventListener('resize',resize);if(frame)view.cancelAnimationFrame(frame);for(const [type,listener,opts]of listeners)canvas.removeEventListener(type,listener,opts);touchesMap.clear();navigation=null;canvas.width=1;canvas.height=1;canvas.remove();Object.assign(host.style,oldStyles);undoStack=[];redoStack=[];}
  return {getDocument,finalize,setTool,setRuled,undo,redo,clear,setDisabled,exportPNG,getExportInfo,dispose,getView,setView,resetView,fitContent};
}
