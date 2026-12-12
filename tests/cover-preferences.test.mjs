import test from 'node:test';
import assert from 'node:assert/strict';
import {COVER_KEY,readCoverPreferences,saveCoverPreferences} from '../js/cover/preferences.js';

const fixture=()=>{const rows=new Map([['sth_v3_memo_all','original notes'],['sth_v3_workspace','original workspace']]);return {rows,getItem:key=>rows.get(key)??null,setItem:(key,value)=>rows.set(key,value)};};

test('new cover defaults to black and only touches a display preference',()=>{
 const storage=fixture();assert.deepEqual(readCoverPreferences(storage),{enabled:true,color:'black'});assert.equal(storage.rows.size,2);
 saveCoverPreferences({enabled:false,color:'white'},storage);
 assert.deepEqual(readCoverPreferences(storage),{enabled:false,color:'white'});
 assert.equal(storage.getItem('sth_v3_memo_all'),'original notes');assert.equal(storage.getItem('sth_v3_workspace'),'original workspace');
});
test('malformed cover preferences are read safely without rewriting the original',()=>{
 const storage=fixture();storage.setItem(COVER_KEY,'broken');assert.deepEqual(readCoverPreferences(storage),{enabled:true,color:'black'});assert.equal(storage.getItem(COVER_KEY),'broken');
 storage.setItem(COVER_KEY,JSON.stringify({enabled:false,color:'unknown',future:{keep:0}}));assert.deepEqual(readCoverPreferences(storage),{enabled:false,color:'black'});
});
test('invalid input and storage failure never report a successful save',()=>{
 const storage=fixture();assert.throws(()=>saveCoverPreferences({enabled:'yes',color:'black'},storage));assert.throws(()=>saveCoverPreferences({enabled:true,color:'blue'},storage));
 assert.throws(()=>saveCoverPreferences({enabled:true,color:'white'},{setItem(){throw Error('synthetic quota');}}),/quota/);assert.equal(storage.rows.size,2);
});
