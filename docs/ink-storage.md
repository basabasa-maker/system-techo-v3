# 自由帳・手書きノートの保存

## 保存先と既存データの保護

新しい2タブは `sth_v3_ink` IndexedDB（version 1）の `documents` storeを使用する。既存のメモ用localStorage、買い物リスト、習慣、食事、旧outbox DBのスキーマは変更しない。画面の保存処理は本文を含むsnapshotとdirty印を同じIDB transactionに保存した後、既存outboxへ `ink_upsert` の軽量参照 `{id, revision}` を追加する。全文のsnapshotはIDBの原本1件に集約し、オフラインで編集を重ねてもキューに同じ図形全文を複製しない。送信直前にIDから最新のdurable原本を取り出す。旧方式のpayload.documentも読み取り互換を保つ。原本が見つからない参照は削除せず送信待ちに残す。ローカル保存に失敗した場合は例外を返し、画面にある原本を閉じない。

outboxの登録失敗後も原本とdirty印を保持する。起動・更新で `recoverInkDocuments()` が再キューし、1200msの送信待機中に同じ文書の操作をまとめる。保存済みの同一文書とrevisionが違う画面からの書き込みは拒否し、Split Viewなどで古い画面が最新版を上書きすることを防ぐ。

## サーバーの版と途中失敗

GASの追加APIは `ink_documents`（本文なし一覧）、`ink_document`（1文書）、`ink_upsert`（1文書のsnapshot）。`gas/Ink.gs`を既存コードと一緒に配布する。

同じスプレッドシートの新規Sheet `手書き帳` にmetadataと現在revisionへの参照を、`手書き帳データ` にrevisionごとのJSON分割データを保存する。JSONは最大39999文字＋安全な先頭文字で1セル40000文字以下とし、数式として解釈されることを防ぐ。titleもJSON文字列にして保存する。全文の長さ・chunk数・checksumを照合してからmetadata参照を更新する。書き込み途中に失敗しても旧revisionへの参照と本文は維持する。

サーバーは前回取得またはackした `base_revision` が現在の版と一致する場合だけ更新する。古い端末による競合は拒否し、端末側の原本・dirty印・outboxは残す。exact revisionのackだけがdirty印を解除する。取得結果でdirtyな原本を置換しない。削除は論理削除で本文を保持する。

## バックアップと容量

既存の自動バックアップはSpreadsheet全体のcopyなので、新しい2 Sheetも対象になる。添付を別Driveファイルに逃がす方式は採用していない。

今回、旧revisionの自動削除は実装しない。途中失敗・再送・未知の不具合で以前の内容を失わないことを優先するためであり、容量が無制限という意味ではない。送信snapshotはJSON 800万文字までとし、超過時は切り捨てずクラウド同期を拒否して端末原本を保持する。端末IDBやSpreadsheet自体の容量・サービス制限による失敗も、保存済みと偽らず表示する。

継続運用でrevisionが増えるため、将来は利用量を計測し、保存済みバックアップの検証、保持期間・版数、復元手順を定めてからGCを追加する。現在は自動GC、物理削除、旧データの一括移行を行わない。

## 検証

- `node --test tests/ink-repository.test.mjs tests/gas-ink.cjs tests/app-update-safety.test.mjs`
- `PLAYWRIGHT_PATH=<Playwright package> node tests/ink-storage.cjs`
- WebKitでは `INK_ENGINE=webkit PLAYWRIGHT_BROWSERS_PATH=<installed engines>` を追加する。

GASはin-memoryの架空Sheet、ブラウザは隔離contextとfake GASのみを使用する。実際の個人メモ・ヘルスケア値にはアクセスしない。
