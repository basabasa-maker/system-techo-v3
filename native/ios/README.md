# バサバサ手帳 iPhoneシェル（1.6.0試作）

> 2026-12-14時点：本人のDuoへ1.6.0（内部build3）を無料Personal Team・初回無線ペアリングで導入し、元PWAのデータ引き継ぎ/全件照合と実機の時計領域利用を完了。TestFlight/App Store配布ではない。Web画面1.6.1の公開では本体の再インストールは不要で、設定の「手帳画面を最新版に更新」で適用する。本体の無料署名期限はWeb更新では延長されない。以下の未導入・未確認の記述は開発時点の履歴として読む。

UIKitの単一Sceneで既存のWeb手帳を表示する。表示中のWKWebViewは回転・サイズ変更・時計表示切替で作り直さない。WKWebViewはwindow内のview四辺へ制約し、safe-areaを画面全体の余白としては使わない。初回引き継ぎ・読み込み復旧時のネイティブ操作ボタンは安全域とキーボードを避ける。通常のproduction手帳がreadyになった後は非表示にし、既存の設定・更新を使う。QA画像の黒い丸はDEBUG loopback fixture専用の表示継続であり、通常画面には常駐しない。

## 対応済みの基礎と未確認範囲

- `prefersStatusBarHidden` / `prefersHomeIndicatorAutoHidden`で全画面表示を要求する。OSのジェスチャーによる一時表示まで禁止するものではない。
- iOS17以降のUUID付き`WKWebsiteDataStore`へ保存する。既存PWAやdefaultStoreの保存領域は操作しない。
- Xcode27.2/iOS27.2 SDKでSimulatorテスト用buildと署名なし実機向けRelease buildを確認した。Duo専用Simulator runtimeで実アプリの全域表示・展開/折りたたみ・縦横を追試した。詳細は下記。27.3実機の完了とは報告しない。
- 実機署名、端末インストール、TestFlight/App Store申請、Duo実機/Pencil/Health/Shortcutsのデータ読取りは未実施。
- Web側の`native-transfer.html`と転送moduleはWeb版1.6.0として同じ公開originへ配布済み。本人データの引き継ぎと実機での完了は未確認。

DuoのApple対応表: <https://developer.apple.com/iphone-duo/prepare/>。UIViewControllerのstatusbar表示制御と、DuoのSDKによる画面サイズ適応は別に確認する。

## 起動と転送

通常URLは`https://basabasa-maker.github.io/system-techo-v3/`。初回はネイティブの明示選択を表示し、本体・GAS同期を自動では起動しない。

1. 新しいUUID storeで`native-transfer.html`だけを開く。
2. 本人のファイル選択でUTF-8 JSON（64MiB以下）を読む。元のUTF-8 bytesをCryptoKit SHA256で保持する。内容/連携キーはログへ出さない。
3. Web側で空ストア判定、全件検証、保存後の再読取りまで完了し、receiptを送る。
4. nativeがformat/version/verified/transferId/payload digest形式とrawFileSha256の一致を確認した後だけ、以前のactive UUIDをpreviousActiveStoreIDs履歴へ先に保持した後、active store UUIDをUserDefaultsへ保存して本体へ移る。履歴は128件上限で、超える場合は古い参照を落とさず切替を拒否する。

検証失敗でactive storeを切り替えない。『新しい引き継ぎ領域でやり直す』は別UUIDを作り、古い未採用領域も元PWAも消さない。『引き継がずに始める』は本人確認後に必ず別の空UUIDを採用するため、失敗途中の領域を誤採用しない。

起動・module読込みに失敗した場合はネイティブの待機/再試行表示を残す。初期ロードのHTTPエラーも捕捉する。commit後からreadyを確認するため、画像等によるdidFinish待ちを必要としない。12秒は待機案内の目安であり監視の打切りではない。確認間隔を最大1秒へ広げながら遅いreadyも受け付け、背景からの復帰時も同じdocumentを再確認する。古いview/navigationの完了通知・JS結果・待機timerは現在の画面へ適用しない。再試行ボタンは無効化したWebViewの外側のnative UIに置き、ready後には再読み込みを許可しない。本体はrootの`__sthWorkspace`と`__sthStartup.isReady()===true`、少なくとも1つの初期化済みpaneの同readyを必須にする。API objectの生成だけでは入力を許可せず、旧APIのみの未知の状態は待機する。既に表示した原稿を復帰時に自動リロードしない。

## Native bridge

`WKScriptMessageHandlerWithReply`の`systemTechoTransfer`は、mainFrame、正確なscheme/host/port、現在URLと発信frame URLが`native-transfer.html`に一致し、かつ未採用のstaging時だけ受け付ける。iframe/通常本体/別originでは拒否する。stagingから本体へリンクで抜けるnavigationも拒否する。

```js
await window.webkit.messageHandlers.systemTechoTransfer.postMessage({action:'ready'});
const result = await window.webkit.messageHandlers.systemTechoTransfer.postMessage({action:'pickImportFile'});
// result: {cancelled:true} または {text:string}
await window.webkit.messageHandlers.systemTechoTransfer.postMessage({action:'activate', receipt:{
  format:'system-techo-native-import-receipt', version:1, verified:true,
  transferId:'...', sha256:'...', rawFileSha256:'...'
}});
```

任意JavaScript実行、任意ファイルパス、任意URL open、任意UserDefaults読取りAPIはない。receiptのhashは選択ファイルと結果を結びつける破損検知であり、ファイルの作成者認証や暗号化を保証しない。

通常の同origin・同アプリpathだけWK内で遷移する。外部HTTP(S)は本人が押した通常リンクの場合だけSafariへ渡す。`shortcuts://run-shortcut`は既存のname/input/textとrequest_id/date/issued_at、現在URLと発信frame URLのapp scope・正確なorigin一致を検査した後に開く。習慣の更新で本人が承認済みの既存操作へ、追加の確認ダイアログを挟まない。URLやpayloadはログへ出さない。現配布Shortcut1.0.1の末尾は通知/確認/終了で、Safariを開くactionやx-success callbackは無い。読み取り後の本人による元の手帳への復帰/scene resumeはnative実機で未検証。自分の`basabasatecho://health-return` routeは外部任意URLへ転送しない。

## ビルドと検証

project.ymlはXcodeGenの正本。生成済みxcodeprojも置いてあり、XcodeGen未導入の環境でもXcodeから開ける。`prepare-debug-info.py`は生成後にDebug専用Infoへ127.0.0.1だけを追加する。ReleaseのApp-Bound Domainsはbasabasa-maker.github.ioだけ。WK設定もlimitsNavigationsToAppBoundDomains=trueとし、Service Workerを使う条件とnative橋の利用範囲を揃える。

```sh
xcodegen generate --spec native/ios/project.yml
xcodebuild -project native/ios/BasabasaTecho.xcodeproj -scheme BasabasaTecho \
  -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath /path/to/task-artifacts/DerivedData CODE_SIGNING_ALLOWED=NO build
swiftc -D DEBUG native/ios/BasabasaTecho/URLPolicy.swift \
  native/ios/BasabasaTecho/TransferReceipt.swift native/ios/BasabasaTecho/StoreHistory.swift \
  native/ios/BasabasaTecho/DownloadPolicy.swift native/ios/tests/PolicyChecks.swift -o /tmp/techo-policy-checks
/tmp/techo-policy-checks
```

実機インストールにはAppleの正規署名設定が必要。Teamは未指定で、本人の署名/アカウントを勝手に使わない。

USBを使わない本人向け配布は[TestFlight準備](../../docs/native-testflight.md)を参照。現在のnative番号は1.6.0、内部build3。1024pxの不透明アイコンとUserDefaults用PrivacyInfoを追加し、Releaseの署名なしarchiveを確認した。現在Xcodeに見えているのはPersonal Teamだけで、TestFlightへのアップロード・署名・配布はまだ行っていない。archiveが作れたことをインストール可能なIPAや配布リンク完成とは扱わない。

DEBUGだけ`BASABASA_TEST_BASE_URL=http://127.0.0.1:port/scope/`を受け付ける。他host/https外部/credentials/query/fragmentは不可。Releaseはこの環境変数を無視する。fixtureではorigin別UserDefaultsキーを使い、productionのactive UUIDとは別管理。`BASABASA_TEST_FRESH_STORE=1`は既存のfixture storeを削除せず新UUIDで起動する。

fixtureの全HTTP(S)外向き通信はWKContentRuleListで遮断し、document-startでもfetch/XHR/Beacon/WebSocket/EventSourceを外向き拒否する。ruleの準備に失敗したらページをロードしない。本体合成HTMLは`window.__sthNativeFixtureReady=true`で準備完了を示す。実transferpageはready bridgeで示す。

UI XCTestは明示された127.0.0.1 fixture URLがない場合skipし、productionを起動しない。専用の新規Simulatorだけを対象にする。

```sh
xcodebuild -project native/ios/BasabasaTecho.xcodeproj -scheme BasabasaTecho \
  -configuration Debug -sdk iphonesimulator -destination 'id=TASK_OWNED_SIMULATOR_ID' \
  BASABASA_TEST_BASE_URL=http://127.0.0.1:port/native-fixture/ CODE_SIGNING_ALLOWED=NO test
```

UI fixture contract: 本体に`Fixture draft`というaria-labelのtextareaとfixture内の保存処理。転送ページのファイル選択ボタンは『引き継ぎファイルを選ぶ』。テスト対象は初回選択/Skip取消、時計非表示、WK/window bounds一致、回転/表示切替後のdraft保持、実転送ページとnative pickerの取消。添付や連携キーを含む本番記録は使わない。


## ファイル書き出し

非stagingの自己origin blob/同scopeのダウンロードはWKDownloadへ渡す。外部redirectは拒否し、既知のサイズ64MiB以下だけを受け付け、進捗と保存後の実サイズでも確認する。未知サイズは上限を守れる保証がないため拒否する。filenameから区切り/制御文字を除き、Unicodeのbyte長を制限し拡張子を保つ。

保存先は自分が新規作成したUUID付きtemp directoryだけ。完了後にUIActivityViewControllerを出し、本人が保存先を選ぶ。共有完了/取消/失敗時はそのdirectoryだけを消す。原稿DOMやWebViewの再読込みは行わない。DEBUG fixtureには固定68bytes PNGのボタンを追加して実WK download→OS共有→本人取消→元原稿保持を確認する。

バックアップ管理のwindow.openは、javaScriptCanOpenWindowsAutomatically=falseでWebKitが許可した本人操作起点のpopupだけを扱う。非staging、現在ページ/発信frameがapp scopeでorigin一致、外部HTTP(S)の条件を満たした場合だけSafariへ渡す。DEBUG fixtureは常に外部open禁止。同appのprivacy/supportを含むtarget=_blankは元WKへ一切読み込まず、発信frame/current URLとoriginを確認して本人操作のHTTP(S)リンクだけSafariへ渡す。stagingとDEBUG fixtureでは新規閲覧を拒否し、元の編集中DOMを保持する。

DEBUG && loopback fixtureの実転送境界試験に限り、`BASABASA_TEST_IMPORT_FIXTURE=1`でDocuments/native-transfer-fixture.jsonという固定ファイルを読む。任意path指定はなく、実pickerと同じUTF-8/サイズ/SHA256経路を使う。Releaseとproduction URLでは使えない。実pickerの表示/取消は別のUI試験で確認する。

## 現在の検証結果（2026-12-13、Xcode27.0）

- Foundation policy checks: Debug53・Release51成功。origin/path/Shortcut/input制約、raw-file receipt、旧store参照履歴の上限時拒否、downloadの自己origin/サイズ/filenameを含む。
- UIKit実試験: 初回選択とSkip取消、時計非表示、WK/window bounds一致、同WK識別子と原稿の回転/表示切替保持、実WK Service Worker登録、HTTP失敗時native再試行、実picker取消の4ケース成功。
- 別の実UIKitケースで、固定の合成JSONを実JS importerへ渡し、実Swiftのraw receipt照合→新UUID採用→原稿表示→アプリ終了/再起動後の同UUIDと値保持を確認。
- 固定68bytes PNGで実WKDownload→OS共有→実popover取消→共有UIの消失→同WK/元原稿保持を確認。共有取消後に最新の自作tempが残っていないことも、app containerで別途確認。
- text fieldの実frame幅がWKの幅−40px、左端+20pxである追加assertを、SDK更新後のDuo検証へ用意した。これはWK外枠だけが広く、Web本文がOS互換表示で狭いままという取り違えを防ぐため。Duoでこのassertが成功したとはまだ報告しない。

試験は専用の新規iPhone18Pro Simulator、iOS27.0とloopback fixtureのみ。本番記録の読取り・更新、実機インストール、Shortcuts/Health読取り、Git push、公開はしていない。専用simはshutdownし、SDK更新後の比較のため親担当へ引き継ぐ。共有fixtureサーバーは親担当のため停止しない。

証拠はtask-6/native-iosのvalidation.json、UI-tests-verified.xcresult、UI-transfer-download.xcresult（receiptケース成功、旧share selectorは失敗）、UI-download-cancel-real.xcresultとdownload-cleanup.json。初回失敗/試験の誤判定も残す。

試験で見直した点:

- 日本語かなキーボードで英字が入力されていないのに保持試験へ進まない。ABCへの切替と入力直後の値確認を加えた。
- pickerのCancelがOSの表示言語で英語にもなるため、観測した日本語/英語両方を扱う。
- 共有のSaveToFilesはButtonとは限らずcompact UIの『表示を増やす』配下にもなる。共有自体のActivityListViewを確認する。
- OS最上部へのタップではpopoverが閉じず、背面のdraft existsだけが通る誤判定があった。本文内の実際のpopover外側を押し、ActivityListView消失とtemp実ファイルを必須にした。失敗試験の自作68bytes tempだけを片付け、成功した取消の残存ゼロと区別して記録した。

## SDK27.2 / Duo専用runtimeでの追試

Xcode27.2 (27B52)、iOS27.2 Duo専用runtime `com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4` (24B91016s)を使用した。通常のiOS27.2 runtimeとは別であり、対応device typeを実際の`simctl list`で確認した。Debug Simulator test buildと、Release generic iPhone向け署名なしbuildが成功。Releaseの生成InfoにATS例外・loopback domainが無いことも確認した。

検証対象は専用の新規Duo Simulatorだけ。合成データと外向き通信を遮断したloopbackサーバーを用い、実機、本人のPWA原本、Health、公開GASへは触れていない。

- 簡易fixtureで初回選択/Skip取消、実picker取消、HTTP失敗時native retry、実JS import→Swift receipt照合→UUID採用→終了/再起動の4ケース成功。
- 実アプリのindex/workspace/CodeMirrorを、合成メモと同origin API stubで検証。初期Open縦669×951、実GUI回転後Open横951×669、縦への復帰、アプリ内2画面/1画面切替、Device Hub Closed縦466×678、Open縦669×951への復帰が成功。全stepで同じWK識別子、実CodeMirror要素token、実際に入力したrun固有UUID文字列の保持を確認した。DOMとaccessibility双方の本文幅、左右paneの範囲・幅合計も照合した。
- OS shareの表示と実際の取消/共有UI消失、同WK/原稿保持が成功。共有の階層に`header.closeButton`がある場合はそれを使い、無い場合は観測したpopover外側の位置を使う。成功した取消後の新しいtemp directory残存は0。前の取消試験失敗で残った既知の合成PNGだけ、UUID directory・filename・bytesを照合して片付けた。

この環境のDuo姿勢検証は**Device Hubとの協調操作**であり、完全自動ではない。`FullAppNotebookUITests`を`BASABASA_TEST_GUI_POSES=1`で実行すると`BASABASA_GUI_POSE_REQUEST:<pose>`を出し、担当が自作simだけの実Open/Closed/Rotate操作を行う。XCTestは操作後の実window寸法が変わるまで待ち、JSONへwindow/viewport/editor寸法とtokenを保存して検査する。`XCUIDevice.orientation`指定だけではDuoの実windowが回転しないことを確認したため、通常モードのstrict失敗も残している。単にorientationイベント指定後に原稿が残った結果を、縦横対応の証拠にしない。

視覚検証でも複数displayを区別する。Duoの`XCUIApplication.screenshot()`はinactive displayの黒いPNGを返す場合があり、これを視覚証拠に採用しない。実Hub姿勢を確認し、実際の`simctl io enumerate`にある`primary`/`primary-1`を指定してactive screenのraw PNGを別採取した。新しい『バサバサ手帳』headerもfresh loadで確認済み。

初回の問題と残る未確認事項:

- 初回Closedは`safeRight=84`を本文全高へ適用していた。その後native専用Webレイアウトを修正し、本文/罫線/footerは466pt全幅、header/子topbarだけカメラ安全域を避ける。`UI-camera-final.xcresult`で実window466・本文466・safeRight84、上部controlsの安全域、同じeditor token/固有本文保持が成功。修正後active rawは`fixed-closed-full-paper.png`と`final-closed-full-paper.png`。古い`active-closed-camera-clearance.png`は修正前の失敗証拠である。
- Device HubのResize modeは仮想Scene表示へ切り替える機能であり、OS Split Viewの実証ではない。一度入退した直後にWeb本文が旧幅相当へ狭まる状態を観測した。原稿を保持した実GUI回転で全幅に復帰したが、このモードでの可変サイズ対応を合格に含めない。OS側Split View、Partially Open、27.3実機/Pencil/Shortcuts往復は未検証。

追試の証拠はtask-6/native-ios/duo-sdk27.2/以下の`UI-real-app-gui-run2.xcresult`、`real-app-gui-verified-layouts.json`、`UI-download-real-close.xcresult`、`download-cleanup.json`、`active-open-landscape.png`、`active-closed-camera-clearance.png`。試験ハーネスのslash判定、Switch/Button種別、姿勢setter、共有取消座標での失敗も同じartifact領域へ保持している。


最終のcamera試験は`UI-camera-final.xcresult`の1ケースで、rootとpaneの上部操作域・Open縦横・アプリ内split・Closed/再Openをまとめて検査した。`camera-final-measured-layouts.json`の7stepは全て同一editor token。Closed本文466、Open本文669/951、split本文476を実計測した。通常画面を写したrawは`final-open-portrait-full-paper.png`、`final-open-landscape-full-paper.png`、`final-closed-full-paper.png`。黒いinactive-screenのXCTest PNGやHome画面を、この視覚証拠の代わりにしない。

Native側はview layout、safe-area変更、回転transition完了、scene resumeで同じWKWebView/scrollViewへ公開APIの`setNeedsLayout`/`layoutIfNeeded`を通知する。DEBUG loopbackだけ、数値geometryと合成fixtureの既存layout probeをAX/consoleへ記録できる。本文、連携キー、本人の記録は診断出力に含めない。Releaseにはfixture用診断メニュー/console出力を含めない。

この通知でDevice Hubの仮想Resize mode入退を修正できたとは報告しない。連続console採取`resize-public-layout-measurements.json`では、復帰時Native window/WKは669×951、document幅669だが採取時のinner/visualViewportは466×678で、同じeditor tokenの本文が旧幅のまま残った。後続AX取得も`kAXErrorServerNotFound`となった。`diagnostic-resize-after-public-layout.png`は未解決経路の診断画像であり完成画像ではない。window/visualViewport値の偽装、CSSへのNative寸法の強制、reloadによる原稿再生成は加えていない。通常のDuo開閉/回転とは別の仮想Scene経路の制限として残し、OS Split View/実機確認は未実施のままである。

最終navigation小ケース`UI-navigation-final.xcresult`は、実メモへrun固有文字を入力→設定のprivacy target=_blank→設定を閉じる入口で、元WK/実editor token/入力文字保持が成功した。発信元scope/origin検査とHTTP(S)/credentials拒否の純粋policyはDebug58・Release56成功。最終Release generic iPhone buildも署名なしで成功し、生成InfoはiPhoneOS27.2・ATS例外/loopback無し、バイナリにfixture診断出力marker/診断メニュー文字列が無いことを確認した。

OS Split Viewは最後に公式talkのhome indicatorから側面へdragする実操作を1回試した。Open内側の合成メモ（baseline951×669、実token/今回入力した識別文字を確認）から左へdragした結果はApp Switcherで、分割drop領域は観測できなかった。表示された同app cardで継続しようとした時点でCUAがMac lockを報告し、dragは実行されなかった。接続状態の原因は未確定であり、本人が端末をlockしたと断定しない。OS分割成功/失敗を製品の結論にせず未確認のまま残す。証拠は`os-split-attempt.json`/`os-split-measurements.json`/`os-split-attempt-app-switcher.png`。自作simはshutdown確認、本人端末への操作は0。Device Hubのcleanup接続確認は親担当へ引き継いだ。

## ジャーナリングの端末内音声入力（実装候補、未配布）

`JournalSpeechBridge` / `JournalSpeechEngine`は既存の転送・保存処理とは独立したモジュール。iOS26以降の`SpeechAnalyzer`と`SpeechTranscriber`を日本語`ja-JP`で使う。長時間音声に適した端末内モデルを使用し、SFSpeechRecognizerや外部サービスへのfallbackは行わない。旧OS・非対応機器・未導入モデルは明示して停止する。音声はメモリ上のPCMだけを渡し、録音ファイルや音声・文字のnative保存、ログ出力をしない。

日本語モデルの取得は`prepare()`を本人が押した場合に限る。AppleのAssetInventoryで言語モデルを取得し、認識音声をサーバへ送る処理はない。capabilities/startではモデルをダウンロードしない。マイクと音声認識の許可は最初のstart時にOSへ要求する。start待ちのstop・背景移行・音声中断も認識を停止し、最後の途中文を保持してfinalイベントを返す。Web側が10分タイマーと原稿保存を管理する。

同origin・app scopeの左/右iframeも利用可。未採用staging/transfer画面や外部originは禁止。bridgeはisolated content worldに登録し、start/prepareはそのworldで`navigator.userActivation.isActive`を必須とする。WebページのAPIは次のPromise wrapperだけ。

```js
await window.__sthJournalSpeech.capabilities();
await window.__sthJournalSpeech.prepare(); // 本人が押したモデル準備ボタンから同期的に呼ぶ
await window.__sthJournalSpeech.start('unique-session-id'); // 本人の開始ボタンから同期的に呼ぶ
await window.__sthJournalSpeech.stop('unique-session-id');
window.addEventListener('system-techo-journal-speech', ({detail}) => {
  // detail: {type:'partial'|'final'|'error',requestId,text,code?,reason?}
  // textはこの認識sessionの累積全文。partialごとに追記せず置き換える。
});
```

start/stopは本人の発信documentとrequestIdを結び付け、別paneからのstopを拒否する。新documentへ遷移した後には古い結果を渡さない。partialは暫定範囲を置換し、確定範囲だけを連結する。停止時の確定処理は最大4秒、失敗・時間切れでも保持済み文字をfinalで返す。背景移行時は即座にマイクを止め、確定待ちをせず保持済み文字を返す。

確認済み: Simulator向け署名なしDebugビルド、合成テキスト状態試験、isolated DOM bridge試験、実AVAudioConverterで合成PCMの44.1kHz→16kHz変換。実マイク・日本語モデル取得・実機の認識精度・10分連続認識・WK内でのOS許可とイベント配送は未検証。Simulatorへinstall/起動せず、productionへ接続していない。

```sh
swiftc native/ios/BasabasaTecho/JournalSpeechState.swift native/ios/tests/JournalSpeechChecks.swift -o /tmp/journal-speech-checks
/tmp/journal-speech-checks
swiftc native/ios/BasabasaTecho/JournalSpeechAudioConverter.swift native/ios/tests/JournalSpeechAudioChecks.swift -o /tmp/journal-audio-checks
/tmp/journal-audio-checks
node native/ios/tests/journal-speech-bridge.cjs
```

Apple一次資料: [SpeechAnalyzer（WWDC25）](https://developer.apple.com/videos/play/wwdc2025/277/)。実装のAPI型はXcode27.2/iOS27.2 SDKのSpeech.swiftinterfaceでも照合した。


起動待ちの合成状態試験（実WebKitや通信は使用しない）:

```sh
swiftc native/ios/BasabasaTecho/StartupReadiness.swift native/ios/tests/StartupReadinessChecks.swift -o /tmp/startup-readiness-checks
/tmp/startup-readiness-checks
```

12秒超過後のready回復、commit前の解除拒否、旧navigationのepoch拒否、背景復帰の再確認対象、ready後のタイマー無効化を確認する。実機の起動時間・遅いネット上でのWK UI操作は別途未検証。

### マイク開始時の通知停止の修正候補

Appleの[`SpeechAnalyzer.start(inputSequence:)`](https://developer.apple.com/documentation/speech/speechanalyzer/start(inputsequence:).md)は入力解析を開始して即座に戻る。WWDC25の実装もanalyzer設定・start後にaudioStreamを開始するため、入力終了待ちのデッドロックを今回の原因とは扱わず、開始順序は維持した。

修正対象は音声通知の理由判定。従来は全routeChangeと全interruption通知でstopしていたため、自身の`setCategory(.record)`に伴うcategoryChangeも停止扱いになった。categoryChangeとinterruption endedを無視し、他の実route変更・interruption began・backgroundでの停止は維持する。通知受信時のgenerationを保持し、遅れて実行された停止処理が新しいsessionを止めることも防ぐ。音声の外部送信・ファイル保存・モデルの自動取得は追加していない。

根拠: Appleの[categoryChange定義](https://developer.apple.com/documentation/avfaudio/avaudiosession/routechangereason/categorychange.md)、[route通知の理由判別](https://developer.apple.com/documentation/avfaudio/responding-to-audio-route-changes.md)。従来の無条件停止を再現した合成Swift試験でRED、理由判別後GREEN。合成PCM変換、Simulator向けDebug build（1.7.0/build5）も成功。本人の実機に入っている旧版の内容、実通知の発生、今回の症状との因果、実マイクの改善は未確認。実機install・権限変更・公開は未実施。
