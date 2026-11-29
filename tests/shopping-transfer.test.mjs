import test from 'node:test';
import assert from 'node:assert/strict';
import { transferShoppingItems } from '../js/shopping/transfer.js';
import { createShoppingDocument, MAX_SHOPPING_BODY_LENGTH } from '../js/shopping/document.js';

const envelope = (body, archive = [], extra = {}) => JSON.stringify({ format: 'system-techo-shopping', version: 1, body, archive, ...extra });
const completed = (id, text, extra = {}) => ({ id, text, completed_at: '2026-11-29 10:00', ...extra });
const doc = raw => createShoppingDocument(raw);
const offsetOf = (text, lineIndex) => text.split('\n').slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0);

test('a selected duplicate label is identified by its offset, not its text', () => {
  const source = envelope('☐ 牛乳\n☐ 卵\n☐ 牛乳'); const target = envelope('☐ パン');
  const next = transferShoppingItems(source, target, ['☐ 牛乳\n☐ 卵\n'.length]);
  assert.equal(next.count, 1); assert.equal(doc(next.sourceBody).text, '☐ 牛乳\n☐ 卵');
  assert.equal(doc(next.targetBody).text, '☐ パン\n☐ 牛乳');
  assert.equal(doc(source).text, '☐ 牛乳\n☐ 卵\n☐ 牛乳'); assert.equal(doc(target).text, '☐ パン');
});

test('multiple selections are transferred in source order even when offsets are supplied backwards', () => {
  const text = '☐ 一番\n☐ 保持\n☐ 三番\n☐ 四番';
  const next = transferShoppingItems(envelope(text), envelope('☐ 先頭'), [offsetOf(text, 3), offsetOf(text, 0), offsetOf(text, 2)]);
  assert.equal(next.count, 3); assert.equal(doc(next.sourceBody).text, '☐ 保持');
  assert.equal(doc(next.targetBody).text, '☐ 先頭\n☐ 一番\n☐ 三番\n☐ 四番');
});

test('Japanese, emoji UTF16 offsets, leading/trailing label spaces and literal text remain intact', () => {
  const text = '☐ 👩🏽‍💻の品\n☐   牛乳  \n☐ [[future:品目]]';
  const next = transferShoppingItems(envelope(text), envelope('☐ 元'), [offsetOf(text, 1), offsetOf(text, 2)]);
  assert.equal(doc(next.sourceBody).text, '☐ 👩🏽‍💻の品');
  assert.equal(doc(next.targetBody).text, '☐ 元\n☐   牛乳  \n☐ [[future:品目]]');
});

test('active checked rows follow existing count/archive semantics and arrive unchecked', () => {
  const next = transferShoppingItems(envelope('☑済みの印\n☐ 未済'), envelope('☑ 元の印'), [0]);
  assert.equal(doc(next.sourceBody).text, '☐ 未済');
  assert.equal(doc(next.targetBody).text, '☑ 元の印\n☐ 済みの印');
  assert.equal(next.count, 1);
});

test('blank selected checkbox rows are excluded and stay in the source', () => {
  const text = '☐ \n☐ 牛乳\n☑  \t\n☐ パン';
  const next = transferShoppingItems(envelope(text), envelope('☐ 元'), [0, offsetOf(text, 1), offsetOf(text, 2)]);
  assert.equal(next.count, 1); assert.equal(doc(next.sourceBody).text, '☐ \n☑  \t\n☐ パン');
  assert.equal(doc(next.targetBody).text, '☐ 元\n☐ 牛乳');
});

test('a selection containing no nonblank items preserves both raw bodies byte for byte', () => {
  const source = '{ "format": "system-techo-shopping", "version": 1, "body": "☐ \\r\\n☑  \\t", "archive": [], "future": {"keep":false} }';
  const target = '{ "body": "☐ 卵\\r\\n", "version": 1, "archive": [], "format": "system-techo-shopping" }';
  for (const offsets of [[], [0], [0, offsetOf(doc(source).text, 1)]]) {
    assert.deepEqual(transferShoppingItems(source, target, offsets), { sourceBody: source, targetBody: target, count: 0 });
  }
  assert.deepEqual(transferShoppingItems('', '', [0]), { sourceBody: '', targetBody: '', count: 0 });
});

test('first, last and all moved rows keep the other row separators and an empty checklist prompt', () => {
  assert.equal(doc(transferShoppingItems(envelope('☐ a\n☐ b'), '', [0]).sourceBody).text, '☐ b');
  assert.equal(doc(transferShoppingItems(envelope('☐ a\n☐ b'), '', [4]).sourceBody).text, '☐ a');
  assert.equal(doc(transferShoppingItems(envelope('☐ a\n☐ b'), '', [0, 4]).sourceBody).text, '☐ ');
  assert.equal(doc(transferShoppingItems(envelope('☐ a\n'), '', [0]).sourceBody).text, '☐ ');
  assert.equal(doc(transferShoppingItems(envelope('☐ a\n\n☐ b\n'), '', [0]).sourceBody).text, '\n☐ b\n');
});

test('the destination empty-list prompt is replaced, and an existing trailing newline is reused', () => {
  const source = envelope('☐ 牛乳');
  for (const target of ['', envelope(''), envelope('☐ ')]) assert.equal(doc(transferShoppingItems(source, target, [0]).targetBody).text, '☐ 牛乳');
  assert.equal(doc(transferShoppingItems(source, envelope('☐ 卵\n'), [0]).targetBody).text, '☐ 卵\n☐ 牛乳');
});

test('both archives and unknown metadata remain on their original list', () => {
  const sourceArchive = [completed('same-id', '元の完了', { future: { keep: [0, false] } })];
  const targetArchive = [completed('same-id', '先の完了', { future: '保持' })];
  const source = envelope('☐ 牛乳\n☐ 卵', sourceArchive, { future: { source: true }, opaque: [0, false] });
  const target = envelope('☐ パン', targetArchive, { future: { target: true } });
  const next = transferShoppingItems(source, target, [0]); const a = JSON.parse(next.sourceBody), b = JSON.parse(next.targetBody);
  assert.deepEqual(a.archive, sourceArchive); assert.deepEqual(b.archive, targetArchive);
  assert.deepEqual(a.future, { source: true }); assert.deepEqual(a.opaque, [0, false]); assert.deepEqual(b.future, { target: true });
});

test('attachments remain on each original document with token spelling and metadata preserved', () => {
  const source = envelope('☐ 牛乳\r\n[[att:src|写真.jpg|image/jpeg]] \t\r\n☐ 卵 ');
  const target = envelope('☐ パン\r\n[[att:dest|資料.pdf|application/pdf]] \t\r\n');
  const next = transferShoppingItems(source, target, [0]);
  assert.deepEqual(doc(next.sourceBody).atts, doc(source).atts); assert.deepEqual(doc(next.targetBody).atts, doc(target).atts);
  assert(JSON.parse(next.sourceBody).body.includes('[[att:src|写真.jpg|image/jpeg]] \t'));
  assert(JSON.parse(next.targetBody).body.includes('[[att:dest|資料.pdf|application/pdf]] \t'));
  assert(!JSON.parse(next.targetBody).body.includes('[[att:src|'));
  assert.equal(doc(next.sourceBody).text, '☐ 卵 ');
  assert.equal(doc(next.targetBody).text, '☐ パン\n☐ 牛乳');
});

test('invalid offsets, duplicate offsets and non-checklist selected rows are explicitly rejected', () => {
  const text = '☐ 👩🏽‍💻\n見出し\n☐ 卵\n'; const source = envelope(text), target = envelope('☐ 先');
  for (const offsets of [null, {}, '0', [NaN], [Infinity], [-1], [0.5], [1], [text.length + 1], [0, 0], [offsetOf(text, 1)], [text.length]]) {
    assert.throws(() => transferShoppingItems(source, target, offsets), /選択|位置|品目/);
    assert.equal(doc(source).text, text);
  }
});

test('both schemas are validated even if no selected nonblank item can move', () => {
  const good = envelope('☐ 牛乳');
  for (const bad of ['{', '{}', '[]', envelope('☐ a', [], { version: 2 })]) {
    assert.throws(() => transferShoppingItems(bad, good, []), /買い物|アーカイブ/);
    assert.throws(() => transferShoppingItems(good, bad, []), /買い物|アーカイブ/);
  }
});

test('an oversized destination rejects the entire conversion before either result is returned', () => {
  const source = envelope('☐ 移動する品物', [completed('src', '保持する完了')], { future: true });
  const base = envelope('☐ 既存'); const target = envelope('☐ 既存' + '品'.repeat(MAX_SHOPPING_BODY_LENGTH - base.length));
  assert.equal(target.length, MAX_SHOPPING_BODY_LENGTH); assert.equal(doc(target).serialize(), target);
  let result;
  assert.throws(() => { result = transferShoppingItems(source, target, [0]); }, /サイズ|上限/);
  assert.equal(result, undefined); assert.equal(doc(source).text, '☐ 移動する品物'); assert.equal(doc(source).archived[0].text, '保持する完了');
  assert.equal(doc(target).serialize(), target);
});

test('separate list bodies with identical content remain valid; list identity belongs to the caller', () => {
  const raw = envelope('☐ 牛乳'); const next = transferShoppingItems(raw, raw, [0]);
  assert.equal(doc(next.sourceBody).text, '☐ '); assert.equal(doc(next.targetBody).text, '☐ 牛乳\n☐ 牛乳');
});
