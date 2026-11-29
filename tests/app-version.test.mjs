import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { isValidAppVersion, compareAppVersions } from '../js/app-version.js';
import { createAppUpdater } from '../js/settings/updater.js';

const CURRENT='20261125-101928', NEXT='20261125-120000', OLD='20261124-120000';
const BASE='https://planner.example/app/';
const digest=async text=>Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(text))).toString('hex');
async function fixture(options={}){
 const build=options.build||NEXT;
 const tags=Object.hasOwn(options,'meta')?options.meta:Object.hasOwn(options,'version')?`<meta name="app-version" content="${options.version}">`:'';
 const files=new Map([['index.html',`<html><head><meta name="app-build" content="${options.indexBuild||build}">${tags}</head></html>`],['sw.js','// synthetic worker'],['js/app.js','// synthetic app']]);
 const descriptor={build,assets:await Promise.all([...files].map(async([path,text])=>({path,sha256:await digest(text)})))};
 if(Object.hasOwn(options,'version'))descriptor.version=options.version;
 const calls=[],reloads=[];
 const updater=createAppUpdater({currentBuild:CURRENT,...(Object.hasOwn(options,'currentVersion')?{currentVersion:options.currentVersion}:{}),baseUrl:BASE,cryptoImpl:webcrypto,serviceWorker:null,
  fetchImpl:async(url,opts)=>{const u=new URL(url);assert.equal(u.origin,new URL(BASE).origin);calls.push({url:u,opts});const path=u.pathname.slice('/app/'.length);return new Response(path==='version.json'?JSON.stringify(descriptor):files.get(path)||'',{status:path==='version.json'||files.has(path)?200:404});},reload:()=>reloads.push('same-window')});
 return {updater,descriptor,calls,reloads};
}
const invalid=[undefined,null,false,0,1,{},[],new String('1.0.0'),'','1','1.0','1.0.0.0','v1.0.0','01.0.0','1.01.0','1.0.00','-1.0.0','+1.0.0','1.0.0-beta','1.0.0+build',' 1.0.0','1.0.0 ','1.0.0\n','1.0.0\r\n','１.0.0','1e2.0.0'];
test('strict core SemVer accepts only canonical MAJOR.MINOR.PATCH strings',()=>{
 for(const version of ['0.0.0','1.0.0','1.10.0','10.20.300','9007199254740993.0.0'])assert.equal(isValidAppVersion(version),true,version);
 for(const value of invalid)assert.equal(isValidAppVersion(value),false,String(value));
});
test('numeric comparison handles every component, multi-digit parts and precision beyond Number',()=>{
 for(const [older,newer]of [['1.9.0','1.10.0'],['1.0.9','1.0.10'],['2.999.999','10.0.0'],['0.0.0','0.0.1'],['9007199254740992.0.0','9007199254740993.0.0']]){
  assert.equal(compareAppVersions(older,newer),-1);assert.equal(compareAppVersions(newer,older),1);
 }
 assert.equal(compareAppVersions('1.0.0','1.0.0'),0);
 for(const value of invalid){assert.throws(()=>compareAppVersions(value,'1.0.0'));assert.throws(()=>compareAppVersions('1.0.0',value));}
});
test('optional manifest version survives check and a verified apply response',async()=>{
 const f=await fixture({version:'1.10.0',currentVersion:'1.9.0'});const release=await f.updater.check();assert.equal(release.version,'1.10.0');assert.equal(release.currentVersion,'1.9.0');assert.equal(release.status,'available');
 const applied=await f.updater.apply();assert.equal(applied.version,'1.10.0');assert.equal(applied.currentVersion,'1.9.0');assert.deepEqual(f.reloads,['same-window']);
});
test('a newer build cannot disguise a lower semantic version, even when build is current',async()=>{
 for(const build of [NEXT,CURRENT]){
  const f=await fixture({version:'1.9.0',currentVersion:'1.10.0',build});await assert.rejects(f.updater.apply(),error=>error.code==='OLDER_VERSION');assert.equal(f.calls.length,1);assert.equal(f.reloads.length,0);
 }
});
test('numeric build validation and build downgrade protection remain independent',async()=>{
 const f=await fixture({version:'9.0.0',currentVersion:'1.0.0',build:OLD});await assert.rejects(f.updater.apply(),error=>error.code==='OLDER_BUILD');assert.equal(f.reloads.length,0);
 const malformed=await fixture({version:'1.0.0'});malformed.descriptor.build='20260230-120000';await assert.rejects(malformed.updater.apply(),error=>error.code==='INVALID_RELEASE');
});
test('legacy descriptor/current version omissions retain build-only compatibility',async()=>{
 for(const options of [{},{currentVersion:'1.0.0'},{version:'1.0.0'},{version:'1.0.0',meta:''},{meta:'<meta name="app-version" content="1.0.0">'}]){
  const f=await fixture(options);const result=await f.updater.apply();assert.equal(result.status,'reloading');assert.equal(f.reloads.length,1);if(!Object.hasOwn(options,'version'))assert.equal(Object.hasOwn(result,'version'),false);
 }
 const current=await fixture({build:CURRENT});assert.equal((await current.updater.apply()).status,'current');assert.equal(current.calls.length,1);
});
test('invalid optional versions fail closed without touching assets, worker or reload',async()=>{
 // Boxed strings become primitive strings on the JSON wire, so they are
 // tested only at the direct helper/currentVersion boundary above/below.
 for(const version of invalid.filter(value=>value!==undefined&&!(value instanceof String))){
  const f=await fixture({version,meta:''});await assert.rejects(f.updater.apply(),error=>error.code==='INVALID_RELEASE');assert.equal(f.calls.length,1);assert.equal(f.reloads.length,0);
 }
 for(const currentVersion of invalid.filter(value=>value!==undefined))assert.throws(()=>createAppUpdater({currentBuild:CURRENT,currentVersion,baseUrl:BASE}),error=>error.code==='INVALID_CURRENT_VERSION');
});
test('HTML app-version must match a versioned descriptor, including duplicate or malformed tags',async()=>{
 for(const meta of ['<meta name="app-version" content="1.0.1">','<meta name="app-version" content="v1.0.0">','<meta name="app-version">','<meta name="app-version" content="1.0.0"><meta name="app-version" content="1.0.0">']){
  const f=await fixture({version:'1.0.0',meta});await assert.rejects(f.updater.apply(),error=>error.code==='INDEX_VERSION_MISMATCH');assert.equal(f.reloads.length,0);
 }
 const reversed=await fixture({version:'1.0.0',meta:"<META content='1.0.0' name='app-version'>"});assert.equal((await reversed.updater.apply()).status,'reloading');
 const oldIndex=await fixture({version:'1.0.0',indexBuild:CURRENT});await assert.rejects(oldIndex.updater.apply(),error=>error.code==='INDEX_BUILD_MISMATCH');
});
