import test from 'node:test';
import assert from 'node:assert/strict';
import {viewportHeight,bindViewportHeight} from '../js/viewport.js';

test('viewport sizing rejects transient zero and invalid values without losing the keyboard offset',()=>{
 assert.equal(viewportHeight({innerHeight:650,visualViewport:{height:0,offsetTop:0}}),650);
 assert.equal(viewportHeight({innerHeight:650,visualViewport:{height:NaN,offsetTop:0}}),650);
 assert.equal(viewportHeight({innerHeight:650,visualViewport:{height:Infinity,offsetTop:0}}),650);
 assert.equal(viewportHeight({innerHeight:650,visualViewport:{height:400,offsetTop:40}}),440);
 assert.equal(viewportHeight({innerHeight:650}),650);
 assert.equal(viewportHeight({innerHeight:0,visualViewport:{height:0,offsetTop:0}}),null);
});

test('foreground settles late geometry without replacing an editor; disposing removes recovery work',()=>{
 const win=new EventTarget(),doc=new EventTarget(),timers=new Map();let seq=0,paints=0;
 win.innerHeight=650;win.visualViewport=Object.assign(new EventTarget(),{height:0,offsetTop:0});
 win.setTimeout=fn=>{timers.set(++seq,fn);return seq;};win.clearTimeout=id=>timers.delete(id);doc.visibilityState='visible';
 const existingEditor={},element={style:{},editor:existingEditor};
 const dispose=bindViewportHeight(element,{win,doc,onResize:()=>paints++});assert.equal(element.style.height,'650px');
 win.visualViewport.height=120;win.dispatchEvent(new Event('pageshow'));assert.equal(element.style.height,'120px');
 win.visualViewport.height=650;for(const [id,fn] of [...timers]){timers.delete(id);fn();}assert.equal(element.style.height,'650px');assert.equal(element.editor,existingEditor);
 doc.visibilityState='hidden';win.visualViewport.height=0;doc.dispatchEvent(new Event('visibilitychange'));assert.equal(element.style.height,'650px');assert.equal(timers.size,0);
 doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));assert.equal(element.style.height,'650px');assert(timers.size>0);
 dispose();assert.equal(timers.size,0);const count=paints;win.dispatchEvent(new Event('resize'));doc.dispatchEvent(new Event('visibilitychange'));assert.equal(paints,count);
});
