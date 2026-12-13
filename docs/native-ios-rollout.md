# iPhoneアプリ版 1.6.0の試作と引き継ぎ

2026-12-13、本人がDuo右側のOS時計を隠し、その領域まで手帳を表示するiPhoneアプリ版の開発を承認。Web版のviewport内の余白修正とは別の要件である。単一の正本はこのリポジトリ。`native/ios`がOS側を受け持ち、手帳画面は同じHTTPS公開URL・同じ機能モジュールを使う。AIごとの作業コピーや別のGoogle記録を作らない。

本人の「USB接続はしないのでリリースして」に基づき、**Web版1.6.0を公開する**。iPhoneアプリ試作のソースは同じ版で管理するが、署名・実機導入・無線配布はこの公開に含めない。Web更新だけではDuoのOS時計領域を利用できない。最初に1.5.1として準備した表示復帰修正も1.6.0へ含める。Webの`app-release.json`とnativeのMARKETING_VERSIONは1.6.0。native本体のビルド番号1は配布物識別用で、利用者向け日時バージョンへ戻さない。公開済みv1.5.0タグを動かさない。以下の未公開という記述は開発・検証時点の履歴で、今回のWeb公開結果は末尾へ追記する。

## OS側

UIKitの単一SceneにWKWebViewを置き、safeAreaではなく実際のviewの四辺へ制約する。時計とホームインジケーターの非表示は標準APIで要求。メニューで時計を戻せる。回転やサイズ変更でWebViewを再生成しない。本文がまだ使えない間はWebViewの操作を止め、起動失敗ではnative側に再試行を表示する。

Web/OS間のファイルbridgeは同originのnative-transfer.html・mainFrame・現在のWKインスタンスだけ。古いWKの遅延ready/receipt/読み込み完了を新しい保存先へ適用しない。選択ファイルは64MiBまで、UTF-8、nativeで元bytesのSHA-256を計算し、JSの全件照合receiptのrawFileSha256と一致後に保存先を採用する。

新しい取り込みは常に別UUIDのWKWebsiteDataStore。既存active storeを上書きしない。途中失敗は未採用のまま残す。取り込まず開始する場合も、失敗途中の領域を採用せず、本人の明示確認後に別の空のUUIDで始める。旧active UUIDの参照も履歴へ保持し、上限時は削除して進まず採用を拒否する。

PNG/JSON/ZIPの書き出しはWKDownloadから本人の共有画面へ渡す。自己origin blobと同アプリscopeに限定し、外部redirectを拒否、64MiB上限。専用のUUID一時フォルダを使い、共有完了/取消後にその一時フォルダだけを片付ける。本文DOMと元の記録を再読み込みしない。

native本体と手帳画面の更新は別。native内のWeb設定は「手帳画面の更新」と案内する。Webボタンでnativeの署名済みバイナリまで更新できるとは説明しない。

## 元Web版を残す引き継ぎ

詳細は[native-data-transfer.md](native-data-transfer.md)。

1. ほかの原本画面は保存して閉じる。古い版を開いたままの別画面まで、後から置いたflagだけで停止できるとは保証しない。
2. 元Web版の設定から引き継ぎを開く。編集中メモ/自由帳/手書き、未保存の文章、端末への書き込み途中、添付アップロード、未完了Healthがあれば元の画面を保って止める。保存済みoutboxはファイルへ含めるので、通信の失敗を理由に行を消さない。
3. データAPIを起動しない専用ページでファイル化する前に、元側だけに`__sth_native_transfer_source_hold`を保存・読戻しする。これは本文のキーではなく移行制御キーで、転送ファイルへ混入させない。
4. 元側の新コードは起動/入力/POST/flushを止め、古いoutboxを再送しない。既存DOMと復旧記録を残す。ファイル作成失敗時も、勝手に送信を再開しない。
5. 元のファイル/写真/本文を消さず、nativeの空の隔離領域へ読み込み、全件再読込照合する。schema4との一致を確認し、起動時の旧cache正規化で消す可能性のある未知schemaを勝手に4へ直さない。
6. 成功後に本人が「確認済みのデータで手帳を開く」を押し、nativeでreceiptと選択ファイルのhashを照合してactive UUIDを変更する。
7. nativeで利用開始した後は元Web版を再開しない。元への復帰は「nativeではまだ使っていない」明示チェックを条件とし、原本は削除しない。実際の移行・利用後に元PWAを削除する案内は、この試作では出さない。

ファイルは本文・写真控え・連携キーを含む。暗号化ファイルではない。アプリは外部へ転送しないが、本人がiCloud Drive等を保存先に選ぶとOS同期の対象になり得る。ファイルは本人専用に保管する。

## 試験とまだ行っていないこと

証拠はDocuments/Codex/2026-11-24/task-6/native-ios/およびnative-transfer/final/。全て隔離ストアと合成データで、本番の個人記録を読んだり変更したりしていない。実機Duoにアプリをインストールしたとは扱わない。

- Web側: source holdの実入口4×Chrome/WebKit、ファイル導線/復元/既存先拒否/壊れたfile/採用再試行6×両engine、転送データの実IDB/cache6×両engine、通常workspace22×両engine、設定19Chrome。
- Swift/実WK側: 初回確認/取消、時計非表示とwindow全面、実コンテンツの幅、同WKでの回転原稿保持、SW登録、404再試行、ファイルpicker取消、合成ファイルの実Swift読込/receipt/UUID採用/再起動保持、PNG共有取消と原稿保持を確認する。各結果と初回ハーネス失敗は分けて保存する。
- 配信: 専用HTMLと全modulesをversion descriptorへ含める。静的124件。実SWの更新/オフライン/専用entryのオフライン読込とapp本体への誤fallback拒否/不正次版拒否を確認する。

当初のMacはXcode27.0・iOS27.0 runtimeのみだった。通常iPhoneシミュレーターの基礎確認と、Duo対応の完成を混同しない。AppleはSDK27.1以降でDuo全域対応と説明している。必要SDK更新後にDuoの内側縦横・外側・分割表示、実際のWebコンテンツ幅を確認する。ステータスバーを隠す要求と、物理カメラ領域やOSが割り当てない領域への描画は別である。

[AppleのDuo対応表](https://developer.apple.com/iphone-duo/prepare/)・[XcodeのSDK対応表](https://developer.apple.com/support/xcode/)。実機署名、本人アカウント操作、TestFlight/App Store申請、公開、GAS/Shortcut配布物変更は別の段階で、実施していない。

## 2026-12-13 時点の検証終了と再開点

Xcode27.0上の実UIKitケースは6件成功。実JSによる復元・Swiftの元ファイルhash照合・UUID採用・アプリ再起動後の保持、実PNG共有の取消と一時ファイル残存ゼロまで確認した。Web本文の幅の追加assertは次のDuo試験用で、今回のDuo成功結果ではない。

MacのApp StoreでXcode27.2更新を確認したが、更新開始前にMacのロックでCUA操作が停止した。自動解除も失敗。更新ボタン・新しい規約の同意・認証は操作していない。本人のMacロック解除後、既存Xcode更新から再開する。Duo/27.3実機、署名、公開の完了扱いにしない。

専用Simulatorはshutdownし比較用に保持。自作fixtureサーバーだけを停止し、成果物は保持。本人のブラウザタブ・記録・元PWAは変更していない。公開Web版は1.5.0のまま。

本人からMacはロックしていないとの連絡後、CUAでApp Storeへ正常に再接続できた。Xcode27.2の更新を開始し進捗を確認。ロック解除を再度依頼する必要はない。追加の実app用loopback fixtureは本体HTML/modulesを使い、設定応答だけ同originの合成APIへ置換。合成メモの実CodeMirror表示まで外向き通信ゼロでsmoke確認した。


## SDK27.2での追試と全幅の追加修正

Xcode27.2(27B52)、標準iOS27.2とDuo専用27.2-iPhone19-4(24B91016s)を導入。Debug SimulatorとRelease iPhone用の署名なしビルドが成功した。実機への署名・インストールや公開はまだ行っていない。

画面上部、document title、apple-mobile-web-app-title、manifestのname/short_name、設定と情報ページの表示名を本人の追加要望で「バサバサ手帳」に統一した。start_url/scope、保存キー、GitHubのURL、既存Shortcut名を変更しない。既存ホーム画面アイコンのOS側の表示名まで即時変更されるとは保証せず、削除・再追加は案内しない。

通常DuoのOpen縦669×951、Open横951×669、Closed縦466×678、アプリ内2画面/1画面で実際の画面サイズと同一WK・同一CodeMirror token・run固有入力の保持を照合した。XCTestのorientation setterだけでは内側画面が回転しないため、実Device Hub操作と自動assertを協調させた。setterの指定だけ・skipだけを成功に数えない。

ClosedのsafeRight84をapp-shell全高へ適用すると、本文が382ptとなりカメラより下にも空帯が残った。nativeでだけstageと本文を全466ptへ広げ、headerと子paneの上部tabbarにカメラ安全域を渡す方式へ変更した。PWAの従来の四辺安全域は変更しない。Chrome/WebKitで23件ずつ成功し、Duoの最終GUIケース7snapshotでも同一tokenのまま、Closed本文466、Open全幅、2paneの分配と上部操作の安全域を確認した。画像はnative-ios/duo-sdk27.2/final-closed-full-paper.png等。

XCTestのapp screenshotはOpenで非active displayの黒画像を返したため、視覚証拠に採用しない。simctl ioの実列挙されたactive display（Closed primary / Open primary-1）のraw画像とHub実画面を使う。故障画像active-open-after-resize-mode.pngを説明なく表示し、本人に全画面ではないと指摘された点も記録する。完成見本と混同しない。

### 未解決・未検証の境界

Device Hubの任意Resize modeは通常Duoの開閉とは別の仮想Sceneへ切り替わる。入退後、native window/WKとdocument.clientWidthが669である一方、window.innerWidth/visualViewportが466に残り、本文が縮む状態を観測した。公開APIのlayout再通知だけでは解消しなかった。AX/touch routeのエラーもあり、この経路を正常Duoの成功へ混ぜない。回転すると原稿を保って戻るが、自動復帰修正済みとは説明しない。window/visualViewportやCSSだけを偽装して表示のみ合わせる対応はしない。

OS側のSplit Viewは、アプリ内2paneと区別して未検証。実機Duo/27.3、Apple Pencil、Health/Shortcuts往復、本人の本当の引き継ぎはまだ未確認。次の実機試作導入の段階で確認する。本番個人記録への試験読み書きはない。

### 追加の保存保護

nativeのtarget=_blankを既存WKへloadする経路は削除する。情報/backupなど本人が押したHTTP(S)は信頼できるsource/current scope・originを照合してSafariへ渡し、元のeditorを残す。fixtureでは外部openを拒否し、元WK/本文を保持する検査を行う。Healthの通常更新は従来承認済みの操作として、URL制限と発信scope/origin確認後にShortcutsへ渡し、native独自の毎回確認ダイアログを追加しない。iOS自身の権限確認を省略する意味ではない。

通常productionの起動完了後はnative操作の黒丸を隠し、本文や削除ボタンに重ねない。staging/初期ロード復旧とDEBUG loopbackのQAだけ操作を残す。QA画像の黒丸を製品の常駐UIとして説明しない。

[Appleの安全域・ReservedRegionとDevice Hubの説明](https://developer.apple.com/videos/play/tech-talks/111461/)を参照。デバイス一覧ではreality/visibilityClassを確認する。Xcode27.2のdevicectlはSimulatorも列挙するため、Duoという製品名とconnectedだけを見て実機接続と誤認しない。今回の該当項目は自作Simulatorで、物理Duoの接続は未確認である。


## 最終の手元確認（未公開）

newcameraのGUIケースと、情報リンクtarget=_blank後の実原稿保持ケースが成功。policy checksはDebug58/Release56。最終Release iphoneos27.2の署名なしbuildにlocalhost/ATS例外やfixture診断文字列がないことを確認。公開descriptorは1.6.0/build20261213-093911・124件の全SHA一致。設定19、workspace Chrome23/WebKit23も成功。

自作Duoと旧比較Simulatorはshutdownして保持。親の2つの合成fixtureサーバーを停止し、自分が開いたDevice Hub/Xcodeを終了した。本人/別タスクのブラウザ・原本ファイル・未保存編集には触れない。公開Web版は依然1.5.0で、1.6.0のpush/公開、本人の署名、実機インストール、本人データの移行はまだ行っていない。次は公開と試作実機導入の本人確認、物理Duoの接続と実機試験。


### OS側分割の補足確認

終了後に1回だけ公式のhome indicatorからのdragを追加確認した。自作sim/既存の合成fixtureだけを通常起動し、Open横951×669の正常baselineを記録。dragでApp Switcherへ入ったが分割drop領域は出ず、続きの操作はCUA接続拒否で未実行。分割成功とはしない。コード/ハーネス追加もしていない。os-split-attempt.json等に保存した。

自作simは再度shutdown、再開したfixtureサーバーも停止。Device Hubだけは再起動後の終了確認がCUAからのMacロック応答で阻まれ、停止済みデバイスのウインドウが残る可能性がある。本人の状態を推測して繰返し解除を要求せず、次の接続時に確認する。Xcodeは終了確認済み。


## Web版1.6.0の公開結果（2026-12-13）

本人の「USB接続はしないのでリリースしてくれ」に基づき静的Web版を公開。実装commit `df3c0f979654afae47101ebe13f65a7d86ca1d24`、Pages run49060977671はsuccess。公開descriptorと124静的ファイルを全件SHA照合し、正本・HTML・設定の1.6.0/build20261213-093911を確認した。公開URLの名称「バサバサ手帳」、黒白表紙と保存、同一原稿の保持、習慣操作欄、文字と筆跡・紙種、狭幅変更と再起動後の保持を合成APIで確認。本番の個人記録を読んだり更新したりしていない。最終の公開前確認は生成9件、v1.5.0実コードからのSW更新5件、124資産hash、サブエージェントのread-only reviewが成功した。

iPhoneアプリ試作ソースも同じリポジトリで1.6.0として管理するが、署名・実機導入・TestFlight/App Storeの無線配布は未実施。Web更新だけでDuoのOS時計領域は使えるようにならない。通常Duoシミュレーターの開閉・縦横と、未確認の実機27.3/OS分割/Pencil/Health、未解決の仮想Resize modeを区別する。GAS/Shortcut/既存DBの変更や記録の移行・消去はない。

証拠はDocuments/Codex/2026-11-24/task-6/app-1.6.0/release/。検証用headless browserは全て終了し、既存の画像ZIP/generated_imagesは公開commitへ含めず保持。本人のブラウザタブには触れていない。Macは本人がロックしていないと明言。接続再選択とCUA reset後はDevice Hub操作にnot approvedと返り、画面操作不可の原因をMacのロックと断定しない。USB接続・解除の再依頼はせず、今回の静的公開には画面操作を使っていない。


## USBなしのiPhoneアプリ配布準備（Web公開後）

本人がnative本体の配布を明示依頼。Xcodeの現在のaccountには無料Personal Teamのみ確認できた。本人へ有料登録済み別accountの有無を質問中。USBを再要求せず、本人のみの内部TestFlightを準備する。native1.6.0(build3)の署名なしRelease archive成功、opaque1024 AppIconとPrivacyInfoの同梱を確認。Web1.6.0の124資産は変更なし。署名・Appleへのupload・招待は未実施。現在のblockerは有料チームとApp Store Connectの配布設定。詳細native-testflight.md、非公開成果物native-distribution/readiness-build3.json。
