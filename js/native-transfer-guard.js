// Pure preflight: a durable outbox may be exported; in-memory input may not.
export function assertTransferFrame({doc,ready=true,writing=false,uploading=false,goalUploading=false,unsavedText=false,staged=[],healthPending=false}={}){
 if(!ready||!doc?.querySelector)throw Error('画面の準備が終わってから、引き継ぎファイルを作ってください。');
 if(doc.querySelector('.journal-editor,[data-journal-busy="true"]'))throw Error('ジャーナリングの入力を閉じてから、引き継いでください。');
 if(doc.querySelector('.memo-detail,.ink-detail'))throw Error('メモ・自由帳・手書きを保存して一覧へ戻ってから、引き継いでください。');
 if(doc.querySelector('.modal-backdrop:not(.app-settings-modal)'))throw Error('編集中の画面を保存して閉じてから、引き継いでください。');
 if(unsavedText||staged.length)throw Error('端末へ保存できていない入力があります。入力の保存を確認してから、引き継いでください。');
 if(writing||uploading||goalUploading)throw Error('記録や添付を保存しています。完了してから、引き継いでください。');
 if(healthPending)throw Error('ヘルスケア連携が途中です。完了または中止してから、引き継いでください。');
 return true;
}
