import test from 'node:test';
import assert from 'node:assert/strict';
import {assertTransferFrame} from '../js/native-transfer-guard.js';
const doc={querySelector:()=>null};
test('durable queued records do not block an idle export',()=>{assert.equal(assertTransferFrame({doc}),true);});
test('open editors, dialogs and unavailable panes block navigation before any export',()=>{
 for(const selector of ['.memo-detail,.ink-detail','.modal-backdrop:not(.app-settings-modal)'])assert.throws(()=>assertTransferFrame({doc:{querySelector:s=>s===selector?{}:null}}));
 assert.throws(()=>assertTransferFrame({doc,ready:false}));assert.throws(()=>assertTransferFrame({}));
});
test('in-memory input and in-flight file or record saves must finish before export',()=>{
 for(const flag of ['writing','uploading','goalUploading','unsavedText','healthPending'])assert.throws(()=>assertTransferFrame({doc,[flag]:true}));
 assert.throws(()=>assertTransferFrame({doc,staged:['memo:pending-local-transaction']}));
});
