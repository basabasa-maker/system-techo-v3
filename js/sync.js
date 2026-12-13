// sync.js - 未送信キュー（outbox）の共通の送信処理
// - 同じ対象（同じタスク・同じ日など）の古い送信待ちは捨て、最新の1件だけ送る
//   （古い失敗分が、後から成功した新しい編集を上書きして戻すのを防ぐ）
// - 1件の失敗で、ほかの送信を止めない（失敗分だけ残して次へ進む）
// - 送信待ちの対象を調べ、取得結果が未送信の変更を消さないようにする

import { keyOf, toPatch, mealSet, coalesceOperations, isGoalOperation } from "./sync-operations.js";
// 既存の呼び出し元との互換性を保つ。
export { mergePatch } from "./sync-operations.js";
import * as gas from "./gas-client.js";
import * as outbox from "./outbox.js";
import { readRecordTransferProtectedKeys } from "./transfers/repository.js";
import { sendInkDocument } from "./ink/transport.js";
import { sharedDataSafety } from "./workspace/data-safety.js";
import { assertSourceCanSend } from "./native-source-hold.js";

async function send(op) {
  assertSourceCanSend();
  const p = op.payload || {};
  switch (op.type) {
    case "ink_upsert":
      return sendInkDocument(p);
    case "task_upsert":
      return gas.pushTaskUpsert(p);
    case "task_delete":
      return gas.pushTaskDelete(p.id);
    case "memo_upsert":
      return gas.pushMemoUpsert(p);
    case "memo_delete":
      return gas.pushMemoDelete(p.id);
    case "habit_day_upsert":
      return gas.pushHabitDay(p.date, toPatch(p));
    case "habit_items_upsert":
      return gas.pushHabitItems(p.items);
    case "meal_day_upsert":
      return gas.pushMealDay(p.date, mealSet(p));
    case "goal_node_upsert":
      return gas.pushGoalNode(p);
    case "goal_board_upsert":
      return gas.pushGoalBoard(p);
    case "goal_item_upsert":
      return gas.pushGoalItem(p);
    default:
      return null;
  }
}

// 取得開始後に編集された対象は、送信済みでも古い取得結果を適用しない。
const sendTimers = new Map();
export function revision(key) { return sharedDataSafety.revision(key); }
// Invalidate reads begun before an acknowledged cross-feature move. No new writes.
export function invalidateRecordReads(keys) { sharedDataSafety.invalidate(keys); }
export function queue(op, delayMs = 0, { durableRecovery = false } = {}) {
  const key = keyOf(op);
  sharedDataSafety.invalidate([key]);
  const stamp = revision(key);
  const taskSnapshot = op.type === "task_upsert" || op.type === "task_delete";
  sharedDataSafety.stage(key, 1);
  return outbox.enqueue(op).then(() => {
    if (taskSnapshot) sharedDataSafety.taskPersisted(key, stamp);
    else sharedDataSafety.stage(key, -1);
    if (delayMs > 0) {
      clearTimeout(sendTimers.get(key));
      sendTimers.set(key, setTimeout(() => {
        sendTimers.delete(key);
        flushAll().catch((e) => console.error("queued sync failed", e));
      }, delayMs));
      return;
    }
    return flushAll();
  }, (error) => {
    if (taskSnapshot) sharedDataSafety.taskEnqueueFailed(key, stamp);
    // Most callers need the in-memory guard after enqueue failure. Memo and
    // habit text write a durable recovery marker first, so a successful retry
    // must not leave this failed attempt permanently staged.
    if (durableRecovery && (op.type === "memo_upsert" || op.type === "memo_delete" || op.type === "habit_day_upsert" || op.type === "ink_upsert")) {
      sharedDataSafety.stage(key, -1);
    }
    throw error;
  });
}

// One shared flush across this app's panes, plus an origin-wide Web Lock.
// Queue persistence remains in the existing IndexedDB store.
export function flushAll() {
  try { assertSourceCanSend(); } catch(error) { return Promise.reject(error); }
  return sharedDataSafety.flush(flushOnce);
}

async function flushOnce() {
  assertSourceCanSend();
  {
    const items = (await outbox.listAll()).sort((a, b) => a.id - b.id);
    // 同じ対象は、いちばん新しい1件だけ残す。習慣の日だけは、変えた項目を1つにまとめる
    const groups = new Map();
    const goalItems = [];
    for (const it of items) {
      if (isGoalOperation(it.op)) { goalItems.push(it); continue; }
      const k = keyOf(it.op);
      if (!k) continue; // 知らない種類は触らない
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    }
    let failed = 0;
    for (const [k, list] of groups) {
      const op = coalesceOperations(list);
      assertSourceCanSend();
      try {
        await send(op);
        for (const it of list) await outbox.remove(it.id);
      } catch (e) {
        assertSourceCanSend(); // A migration fence must not compact or remove queued records.
        failed++;
        // 送れなかった習慣の変更は、まとめた1件にして残す
        if ((op.type === "habit_day_upsert" || op.type === "meal_day_upsert") && list.length > 1) {
          await outbox.replace(list[list.length - 1].id, op);
          for (const it of list.slice(0, -1)) await outbox.remove(it.id);
        } else {
          for (const it of list.slice(0, -1)) await outbox.remove(it.id);
        }
      }
    }
    return failed + await flushGoalOperations(goalItems);
  }
}

// New goal operations form a dependency graph: purpose -> goal -> image -> cover.
// Replay them in original ID order. A newer successful operation makes older
// failed operations for that same entity obsolete, but never removes later rows
// that arrived while a request was in flight. Existing operation groups above
// keep their previous compaction and relative ordering.
export async function flushGoalOperations(items, options = {}) {
  const sendOperation = options.sendOperation || send;
  const removeOperation = options.removeOperation || outbox.remove;
  const failedRows = new Map();
  const failures = new Set();
  for (const it of [...items].sort((a, b) => a.id - b.id)) {
    if (!isGoalOperation(it.op)) continue;
    const key = keyOf(it.op);
    const previous = failedRows.get(key) || [];
    assertSourceCanSend();
    try {
      await sendOperation(it.op);
      for (const id of previous) await removeOperation(id);
      await removeOperation(it.id);
      failedRows.delete(key);
      failures.delete(key);
    } catch (error) {
      assertSourceCanSend();
      failedRows.set(key, [...previous, it.id]);
      failures.add(key);
    }
  }
  return failures.size;
}

// いま送信待ちの対象キーの集まり
export async function pendingKeys() {
  const items = await outbox.listAll();
  const set = new Set(sharedDataSafety.stagedKeys());
  for (const it of items) {
    const k = keyOf(it.op);
    if (k) set.add(k);
  }
  if (globalThis.localStorage) for (const key of readRecordTransferProtectedKeys(globalThis.localStorage)) set.add(key);
  return set;
}

// 更新の完了メッセージに添える、未送信の件数の言い方
export async function pendingNote() {
  const n = (await pendingKeys()).size;
  return n > 0 ? `（未送信${n}件）` : "";
}
