// Paper styles through both real canvas engines; isolated synthetic pages only.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const pw=require(process.env.PLAYWRIGHT_PATH||'playwright'),root=path.resolve(__dirname,'..'),engine=process.env.INK_ENGINE||'chromium';
const server=http.createServer((req,res)=>{
 if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}#host{width:100%;height:500px}</style><div id="host"></div><script type="module">import {createInkCanvas} from "/js/ink/canvas.js";import {createInfiniteInkCanvas} from "/js/ink/infinite-canvas.js";window.make=(kind,doc)=>{window.ink?.dispose();window.changes=[];window.ink=(kind==="infinite"?createInfiniteInkCanvas:createInkCanvas)(document.querySelector("#host"),{document:doc,onChange:d=>changes.push(d)});};window.ready=true;</script>');}
 const file=path.resolve(root,'.'+req.url.split('?')[0]);if(!file.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(file,(e,b)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type','text/javascript');res.end(b);});
});
let browser;
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await pw[engine].launch(engine==='chromium'?{headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}:{headless:true});
 const context=await browser.newContext({viewport:{width:384,height:700},hasTouch:true,serviceWorkers:'block'}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>ready);
 const initial={version:1,width:768,height:1152,ruled:true,strokes:[{id:'kept',color:'#111',width:3,points:[{x:300,y:300},{x:330,y:340}]}],future:{keep:[false,0,'原本']}};
 for(const kind of ['finite','infinite']){
  await page.evaluate(({kind,initial})=>make(kind,initial),{kind,initial});assert.deepEqual(await page.evaluate(()=>ink.getDocument()),initial,'opening legacy '+kind+' retains all fields');
  if(kind==='finite'){
   const future={...initial,paperStyle:'future-pattern',futurePaper:{keep:[false,0]}};
   await page.evaluate(doc=>make('finite',doc),future);
   assert.equal(await page.evaluate(()=>ink.ensureHeight(1000)),false);assert.equal(await page.evaluate(()=>changes.length),0,'no-op does not save or add undo history');
   assert.deepEqual(await page.evaluate(()=>ink.getDocument()),future,'opening and no-op preserve unknown paper metadata');
   assert.equal(await page.evaluate(()=>ink.ensureHeight(1152.1)),true);
   const grown={...future,height:1184};assert.deepEqual(await page.evaluate(()=>ink.getDocument()),grown,'only height increases to the next 32px boundary');assert.equal(await page.evaluate(()=>changes.length),1);
   assert.equal(await page.evaluate(()=>ink.ensureHeight(1153)),false);assert.equal(await page.evaluate(()=>changes.length),1);
   await page.evaluate(()=>ink.undo());assert.deepEqual(await page.evaluate(()=>ink.getDocument()),grown,'automatic extension is not an independent undo operation');assert.equal(await page.evaluate(()=>changes.length),1);
   await page.evaluate(()=>{const c=document.querySelector('canvas'),r=c.getBoundingClientRect();for(const type of ['pointerdown','pointerup'])c.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'pen',pointerId:1,isPrimary:true,button:0,buttons:type==='pointerup'?0:1,clientX:r.x+20,clientY:r.y+20}));});
   const strokeAdded=await page.evaluate(()=>ink.getDocument());assert.equal(strokeAdded.strokes.length,2);
   assert.equal(await page.evaluate(()=>ink.ensureHeight(1500)),true);const taller={...strokeAdded,height:1504};
   await page.evaluate(()=>ink.undo());assert.deepEqual(await page.evaluate(()=>ink.getDocument()),{...future,height:1504},'undo removes the last pen stroke while preserving paper required by text');
   await page.evaluate(()=>ink.redo());assert.deepEqual(await page.evaluate(()=>ink.getDocument()),taller,'redo restores pen and does not shrink paper');
   await page.evaluate(()=>ink.setPaperStyle('grid'));await page.evaluate(()=>ink.ensureHeight(1600));await page.evaluate(()=>ink.undo());assert.deepEqual(await page.evaluate(()=>ink.getDocument()),{...strokeAdded,height:1600},'paper style undo preserves the runtime text floor and unknown style');
   const beforeInvalidHeight=await page.evaluate(()=>ink.getDocument());
   const failures=await page.evaluate(()=>[null,undefined,NaN,Infinity,-1,0,'1200',65537].map(value=>{try{ink.ensureHeight(value);return false;}catch{return true;}}));assert(failures.every(Boolean),'invalid and oversized heights are rejected');assert.deepEqual(await page.evaluate(()=>ink.getDocument()),beforeInvalidHeight);
   await page.evaluate(()=>ink.setDisabled(true));assert.equal(await page.evaluate(()=>ink.ensureHeight(2000)),false);assert.deepEqual(await page.evaluate(()=>ink.getDocument()),beforeInvalidHeight,'readonly cannot enlarge the source');await page.evaluate(()=>ink.setDisabled(false));
   assert.equal(await page.evaluate(()=>ink.ensureHeight(65536)),true);assert.deepEqual(await page.evaluate(()=>ink.getDocument()),{...beforeInvalidHeight,height:65536});
   await page.evaluate(()=>ink.undo());assert.deepEqual(await page.evaluate(()=>ink.getDocument()),{...future,height:65536},'even old history cannot hide expanded text below the page');
   await page.evaluate(doc=>make('finite',doc),initial);
  }
  await page.evaluate(()=>ink.setPaperStyle('grid'));
  const grid=await page.evaluate(()=>ink.getDocument());assert.equal(grid.paperStyle,'grid');assert.equal(grid.ruled,false);assert.deepEqual(grid.strokes,initial.strokes);assert.deepEqual(grid.future,initial.future);
  await page.evaluate(()=>ink.undo());assert.deepEqual(await page.evaluate(()=>ink.getDocument()),initial,'paper undo restores the exact prior format');
  await page.evaluate(()=>ink.redo());assert.deepEqual(await page.evaluate(()=>ink.getDocument()),grid);
  const beforeResize=await page.evaluate(()=>ink.getDocument());await page.setViewportSize({width:669,height:867});await page.waitForTimeout(60);assert.deepEqual(await page.evaluate(()=>ink.getDocument()),beforeResize);
  await page.evaluate(()=>ink.setRuled(true));assert.equal((await page.evaluate(()=>ink.getDocument())).paperStyle,'ruled');await page.evaluate(()=>ink.setRuled(false));assert.equal((await page.evaluate(()=>ink.getDocument())).paperStyle,'plain');
  const beforeInvalid=await page.evaluate(()=>ink.getDocument());assert.equal(await page.evaluate(()=>{try{ink.setPaperStyle('invalid');return false;}catch{return true;}}),true);assert.deepEqual(await page.evaluate(()=>ink.getDocument()),beforeInvalid);
  await page.evaluate(()=>ink.setDisabled(true));await page.evaluate(()=>ink.setPaperStyle('dots'));assert.deepEqual(await page.evaluate(()=>ink.getDocument()),beforeInvalid);await page.evaluate(()=>ink.setDisabled(false));
  for(const style of ['plain','ruled','grid','dots']){
   await page.evaluate(({kind,style})=>{make(kind,{version:1,width:768,height:1152,ruled:false,strokes:[]});ink.setPaperStyle(style);},{kind,style});
   const pixels=await page.evaluate(async()=>{
    const info=ink.getExportInfo?.()||{bounds:{x:0,y:0},scale:1},blob=await ink.exportPNG(),bitmap=await createImageBitmap(blob),surface=document.createElement('canvas');surface.width=bitmap.width;surface.height=bitmap.height;const c=surface.getContext('2d');c.drawImage(bitmap,0,0);
    const pixel=(x,y)=>Array.from(c.getImageData(Math.floor((x-info.bounds.x)*info.scale),Math.floor((y-info.bounds.y)*info.scale),1,1).data);
    const result={x:pixel(32,15),y:pixel(15,32),dot:pixel(32,32)};bitmap.close();return result;
   });
   const dark=rgba=>rgba.slice(0,3).some(x=>x<252);
   assert.equal(dark(pixels.x),style==='grid',kind+' '+style+' vertical marks');assert.equal(dark(pixels.y),['ruled','grid'].includes(style),kind+' '+style+' horizontal marks');assert.equal(dark(pixels.dot),style!=='plain',kind+' '+style+' aligned marks exported');
  }
  if(kind==='infinite'){
   await page.evaluate(()=>{ink.setPaperStyle('grid');ink.setView({x:-16,y:-16,scale:1});});await page.waitForTimeout(40);
   const shifted=await page.evaluate(()=>{const c=document.querySelector('canvas'),r=c.getBoundingClientRect(),s=c.width/r.width;return Array.from(c.getContext('2d').getImageData(Math.floor(16*s),Math.floor(8*s),1,1).data);});assert(shifted.slice(0,3).some(x=>x<252),'infinite grid moves with world coordinates at negative positions');
  }
 }
 await page.evaluate(()=>ink.dispose());assert.deepEqual(errors,[]);await context.close();console.log('PASS '+engine+' paper legacy preservation, styles, history, resize, readonly, PNG patterns and world alignment');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();server.close();});
