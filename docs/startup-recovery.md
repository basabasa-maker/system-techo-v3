# 画面復帰と起動失敗の回復

当初1.5.1として準備した未公開修正候補。2026-12-13のiPhoneアプリ版開発承認後、1.6.0試作へ包含する。以下の1.5.1検証記録は当時の証拠として残す。

2026-12-13、本人が「画面全域を使わない」「システム手帳という文字しか出ないことがある」と報告。後続の説明で、全画面はアプリ内の余白でなく、Duoの右側のOS時計などの領域まで使う意味と判明。端末OSは27.2.1と回答後、27.3へアップデート開始。実機のインストール完了・検証は未確認。

## 再現したアプリの欠陥

1. 公開1.5.0の実コードでvisualViewport.height=0を合成すると、root shell高0、本文stage高0、ヘッダーだけになる。値を650へ戻しvisibilitychangeだけ通知しても本文高0が残る。Chrome上で再現。これは実機の原因を全件確定した意味ではない。
2. hostまたは子runtimeのJS配信を遮断すると、1.5.0は起動できない理由も再試行も表示しない。親が正常でも子だけが無表示になり得る。
3. 修正途中の復帰再計測がfocus時にもpaintを呼び、同じtoggleボタンのtextContentを再作成すると、WebKitの実clickで2回目の切替が欠落する。幅変更時だけlayoutを再描画し、同じ文字列は書き戻さないよう修正した。失敗時の状態とスクリーンショットを保存した。

## 修正とデータ保護

`js/viewport.js`は高さ0/NaN/Infinity等を拒否し、正常なinnerHeightを使う。非表示時に縮小値を固定せず、復帰・回転・focus・visualViewportイベント後に50/150/400/1000msの再計測を行う。ホストと表紙で共有する。iframeやeditorを再生成しない。keyboard/pan時の正常なvisualViewport.height+offsetTopは維持する。

indexの独立した起動パネルは、入口module自体が取得できない場合も利用できる。読み込み待ち・失敗を表示し、未起動の文書だけを本人操作で再読み込みする。起動済みの別ペインがある親全体、編集中メモ・自由帳・モーダルは再試行の再読み込みから保護する。起動後の通常通信エラーでこのパネルを再表示しない。初期化途中にAPIが定義されただけの状態とready完了を区別する。

記録のlocalStorage、IndexedDB、添付キャッシュ、未送信outboxの消去・移行なし。アプリのデータ取得・保存、GAS・Shortcutの処理変更なし。検証は合成データと通信差し替えだけで、本番の個人データの読み書きなし。

## Duo右側のOS領域についての訂正

1.5.0の「全面表示」はWebアプリに渡されたviewport内を端まで使う検証であり、OS右側の時計を隠す要件を確認したものではなかった。説明が不足していた。CSS viewport検証をDuoのOSレベル全画面確認として報告しない。

- [WebKit公式・Safari27.1](https://webkit.org/blog/18486/webkit-features-for-safari-27-1/)の「Web content under the controls」は、Duo右側の操作領域の背後へWebコンテンツを拡張できず背景色だけを補完する現状を説明。viewport-fit=coverの拡張は検討段階。
- [Home Screen WebアプリについてのWebKit説明](https://bugs.webkit.org/show_bug.cgi?id=317153#c2)は、ステータスバー下への任意コンテンツ描画をサポートしないと述べている。
- [iPhone Fullscreen API追跡](https://bugs.webkit.org/show_bug.cgi?id=206854)は調査時点でNEW。manifestのdisplay=fullscreenや旧black-translucent指定だけで時計が消えるとは保証しない。
- [Safari27.2](https://webkit.org/blog/18515/webkit-features-for-safari-27-2/)と[27.3 Betaの変更情報](https://developer.apple.com/documentation/safari-release-notes/safari-27_3-release-notes)から、OS更新だけでこの要件が解決する根拠は確認できていない。
- [AppleのDuo対応表](https://developer.apple.com/iphone-duo/prepare/)のSDK27.1以降の全域対応はネイティブアプリの説明。Web版へ自動適用される仕様として説明しない。ネイティブ化を選ぶ場合、時計の非表示とedge-to-edge配置を実機で別々に検証し、既存PWA端末内の未送信記録・添付等の移し方を先に設計する。PWAを削除・再追加させてデータを失わせない。

## 検証の範囲

`tests/startup-recovery.cjs`は通常入口で高さ0、復帰後の遅れた正常値、表紙、入口/hostファイル遮断、片方だけのruntime遮断と再試行、もう一方のeditor DOM/本文保持、元メモ・未知項目・未送信outboxの保持を確認する。ChromeとWebKitの隔離context。実機Duo、27.3の実WebView、OS時計の非表示を確認した試験ではない。

`tests/viewport.test.mjs`は不正高、offset、イベント復帰・settle・破棄の単体確認。既存workspace-shell/cover-uiの折り畳み、入力、表示切替、再起動、更新前保護と安全域の回帰を実施する。

修正候補の確認結果: Node41、配信fixture9、起動失敗/復帰5×Chrome/WebKit、既存rootの入力/表示/更新保護9×両engine、表紙9×両engineが成功。公開v1.5.0から1.5.1への実Service Worker更新4件も成功。内部build 20261213-090715、116静的資産SHA一致。未公開。物理実機・OS時計非表示は未確認。


### 更新ハンドオフの追加確認

公開v1.5.0を正確に使う移行試験で、成功だけでなくWORKER_TIMEOUTも2回記録した。失敗のCDPでは新版がinstalledまで進んだ後にactivatingへ移らず、旧activeが停止後に再起動。資産インストール要求は完了、worker errorの記録なし。これだけで実機の停止原因を確定しない。

候補のupdaterは、一度有効buildを返信した同じ旧workerへの照会を繰り返さず、activeの交代を待つ。無応答のworkerは引き続き再試行する。更新検証を省略せず、タイムアウト時に強制リロードしない。2つの単体回帰と候補同士の実SW更新4件が成功。旧updaterだけへこの変更を入れた隔離診断も成功したが、診断用の派生コードを未変更のv1.5.0移行と誤記しない。公開済み旧版のJSは、この候補の修正によって遡って書き換わらない。

旧版の移行試験は、初回タイムアウトが起きた場合の画面/記録保持、新workerの実際のactive交代、本人操作相当の一度の閉じ直し/起動を別途観測し、結果へlegacyFirstAttemptTimedOut・legacyColdRelaunch・oneClickUpdatePassedを残す。既存原稿を破棄する全体リロードや、タイムアウト延長で失敗を隠さない。

最終の旧版移行観測は初回タイムアウトあり。原稿/DB/添付/未送信outboxが不変であることを確認してから、隔離アプリだけを本人操作相当で閉じ直し、検証済み新版を起動できた。oneClickUpdatePassed=falseを記録した。旧版全ケースが1クリック成功したとは報告しない。この既存の配信制約は候補の表示復帰修正と区別し、公開時に必要な案内へ反映する。実機のOS更新後の結果は未確認。
