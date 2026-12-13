# Web手帳からiPhoneアプリへの端末データ引き継ぎ

この機能は現在のPWAを消さずに、本人が保存したJSONファイルを新しいネイティブアプリの隔離保存領域へ読み込む。アプリのコードはクラウドへ移行ファイルを送信しない。ファイルには本文・端末内の写真控え・ヘルスケア連携キー等を含むため、本人だけが扱う。ファイル保存先にiCloud Drive等を選んだ場合のOS同期は本人の選択に従う。

## 対象

- localStorageの`sth_v3_`で始まる全キーを、未解釈の文字列のまま保存する。未知キー、空文字、JSON内のfalse/0、原文のCRLFも保持する。
- IndexedDBの`sth_v3`および`sth_v3_`で始まるDB。現行は`sth_v3/outbox`と`sth_v3_ink/documents`。DBバージョン・store名・keyPath・autoIncrement・索引・既存primary key・記録を保存する。未知のstoreやDBも、対応できるstructured-clone形式なら保持する。
- `sth-att`の`/_att/`レスポンスの本文バイナリ、ヘッダー、URL。静的コードのService Workerキャッシュ、他アプリのLS/DB/cacheをコピーしない。
- 未送信キューとdirtyな筆跡を含める。ファイル化のためにサーバーへ同期したり未送信行を消したりしない。

`sth_v3_cache_schema`は現在の`CACHE_SCHEMA_VERSION`（4）との一致を要求する。現行`store.js`の起動時キャッシュ正規化が不一致時に本文の控え等を消すため、欠落/未知版は移行の段階で拒否し、元データを残す。キーを勝手に4へ書き換えて起動させない。

## 流れと原本保護

1. 元のアプリ側で入力・添付アップロード・メモリ上の書き込みが保存中でないことを確認する。未保存の入力がある場合は、画面を移動せず止める。未送信outboxが残ることは許容する。
2. 元アプリを停止した専用ページからエクスポートする。`exportTransfer`には入力停止済みを保証する`quiesce`コールバックが必要。戻り値のrelease関数は成功/失敗両方で呼ぶ。
3. 既存の`sth-v3-outbox-flush` Web Lockを取得し、送信処理と排他する。snapshotを2回読み、encoded全件のSHAが違えばファイルを出さず中止する。全ての過去アプリがこのlockを認識するわけではないため、別ウインドウの入力・書き込みを完全に停止する保証とは区別する。
4. ファイルにはバージョン1のenvelope、ID、作成日時、origin、structured-clone graph、payload SHA-256を含める。上限64MiB。バイナリはbase64になるため、画像等の実体は合計48MiBを上限とする。超過時は項目を切り捨てず失敗する。
5. native側は、**新規UUIDのWKWebsiteDataStore**を移行先として作り、専用entry以外のアプリ本体や同期を開始しない。既存のactive storeを転送先にしない。
6. `inspectTransfer`で破損・保存形式・origin等を検証し、件数だけを利用者へ表示する。本文・連携キーをログに出さない。
7. `importTransfer`はLS/関連DB/添付cacheが空の移行先だけを受け付ける。DB内はreadwrite transactionで保存。LS/cache/複数DBを横断する原子的transactionはブラウザAPIにないので、途中失敗した隔離先を自動的に本体へ切り替えない。
8. 書き込み後、全ストアを読み直してpayload SHA一致を確認する。全件一致した場合だけverified receiptを返す。
9. nativeは元の選択ファイルUTF-8 bytesから計算した`rawFileSha256`とreceiptを照合し、その後だけactive UUIDを新storeへ切り替える。失敗/キャンセル時は元active/PWAを残し、失敗した隔離storeを開いてアプリ本体を起動しない。新しい空の隔離先でやり直す。

元PWAの未送信キューを削除せず残すため、移行後に元PWAが古いキューを再送しない起動・送信停止（source hold）は、元側wrapperの責務。制御flagは`sth_v3_`外に置き、移行データへ混入させない。転送モジュール自体のexportは原本read-onlyである。

## API

`js/native-transfer/index.js`:

```js
const text = await exportTransfer({
  quiesce: async () => {
    // caller already confirmed durable input and suspended the app
    return () => {}; // release suspended UI, if required
  }
});
const info = await inspectTransfer(text);
const receipt = await importTransfer(text); // fresh quarantined store only
```

デフォルトのbrowser adapterが`sth-v3-outbox-flush` lockを取得するので、quiesce側で同じlockを保持しない。`adapter`を注入でき、fixtureのメモリ保存先も使える。importには`sth-native-transfer-v1` lockも使い、重複実行を拒否する。

`info`は`id/transferId/createdAt/sourceOrigin/bytes/sha256/rawFileSha256/counts`。`counts`は`settings/databases/records/queuedWrites/attachments/attachmentBytes`。

receiptは以下。

```json
{
  "format": "system-techo-native-import-receipt",
  "version": 1,
  "verified": true,
  "transferId": "<file ID>",
  "sha256": "<payload SHA-256>",
  "rawFileSha256": "<original UTF-8 file bytes SHA-256>",
  "counts": {}
}
```

SHAは誤破損検知であり、暗号化・本人認証・送信者署名ではない。本人が自分の手帳から作ったファイルだけを取り込む。親ページ/native bridgeはHTTPSの正確なorigin・main frame・`native-transfer.html`に限定する。bridge契約は`systemTechoTransfer`の`ready`、`pickImportFile`、`activate`。

## 制約と失敗時

- import失敗は`__sth_native_transfer_state_v1`にfailedまたはimportingとして残り、receiptなし。既存active/PWAの内容を元に戻すための削除操作はしない。隔離先のpartial状態を「完了」と扱わない。
- 未対応structured-clone型は黙ってJSONへ変換せず拒否。対応はplain object/array、undefined、BigInt、非有限数、Date、RegExp、Map/Set、循環参照、Blob/File、ArrayBuffer、typed view。DOMや関数は拒否。
- IndexedDBのautoIncrementの内部カウンターはread-only APIで取得できない。既存primary keyと行の順序は維持し、移行先の次キーは現存最大キー以上から生成される。すでに削除したキーの内部履歴まで一致する複製とは説明しない。outbox IDはローカルのキュー識別子で、サーバーのタスク/メモIDを採番し直すものではない。
- 64MiB超の移行、cache schema不一致、ブラウザ保存容量不足、targetで対応しないDB型、途中変更等は原本を残して停止。手動でPWAを削除・再追加して解決させない。

## 検証

`node --test tests/native-transfer.test.mjs`は9件。codecの未知項目/型/循環/バイナリとdeterminism、原本read-only、snapshot変更、破損/不正scope/違うorigin、既存target拒否、書き込み/照合失敗でreceiptなし、元ファイルbytes SHA、cache schema不一致を確認する。

`tests/native-transfer.cjs`は6件×Chrome/WebKit。隔離された別contextの実IndexedDB/Cache APIで、2つの実在形式DB＋未知future DB、未知outbox、dirty筆跡、primary key/索引/バイナリ添付、既存targetの拒否・空判定後のDB作成競合、DB transaction abortとquota failureを検証する。全通信はlocalhostのfixtureだけで、個人記録や本番APIを取得・更新しない。自作context/browser/serverは終了時に閉じる。

WebKit試験portは、合成future DBのBlob入り循環recordをseedする段階でabortした。アプリ実在DBのJSON値とcacheのバイナリ添付は両engineで検証し、Blob入り未知IDB recordはChromeと単体codecで確認した。WebKitでその未知型まで実機検証済みとは扱わない。対応不能な実DB型はimport transaction失敗として隔離先を有効化しない。

実機PWA→WKWebsiteDataStoreのファイル共有、iOS27.3上のstorage、native UUIDの切替そのものはnative/統合担当が別途検証する。ブラウザfixtureの成功を実機移行完了としない。
