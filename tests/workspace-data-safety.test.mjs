import test from 'node:test';
import assert from 'node:assert/strict';
import {createSharedDataSafety} from '../js/workspace/data-safety.js';
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
test('pane revisions and staging are shared without storing record bodies',()=>{
 const scope={},left=createSharedDataSafety({scope,locks:null}),right=createSharedDataSafety({scope,locks:null});
 assert.equal(right.revision('memo:a'),0);left.invalidate(['memo:a']);assert.equal(right.revision('memo:a'),1);
 right.stage('memo:a',1);assert.deepEqual(left.stagedKeys(),['memo:a']);left.stage('memo:a',-1);assert.deepEqual(right.stagedKeys(),[]);
 assert.equal(Object.values(scope).some(x=>typeof x==='string'),false);
});
test('two panes share one flush and drain a write queued during its delayed request',async()=>{
 const scope={},left=createSharedDataSafety({scope,locks:null}),right=createSharedDataSafety({scope,locks:null}),gate=deferred();let calls=0,otherCalls=0;
 const run=()=>{calls++;return calls===1?gate.promise:Promise.resolve(0);};
 const first=left.flush(run),second=right.flush(()=>{otherCalls++;return 0;});assert.equal(first,second);await Promise.resolve();gate.resolve(0);assert.equal(await second,0);assert.equal(calls,2);assert.equal(otherCalls,0);
});
test('the shared flush lock is released after failure and a later attempt can retry',async()=>{
 const scope={},left=createSharedDataSafety({scope,locks:null}),right=createSharedDataSafety({scope,locks:null});
 await assert.rejects(left.flush(async()=>{throw Error('synthetic offline');}),/offline/);
 assert.equal(await right.flush(async()=>3),3);
});
test('Web Locks serializes independent top-level scopes and the lock covers all retries',async()=>{
 let tail=Promise.resolve(),active=0,peak=0,calls=0;
 const locks={request(name,work){assert.equal(name,'sth-v3-outbox-flush');calls++;const next=tail.then(work,work);tail=next.catch(()=>{});return next;}};
 const left=createSharedDataSafety({scope:{},locks}),right=createSharedDataSafety({scope:{},locks}),gate=deferred();
 const first=left.flush(async()=>{active++;peak=Math.max(peak,active);await gate.promise;active--;return 0;});
 const second=right.flush(async()=>{active++;peak=Math.max(peak,active);active--;return 0;});await Promise.resolve();await Promise.resolve();assert.equal(active,1);gate.resolve();await Promise.all([first,second]);assert.equal(peak,1);assert.equal(calls,2);
});
test('a newer durable task snapshot clears only superseded failed task stages',()=>{
 const safety=createSharedDataSafety({scope:{},locks:null});
 safety.stage('task:a',1);safety.taskEnqueueFailed('task:a',1);safety.stage('habit_day:2026-12-12',1);
 assert.deepEqual(safety.stagedKeys().sort(),['habit_day:2026-12-12','task:a']);
 safety.stage('task:a',1);safety.taskPersisted('task:a',2);
 assert.deepEqual(safety.stagedKeys(),['habit_day:2026-12-12']);
});
test('an older failure settling after a newer task snapshot cannot leak staging; a newer failure still blocks',()=>{
 const safety=createSharedDataSafety({scope:{},locks:null});
 safety.stage('task:a',1);safety.stage('task:a',1);safety.taskPersisted('task:a',2);safety.taskEnqueueFailed('task:a',1);assert.deepEqual(safety.stagedKeys(),[]);
 safety.stage('task:a',1);safety.taskEnqueueFailed('task:a',4);safety.stage('task:a',1);safety.taskPersisted('task:a',3);assert.deepEqual(safety.stagedKeys(),['task:a']);
 safety.stage('task:a',1);safety.taskPersisted('task:a',5);assert.deepEqual(safety.stagedKeys(),[]);
});
