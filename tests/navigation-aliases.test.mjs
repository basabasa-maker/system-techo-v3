import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalTab,migrateTabOrder} from '../js/navigation.js';
import {sanitizeTabOrder} from '../js/tab-navigation.js';
test('retired routes point at the retained feature groups',()=>{for(const tab of ['daily','weekly'])assert.equal(canonicalTab(tab),'calendar');for(const tab of ['sketch','handwriting'])assert.equal(canonicalTab(tab),'memo');assert.equal(canonicalTab('shopping'),'task');for(const tab of ['calendar','task','habit','meal','memo','goals'])assert.equal(canonicalTab(tab),tab);});
test('merged groups retain their first old position and all unaffected preferences',()=>{const saved=['handwriting','habit','weekly','task','memo','daily','meal','sketch','goals'];const before=JSON.stringify(saved);const available=['calendar','task','habit','meal','memo','goals'];assert.deepEqual(sanitizeTabOrder(migrateTabOrder(saved),available),['memo','habit','calendar','task','meal','goals']);assert.equal(JSON.stringify(saved),before);});
test('malformed and unknown preferences do not create routes or mutate authored data',()=>{assert.deepEqual(migrateTabOrder(null),[]);assert.deepEqual(migrateTabOrder({}),[]);assert.equal(canonicalTab('__proto__'),'__proto__');assert.deepEqual(sanitizeTabOrder(migrateTabOrder(['bad',null,42,'weekly','weekly']),['calendar','memo']),['calendar','memo']);});
