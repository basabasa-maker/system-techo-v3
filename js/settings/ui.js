import { createAppUpdater } from './updater.js';
import { isValidAppVersion } from '../app-version.js';
import { createUpdateSafety } from './safety.js';
import { THEMES, currentThemeId, selectTheme } from '../theme.js';
import { getBackupStatus, backupAdminUrl, backupTimeLabel } from '../backup/client.js';
import { loadHealthSettings, loadHealthReceipt } from '../health/bridge.js';
import { HEALTH_SHORTCUT_VERSION, HEALTH_SHORTCUT_PROTOCOL_VERSION } from '../health/release.js';
import { getHealthSyncView, cancelHealthSync, resumeHealthAfterSettings, HEALTH_SYNC_EVENT } from '../habit.js';
import { WORKSPACE_PAGES, readWorkspacePreferences, saveWorkspacePreferences } from '../workspace/preferences.js';
import { readCoverPreferences, saveCoverPreferences, COVER_SETTINGS_EVENT } from '../cover/preferences.js';
import { COVER_ASSETS } from '../cover/assets.js';
import { openNativeTransfer } from '../native-transfer-launch.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export function currentAppBuild() {
  return document.querySelector('meta[name="app-build"]')?.content || '';
}
export function currentAppVersion() {
  const version=document.querySelector('meta[name="app-version"]')?.content;
  return isValidAppVersion(version) ? version : '';
}

export function showAppSettings({ onOpenHealthSettings, onInspectHealthSteps, healthAdapter, onOpenCover, onClosed, updaterOptions = {} } = {}) {
  const inNativeApp=!!window.webkit?.messageHandlers?.systemTechoTransfer;
  const getHealthView = () => healthAdapter?.getView ? healthAdapter.getView() : getHealthSyncView();
  const cancelHealth = () => healthAdapter?.cancel ? healthAdapter.cancel() : cancelHealthSync();
  const resumeHealthView = () => healthAdapter?.resume ? healthAdapter.resume() : resumeHealthAfterSettings();
  const existing = document.querySelector('.app-settings-modal');
  if (existing) { existing.querySelector('[role="dialog"]').focus({preventScroll:true}); return; }
  const previous = document.activeElement;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(previous?.tagName || '')) previous.blur();
  const themeId = currentThemeId();
  const workspace = readWorkspacePreferences();
  const cover = readCoverPreferences();
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop app-settings-modal';
  backdrop.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-label="設定" tabindex="-1">
    <header>設定</header>
    <div class="modal-body app-settings-body">
      <section class="settings-section" aria-labelledby="settings-theme-title">
        <h2 id="settings-theme-title">画面の色</h2>
        <p>この端末の背景色を変更します。</p>
        <div class="theme-grid settings-theme-grid" id="settings-theme-grid" role="group" aria-labelledby="settings-theme-title">
          ${THEMES.map(t => `<button type="button" class="theme-swatch ${t.id === themeId ? 'on' : ''}" data-theme-id="${t.id}" aria-pressed="${t.id === themeId}" aria-label="${t.name}">
            <span class="theme-chip" style="background:${t.bg};color:${t.kind === 'light' ? '#22262e' : '#fff'}" aria-hidden="true">${t.id === themeId ? '✓' : ''}</span><span>${t.name}</span>
          </button>`).join('')}
        </div>
      </section>
      <section class="settings-section settings-cover" aria-labelledby="settings-cover-title">
        <h2 id="settings-cover-title">手帳の表紙</h2>
        <label class="settings-cover-toggle"><input type="checkbox" id="settings-cover-enabled" ${cover.enabled ? 'checked' : ''}><span>起動時に表紙を表示する</span></label>
        <fieldset class="settings-cover-colors"><legend>表紙の色</legend>
          ${[['black','黒い表紙・白いバンド'],['white','白い表紙・黒いバンド']].map(([color,label])=>`<label class="settings-cover-choice"><input type="radio" name="cover-color" id="settings-cover-${color}" value="${color}" ${cover.color===color?'checked':''}><img src="${escapeHtml(COVER_ASSETS[color])}" alt="" loading="lazy"><span>${label}</span></label>`).join('')}
        </fieldset>
        <p class="settings-small">表紙はタップや横スワイプで開けます。表示の切り替えで、メモや筆跡は変更しません。</p>
        <button type="button" class="btn-primary settings-update-button" id="settings-save-cover">表紙の設定を保存</button>
        <button type="button" class="btn-ghost settings-update-button" id="settings-preview-cover" ${typeof onOpenCover==='function'?'':'hidden'}>表紙を見る</button>
        <p id="settings-cover-status" class="settings-update-status" role="status" aria-live="polite"></p>
      </section>
      <section class="settings-section settings-workspace" aria-labelledby="settings-workspace-title">
        <h2 id="settings-workspace-title">左右2画面</h2>
        <p>広い画面で、同じ手帳を左右別々に操作できます。狭い画面では従来の1画面になります。</p>
        <label class="settings-workspace-toggle"><input type="checkbox" id="settings-workspace-enabled" ${workspace.enabled ? 'checked' : ''}><span>広い画面で左右2画面を使う</span></label>
        <div class="settings-workspace-pages">
          <label for="settings-workspace-left">左の初期ページ<select id="settings-workspace-left">${WORKSPACE_PAGES.map(page => `<option value="${escapeHtml(page.id)}" ${page.id === workspace.left ? 'selected' : ''}>${escapeHtml(page.label)}</option>`).join('')}</select></label>
          <label for="settings-workspace-right">右の初期ページ<select id="settings-workspace-right">${WORKSPACE_PAGES.map(page => `<option value="${escapeHtml(page.id)}" ${page.id === workspace.right ? 'selected' : ''}>${escapeHtml(page.label)}</option>`).join('')}</select></label>
        </div>
        <p class="settings-small">初期ページは、次にアプリを開いたときに使います。保存しても、編集中のページや記録を入れ替えません。</p>
        <button type="button" class="btn-primary settings-update-button" id="settings-save-workspace">2画面の設定を保存</button>
        <p id="settings-workspace-status" class="settings-update-status" role="status" aria-live="polite"></p>
      </section>
      <section class="settings-section" aria-labelledby="settings-update-title">
        <h2 id="settings-update-title">${inNativeApp?'手帳画面の更新':'アプリの更新'}</h2>
        <dl class="settings-facts"><div><dt>${inNativeApp?'手帳画面のバージョン':'現在のバージョン'}</dt><dd id="settings-current-build">${escapeHtml(currentAppVersion() || '確認できません')}</dd></div></dl>
        <p>${inNativeApp?'記録を残して手帳画面を更新します。iPhoneアプリ本体の更新は、配布元の案内に従ってください。':'公開されている最新版を確認し、この画面で適用します。記録・連携設定・写真は保持します。'}</p>
        <button type="button" class="btn-primary settings-update-button" id="settings-apply-update">${inNativeApp?'手帳画面を最新版に更新':'アプリを最新版に更新'}</button>
        <p id="settings-update-status" class="settings-update-status" role="status" aria-live="polite">未送信の記録や処理中の操作がある場合は、更新を止めてお知らせします。</p>
      </section>
      <section class="settings-section" aria-labelledby="settings-backup-title">
        <h2 id="settings-backup-title">自動バックアップ</h2>
        <p>Googleに保存済みの記録と添付画像を、スプレッドシートごとGoogleドライブへ複製します。毎日、日本時間の3時台に動作します。</p>
        <p id="settings-backup-status" class="settings-update-status" role="status" aria-live="polite">バックアップの状態を確認しています…</p>
        <button type="button" class="btn-primary settings-update-button" id="settings-open-backup">Googleでバックアップを設定</button>
        <button type="button" class="btn-ghost" id="settings-refresh-backup">状態を再確認</button>
        <p class="settings-small">管理者のGoogleアカウントで有効化・停止・保存したコピーの確認ができます。初回はGoogleの許可が必要です。管理画面から戻ると状態を確認します。</p>
        <p class="settings-small">過去のコピーは自動削除しません。ジャーナリングの本文・原稿、この端末だけの設定・未送信の記録・外部カレンダーは対象外です。ジャーナリングは専用の「暗号化バックアップ」で別に保存します。</p>
      </section>
      <section class="settings-section" aria-labelledby="settings-health-title">
        <h2 id="settings-health-title">ヘルスケア連携</h2>
        <p>体重・体脂肪率・アクティブエネルギー・歩数の設定と、連携の停止を行えます。</p>
        <dl class="settings-facts">
          <div><dt>この端末が呼ぶ名前</dt><dd id="settings-health-call-name"></dd></div>
          <div><dt>配布ショートカット版</dt><dd id="settings-health-release">${escapeHtml(HEALTH_SHORTCUT_VERSION)}</dd></div>
          <div><dt>最後に応答した版</dt><dd id="settings-health-received-release"></dd></div>
          <div><dt>応答を確認した時刻</dt><dd id="settings-health-received-at"></dd></div>
        </dl>
        <p id="settings-health-release-status" class="settings-small"></p>
        <p id="settings-health-status" class="settings-update-status" role="status" aria-live="polite"></p>
        <div class="settings-health-actions">
          <button type="button" class="btn-ghost" id="settings-open-health">ヘルスケア連携を設定</button>
          <button type="button" class="btn-ghost" id="settings-cancel-health" hidden>取り込みを中止</button>
          <button type="button" class="btn-ghost" id="settings-inspect-steps">歩数を確認（保存しない）</button>
        </div>
        <p class="settings-small">ヘルスケアの歩数を取り込む前の値を確認します。この確認では、ヘルスケアの値を手帳に保存しません。</p>
        <p class="settings-small">iPhoneに追加したショートカットは、この更新ボタンでは変更されません。修正版は連携設定の手順から追加してください。</p>
      </section>
      <section class="settings-section" aria-labelledby="settings-transfer-title" ${inNativeApp?'hidden':''}>
        <h2 id="settings-transfer-title">iPhoneアプリ版への引き継ぎ</h2>
        <p>この端末にある記録・未送信の内容・添付・設定を、引き継ぎファイルへ保存します。元の手帳は残します。</p>
        <button type="button" class="btn-primary settings-update-button" id="settings-native-export">引き継ぎファイルを作る</button>
        <p id="settings-native-transfer-status" class="settings-update-status" role="status"></p>
      </section>
      <section class="settings-section" aria-labelledby="settings-data-title">
        <h2 id="settings-data-title">プライバシーとデータ</h2>
        <p>記録の保存先、ヘルスケア情報の利用、連携の停止、削除の扱いを確認できます。</p>
        <a href="privacy.html" target="_blank" rel="noopener" class="settings-link">プライバシーポリシー</a>
        <a href="support.html" target="_blank" rel="noopener" class="settings-link">使い方・データ管理</a>
      </section>
      <section class="settings-section" aria-labelledby="settings-about-title">
        <h2 id="settings-about-title">アプリ情報</h2>
        <p>バサバサ手帳</p>
        <dl class="settings-facts"><div><dt>運営者名</dt><dd id="settings-operator" aria-label="空欄"></dd></div><div><dt>問い合わせ先</dt><dd id="settings-contact" aria-label="空欄"></dd></div></dl>
      </section>
    </div>
    <footer><button type="button" class="btn-primary" id="settings-close">閉じる</button></footer>
  </section>`;
  let updating = false;
  const close = ({resumeHealth = true} = {}) => {
    if (updating || !backdrop.isConnected) return;
    backupRequest++;
    window.removeEventListener('focus', refreshBackupOnReturn);
    document.removeEventListener('visibilitychange', refreshBackupOnReturn);
    document.removeEventListener(HEALTH_SYNC_EVENT, refreshHealthStatus);
    backdrop.remove();
    if (resumeHealth) resumeHealthView();
    onClosed?.();
    if (previous?.isConnected && !document.querySelector(".modal-backdrop")) previous.focus({preventScroll:true});
  };
  const status = backdrop.querySelector('#settings-update-status');
  const updateButton = backdrop.querySelector('#settings-apply-update');
  const closeButton = backdrop.querySelector('#settings-close');
  const healthButton = backdrop.querySelector('#settings-open-health');
  const healthCancelButton = backdrop.querySelector('#settings-cancel-health');
  const healthInspectButton = backdrop.querySelector('#settings-inspect-steps');
  const healthStatus = backdrop.querySelector('#settings-health-status');
  function refreshHealthStatus() {
    if (!backdrop.isConnected) return;
    const view = getHealthView();
    healthStatus.textContent = view.message;
    const settings=loadHealthSettings(), receipt=loadHealthReceipt();
    backdrop.querySelector('#settings-health-call-name').textContent=settings.shortcutName;
    backdrop.querySelector('#settings-health-received-release').textContent=receipt?.shortcutVersion
      ? `${receipt.shortcutVersion}（通信規約 ${receipt.protocolVersion}）` : receipt ? '版情報なし（旧形式）' : '未確認';
    backdrop.querySelector('#settings-health-received-at').textContent=receipt ? new Date(receipt.received_at).toLocaleString('ja-JP') : '未確認';
    backdrop.querySelector('#settings-health-release-status').textContent=!receipt ? 'この端末からの応答はまだ確認していません。'
      : !receipt.shortcutVersion ? '応答したショートカットに版情報がありません。名前だけでは版を判定しません。'
      : receipt.shortcutVersion !== HEALTH_SHORTCUT_VERSION || receipt.protocolVersion !== HEALTH_SHORTCUT_PROTOCOL_VERSION ? '配布版と応答した版が異なります。連携設定で確認してください。'
      : '配布版と応答した版が一致しています。';
    healthButton.disabled = updating || view.saving;
    healthCancelButton.hidden = !view.pending;
    healthCancelButton.disabled = updating || view.saving;
    healthInspectButton.disabled = updating || view.pending || view.saving || !view.enabled || !view.inspectAvailable || typeof onInspectHealthSteps !== 'function';
  }
  const workspaceSaveButton = backdrop.querySelector('#settings-save-workspace');
  const workspaceStatus = backdrop.querySelector('#settings-workspace-status');
  const workspaceFields = [...backdrop.querySelectorAll('#settings-workspace-enabled,#settings-workspace-left,#settings-workspace-right')];
  workspaceSaveButton.addEventListener('click', () => {
    if (updating) return;
    workspaceStatus.classList.remove('settings-error');
    try {
      saveWorkspacePreferences({
        enabled: backdrop.querySelector('#settings-workspace-enabled').checked,
        left: backdrop.querySelector('#settings-workspace-left').value,
        right: backdrop.querySelector('#settings-workspace-right').value,
      });
      workspaceStatus.textContent = '保存しました。初期ページは次にアプリを開いたときに反映されます。';
      window.dispatchEvent(new Event('workspace-settings-change'));
    } catch (error) {
      workspaceStatus.classList.add('settings-error');
      workspaceStatus.textContent = '保存できませんでした：' + (error?.message || String(error)) + ' 選択した内容はこの画面に残しています。';
    }
  });
  const coverSaveButton = backdrop.querySelector('#settings-save-cover');
  const coverPreviewButton = backdrop.querySelector('#settings-preview-cover');
  const coverStatus = backdrop.querySelector('#settings-cover-status');
  const coverFields = [...backdrop.querySelectorAll('#settings-cover-enabled,[name="cover-color"]')];
  const selectedCoverColor = () => backdrop.querySelector('[name="cover-color"]:checked')?.value;
  coverSaveButton.addEventListener('click', () => {
    if (updating) return;
    coverStatus.classList.remove('settings-error');
    try {
      saveCoverPreferences({enabled:backdrop.querySelector('#settings-cover-enabled').checked,color:selectedCoverColor()});
      coverStatus.textContent = '保存しました。起動時の表示は次にアプリを開いたときに反映されます。';
      window.dispatchEvent(new Event(COVER_SETTINGS_EVENT));
    } catch (error) {
      coverStatus.classList.add('settings-error');
      coverStatus.textContent = '保存できませんでした：' + (error?.message || String(error)) + ' 選択した内容はこの画面に残しています。';
    }
  });
  coverPreviewButton.addEventListener('click', () => {
    if (updating || typeof onOpenCover!=='function') return;
    const color=selectedCoverColor();close();onOpenCover({color});
  });
  const backupButton = backdrop.querySelector('#settings-open-backup');
  const backupRefreshButton = backdrop.querySelector('#settings-refresh-backup');
  const backupStatus = backdrop.querySelector('#settings-backup-status');
  let backupRequest = 0;
  let backupLoading = false;
  async function refreshBackupStatus() {
    if (updating || !backdrop.isConnected) return;
    const request = ++backupRequest;
    backupLoading = true;
    backupRefreshButton.disabled = true;
    backupStatus.classList.remove('settings-error');
    backupStatus.textContent = 'バックアップの状態を確認しています…';
    try {
      const value = await getBackupStatus();
      if (!backdrop.isConnected || request !== backupRequest) return;
      const lines = [value.enabled ? '自動バックアップ：有効（毎日・日本時間3時台）' : '自動バックアップ：停止中'];
      if (value.lastSuccessAt) lines.push('最終成功：' + backupTimeLabel(value.lastSuccessAt));
      else lines.push(value.hasBackups ? '保存したコピーがあります。最終成功日時は確認できません。' : 'バックアップはまだ作成されていません。');
      if (value.lastErrorCode) { lines.push('前回の処理は完了していません。Googleの管理画面で確認してください。'); backupStatus.classList.add('settings-error'); }
      backupStatus.textContent = lines.join(' ／ ');
    } catch (error) {
      if (!backdrop.isConnected || request !== backupRequest) return;
      backupStatus.classList.add('settings-error');
      backupStatus.textContent = error.message;
    } finally {
      if (backdrop.isConnected && request === backupRequest) {
        backupLoading = false;
        backupRefreshButton.disabled = updating;
      }
    }
  }
  function refreshBackupOnReturn() {
    if (document.visibilityState !== 'hidden' && !backupLoading) refreshBackupStatus();
  }
  function setBusy(value) {
    updating = value;
    updateButton.disabled = value;
    closeButton.disabled = value;
    refreshHealthStatus();
    backupButton.disabled = value;
    backupRefreshButton.disabled = value || backupLoading;
    backdrop.querySelectorAll('.theme-swatch').forEach(button => { button.disabled = value; });
    workspaceSaveButton.disabled = value;
    workspaceFields.forEach(field => { field.disabled = value; });
    coverSaveButton.disabled = value;
    coverPreviewButton.disabled = value;
    coverFields.forEach(field => { field.disabled = value; });
    backdrop.querySelector('#settings-native-export').disabled = value;
    backdrop.querySelector('[role="dialog"]').setAttribute('aria-busy', String(value));
  }
  function progress({stage,completed,total}) {
    status.classList.remove('settings-error');
    status.textContent = ({checking:'最新版を確認しています…',verifying:`新しいファイルを確認しています…${total ? ` ${completed || 0}/${total}` : ''}`,worker:'新しい版の準備を確認しています…',reloading:'最新版へ切り替えます…'})[stage] || '更新を準備しています…';
  }
  updateButton.addEventListener('click', async () => {
    if (updating) return;
    setBusy(true);
    try {
      const prepare = createUpdateSafety();
      const updater = createAppUpdater({currentBuild:currentAppBuild(),currentVersion:currentAppVersion()||undefined,baseUrl:document.baseURI,
        reload:()=>window.location.reload(), ...updaterOptions, beforeApply:prepare,
        onProgress:progress});
      const result = await updater.apply();
      if (result.status === 'current') status.textContent = 'このアプリは最新版です。';
    } catch (error) {
      status.classList.add('settings-error');
      status.textContent = error.message || '更新を確認できませんでした。記録はそのまま残っています。';
    } finally { setBusy(false); }
  });
  backdrop.querySelector('#settings-native-export').addEventListener('click',async()=>{
    if(updating)return;
    const transferStatus=backdrop.querySelector('#settings-native-transfer-status');
    setBusy(true);transferStatus.textContent='入力が保存されていることを確認しています…';
    try{await openNativeTransfer();}
    catch(error){transferStatus.textContent=error.message;transferStatus.classList.add('settings-error');setBusy(false);}
  });
  backdrop.querySelector('#settings-theme-grid').addEventListener('click', event => {
    const swatch = event.target.closest('[data-theme-id]');
    if (!swatch || updating) return;
    selectTheme(swatch.dataset.themeId);
    backdrop.querySelectorAll('[data-theme-id]').forEach(button => {
      const selected = button === swatch;
      button.classList.toggle('on', selected);
      button.setAttribute('aria-pressed', String(selected));
      button.querySelector('.theme-chip').textContent = selected ? '✓' : '';
    });
  });
  backupButton.addEventListener('click', () => {
    if (updating) return;
    window.open(backupAdminUrl(), '_blank', 'noopener');
  });
  backupRefreshButton.addEventListener('click', refreshBackupStatus);
  closeButton.addEventListener('click', close);
  healthButton.addEventListener('click',()=>{
    if (updating || getHealthView().saving) return;
    close({resumeHealth:false});onOpenHealthSettings?.();
  });
  healthInspectButton.addEventListener('click',()=>{
    const view = getHealthView();
    if (updating || view.pending || view.saving || !view.enabled || !view.inspectAvailable || typeof onInspectHealthSteps !== 'function') return;
    close({resumeHealth:false});
    onInspectHealthSteps();
  });
  healthCancelButton.addEventListener('click',()=>{
    if (updating || getHealthView().saving) return;
    try { cancelHealth(); }
    catch (error) { healthStatus.textContent=error.message || '取り込みを中止できませんでした。もう一度お試しください。'; }
  });
  backdrop.addEventListener('click',event=>{if(event.target===backdrop)close();});
  backdrop.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();close();return;}
    if(event.key!=='Tab')return;
    const fields=Array.from(backdrop.querySelectorAll('button,a[href],input,select,textarea')).filter(el=>!el.disabled&&el.getClientRects().length);
    if(!fields.length){event.preventDefault();return;}
    if(event.shiftKey&&document.activeElement===fields[0]){event.preventDefault();fields.at(-1).focus({preventScroll:true});}
    else if(!event.shiftKey&&document.activeElement===fields.at(-1)){event.preventDefault();fields[0].focus({preventScroll:true});}
  });
  document.body.appendChild(backdrop);
  document.addEventListener(HEALTH_SYNC_EVENT, refreshHealthStatus);
  refreshHealthStatus();
  backdrop.querySelector('[role="dialog"]').focus({preventScroll:true});
  window.addEventListener('focus', refreshBackupOnReturn);
  document.addEventListener('visibilitychange', refreshBackupOnReturn);
  refreshBackupStatus();
  return {close};
}
