// app.js - エントリーポイント
// 画面の起動と共通イベント。各タブの登録は tabs.js。

import { LS_KEY_ACTIVE_TAB } from "./config.js";
import { TAB_DEFINITIONS, DEFAULT_TAB } from "./tabs.js";
import { toast } from "./toast.js";
import { initTheme, applyTheme, currentThemeId } from "./theme.js";
import { initTabNavigation, revealActiveTab } from "./tab-navigation.js";
import { healthBridge } from "./health/bridge.js";
import { showHealthReturnNotice, showHealthSettings } from "./health/ui.js";
import { healthSettingsChanged, inspectHealthSteps, getHealthSyncView, cancelHealthSync, resumeHealthAfterSettings, HEALTH_SYNC_EVENT } from "./habit.js";
import { recoverInkDocuments } from "./ink/repository.js";
import { restoreLegacyTaskRoute, configureTaskInitialMode } from "./task-workspace.js";
import { restoreLegacyMemoRoute, configureMemoInitialMode } from "./memo-workspace.js";
import { setMemoInitialCollection } from "./memo.js";
import { getWorkspacePaneId, scopedViewKey } from "./workspace/session.js";
import { WORKSPACE_PAGES } from "./workspace/preferences.js";
import { createUpdateSafety } from "./settings/safety.js";
import { canonicalTab } from "./navigation.js";
import { showAppSettings } from "./settings/ui.js";
import { recordTransfers } from "./transfers/runtime.js";

// タブの種類。表示順は tab-navigation.js が端末の設定を復元する。
const TABS = Object.keys(TAB_DEFINITIONS);

const paneId=getWorkspacePaneId();
const params=new URL(location.href).searchParams;
const requested=params.get('workspace-page');
const useDefaults=params.get('workspace-default')==='1';
let initialPage=WORKSPACE_PAGES.some(p=>p.id===requested)?requested:null;
if(paneId){
  document.documentElement.dataset.workspacePane=paneId;
  document.documentElement.dataset.paneLayout=params.get('workspace-layout')==='split'?'split':'single';
  if(useDefaults){
    if(['memo','ideas','sketch','handwriting'].includes(initialPage)){
      configureMemoInitialMode(['sketch','handwriting'].includes(initialPage)?initialPage:'memo');
      setMemoInitialCollection(initialPage==='ideas'?'idea':'memo');
    }
    if(['task','shopping'].includes(initialPage))configureTaskInitialMode(initialPage==='shopping'?'shopping':'tasks');
  }
}
const activeKey=scopedViewKey(LS_KEY_ACTIVE_TAB);
const saved=initialPage||localStorage.getItem(activeKey)||localStorage.getItem(LS_KEY_ACTIVE_TAB);
const appState={activeTab:canonicalTab(restoreLegacyMemoRoute(restoreLegacyTaskRoute(saved==='ideas'?'memo':saved)))||DEFAULT_TAB};

function init() {
  // index.html側で app-shell を事前レンダリング済み（起動時のレイアウトブレ対策）
  // ここではイベントバインドとタブ初期化のみ
  initTabNavigation(switchTab);
  initTransferNotice();
  if(paneId){
    document.querySelector('#app-header h1').textContent=paneId==='left'?'左画面':'右画面';
    document.addEventListener('pointerdown',()=>window.parent.__sthWorkspace?.activate(paneId),true);
    document.addEventListener('wheel',()=>window.parent.__sthWorkspace?.activate(paneId),{capture:true,passive:true});
    document.addEventListener('focusin',()=>window.parent.__sthWorkspace?.activate(paneId),true);
    const refreshLocal=()=>TAB_DEFINITIONS[appState.activeTab]?.localRefresh?.();
    window.addEventListener('storage',event=>{
      if(event.key==='sth_v3_theme'){applyTheme(currentThemeId());return;}
      const prefixes={calendar:['sth_v3_calendar_week_'],memo:['sth_v3_memo_all'],task:['sth_v3_tasks_cache','sth_v3_memo_all'],habit:['sth_v3_habitday_','sth_v3_habit_items'],meal:['sth_v3_mealday_'],goals:['sth_v3_goal']};
      if((prefixes[appState.activeTab]||[]).some(key=>event.key?.startsWith(key)))setTimeout(refreshLocal,50);
    });
    document.addEventListener('focusout',()=>setTimeout(refreshLocal,160));
    window.addEventListener('ink-storage-change',event=>window.parent.__sthWorkspace?.relayInk(paneId,event.detail));
    document.addEventListener(HEALTH_SYNC_EVENT,()=>window.parent.__sthWorkspace?.relayHealth(paneId));
    window.addEventListener('workspace-ink-change',()=>{if(appState.activeTab==='memo')refreshLocal();});
    window.__sthWorkspacePane={
      getState:()=>({tab:appState.activeTab,pane:paneId}),refresh:onRefresh,refreshLocal,
      prepareUpdate:()=>createUpdateSafety()(),
      openHealthSettings:()=>showHealthSettings(healthSettingsChanged),inspectSteps:inspectHealthSteps,
      getHealthView:getHealthSyncView,cancelHealth:cancelHealthSync,resumeHealth:resumeHealthAfterSettings,
      setLayout:value=>{document.documentElement.dataset.paneLayout=value;window.dispatchEvent(new Event('resize'));},
    };
  }
  const recoverInk = () => recoverInkDocuments().catch(error => console.warn("Ink recovery pending", error));
  recoverInk();
  window.addEventListener("online", recoverInk);

  document.getElementById("btn-refresh").addEventListener("click", onRefresh);
  initTheme();
  document.getElementById("btn-settings").addEventListener("click", () => showAppSettings({
    onOpenHealthSettings: () => showHealthSettings(healthSettingsChanged),
    onInspectHealthSteps: inspectHealthSteps,
  }));

  if (!TABS.includes(appState.activeTab)) appState.activeTab = DEFAULT_TAB;
  const healthReturn = window.location.hash === "#health-return";
  if (healthReturn) history.replaceState(null,"",window.location.pathname+window.location.search);
  switchTab(appState.activeTab);
  if (healthReturn && !healthBridge.pending()) showHealthReturnNotice();
  if(paneId)window.parent.__sthWorkspace?.paneReady(paneId);
  window.__sthStartup?.ready();
}

function initTransferNotice() {
  const notice=document.createElement('aside');notice.id='record-transfer-notice';notice.hidden=true;notice.setAttribute('aria-label','移動の保存状況');
  notice.innerHTML='<span role="status"></span><button type="button">移動を再開</button>';
  document.getElementById('tab-bar').after(notice);
  const button=notice.querySelector('button'),text=notice.querySelector('span');let busy=false;
  function paint() {
    if(busy)return;
    try{const pending=recordTransfers.pending();notice.hidden=!pending;button.hidden=false;button.disabled=false;text.textContent='移動が未完了です。原文を残しています。';}
    catch(error){notice.hidden=false;button.hidden=true;text.textContent=error.message;}
  }
  button.addEventListener('click',async()=>{
    if(busy)return;
    if(document.querySelector('.memo-detail,.ink-detail,.modal-backdrop')){toast('編集中の画面を閉じてから、移動を再開してください。','warn');return;}
    busy=true;button.disabled=true;text.textContent='移動先の保存を確認しています…';
    try{const result=await recordTransfers.resume();if(result){toast('移動を完了しました','success');switchTab(appState.activeTab,{force:true});}}
    catch(error){text.textContent=error.message;toast('移動を再開できませんでした：'+error.message,'warn');}
    finally{busy=false;button.disabled=false;try{notice.hidden=!recordTransfers.pending();}catch{} }
  });
  window.addEventListener('record-transfer-state',()=>setTimeout(paint,0));
  window.addEventListener('record-transfer-complete',()=>setTimeout(paint,0));
  window.addEventListener('storage',paint);paint();
}

function switchTab(tab, {force = false} = {}) {
  if (!TABS.includes(tab)) return;
  const host = document.getElementById("tab-content");
  // A repeated tap must not dispose the current editor or start another fetch.
  if (!force && tab === appState.activeTab && host.firstElementChild?.dataset.tabView === tab) {
    revealActiveTab();
    return;
  }
  if (TAB_DEFINITIONS[appState.activeTab]?.dispose?.() === false) return;
  appState.activeTab = tab;
  localStorage.setItem(activeKey, tab);
  if(paneId)window.parent.__sthWorkspace?.routeChanged(paneId,tab);
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  revealActiveTab();
  // タブごとに表示先を分離。前のタブの遅い応答が現在の画面を壊さない。
  const content = document.createElement("div");
  content.dataset.tabView = tab;
  host.replaceChildren(content);
  const definition = TAB_DEFINITIONS[tab];
  if (definition) {
    definition.render(content);
    definition.quietSync?.();
  }
}

// 入力を終えたとき、キーボードで生じた画面のずれ（横振れ）を元に戻す
function resetScrollOffset() {
  window.scrollTo(0, 0);
  const sc = document.getElementById("scroll-container");
  if (sc) sc.scrollLeft = 0;
  const shell = document.getElementById("app-shell");
  if (shell) shell.scrollLeft = 0;
}
document.addEventListener("focusout", () => {
  setTimeout(() => {
    const active = document.activeElement;
    if (!active?.isContentEditable && !/^(INPUT|TEXTAREA|SELECT)$/.test(active?.tagName || "")) resetScrollOffset();
  }, 120);
});
window.addEventListener("pageshow", resetScrollOffset);

// アプリに戻ってきたとき、20秒以上離れていれば最新にする
// 入力中・ダイアログ表示中は画面を作り直さない
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    hiddenAt = Date.now();
    return;
  }
  if (appState.activeTab === "habit" && TAB_DEFINITIONS.habit.resume?.()) return;
  if (!hiddenAt || Date.now() - hiddenAt < 20000) return;
  hiddenAt = 0;
  const a = document.activeElement;
  const typing = a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  if (typing || document.querySelector(".modal-backdrop, .ink-detail, .memo-detail, .journal-editor")) return;
  switchTab(appState.activeTab,{force:true});
});

window.addEventListener("pageshow", () => {
  if (appState.activeTab === "habit") TAB_DEFINITIONS.habit.resume?.();
});
window.addEventListener("focus", () => {
  if (appState.activeTab === "habit") TAB_DEFINITIONS.habit.resume?.();
});

async function onRefresh() {
  const definition = TAB_DEFINITIONS[appState.activeTab];
  if (definition) {
    await definition.refresh();
    return;
  }
  toast("このタブは現在のSprintでは対象外です", "info");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

if (!paneId && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((e) => {
    console.error("SW register failed", e);
  });
}

console.log("system-techo-v3 booted");
