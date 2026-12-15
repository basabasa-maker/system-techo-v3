// Updates never clear caches, discard queued writes, or resolve unfinished edits.
// The caller keeps its settings dialog open to prevent new background input.
import { hasPendingWrites } from '../gas-client.js';
import { hasPendingUploads } from '../memo/attachments.js';
import { hasPendingGoalPhotos } from '../goals.js';
import { healthBridge } from '../health/bridge.js';
import { pendingKeys } from '../sync.js';
import { count as outboxCount } from '../outbox.js';
import { readMemoRecoveryIds } from '../memo/repository.js';
import { getHabitTextRecoveryDates } from '../habit/text.js';
import { hasUnsavedHabitText } from '../habit.js';
import { readInkPendingIds } from '../ink/storage.js';
import { readRecordTransferProtectedKeys } from '../transfers/repository.js';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function boundedRead(read, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(read),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('保存状況を確認できません。記録を残して更新を中止しました。')), timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}

export function createUpdateSafety(options = {}) {
  const getDocument = () => options.document === undefined ? globalThis.document : options.document;
  const healthPending = options.healthPending || (() => healthBridge.pending());
  const apiBusy = options.apiBusy || hasPendingWrites;
  const uploadBusy = options.uploadBusy || hasPendingUploads;
  const goalUploadBusy = options.goalUploadBusy || hasPendingGoalPhotos;
  const readPending = options.pendingKeys || pendingKeys;
  const readCount = options.outboxCount || outboxCount;
  const readRecovery = options.memoRecoveryIds || (() => readMemoRecoveryIds(globalThis.localStorage));
  const readHabitRecovery = options.habitTextRecoveryDates || (() => getHabitTextRecoveryDates());
  const habitTextDirty = options.habitTextDirty || hasUnsavedHabitText;
  const readInkRecovery = options.inkRecoveryIds || readInkPendingIds;
  const readTransfer = options.recordTransferKeys || (() => globalThis.localStorage ? readRecordTransferProtectedKeys(globalThis.localStorage) : new Set());
  const delay = options.delay || wait;
  const settleMs = options.settleMs ?? 1000;
  const readTimeoutMs = options.readTimeoutMs ?? 5000;
  let settled = false;

  function assertIdle(doc) {
    if (!doc || typeof doc.querySelector !== 'function' || typeof doc.querySelectorAll !== 'function') {
      throw new Error('画面と保存状況を確認できないため、更新していません。');
    }
    if (doc.querySelector('.journal-editor,.journal-backup,[data-journal-busy="true"]')) throw new Error('ジャーナリングの入力・バックアップを閉じてから、アプリを更新してください。原稿は端末に残します。');
    const dirtyText = habitTextDirty();
    if (typeof dirtyText !== 'boolean') throw new Error('文章の保存状況を確認できないため、更新していません。');
    if (dirtyText) throw new Error('未保存の文章があります。設定を閉じ、習慣の文章を保存してからアプリを更新してください。');
    if (doc.querySelector('.ink-detail')) throw new Error('手書き帳を閉じて一覧に戻り、保存が終わってからアプリを更新してください。');
    if (doc.querySelector('.memo-detail')) {
      throw new Error('メモを閉じて一覧に戻り、保存が終わってからアプリを更新してください。');
    }
    const editingDialog = Array.from(doc.querySelectorAll('.modal-backdrop')).some(dialog => !dialog.classList?.contains('app-settings-modal'));
    if (editingDialog) throw new Error('編集中の画面を保存して閉じてから、アプリを更新してください。');
    if (uploadBusy() || goalUploadBusy()) throw new Error('写真・添付を保存しています。完了してからアプリを更新してください。');
    if (healthPending()) throw new Error('ヘルスケアの取り込みが途中です。完了または中止してからアプリを更新してください。');
    if (apiBusy()) throw new Error('記録を保存・通信しています。完了してからアプリを更新してください。');
  }
  function checkPending(value) {
    if (!(value instanceof Set)) throw new Error('未送信の記録を確認できないため、更新していません。');
    return value.size;
  }
  async function verifyWorkspacePanes(doc) {
    const frames=Array.from(doc?.querySelectorAll?.('iframe[data-workspace-pane]')||[]).filter(frame=>frame.tagName==='IFRAME'&&frame.dataset?.workspacePane);
    for(const frame of frames){
      let pane;try{pane=frame.contentWindow?.__sthWorkspacePane;}catch{}
      const label=frame.dataset.workspacePane==='right'?'右画面':'左画面';
      if(!pane?.prepareUpdate)throw new Error(label+'を準備しています。読み込みが終わってから更新してください。');
      try{await boundedRead(()=>pane.prepareUpdate(),readTimeoutMs+settleMs);}
      catch(error){throw new Error(label+'：'+error.message);}
    }
  }
  const prepare = async () => {
    const doc = getDocument();
    const focused = doc?.activeElement;
    if (focused && /^(INPUT|TEXTAREA|SELECT)$/.test(focused.tagName || '')) focused.blur();
    assertIdle(doc);
    if (!settled) {
      await delay(settleMs);
      settled = true;
    }
    assertIdle(doc);
    await verifyWorkspacePanes(doc);
    if (checkPending(readTransfer())) throw new Error('移動が未完了です。移動を再開して完了してからアプリを更新してください。原文は端末に残しています。');
    const recovery = checkPending(readRecovery()) + checkPending(readHabitRecovery());
    const inkRecovery = checkPending(await boundedRead(readInkRecovery, readTimeoutMs));
    const firstPending = checkPending(await boundedRead(readPending, readTimeoutMs));
    const queued = await boundedRead(readCount, readTimeoutMs);
    if (!Number.isInteger(queued) || queued < 0) throw new Error('未送信の記録を確認できないため、更新していません。');
    // A write may have entered staging while the IndexedDB count was awaited.
    const lastPending = checkPending(await boundedRead(readPending, readTimeoutMs));
    const lastInkRecovery = checkPending(await boundedRead(readInkRecovery, readTimeoutMs));
    assertIdle(doc);
    if (checkPending(readTransfer())) throw new Error('移動が未完了です。移動を完了してからアプリを更新してください。');
    if (inkRecovery || lastInkRecovery || recovery || checkPending(readRecovery()) || checkPending(readHabitRecovery()) || firstPending || queued || lastPending) {
      throw new Error('未送信の記録が残っています。同期が完了してからアプリを更新してください。記録は端末に残しています。');
    }
    return true;
  };
  prepare.reset = () => { settled = false; };
  return prepare;
}

export const prepareForAppUpdate = createUpdateSafety();
