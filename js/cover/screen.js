import {COVER_ASSETS} from './assets.js';
import {readCoverPreferences} from './preferences.js';

function captureFocus(element){
 if(!element?.isConnected)return null;
 let selection=null;
 try{
  if(typeof element.selectionStart==='number')selection={start:element.selectionStart,end:element.selectionEnd,direction:element.selectionDirection};
  else if(element.isContentEditable){const current=element.ownerDocument.getSelection();if(current?.rangeCount&&element.contains(current.anchorNode))selection={range:current.getRangeAt(0).cloneRange()};}
 }catch{}
 return ()=>{
  if(!element.isConnected)return;
  try{
   element.focus({preventScroll:true});
   if(selection?.range){const current=element.ownerDocument.getSelection();current.removeAllRanges();current.addRange(selection.range);}
   else if(selection)element.setSelectionRange(selection.start,selection.end,selection.direction);
  }catch{}
 };
}

export function createCoverScreen({shell,onSettings,getFocusTarget}={}){
 if(!shell)throw new Error('表紙を表示する画面がありません。');
 const root=document.createElement('section');root.id='notebook-cover';root.className='notebook-cover';root.hidden=true;
 root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.setAttribute('aria-label','バサバサ手帳の表紙');
 root.innerHTML='<button type="button" class="cover-surface" id="cover-open-surface" tabindex="-1" aria-label="表紙を開く"><img class="cover-art" alt="バサバサ手帳" draggable="false"></button><button type="button" class="cover-control cover-settings" id="cover-settings">設定</button><button type="button" class="cover-control cover-open" id="cover-open">手帳を開く <span aria-hidden="true">→</span></button>';
 const image=root.querySelector('.cover-art'),openButton=root.querySelector('#cover-open'),settingsButton=root.querySelector('#cover-settings');
 let previousInert=false,previousHidden=null,restoreFocus=null,gesture=null,disposed=false;
 function setColor(color=readCoverPreferences().color){root.dataset.coverColor=color==='white'?'white':'black';image.src=COVER_ASSETS[root.dataset.coverColor];}
 function size(){const viewport=window.visualViewport;root.style.height=Math.max(0,viewport?viewport.height+viewport.offsetTop:window.innerHeight)+'px';}
 function show({color}={}){
  if(disposed)return;
  setColor(color);size();
  if(!root.hidden){resume();return;}
  restoreFocus=captureFocus(getFocusTarget?.()||document.activeElement);
  previousInert=shell.inert;previousHidden=shell.getAttribute('aria-hidden');shell.inert=true;shell.setAttribute('aria-hidden','true');
  root.hidden=false;root.inert=false;root.removeAttribute('aria-hidden');document.documentElement.dataset.coverOpen='true';openButton.focus({preventScroll:true});
 }
 function hide(){
  if(root.hidden)return;
  root.hidden=true;root.inert=true;root.setAttribute('aria-hidden','true');delete document.documentElement.dataset.coverOpen;
  shell.inert=previousInert;if(previousHidden===null)shell.removeAttribute('aria-hidden');else shell.setAttribute('aria-hidden',previousHidden);
  restoreFocus?.();restoreFocus=null;gesture=null;
 }
 function suspend(){if(!root.hidden){root.inert=true;root.setAttribute('aria-hidden','true');}}
 function resume(){if(!root.hidden){root.inert=false;root.removeAttribute('aria-hidden');}}
 root.querySelector('#cover-open-surface').addEventListener('click',hide);openButton.addEventListener('click',hide);
 settingsButton.addEventListener('click',()=>onSettings?.());
 root.addEventListener('pointerdown',event=>{
  if(!event.target.closest('.cover-surface')||event.button>0){gesture=null;return;}
  gesture={id:event.pointerId,x:event.clientX,y:event.clientY};
 });
 root.addEventListener('pointerup',event=>{
  if(!gesture||gesture.id!==event.pointerId)return;
  const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y;gesture=null;
  if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.25){event.preventDefault();hide();}
 });
 root.addEventListener('pointercancel',()=>{gesture=null;});
 root.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();hide();return;}
  if(event.key!=='Tab')return;
  if(event.shiftKey&&document.activeElement===settingsButton){event.preventDefault();openButton.focus({preventScroll:true});}
  else if(!event.shiftKey&&document.activeElement===openButton){event.preventDefault();settingsButton.focus({preventScroll:true});}
 });
 document.body.append(root);
 for(const event of ['resize','orientationchange','pageshow'])window.addEventListener(event,size);
 window.visualViewport?.addEventListener('resize',size);window.visualViewport?.addEventListener('scroll',size);
 return {show,hide,suspend,resume,refresh:()=>setColor(),isVisible:()=>!root.hidden,
  dispose(){hide();disposed=true;root.remove();for(const event of ['resize','orientationchange','pageshow'])window.removeEventListener(event,size);window.visualViewport?.removeEventListener('resize',size);window.visualViewport?.removeEventListener('scroll',size);},
 };
}
