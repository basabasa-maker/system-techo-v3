import test from 'node:test';
import assert from 'node:assert/strict';
import {readTextBlocks,createTextBlock,updateTextBlock,plainTextForMemo,legacyTextBlock} from '../js/ink/text-model.js';

test('reading legacy content is virtual and does not migrate or normalize original text',()=>{
 const content={text:'前の本文\r\n二行目',drawing:{width:768,height:1152,strokes:[]},unknown:false};
 const before=JSON.stringify(content);assert.deepEqual(readTextBlocks(undefined),[]);
 const block=legacyTextBlock(content.text,content.drawing);assert.equal(block.text,content.text);assert.equal(block.id,'__legacy-text__');
 assert.equal(JSON.stringify(content),before);
});
test('text block edits preserve unknown data and retain logical coordinates',()=>{
 const original=[{id:'old',x:-1000,y:400,width:280,text:'元の文字',future:{zero:0,keep:false}}];
 const read=readTextBlocks(original);read[0].future.zero=8;assert.equal(original[0].future.zero,0);
 const next=updateTextBlock(original,'old',{text:'追記した文字'});assert.equal(next[0].text,'追記した文字');assert.equal(next[0].x,-1000);assert.deepEqual(next[0].future,original[0].future);assert.equal(original[0].text,'元の文字');
});
test('malformed and duplicate blocks fail closed instead of disappearing on save',()=>{
 for(const blocks of [{},[{id:'bad',x:Infinity,y:0,width:200,text:'a'}],[{id:'bad',x:0,y:0,width:0,text:'a'}],[{id:'same',x:0,y:0,width:200,text:'a'},{id:'same',x:0,y:0,width:200,text:'b'}]])assert.throws(()=>readTextBlocks(blocks));
 assert.throws(()=>updateTextBlock([{id:'ok',x:0,y:0,width:200,text:'a'}],'ok',{y:NaN}));
});
test('new blocks do not rewrite another block or document and have distinct stable ids',()=>{
 const one=createTextBlock({x:100,y:200,text:'日本語'}),two=createTextBlock({x:100,y:200});
 assert.notEqual(one.id,two.id);assert.equal(one.text,'日本語');assert.equal(one.x,100);assert.equal(one.width,320);assert.equal(readTextBlocks([one,two]).length,2);
});
test('memo text extraction keeps legacy CRLF and block order without duplicates of virtual text',()=>{
 const blocks=[{id:'1',x:0,y:0,width:300,text:'付箋1'},{id:'2',x:0,y:100,width:300,text:'  \n'},{id:'3',x:0,y:300,width:300,text:'付箋2\n継続'}];
 assert.equal(plainTextForMemo({legacyText:'元の\r\n本文',blocks}),'元の\r\n本文\n\n付箋1\n\n付箋2\n継続');
 assert.equal(plainTextForMemo({legacyText:'元の\r\n本文',blocks:[]}),'元の\r\n本文');
 assert.equal(plainTextForMemo({blocks}),'付箋1\n\n付箋2\n継続');
});
