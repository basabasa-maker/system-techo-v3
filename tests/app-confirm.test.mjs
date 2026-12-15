import test from 'node:test';import assert from 'node:assert/strict';
import {confirmAction} from '../js/toast.js';
class Node extends EventTarget {
 constructor(doc){super();this.doc=doc;this.className='';this.children=[];this.isConnected=false;this.textContent='';this.parts=new Map();}
 set innerHTML(value){this.html=value;for(const key of ['header','[data-confirm-message]','[data-confirm-cancel]','[data-confirm-accept]'])this.parts.set(key,new Node(this.doc));}
 get innerHTML(){return this.html;}
 querySelector(key){return this.parts.get(key);}
 appendChild(node){this.children.push(node);node.parent=this;node.isConnected=true;for(const part of node.parts.values())part.isConnected=true;}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);this.isConnected=false;}
 focus(){this.doc.activeElement=this;}
 click(){this.dispatchEvent(new Event('click'));}
}
function fixture(){const doc={activeElement:null,querySelector(selector){return this.body.children.find(x=>selector==='.app-confirm-modal'&&x.className.includes('app-confirm-modal'))||null;},createElement(){return new Node(this);}};doc.body=new Node(doc);const previous=new Node(doc);previous.isConnected=true;previous.focus();globalThis.document=doc;globalThis.window=new EventTarget();return {doc,previous,modal:()=>doc.querySelector('.app-confirm-modal')};}
const key=(node,value)=>{const event=new Event('keydown',{cancelable:true});Object.defineProperty(event,'key',{value});node.dispatchEvent(event);};
test('confirmation displays literal user text and cannot change state before explicit acceptance',async()=>{const f=fixture();let done=false;const promise=confirmAction('<img src=x onerror=bad>\n原文',{title:'完了',confirmLabel:'完了にする',className:'task-completion-modal'}).then(value=>(done=true,value));const modal=f.modal();assert(modal);assert.equal(done,false);assert.equal(modal.querySelector('[data-confirm-message]').textContent,'<img src=x onerror=bad>\n原文');assert(!modal.innerHTML.includes('onerror=bad'));assert.equal(f.doc.activeElement,modal.querySelector('[data-confirm-cancel]'));modal.querySelector('[data-confirm-accept]').click();assert.equal(await promise,true);assert.equal(f.modal(),null);assert.equal(f.doc.activeElement,f.previous);});
test('cancel, Escape, backdrop and page exit all resolve false without native confirm',async()=>{for(const action of ['cancel','escape','backdrop','pagehide']){const f=fixture();const promise=confirmAction('架空のタスク');const modal=f.modal();if(action==='cancel')modal.querySelector('[data-confirm-cancel]').click();if(action==='escape')key(modal,'Escape');if(action==='backdrop')modal.click();if(action==='pagehide')window.dispatchEvent(new Event('pagehide'));assert.equal(await promise,false);assert.equal(f.modal(),null);}});
test('duplicate dialogs are refused and keyboard focus stays on explicit choices',async()=>{const f=fixture();const pending=confirmAction('one');assert.equal(await confirmAction('two'),false);const modal=f.modal();key(modal,'Tab');assert.equal(f.doc.activeElement,modal.querySelector('[data-confirm-accept]'));key(modal,'Tab');assert.equal(f.doc.activeElement,modal.querySelector('[data-confirm-cancel]'));modal.querySelector('[data-confirm-cancel]').click();assert.equal(await pending,false);});
