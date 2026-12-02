// Synthetic drawing data only. No production API or user browser profile is used.
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const playwright = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(__dirname, '..');
const engine = process.env.INK_ENGINE || 'chromium';
const server = http.createServer((request, response) => {
  if (request.url === '/') {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}#host{width:100%;height:500px}</style><div id="host"></div><script type="module">import {createInkCanvas} from "/js/ink/canvas.js";window.changes=[];window.states=[];window.ink=createInkCanvas(document.querySelector("#host"),{document:{version:1,width:768,height:1536,ruled:true,strokes:[],future_metadata:{nested:[0,false,"原本保持"]}},onChange:doc=>window.changes.push(doc),onStateChange:state=>window.states.push(state)});</script>');
    return;
  }
  const file = path.resolve(root, '.' + request.url.split('?')[0]);
  if (!file.startsWith(root + path.sep)) return response.writeHead(403).end();
  fs.readFile(file, (error, bytes) => {
    if (error) return response.writeHead(404).end();
    response.setHeader('Content-Type', 'text/javascript'); response.end(bytes);
  });
});
let browser;
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await playwright[engine].launch(engine === 'chromium' ? {headless:true,executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'} : {headless:true});
  const context = await browser.newContext({viewport:{width:384,height:700},hasTouch:true,serviceWorkers:'block'});
  const page = await context.newPage();
  const errors=[]; page.on('pageerror', error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>Boolean(window.ink),{},{timeout:4000});
  const send = (type, points, pointerType='pen', pointerId=1) => page.evaluate(({type,points,pointerType,pointerId})=>{
    const canvas=document.querySelector('canvas'), box=canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId,pointerType,isPrimary:true,button:type==='pointerdown'?0:-1,buttons:type==='pointerup'||type==='pointercancel'?0:1,clientX:box.left+points[0],clientY:box.top+points[1]}));
  },{type,points,pointerType,pointerId});
  await send('pointerdown',[32,32]); await send('pointermove',[96,96]);
  assert.equal(await page.evaluate(()=>changes.length),0,'do not serialize a full document for each move');
  await send('pointerup',[128,128]);
  let doc = await page.evaluate(()=>ink.getDocument());
  assert.equal(doc.version,1); assert.equal(doc.strokes.length,1);
  assert.deepEqual(doc.future_metadata,{nested:[0,false,'原本保持']},'drawing retains unsupported metadata after pen input');
  assert.equal(doc.strokes[0].points[0].x,64,'pointer maps to logical page coordinates');
  assert.equal(doc.strokes[0].points[0].y,64);
  assert.equal(await page.evaluate(()=>changes.length),1);
  await page.evaluate(()=>{const copy=ink.getDocument();copy.strokes[0].points[0].x=999;});
  assert.equal((await page.evaluate(()=>ink.getDocument())).strokes[0].points[0].x,64,'callers cannot mutate retained drawing');
  await page.setViewportSize({width:768,height:700}); await page.waitForTimeout(75);
  assert.deepEqual(await page.evaluate(()=>ink.getDocument()),doc,'resize retains all logical points and settings');
  await send('pointerdown',[300,100]); await send('pointermove',[350,150]); await send('pointercancel',[350,150]);
  assert.equal((await page.evaluate(()=>ink.getDocument())).strokes.length,2,'pointer cancellation retains already drawn ink');
  await page.evaluate(()=>ink.undo()); assert.equal((await page.evaluate(()=>ink.getDocument())).strokes.length,1);
  await page.evaluate(()=>ink.redo()); assert.equal((await page.evaluate(()=>ink.getDocument())).strokes.length,2);
  await page.evaluate(()=>ink.clear()); assert.equal((await page.evaluate(()=>ink.getDocument())).strokes.length,0);
  await page.evaluate(()=>ink.undo()); assert.equal((await page.evaluate(()=>ink.getDocument())).strokes.length,2,'clear is reversible');
  await page.evaluate(()=>{ink.setTool({tool:'eraser'});});
  await send('pointerdown',[64,64]); await send('pointerup',[64,64]);
  assert.equal((await page.evaluate(()=>ink.getDocument())).strokes.length,1,'eraser removes only a touched stroke');
  assert.deepEqual((await page.evaluate(()=>ink.getDocument())).future_metadata,{nested:[0,false,'原本保持']},'erasing must not discard unsupported fields');
  await page.evaluate(()=>ink.undo());
  const beforeTouch=await page.evaluate(()=>ink.getDocument());
  await send('pointerdown',[100,300],'touch',9); await send('pointermove',[100,180],'touch',9); await send('pointerup',[100,180],'touch',9);
  assert.ok(await page.evaluate(()=>document.querySelector('#host').scrollTop)>0,'finger gesture scrolls the drawing surface');
  assert.deepEqual(await page.evaluate(()=>ink.getDocument()),beforeTouch,'touch navigation does not draw');
  await page.evaluate(()=>{document.querySelector('#host').scrollTop=0;ink.setTool({tool:'pen',color:'#ff0000',width:8,fingerDrawing:true});});
  await send('pointerdown',[200,200],'touch',10); await send('pointerup',[220,210],'touch',10);
  assert.equal((await page.evaluate(()=>ink.getDocument())).strokes.length,3,'explicit finger drawing mode accepts touch');
  await page.evaluate(()=>ink.setTool({fingerDrawing:false}));
  await send('pointerdown',[400,200]); await send('pointermove',[410,210]);
  const finalized=await page.evaluate(()=>ink.finalize());
  assert.equal(finalized.strokes.length,4,'navigation can synchronously finalize an unfinished stroke');
  await send('pointerup',[420,220]);
  assert.equal((await page.evaluate(()=>ink.getDocument())).strokes.length,4,'late pointerup cannot append a second stroke');
  const png = await page.evaluate(async()=>{const blob=await ink.exportPNG();return {type:blob.type,size:blob.size};});
  assert.equal(png.type,'image/png'); assert.ok(png.size>100);
  const visual = await page.evaluate(async()=>{
    const blob=await ink.exportPNG(), bitmap=await createImageBitmap(blob);
    const surface=document.createElement('canvas');surface.width=bitmap.width;surface.height=bitmap.height;
    const ctx=surface.getContext('2d');ctx.drawImage(bitmap,0,0);
    const color=Array.from(ctx.getImageData(64,64,1,1).data);bitmap.close();
    return color;
  });
  assert.ok(visual[0]<100 && visual[1]<100 && visual[2]<120,'PNG contains retained ink, not just paper');
  await page.setViewportSize({width:382,height:618}); await page.waitForTimeout(75);
  await page.evaluate(()=>{document.querySelector('#host').scrollTop=150;});
  await send('pointerdown',[80,400]);
  await send('pointermove',[90,410],'touch',14);
  await page.setViewportSize({width:951,height:620}); await page.waitForTimeout(75);
  await send('pointermove',[240,100]); await send('pointerup',[250,110]);
  const rotated=await page.evaluate(()=>ink.getDocument());
  assert.equal(rotated.strokes.length,5,'interrupted orientation change and touch palm preserve one pen stroke');
  assert.equal(Math.round(rotated.strokes.at(-1).points[0].x),161,'scrolled pen maps from viewport into logical coordinates');
  assert.equal(rotated.strokes.at(-1).points[0].y>700,true,'scroll offset participates in page coordinates');
  for (const size of [{width:669,height:902},{width:385,height:609},{width:594,height:406}]) {
    await page.setViewportSize(size);await page.waitForTimeout(50);
    assert.deepEqual(await page.evaluate(()=>ink.getDocument()),rotated,'Duo viewport variation must not modify drawing');
  }
  await page.evaluate(()=>ink.setDisabled(true));
  const beforeDisabled=await page.evaluate(()=>ink.getDocument());
  await send('pointerdown',[400,300]); await send('pointerup',[430,330]);
  assert.deepEqual(await page.evaluate(()=>ink.getDocument()),beforeDisabled,'read-only canvas cannot modify documents');
  await page.evaluate(()=>ink.dispose());
  assert.equal(await page.locator('#host canvas').count(),0,'dispose releases owned DOM');
  assert.deepEqual(errors,[]);
  console.log('PASS',engine,'drawing, resize, cancellation, history, eraser, navigation, export and disposal');
  await context.close();
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();server.close();});
