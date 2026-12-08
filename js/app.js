// app.js - エントリーポイント
// 画面の起動と共通イベント。各タブの登録は tabs.js。

import { LS_KEY_ACTIVE_TAB } from "./config.js";
import { TAB_DEFINITIONS, DEFAULT_TAB } from "./tabs.js";
import { toast } from "./toast.js";
import { initTheme } from "./theme.js";
import { initTabNavigation, revealActiveTab } from "./tab-navigation.js";
import { healthBridge } from "./health/bridge.js";
import { showHealthReturnNotice, showHealthSettings } from "./health/ui.js";
import { healthSettingsChanged, inspectHealthSteps } from "./habit.js";
import { recoverInkDocuments } from "./ink/repository.js";
import { restoreLegacyTaskRoute } from "./task-workspace.js";
import { restoreLegacyMemoRoute } from "./memo-workspace.js";
import { canonicalTab } from "./navigation.js";
import { showAppSettings } from "./settings/ui.js";
import { recordTransfers } from "./transfers/runtime.js";

// タブの種類。表示順は tab-navigation.js が端末の設定を復元する。
const TABS = Object.keys(TAB_DEFINITIONS);

const appState = {
  activeTab: canonicalTab(restoreLegacyMemoRoute(restoreLegacyTaskRoute(localStorage.getItem(LS_KEY_ACTIVE_TAB)))) || DEFAULT_TAB,
};

function init() {
  // index.html側で app-shell を事前レンダリング済み（起動時のレイアウトブレ対策）
  // ここではイベントバインドとタブ初期化のみ
  initTabNavigation(switchTab);
  initTransferNotice();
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
    try{const result=await recordTransfers.resume();if(result){toast('移動を完了しました','success');switchTab(appState.activeTab);}}
    catch(error){text.textContent=error.message;toast('移動を再開できませんでした：'+error.message,'warn');}
    finally{busy=false;button.disabled=false;try{notice.hidden=!recordTransfers.pending();}catch{} }
  });
  window.addEventListener('record-transfer-state',()=>setTimeout(paint,0));
  window.addEventListener('record-transfer-complete',()=>setTimeout(paint,0));
  window.addEventListener('storage',paint);paint();
}

function switchTab(tab) {
  if (!TABS.includes(tab)) return;
  if (TAB_DEFINITIONS[appState.activeTab]?.dispose?.() === false) return;
  appState.activeTab = tab;
  localStorage.setItem(LS_KEY_ACTIVE_TAB, tab);
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  revealActiveTab();
  // タブごとに表示先を分離。前のタブの遅い応答が現在の画面を壊さない。
  const host = document.getElementById("tab-content");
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
  if (typing || document.querySelector(".modal-backdrop, .ink-detail")) return;
  switchTab(appState.activeTab);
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

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((e) => {
    console.error("SW register failed", e);
  });
}

console.log("system-techo-v3 booted");
