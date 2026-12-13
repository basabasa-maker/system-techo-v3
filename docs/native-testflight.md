# USBなしで本人へiPhoneアプリ版を配る準備

本人の2026-12-13「DuoのOS時計領域まで使うアプリを配信して」に基づく。Web版1.6.0の公開とは別の作業。本人はUSBを使わない方針で、再依頼しない。iPhoneアプリの標準APIによる時計非表示とDuoの全面利用はSimulatorで確認したが、27.3実機では未確認。

## 現在の確認結果

- Xcode27.2のApple Accountsで、登録済みアカウントにPersonal Teamだけ、On Device Testingは0 Provisioned Devicesと確認。有料チームの権限は確認できない。別の有料登録済みアカウントがあるかを本人へ質問中。本人が未加入と断定しない。個人のメール・チーム名・鍵は本記録へ保存しない。
- TestFlightにはApple Developer ProgramとApp Store Connectの配布権限が必要。無料Personal Teamだけでは配信できない。費用の発生、契約同意、証明書の新規作成・権限付与を本人の確認なしで進めない。
- native1.6.0(build3)のRelease archiveが署名なしで成功。Appleへアップロードしたものではなく、端末へ入れられるIPAでもない。成果物はDocuments/Codex/2026-11-24/task-6/native-distribution/に保持する。公開済みv1.6.0タグを移動しない。
- 本人の記録・原本PWA・Health・端末設定は読んだり変更したりしていない。署名・provisioning・アップロード・TestFlight招待は未実施。

## 配布物へ追加したもの

既存Webアイコンを同じデザインのまま1024pxへ変換し、alpha channelを除いたAppIcon catalogを追加。Assets.carと生成InfoのAppIcon指定をarchiveから確認した。元Webアイコンは変更しない。

PrivacyInfo.xcprivacyで、保存先UUIDの参照履歴を自アプリだけで読み書きするUserDefaultsの理由CA92.1を申告する。Trackingはfalse。WebでGoogle保存先へ送信するメモ・健康情報などのApp Privacy申告は別に必要で、manifestのCollectedDataTypes省略を「データ非収集」と扱わない。nativeからHealthKitは直接読まないため、HealthKit entitlementを追加しない。

暗号化はOSのHTTPSと整合性照合用SHA256のみで、非免除暗号の利用をfalseとしてInfoへ記載した。ReleaseにATS例外はなく、App-Bound Domainsは公開手帳のhostのみ。DEBUG用の環境変数によるURL差替え・取り込みfixture・geometry診断はReleaseに含まれない。ネットワーク遮断用の127.0.0.1文字列だけを検出してfixtureが有効と判定しない。

最初のarchive(build1)はアイコン・manifestが不足。build2はアイコンのalpha channelを検出し、build3でopaque RGBへ修正。これらは未配布の準備物として区別し、配信成功の証拠にしない。

## アカウント確認後の手順

1. 本人の有料チームをXcodeに正規の手順で追加・確認する。パスワードや認証コードは記録しない。契約・課金・新しい署名権限の確認が出た場合は、その内容を示して本人へ確認する。
2. App Store Connectにbundle ID `com.basabasa.systemtecho`の既存アプリがあるか確認し、重複作成しない。新規なら表示名「バサバサ手帳」、iOS、利用者向け版1.6.0として登録する。Teamは現在未指定。
3. 有料チームでarchiveを正規署名し、XcodeのValidateを実行する。成功後、TestFlight Internal Onlyとしてアップロードする。自動的に外部テスターや公開リンクを有効化しない。
4. Apple側の処理完了を確認し、本人だけの内部テストグループにbuildを追加する。必要な説明・フィードバック先は本人に確認し、空欄を架空情報で埋めない。招待先・Appleアカウントも推測しない。
5. 本人へ実際に利用できる招待導線を伝える。iPhoneのTestFlightから導入できることを確認して初めて配布完了とする。TestFlightのbuildには90日の有効期限があり、以後は新buildの配布が必要。
6. iPhoneアプリを導入できるまで原本PWAの引き継ぎ停止を開始しない。導入後に設定からファイルを書き出し、元の記録を残して新しい隔離領域へ取り込み、全件照合後に採用する。原本PWAを削除しない。

## 一般配布と本人だけの内部テストを分ける

現構成は本人用の固定GAS接続先で、一般利用者のアカウント分離がない。外部テスターや審査担当者へ本人用の実バックエンドを開放しない。一般公開・外部TestFlightには隔離した審査用環境や利用者分離、連絡先・プライバシー説明・App Privacy情報を別途整備する。本件の最初の導入は本人だけの内部TestFlightを想定する。

Apple公式: [アカウントとメンバーシップ](https://developer.apple.com/help/account/basics/about-your-developer-account)、[TestFlight手順](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)、[API利用理由](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitype)、[App Privacy](https://developer.apple.com/app-store/app-privacy-details/)。
