// task.js - Task タブのUI実装
// - 一覧（ステータス別グループ、完了は折りたたみ）
// - フィルタ（ステータス・優先度）
// - 並び替え（期限／優先度／作成順／手動）
// - 行の長押しで上下に移動（手動並びに切り替わる）、右スワイプでピン留め
// - 新規／編集／削除／完了トグル

import * as store from "./store.js";
import * as sync from "./sync.js";
import * as gas from "./gas-client.js";
import * as outbox from "./outbox.js";
import { toast, showSpinner, hideSpinner, confirmAction } from "./toast.js";
import { nowJst, todayYmd, dueLabel } from "./date-util.js";
import { enableLongPressReorder, justDragged } from "./reorder.js";
import { LS_KEY_TASK_SORT } from "./config.js";
import { recordTransfers } from "./transfers/runtime.js";
import { readRecordTransferProtectedKeys } from "./transfers/repository.js";
import { acquireWorkspaceEdit, releaseWorkspaceEdit, canWorkspaceWrite, getWorkspacePaneId } from "./workspace/session.js";

const PRIORITY_LABEL = { high: "高", mid: "中", low: "低" };
const PRIORITY_ORDER = { high: 0, mid: 1, low: 2 };
const STATUS_LABEL = {
  todo: "未着手",
  doing: "進行中",
  adjusting: "調整中",
  done: "完了",
  archived: "アーカイブ",
};

// 並び方は端末に覚えておく（アプリを開き直したとき、手動の並びが期限順に戻らないように）
function loadSortBy() {
  try {
    const v = localStorage.getItem(LS_KEY_TASK_SORT);
    if (["due", "priority", "created", "manual"].includes(v)) return v;
  } catch (_) {}
  return "due";
}
function saveSortBy(v) {
  try {
    localStorage.setItem(LS_KEY_TASK_SORT, v);
  } catch (_) {}
}

const state = {
  filterStatus: "all", // all | active | done
  filterPriority: "all", // all | high | mid | low
  sortBy: loadSortBy(), // due | priority | created | manual
  doneCollapsed: true,
};

let rootEl = null;
let renderedTaskSnapshot = null;
let renderGeneration = 0, pullSequence = 0;
let reorderDisposers = [];
function disposeTaskReorder() { for (const dispose of reorderDisposers) dispose(); reorderDisposers = []; }
function taskChangeBlocked(ids) {
  try {
    const rows=Array.isArray(ids)?ids:[ids];
    if (rows.some(id=>!canWorkspaceWrite('task:'+id))) { toast('このタスクはもう片方の画面で編集中です。そちらを閉じてから変更してください。','warn');return true; }
    const protectedKeys = readRecordTransferProtectedKeys(localStorage);
    if (!(Array.isArray(ids) ? ids : [ids]).some(id => protectedKeys.has("task:" + id))) return false;
    toast("移動が保留されているタスクは変更できません。先に移動を再開してください。", "warn");
  } catch (error) { toast(error.message, "warn"); }
  return true;
}

export function disposeTaskTab() {
  if (document.querySelector(".task-editor-modal,.task-completion-modal")) { toast("編集中のタスクを保存するか、キャンセルしてから移動してください。", "warn"); return false; }
  disposeTaskReorder(); renderGeneration++; rootEl = null; return true;
}

export function refreshTaskFromCache() {
  if (rootEl?.isConnected && !document.querySelector('.task-editor-modal,.task-completion-modal') && JSON.stringify(store.loadTasks()) !== renderedTaskSnapshot) renderList();
}
export function renderTaskTab(container) {
  renderGeneration++;
  disposeTaskReorder();
  rootEl = container;
  container.innerHTML = `
    <div class="task-tab">
      <div class="task-controls">
        <div class="task-filter-row">
          <label>状態
            <select id="f-status">
              <option value="all">全て</option>
              <option value="active">進行中</option>
              <option value="done">完了</option>
            </select>
          </label>
          <label>優先度
            <select id="f-priority">
              <option value="all">全て</option>
              <option value="high">高</option>
              <option value="mid">中</option>
              <option value="low">低</option>
            </select>
          </label>
          <label>並び
            <select id="f-sort">
              <option value="due">期限</option>
              <option value="priority">優先度</option>
              <option value="created">作成順</option>
              <option value="manual">手動</option>
            </select>
          </label>
        </div>
      </div>
      <div id="task-list"></div>
      <button id="btn-new-task" class="fab" aria-label="新規タスク">＋</button>
    </div>
  `;

  container.querySelector("#f-status").value = state.filterStatus;
  container.querySelector("#f-priority").value = state.filterPriority;
  container.querySelector("#f-sort").value = state.sortBy;

  container.querySelector("#f-status").addEventListener("change", (e) => {
    state.filterStatus = e.target.value;
    renderList();
  });
  container.querySelector("#f-priority").addEventListener("change", (e) => {
    state.filterPriority = e.target.value;
    renderList();
  });
  container.querySelector("#f-sort").addEventListener("change", (e) => {
    state.sortBy = e.target.value;
    saveSortBy(state.sortBy);
    renderList();
  });
  container
    .querySelector("#btn-new-task")
    .addEventListener("click", () => openEditor(null));

  renderList();
}

function renderList() {
  if (!rootEl?.isConnected) return;
  const listEl = rootEl.querySelector("#task-list");
  if (!listEl) return;
  const allTasks = store.loadTasks();
  renderedTaskSnapshot = JSON.stringify(allTasks);
  const tasks = allTasks.filter((t) => !t.deleted);

  const filtered = tasks.filter((t) => {
    if (state.filterPriority !== "all" && t.priority !== state.filterPriority) {
      return false;
    }
    if (state.filterStatus === "active") {
      return t.status !== "done" && t.status !== "archived";
    }
    if (state.filterStatus === "done") {
      return t.status === "done";
    }
    return true;
  });

  const active = filtered.filter(
    (t) => t.status !== "done" && t.status !== "archived",
  );
  const done = filtered.filter((t) => t.status === "done");

  sortInPlace(active);
  sortInPlace(done);
  // 今日が期限（期限切れも含む）の未完了タスクは、先頭の枠にまとめる
  const today = todayYmd();
  const isToday = (t) =>
    /^\d{4}-\d{2}-\d{2}$/.test(t.due_date || "") && t.due_date <= today;
  const todays = active.filter(isToday);
  const rest = active.filter((t) => !isToday(t));
  const pinned = rest.filter((t) => t.pinned);
  const unpinned = rest.filter((t) => !t.pinned);

  let html = "";
  if (active.length === 0 && done.length === 0) {
    html = `<p class="empty-hint">タスクはまだありません。右下の＋で追加してください。</p>`;
  } else {
    if (todays.length > 0) {
      html += `<section class="task-group task-today"><h2>🔥 今日やること（${todays.length}）</h2><ul class="task-items" data-group="today">`;
      for (const t of todays) html += taskItemHtml(t);
      html += `</ul></section>`;
    }
    if (pinned.length > 0) {
      html += `<section class="task-group"><h2>📌 ピン留め（${pinned.length}）</h2><ul class="task-items" data-group="pinned">`;
      for (const t of pinned) html += taskItemHtml(t);
      html += `</ul></section>`;
    }
    if (unpinned.length > 0) {
      html += `<section class="task-group"><h2>進行中（${unpinned.length}）</h2><ul class="task-items" data-group="active">`;
      for (const t of unpinned) html += taskItemHtml(t);
      html += `</ul></section>`;
    }
    if (done.length > 0) {
      const arrow = state.doneCollapsed ? "▶" : "▼";
      html += `<section class="task-group"><h2 id="done-header" role="button" tabindex="0">${arrow} 完了（${done.length}）</h2>`;
      if (!state.doneCollapsed) {
        html += `<ul class="task-items">`;
        for (const t of done) html += taskItemHtml(t);
        html += `</ul>`;
      }
      html += `</section>`;
    }
  }
  disposeTaskReorder();
  listEl.innerHTML = html;

  const doneHeader = listEl.querySelector("#done-header");
  if (doneHeader) {
    doneHeader.addEventListener("click", () => {
      state.doneCollapsed = !state.doneCollapsed;
      renderList();
    });
  }

  listEl.querySelectorAll(".task-item-wrap").forEach((wrap) => {
    const row = wrap.querySelector(".task-item");
    const id = wrap.dataset.id;
    try { wrap.classList.toggle("task-move-protected", readRecordTransferProtectedKeys(localStorage).has("task:" + id)); }
    catch (_) { wrap.classList.add("task-move-protected"); }

    // チェック（完了トグル）→ 確認ダイアログ
    wrap.querySelector(".task-check").addEventListener("click", (e) => {
      e.stopPropagation();
      if (isSwipedOrSwiping(wrap)) {
        resetAllTaskSwipes();
        return;
      }
      toggleDone(id);
    });

    // 本文タップ → 編集モーダル
    wrap.querySelector(".task-body").addEventListener("click", () => {
      if (justDragged()) return;
      if (isSwipedOrSwiping(wrap)) {
        resetAllTaskSwipes();
        return;
      }
      const t = store.loadTasks().find((x) => x.id === id);
      if (t) openEditor(t);
    });

    // 削除アクションボタン
    wrap.querySelector(".task-row-del").addEventListener("click", (e) => {
      e.stopPropagation();
      resetAllTaskSwipes();
      confirmDeleteTask(id);
    });

    // スワイプ（左で削除ボタン露出、右でピン留め切替）
    bindTaskSwipe(wrap, row);
  });

  // 長押しで上下に移動。ピン留めと通常は別の列なので、列の中だけで入れ替える
  listEl.querySelectorAll("ul.task-items[data-group]").forEach((ul) => {
    reorderDisposers.push(enableLongPressReorder(ul, {
      itemSelector: ".task-item-wrap",
      ignoreSelector: ".task-move-protected",
      onReorder: onReorderTasks,
    }));
  });
}

// 並べ替え結果を sort_order に保存する（変わった行だけ1件ずつ送信）
async function onReorderTasks(ids) {
  if (taskChangeBlocked(ids)) { renderList(); return; }
  const all = store.loadTasks();
  const byId = new Map(all.map((t) => [t.id, t]));
  const changed = [];
  ids.forEach((id, i) => {
    const t = byId.get(id);
    if (!t) return;
    const order = (i + 1) * 10;
    if (Number(t.sort_order) !== order) {
      const next = { ...t, sort_order: order, updated_at: nowJst() };
      sync.invalidateRecordReads(['task:'+id]);
      store.upsertLocal(next);
      changed.push(next);
    }
  });
  state.sortBy = "manual";
  saveSortBy("manual");
  const sel = rootEl && rootEl.querySelector("#f-sort");
  if (sel) sel.value = "manual";
  renderList();
  // 送信は、まず送信待ちに入れてから送る。
  // 送っている途中で更新が走っても、アプリを閉じても、手元の並びが古い値に巻き戻らない
  for (const t of changed) await outbox.enqueue({ type: "task_upsert", payload: t });
  const failed = await sync.flushAll();
  if (failed > 0) toast("オフライン：送信待ちに入れました", "warn");
}

async function togglePin(id) {
  if (taskChangeBlocked(id)) return;
  const t = store.loadTasks().find((x) => x.id === id);
  if (!t) return;
  const next = { ...t, pinned: t.pinned ? 0 : 1, updated_at: nowJst() };
  sync.invalidateRecordReads(['task:'+id]);
  store.upsertLocal(next);
  renderList();
  await pushTask(next);
  toast(next.pinned ? "ピン留めしました" : "ピン留めを外しました", "success");
}

// 画面を止めずに1件送る。失敗したら送信キューへ
async function pushTask(task) {
  if (taskChangeBlocked(task.id)) return;
  if (getWorkspacePaneId()) { await sync.queue({type:'task_upsert',payload:task});return; }
  try {
    await gas.pushTaskUpsert(task);
  } catch (e) {
    await outbox.enqueue({ type: "task_upsert", payload: task });
    toast("オフライン：送信キューに追加", "warn");
  }
}

function isSwipedOrSwiping(wrap) {
  return (
    wrap.classList.contains("swiping") || wrap.classList.contains("swiped-left")
  );
}

function resetAllTaskSwipes(exceptWrap) {
  if (!rootEl?.isConnected) return;
  rootEl.querySelectorAll(".task-item-wrap").forEach((w) => {
    if (w === exceptWrap) return;
    const r = w.querySelector(".task-item");
    if (r) r.style.transform = "";
    w.classList.remove("swiping", "swiped-left");
  });
}

function bindTaskSwipe(wrap, row) {
  let startX = 0,
    startY = 0,
    dx = 0,
    active = false,
    locked = null; // null=未決定 / "h"=横スワイプ / "v"=縦スクロール
  const THRESHOLD = 60;
  row.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      resetAllTaskSwipes(wrap);
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      dx = 0;
      active = true;
      locked = null;
      wrap.classList.add("swiping");
      row.style.transition = "none";
    },
    { passive: true },
  );
  row.addEventListener(
    "touchmove",
    (e) => {
      if (!active) return;
      const diffX = e.touches[0].clientX - startX;
      const diffY = e.touches[0].clientY - startY;
      // 動き始めの10pxは縦か横か決めない（縦スクロール中に行が横へ揺れるのを防ぐ）
      if (locked === null) {
        if (Math.max(Math.abs(diffX), Math.abs(diffY)) < 10) return;
        locked = Math.abs(diffX) > Math.abs(diffY) * 1.5 ? "h" : "v";
      }
      if (locked === "v") {
        active = false;
        wrap.classList.remove("swiping");
        row.style.transform = "";
        return;
      }
      dx = diffX;
      // 左は削除ボタン露出、右はピン留め（途中まで引き出せる）
      const clamped = Math.min(100, Math.max(-140, dx));
      row.style.transform = `translateX(${clamped}px)`;
    },
    { passive: true },
  );
  row.addEventListener("touchcancel", () => {
    active = false; dx = 0; locked = null;
    row.style.transition = ""; row.style.transform = "";
    wrap.classList.remove("swiping", "swiped-left");
  });
  row.addEventListener("touchend", () => {
    if (!active) return;
    active = false;
    row.style.transition = "";
    wrap.classList.remove("swiping");
    if (dx <= -THRESHOLD) {
      row.style.transform = "translateX(-100px)";
      wrap.classList.add("swiped-left");
    } else if (dx >= THRESHOLD && !justDragged()) {
      row.style.transform = "";
      togglePin(wrap.dataset.id);
    } else {
      row.style.transform = "";
    }
  });
}

function confirmDeleteTask(id) {
  if (taskChangeBlocked(id)) return;
  const t = store.loadTasks().find((x) => x.id === id);
  if (!t) return;
  if (!confirm(`「${t.title}」を削除しますか？\nこの操作は取り消せません。`))
    return;
  deleteTask(id);
}

function sortInPlace(arr) {
  const cmp = {
    due: (a, b) => {
      const ad = a.due_date || "9999-99-99";
      const bd = b.due_date || "9999-99-99";
      if (ad !== bd) return ad < bd ? -1 : 1;
      return (
        (PRIORITY_ORDER[a.priority] ?? 1) - (PRIORITY_ORDER[b.priority] ?? 1)
      );
    },
    priority: (a, b) => {
      const pa = PRIORITY_ORDER[a.priority] ?? 1;
      const pb = PRIORITY_ORDER[b.priority] ?? 1;
      if (pa !== pb) return pa - pb;
      return (a.due_date || "9999-99-99") < (b.due_date || "9999-99-99")
        ? -1
        : 1;
    },
    created: (a, b) => ((a.created_at || "") < (b.created_at || "") ? 1 : -1),
    // 手動: 長押しで決めた順。未設定のものは末尾（作成の新しい順）
    manual: store.compareTasksManual,
  }[state.sortBy];
  arr.sort(cmp);
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const STATUS_VIEW = {
  todo: "○ 未着手",
  doing: "◐ 進行中",
  adjusting: "◔ 調整中",
  done: "● 完了",
  archived: "▣ 保管",
};

function taskItemHtml(t) {
  const checked = t.status === "done";
  // due_dateが正しい形式(YYYY-MM-DD)の時のみ表示
  const dueValid = /^\d{4}-\d{2}-\d{2}$/.test(t.due_date || "");
  const due = dueValid
    ? `<span class="task-due">${escapeHtml(dueLabel(t.due_date))}（${escapeHtml(t.due_date)}）</span>`
    : "";
  const prClass = `pri-${t.priority || "mid"}`;
  const st = STATUS_VIEW[t.status] || STATUS_VIEW.todo;
  return `
    <li class="task-item-wrap st-${t.status in STATUS_VIEW ? t.status : "todo"}" data-id="${escapeHtml(t.id)}">
      <div class="task-row-pinhint">${t.pinned ? "解除" : "📌"}</div>
      <div class="task-row-action task-row-del" data-action="del">削除</div>
      <div class="task-item ${checked ? "is-done" : ""}" data-id="${escapeHtml(t.id)}">
        <button class="task-check ${checked ? "checked" : ""}" aria-label="完了トグル">${checked ? "✓" : ""}</button>
        <div class="task-body">
          <div class="task-title-row">
            <span class="task-priority ${prClass}">${PRIORITY_LABEL[t.priority] || "中"}</span>
            <span class="task-status task-status-${t.status in STATUS_VIEW ? t.status : "todo"}">${st}</span>
            <span class="task-title">${escapeHtml(t.title)}</span>
          </div>
          ${due}
          ${t.memo ? `<div class="task-memo">${escapeHtml(t.memo)}</div>` : ""}
        </div>
      </div>
    </li>`;
}

// ---------- Editor Modal ----------

function openEditor(existing) {
  const isNew = !existing;
  const t = existing || {
    id: cryptoUuid(),
    title: "",
    status: "todo",
    due_date: "",
    priority: "mid",
    tags: "",
    source: "iphone",
    memo: "",
    created_at: nowJst(),
    updated_at: nowJst(),
    deleted: 0,
  };

  if (!acquireWorkspaceEdit('task:'+t.id)) { toast('このタスクはもう片方の画面で編集中です。そちらを閉じてから開いてください。','warn');return; }
  const modal = document.createElement("div");
  modal.className = "modal-backdrop task-editor-modal";
  modal.innerHTML = `
    <div class="modal">
      <header>${isNew ? "新規タスク" : "タスク編集"}</header>
      <div class="modal-body">
        <label>タイトル
          <input type="text" id="m-title" value="${escapeHtml(t.title)}" autocomplete="off" />
        </label>
        <label>メモ
          <textarea id="m-memo" rows="3">${escapeHtml(t.memo)}</textarea>
        </label>
        <label>期限
          <input type="date" id="m-due" value="${escapeHtml(t.due_date)}" />
        </label>
        <label>優先度
          <select id="m-priority">
            <option value="high">高</option>
            <option value="mid">中</option>
            <option value="low">低</option>
          </select>
        </label>
        <label>ステータス
          <select id="m-status">
            <option value="todo">未着手</option>
            <option value="doing">進行中</option>
            <option value="adjusting">調整中</option>
            <option value="done">完了</option>
            <option value="archived">アーカイブ</option>
          </select>
        </label>
        ${isNew ? "" : `<div class="task-move-section">
          <button type="button" class="btn-ghost" id="m-move-memo">メモへ移動</button>
          <p id="m-move-note" class="empty-hint">入力中の内容をメモへ移動します。移動先の保存が確認できるまで、このタスクは残ります。</p>
        </div>`}
      </div>
      <footer>
        ${isNew ? "" : '<button class="btn-danger" id="m-delete">削除</button>'}
        <div style="flex:1"></div>
        <button class="btn-ghost" id="m-cancel">キャンセル</button>
        <button class="btn-primary" id="m-save">保存</button>
      </footer>
    </div>`;
  document.body.appendChild(modal);

  modal.querySelector("#m-priority").value = t.priority;
  modal.querySelector("#m-status").value = t.status;

  let moving = false;
  let memoEdited = false;
  modal.querySelector("#m-memo").addEventListener("input", () => { memoEdited = true; });
  const close = (retainLease=false) => { if (!moving) { modal.remove(); if (retainLease!==true) releaseWorkspaceEdit('task:'+t.id); } };
  const ownPending = () => {
    const pending = recordTransfers.pending();
    return pending?.sourceKind === "task" && pending.sourceId === t.id ? pending : null;
  };
  function paintMoveState() {
    let pending = null, protectedRow = false, recoveryError = null;
    try {
      pending = !isNew && ownPending();
      protectedRow = readRecordTransferProtectedKeys(localStorage).has("task:" + t.id);
    } catch (error) { recoveryError = error; }
    modal.querySelectorAll("input,textarea,select,#m-save,#m-delete").forEach(el => { el.disabled = moving || protectedRow || !!recoveryError; });
    modal.querySelector("#m-cancel").disabled = moving;
    const moveButton = modal.querySelector("#m-move-memo");
    if (moveButton) {
      moveButton.disabled = moving || (!pending && protectedRow) || !!recoveryError;
      moveButton.textContent = moving ? "移動中…" : pending ? "移動を再開" : "メモへ移動";
      modal.querySelector("#m-move-note").textContent = recoveryError ? recoveryError.message : pending
        ? "移動が保留されています。「移動を再開」で保存済みの内容から続きを行います。元のタスクは保存確認まで残します。"
        : protectedRow ? "このタスクの移動処理が保留されています。上部の移動の再開から完了してください。"
        : "入力中の内容をメモへ移動します。移動先の保存が確認できるまで、このタスクは残ります。";
    }
    modal.querySelector("#m-cancel").textContent = pending ? "閉じる" : "キャンセル";
  }
  function formTask() {
    return {
      ...t,
      title: modal.querySelector("#m-title").value.trim(),
      // A textarea normalizes CRLF even when untouched. Preserve the original
      // body, attachment tokens and line separators until the user edits it.
      memo: memoEdited ? modal.querySelector("#m-memo").value : t.memo,
      due_date: modal.querySelector("#m-due").value || "",
      priority: modal.querySelector("#m-priority").value,
      status: modal.querySelector("#m-status").value,
      updated_at: nowJst(),
      deleted: 0,
    };
  }
  modal.querySelector("#m-cancel").addEventListener("click", close);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });

  modal.querySelector("#m-save").addEventListener("click", async () => {
    if (moving || taskChangeBlocked(t.id)) return;
    const updated = formTask();
    if (!updated.title) {
      toast("タイトルを入力してください", "error");
      return;
    }
    if(getWorkspacePaneId()) {
      moving=true;paintMoveState();
      try { await saveTask(updated);moving=false;close(); }
      catch(error){moving=false;paintMoveState();toast('保存できませんでした。入力はこの画面に残しています：'+error.message,'warn');}
    }else{
      close(true);
      try { await saveTask(updated); } finally { releaseWorkspaceEdit('task:'+t.id); }
    }
  });

  const moveButton = modal.querySelector("#m-move-memo");
  if (moveButton) moveButton.addEventListener("click", async () => {
    if (moving) return;
    let pending;
    try { pending = ownPending(); }
    catch (error) { toast(error.message, "warn"); return; }
    const editedSource = formTask();
    if (!pending && !editedSource.title) { toast("タイトルを入力してください", "error"); return; }
    if (!pending && !confirm("入力中の内容をメモへ移動しますか？メモの保存が確認できた後、タスク一覧から外します。")) return;
    moving = true;
    paintMoveState();
    try {
      if (pending) await recordTransfers.resume();
      else {
        await sync.flushAll();
        if ((await sync.pendingKeys()).has("task:" + t.id)) throw new Error("このタスクは送信待ちです。同期が完了してから移動してください。");
        await recordTransfers.move({ sourceKind: "task", source: t, editedSource });
      }
      moving = false;
      close();
      renderList();
      toast("メモへ移動しました", "success");
    } catch (error) {
      moving = false;
      paintMoveState();
      toast("移動できていません：" + error.message, "warn");
    } finally {
      window.dispatchEvent(new Event("record-transfer-state"));
    }
  });

  const delBtn = modal.querySelector("#m-delete");
  if (delBtn) {
    delBtn.addEventListener("click", async () => {
      if (moving || taskChangeBlocked(t.id)) return;
      if (!confirm("このタスクを削除しますか？")) return;
      close(true);
      try { await deleteTask(t.id); } finally { releaseWorkspaceEdit('task:'+t.id); }
    });
  }

  paintMoveState();
  setTimeout(() => { const input = modal.querySelector("#m-title"); if (modal.isConnected && !input.disabled) input.focus({preventScroll:true}); }, 50);
}

function cryptoUuid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // フォールバック
  return "t-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
}

async function saveTask(task) {
  if (taskChangeBlocked(task.id)) return;
  sync.invalidateRecordReads(['task:'+task.id]);
  store.upsertLocal(task);
  renderList();
  if (getWorkspacePaneId()) {
    await sync.queue({type:'task_upsert',payload:task});
    toast((await sync.pendingKeys()).has('task:'+task.id)?'端末に保存しました。送信待ちです。':'保存しました','success');return;
  }
  try {
    showSpinner();
    await gas.pushTaskUpsert(task);
    toast("保存しました", "success");
  } catch (e) {
    await outbox.enqueue({ type: "task_upsert", payload: task });
    toast("オフライン：送信キューに追加", "warn");
  } finally {
    hideSpinner();
  }
}

async function deleteTask(id) {
  if (taskChangeBlocked(id)) return;
  sync.invalidateRecordReads(['task:'+id]);
  store.deleteLocal(id);
  renderList();
  if (getWorkspacePaneId()) { await sync.queue({type:'task_delete',payload:{id}});toast('削除を保存しました','success');return; }
  try {
    showSpinner();
    await gas.pushTaskDelete(id);
    toast("削除しました", "success");
  } catch (e) {
    await outbox.enqueue({ type: "task_delete", payload: { id: id } });
    toast("オフライン：削除キューに追加", "warn");
  } finally {
    hideSpinner();
  }
}

const completionPending = new Set();
async function toggleDone(id) {
  if (completionPending.has(id) || taskChangeBlocked(id)) return;
  const initial = store.loadTasks().find(task => task.id === id && !task.deleted);
  if (!initial) return;
  const willComplete = initial.status !== "done";
  completionPending.add(id);
  try {
    const approved = await confirmAction(willComplete ? `「${initial.title}」を完了にしますか？` : `「${initial.title}」を未完了に戻しますか？`, {
      title: willComplete ? 'タスクを完了' : 'タスクを未完了に戻す',
      confirmLabel: willComplete ? '完了にする' : '未完了に戻す', className: 'task-completion-modal',
    });
    if (!approved || taskChangeBlocked(id)) return;
    // The confirmation is asynchronous: preserve edits received while it was open.
    const latest = store.loadTasks().find(task => task.id === id && !task.deleted);
    if (!latest) return;
    if (latest.status !== initial.status) { toast('別の画面で状態が変更されました。現在の状態を確認してください。', 'info'); return; }
    await saveTask({...latest,status:willComplete?'done':'todo',updated_at:nowJst()});
  } catch(error) {
    toast('完了状態の保存を確認できませんでした：'+error.message+'。表示と送信待ちを確認してください。', 'warn');
  } finally { completionPending.delete(id); }
}

// ---------- Pull（更新ボタンから呼ばれる） ----------

export async function pullAndRender(sinceYmd, quiet = false) {
  const view = rootEl, generation = renderGeneration, request = ++pullSequence;
  const current = () => view?.isConnected && rootEl === view && generation === renderGeneration && request === pullSequence;
  if (!current()) return;
  if (!quiet) showSpinner();
  try {
    // outbox を先に flush
    await flushOutbox().catch(() => {}); // 送信待ちが詰まっていても、取得は続ける
    if (!current()) return;
    const revisions = new Map(store.loadTasks().map(task => [task.id, sync.revision("task:" + task.id)]));
    const tasks = await gas.pullTasks("");
    const pending = await sync.pendingKeys();
    if (!current()) return;
    // A transfer may complete and clear its journal while this older GET is
    // still in flight. Its revision fence must outlive that temporary journal.
    for (const task of [...store.loadTasks(), ...tasks]) {
      if (sync.revision("task:" + task.id) !== (revisions.get(task.id) || 0)) pending.add("task:" + task.id);
    }
    store.mergeTasks(tasks, pending);
    if (!document.querySelector(".task-completion-modal")) renderList();
    if (!quiet) { const note = await sync.pendingNote(); if (current()) toast("最新化しました" + note, "success"); }
  } catch (e) {
    if (!current()) return;
    console.error(e);
    if (!quiet) toast("取得に失敗しました: " + e.message, "error");
  } finally {
    if (!quiet) hideSpinner();
  }
}

async function flushOutbox() {
  return sync.flushAll();
}
