// Task categories mount the existing feature modules without moving their data.
import {renderTaskTab,pullAndRender as pullTasks,disposeTaskTab,refreshTaskFromCache} from './task.js';
import {scopedViewKey} from './workspace/session.js';
import {renderShoppingTab,pullAndRender as pullShopping,disposeShoppingTab,refreshShoppingFromCache} from './shopping.js';
import {daysAgoYmd} from './date-util.js';

export const TASK_CATEGORY_KEY=scopedViewKey('sth_v3_task_category');
const categories=new Set(['tasks','shopping']);
function readCategory(){try{const saved=(localStorage.getItem(TASK_CATEGORY_KEY) ?? localStorage.getItem('sth_v3_task_category'));return categories.has(saved)?saved:'tasks';}catch{return 'tasks';}}
let category=readCategory(),root=null,mounted=null;
function remember(next){category=next;try{localStorage.setItem(TASK_CATEGORY_KEY,next);}catch{/* A view preference cannot invalidate saved records. */}}
export function restoreLegacyTaskRoute(tab){
  if(tab==='shopping'){remember('shopping');return 'task';}
  return tab;
}
function disposeCategory(){
  if(mounted==='shopping')return disposeShoppingTab();
  if(mounted==='tasks')return disposeTaskTab();
  return true;
}
function paintCategory(){
  if(!root?.isConnected)return;
  root.querySelectorAll('[data-task-category]').forEach(button=>button.setAttribute('aria-selected',String(button.dataset.taskCategory===category)));
  const host=document.createElement('div');host.className='task-category-content';host.dataset.category=category;
  root.querySelector('.task-category-host').replaceChildren(host);mounted=category;
  if(category==='shopping')renderShoppingTab(host);
  else{renderTaskTab(host);void pullTasks(daysAgoYmd(30),true);}
}
function choose(next){
  if(!categories.has(next)||!root?.isConnected)return;
  if(next===category){void refreshTaskWorkspace(true);return;}
  if(disposeCategory()===false)return;
  remember(next);paintCategory();
}
export function renderTaskWorkspace(container){
  if(root&&disposeCategory()===false)return false;
  root=container;
  container.innerHTML='<section class="task-workspace"><nav class="task-categories" role="tablist" aria-label="タスクのカテゴリ"><button type="button" role="tab" data-task-category="tasks">タスク</button><button type="button" role="tab" data-task-category="shopping">買い物</button></nav><div class="task-category-host"></div></section>';
  container.querySelectorAll('[data-task-category]').forEach(button=>button.addEventListener('click',()=>choose(button.dataset.taskCategory)));
  paintCategory();
}
export async function refreshTaskWorkspace(quiet=false){
  if(!root?.isConnected)return;
  if(category==='shopping')await pullShopping(quiet);
  else await pullTasks(daysAgoYmd(30),quiet);
}
export function disposeTaskWorkspace(){
  if(disposeCategory()===false)return false;
  mounted=null;root=null;return true;
}

export function configureTaskInitialMode(mode){if(categories.has(mode)&&!mounted)remember(mode);}
export function refreshTaskWorkspaceFromCache(){return mounted==='tasks'?refreshTaskFromCache():mounted==='shopping'?refreshShoppingFromCache():false;}
