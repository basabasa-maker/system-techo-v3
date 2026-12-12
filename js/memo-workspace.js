// Navigation only: each existing notebook keeps its document store and editor.
import {renderMemoTab,pullAndRender as pullMemo,disposeMemoTab,refreshMemoFromCache} from './memo.js';
import {scopedViewKey} from './workspace/session.js';
import {
  renderSketchTab,pullSketch,disposeSketchTab,
  renderHandwritingTab,pullHandwriting,disposeHandwritingTab,
  refreshSketchFromCache,refreshHandwritingFromCache,
} from './ink.js';

export const MEMO_CATEGORY_KEY=scopedViewKey('sth_v3_memo_category');
const categories=Object.freeze({
  memo:{label:'メモ',render:renderMemoTab,refresh:pullMemo,dispose:disposeMemoTab,localRefresh:refreshMemoFromCache},
  sketch:{label:'自由帳',render:renderSketchTab,refresh:pullSketch,dispose:disposeSketchTab,localRefresh:refreshSketchFromCache},
  handwriting:{label:'手書き',render:renderHandwritingTab,refresh:pullHandwriting,dispose:disposeHandwritingTab,localRefresh:refreshHandwritingFromCache},
});
const valid=value=>Object.hasOwn(categories,value);
function readCategory(){try{const value=(localStorage.getItem(MEMO_CATEGORY_KEY) ?? localStorage.getItem('sth_v3_memo_category'));return valid(value)?value:'memo';}catch{return 'memo';}}
let category=readCategory(),root=null,mounted=null;
function remember(next){category=next;try{localStorage.setItem(MEMO_CATEGORY_KEY,next);}catch{/* View preferences never block access to documents. */}}

export function restoreLegacyMemoRoute(tab){
  if(tab==='sketch'||tab==='handwriting'){remember(tab);return 'memo';}
  return tab;
}
function disposeCategory(){return mounted?categories[mounted].dispose():true;}
function paintCategory(){
  if(!root?.isConnected)return;
  root.querySelectorAll('[data-memo-category]').forEach(button=>{
    const selected=button.dataset.memoCategory===category;
    button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;
  });
  // A separate host prevents an old notebook's pending pull from repainting
  // the category now on screen. Disposal keeps that notebook's root detached.
  const host=document.createElement('div');
  host.id='memo-category-panel';host.className='memo-category-content';host.dataset.category=category;
  host.setAttribute('role','tabpanel');host.setAttribute('aria-labelledby','memo-category-'+category);
  root.querySelector('.memo-category-host').replaceChildren(host);
  mounted=category;categories[category].render(host);
}
function choose(next){
  if(!valid(next)||!root?.isConnected||next===category)return;
  if(disposeCategory()===false)return;
  remember(next);paintCategory();
  const scroller=root.closest('#scroll-container');if(scroller)scroller.scrollTop=0;
}
export function renderMemoWorkspace(container){
  if(root&&disposeCategory()===false)return false;
  root=container;
  container.innerHTML=`<section class="memo-workspace"><nav class="memo-categories" role="tablist" aria-label="メモのカテゴリ">${Object.entries(categories).map(([mode,{label}])=>`<button type="button" id="memo-category-${mode}" role="tab" aria-controls="memo-category-panel" data-memo-category="${mode}">${label}</button>`).join('')}</nav><div class="memo-category-host"></div></section>`;
  container.querySelectorAll('[data-memo-category]').forEach(button=>{
    button.addEventListener('click',()=>choose(button.dataset.memoCategory));
    button.addEventListener('keydown',event=>{
      const modes=Object.keys(categories),index=modes.indexOf(category);
      const next=event.key==='ArrowRight'?modes[(index+1)%modes.length]:event.key==='ArrowLeft'?modes[(index+modes.length-1)%modes.length]:event.key==='Home'?modes[0]:event.key==='End'?modes.at(-1):null;
      if(!next)return;event.preventDefault();choose(next);
      root?.querySelector('[data-memo-category="'+category+'"]').focus({preventScroll:true});
    });
  });
  paintCategory();
}
export async function refreshMemoWorkspace(quiet=false){
  if(!root?.isConnected||!mounted)return;
  await categories[mounted].refresh(quiet);
}
export function disposeMemoWorkspace(){
  if(disposeCategory()===false)return false;
  mounted=null;root=null;return true;
}

export function configureMemoInitialMode(mode){if(valid(mode)&&!mounted)remember(mode);}
export function refreshMemoWorkspaceFromCache(){return mounted?categories[mounted].localRefresh():false;}
