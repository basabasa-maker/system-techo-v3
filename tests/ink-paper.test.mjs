import test from 'node:test';
import assert from 'node:assert/strict';
import {PAPER_STYLES,paperStyleOf,paintPaperPattern,checkedPaperStyle} from '../js/ink/paper.js';

const context=()=>{
 const calls=[];
 const ctx={beginPath(){calls.push(['begin']);},moveTo(...args){calls.push(['move',...args]);},lineTo(...args){calls.push(['line',...args]);},stroke(){calls.push(['stroke']);},arc(...args){calls.push(['arc',...args]);},fill(){calls.push(['fill']);}};
 return {ctx,calls};
};
test('four paper styles retain legacy and unknown document fields without mutation',()=>{
 assert.deepEqual([...PAPER_STYLES],['plain','ruled','grid','dots']);
 for(const [drawing,style]of [[{},'plain'],[{ruled:true},'ruled'],[{ruled:true,paperStyle:'dots'},'dots'],[{ruled:false,paperStyle:'grid'},'grid'],[{ruled:true,paperStyle:'future-paper',future:{keep:false}},'ruled']]){
  const before=structuredClone(drawing);assert.equal(paperStyleOf(drawing),style);assert.deepEqual(drawing,before);
 }
 assert.throws(()=>checkedPaperStyle('future-paper'),/紙/);
 assert.throws(()=>checkedPaperStyle(null),/紙/);
});
test('blank paper emits no grid paths and ruled paper uses world horizontal coordinates',()=>{
 const {ctx,calls}=context();paintPaperPattern(ctx,'plain',{left:0,top:0,right:100,bottom:100},1);assert.deepEqual(calls,[]);
 paintPaperPattern(ctx,'ruled',{left:-48,top:-40,right:48,bottom:40},1,-48,-40);
 assert.deepEqual(calls.filter(x=>x[0]==='move'),[['move',0,8],['move',0,40],['move',0,72]]);
 assert.deepEqual(calls.filter(x=>x[0]==='line'),[['line',96,8],['line',96,40],['line',96,72]]);
});
test('grid adds both axes and dots remain aligned to the same world grid',()=>{
 const g=context();paintPaperPattern(g.ctx,'grid',{left:0,top:0,right:64,bottom:64},1);
 assert.deepEqual(g.calls.filter(x=>x[0]==='move'),[['move',0,0],['move',0,32],['move',0,64],['move',0,0],['move',32,0],['move',64,0]]);
 const d=context();paintPaperPattern(d.ctx,'dots',{left:-16,top:-16,right:48,bottom:48},1,-16,-16);
 assert.deepEqual(d.calls.filter(x=>x[0]==='arc').map(x=>x.slice(1,3)),[[16,16],[48,16],[16,48],[48,48]]);
 assert.equal(d.calls.filter(x=>x[0]==='fill').length,1);
});
test('distant zoom bounds pattern work and subtracts large world origins before painting',()=>{
 const {ctx,calls}=context();paintPaperPattern(ctx,'dots',{left:1e12,top:-1e12,right:1e12+384e6,bottom:-1e12+500e6},1e-6,1e12,-1e12);
 const dots=calls.filter(x=>x[0]==='arc');assert(dots.length>0&&dots.length<2000);
 for(const dot of dots)assert(dot[1]>=0&&dot[1]<=384e6&&dot[2]>=0&&dot[2]<=500e6);
});
