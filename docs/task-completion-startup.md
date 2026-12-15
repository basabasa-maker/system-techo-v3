# タスク完了・起動準備の修正（1.7.0未公開候補）

本人報告: タスク一覧の左の丸いボタンを押しても完了できず、起動の「準備しています」が長い。端末ペアリングが不調のため、実機なしでできる調査・修正を実施した。本番タスクや保存済みデータは操作していない。

## タスク完了

`task.js`のtoggleDoneはwindow.confirmの戻り値を要求していたが、iPhone本体のNotebookViewControllerにはWKUIDelegateのJavaScript確認画面を表示する実装がない。Apple SDKのWKUIDelegate.hとWebKit一次資料は、この場合Cancel選択として扱うと明記している。

- 確認画面を`toast.js`のconfirmActionとしてアプリ内DOMへ移した。本人が「完了にする」「未完了に戻す」を選んだ後だけ保存する。確認操作は残す。
- 確認中は二重処理を防ぎ、タブ移動を止める。取消・Escape・背景クリック・pagehideは保存しない。
- 非同期確認の前の古いタスクをそのまま保存せず、確認後に最新を再読込する。別画面で変更された本文/未知項目を保持し、状態変更・削除・移動保留・編集leaseを再確認する。
- タッチのtouchcancel後にswipingが残り、その行のタップを無視する経路も解除する。
- 保存先・タスク形式・未知項目・outboxは維持する。送信待ち失敗でも端末にある変更を消さず、エラーを表示する。

この欠落はNative内で成立する経路であり、本人の現在の発生端末・画面ログを直接確認したという意味ではない。ブラウザ等での別の原因まで確定していない。本人への端末種別の質問は任意で、実データの再操作を求めない。

一次資料: https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebKit/UIProcess/API/Cocoa/WKUIDelegate.h のrunJavaScriptConfirmPanelWithMessage。MacのiPhoneOS SDKでも同じ挙動を照合。

## 起動準備

従来はdidFinish後だけ最大80回×0.1秒確認し、それ以降readyになっても見逃す経路があった。12秒経過を画面読込失敗として扱うため、単に遅い準備でもエラーに見えた。

- HTMLのcommit後から、元と同じrootと子ペインのready条件を検査する。画像等のdidFinishを待たずに、実際のreadyが成立すれば使えるようにする。
- 最大80回の打切りを撤廃。最初は0.1秒、続いて0.5秒、遅い場合は1秒間隔へ抑え、背景時は止める。復帰時は同じ画面のreadyを再確認する。
- 12秒は待機案内とnative再試行ボタン。裏の確認は続け、遅れてreadyになれば回復する。
- 別画面・古いnavigation・古いJS結果・古いtimeoutが今の画面を解放しないよう識別子で保護する。プロセス停止時は監視を失効し、自動再読込しない。
- stagingの引継ぎ準備完了は既存の専用handshakeだけで解除する。記録の保存先やWebsiteDataStoreのIDは変更しない。

ペアリングへの依存は両処理にない。通信の遅さ・未使用moduleの一括読込等は別に残る。これだけで起動時間全体や本人の発生状況を解消したとは報告しない。

## 確認範囲

- `tests/task-completion.test.cjs`: 実task moduleの完了処理を合成依存で実行。修正前は標準confirm呼出しで失敗、修正後は8件成功。原文・未知項目・取消・確認中変更・状態競合・連打・保存失敗・touchcancel・未完了戻しを検査。
- `tests/app-confirm.test.mjs`: 合成DOMで3件。画面内確認の明示承認・取消・安全な文字表示・フォーカス・重複防止。実ブラウザの見た目の確認ではない。
- Node単体/回帰全372件、版生成9件成功。128静的資産の枠を維持。
- 純Swift StartupReadinessChecks成功、既存policy58件、Simulator向けDebugビルド成功。native候補1.7.0(5)。
- 実WKでの遅い準備・native retry・背景復帰、タッチ実機、本人端末の速度は未検証。ブラウザ/端末操作環境の既知障害は迂回しない。
- 公開・実機更新はまだ行っていない。完了ボタンのWeb修正と、起動準備のnative本体修正の適用方法は別。現時点の利用中アプリが直ったという意味ではない。
