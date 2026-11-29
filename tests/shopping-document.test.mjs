import test from 'node:test';
import assert from 'node:assert/strict';
import { createShoppingDocument, archiveShoppingLine, restoreShoppingItem, MAX_SHOPPING_BODY_LENGTH } from '../js/shopping/document.js';

const envelope = (body, archive = [], extra = {}) => JSON.stringify({ format: 'system-techo-shopping', version: 1, body, archive, ...extra });
const archived = (id, text, extra = {}) => ({ id, text, completed_at: '2026-11-29 10:00', ...extra });
const complete = (text, archive, from, id = 'item-new') => archiveShoppingLine(text, archive, from, { id, completedAt: '2026-11-29 10:15' });
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };

test('an empty new list starts as a checklist but does not serialize a change on opening', () => {
  const doc = createShoppingDocument();
  assert.equal(doc.text, '☐ '); assert.deepEqual(doc.atts, []); assert.deepEqual(doc.archived, []);
  assert.equal(doc.serialize(), ''); assert.equal(doc.serialize(doc.text, doc.atts, doc.archived), '');
  const saved = createShoppingDocument(doc.serialize('☐ 牛乳'));
  assert.equal(saved.text, '☐ 牛乳'); assert.deepEqual(saved.archived, []);
});

test('opening preserves exact envelope bytes, original memo body, attachments and opaque fields', () => {
  const raw = '{ "future": {"keep":[0,false]}, "archive": [{"id":"a","text":"卵 ","completed_at":"2026-11-29 10:00","future":{"keep":true}}], "body": "☐ 牛乳\\r\\n[[att:old|写真.jpg|image/jpeg]] \\t\\r\\n☐ パン \\r\\n", "version": 1, "format": "system-techo-shopping" }';
  const doc = createShoppingDocument(raw);
  assert.equal(doc.text, '☐ 牛乳\n☐ パン \n');
  assert.deepEqual(doc.atts, [{ id: 'old', name: '写真.jpg', mime: 'image/jpeg' }]);
  assert.equal(doc.serialize(doc.text, doc.atts, doc.archived), raw);
  assert.deepEqual(doc.archived[0].future, { keep: true });
});

test('editing and archiving retain unknown envelope/archive fields and attachment token spelling', () => {
  const raw = envelope('☐ 牛乳\r\n[[att:old|写真.jpg|image/jpeg]] \t\r\n☐ パン ', [archived('old', '卵', { future: { nested: [0, false] } })], { future: { keep: true } });
  const doc = createShoppingDocument(raw);
  const next = complete(doc.text, doc.archived, 0);
  const saved = JSON.parse(doc.serialize(next.text, doc.atts, next.archived));
  assert.equal(saved.body, '[[att:old|写真.jpg|image/jpeg]] \t\n☐ パン ');
  assert.deepEqual(saved.future, { keep: true });
  assert.deepEqual(saved.archive[0].future, { nested: [0, false] });
  assert.deepEqual(createShoppingDocument(JSON.stringify(saved)).atts, doc.atts);
});

test('caller mutation never changes the original private snapshot or its unchanged serialization', () => {
  const raw = envelope('☐ 本文', [archived('a', '元', { future: { nested: [0, false] } })]);
  const doc = createShoppingDocument(raw); doc.archived[0].text = '変更'; doc.archived[0].future.nested.push(1);
  assert.equal(doc.serialize(), raw);
  assert.deepEqual(JSON.parse(doc.serialize(doc.text, doc.atts, doc.archived)).archive[0].future.nested, [0, false, 1]);
});

test('archive removes only the exact logical row, retaining duplicate labels, whitespace and Unicode', () => {
  const text = '☐ 牛乳\n☐ 👩🏽‍💻の長い品名  \n☐ 牛乳\n';
  const arc = freeze([archived('old', '卵')]); const next = complete(text, arc, '☐ 牛乳\n'.length);
  assert.equal(next.text, '☐ 牛乳\n☐ 牛乳\n');
  assert.deepEqual(next.archived, [arc[0], { id: 'item-new', text: '👩🏽‍💻の長い品名  ', completed_at: '2026-11-29 10:15' }]);
  assert.equal(arc.length, 1);
});

test('first, last, checked and sole row archive without leaving an extra removed-row newline', () => {
  assert.equal(complete('☐ a\n☐ b', [], 0).text, '☐ b');
  assert.equal(complete('☐ a\n☑ b', [], '☐ a\n'.length).text, '☐ a');
  assert.equal(complete('☐ a', [], 0).text, '☐ ');
  assert.equal(complete('☐ a\n', [], 0).text, '☐ ');
  assert.equal(complete('☐ a\n\n☐ b', [], 0).text, '\n☐ b');
});

test('blank checkbox, non-checklist and stale/non-row positions are no-ops', () => {
  for (const [text, from] of [['☐ ', 0], ['☐  \t', 0], ['見出し\n☐ 卵', 0], ['☐ 卵', 1], ['☐ 卵', -1], ['☐ 卵', 100], ['☐ 卵', 0.5]]) {
    const arc = freeze([archived('old', '卵')]); const next = complete(text, arc, from);
    assert.equal(next.text, text); assert.deepEqual(next.archived, arc);
  }
});

test('archive validates new identity/time before removing an item and refuses duplicate identity', () => {
  const text = '☐ 牛乳'; const arc = freeze([archived('old', '卵')]);
  for (const options of [{ id: '', completedAt: 'now' }, { id: 'old', completedAt: 'now' }, { id: 'next', completedAt: '' }, { id: 'next', completedAt: null }]) {
    assert.throws(() => archiveShoppingLine(text, arc, 0, options), /アーカイブ/);
    assert.equal(arc.length, 1);
  }
});

test('restoring by ID restores exactly one duplicate label and leaves the other archived', () => {
  const arc = freeze([archived('a', '牛乳', { future: true }), archived('b', '牛乳')]);
  const next = restoreShoppingItem('☐ 卵', arc, 'a');
  assert.equal(next.text, '☐ 卵\n☐ 牛乳'); assert.deepEqual(next.archived, [arc[1]]);
  assert.equal(arc.length, 2);
  assert.deepEqual(restoreShoppingItem('☐ 卵', arc, 'missing'), { text: '☐ 卵', archived: arc });
});

test('restore replaces the empty-list prompt and appends after an existing final newline', () => {
  const arc = [archived('a', '  牛乳  ')];
  assert.equal(restoreShoppingItem('☐ ', arc, 'a').text, '☐   牛乳  ');
  assert.equal(restoreShoppingItem('', arc, 'a').text, '☐   牛乳  ');
  assert.equal(restoreShoppingItem('☐ 卵\n', arc, 'a').text, '☐ 卵\n☐   牛乳  ');
});

test('invalid schemas, duplicate IDs and unsupported versions fail instead of reading an empty list', () => {
  const bad = [null, 1, '{', 'null', '[]', '{}', envelope('☐ a', [], { version: 2 }), envelope('☐ a', [], { format: 'other' }), envelope(1), envelope('☐ a', null), envelope('☐ a', [archived('a', 'a'), archived('a', 'b')]), envelope('☐ a', [{ id: 'a', text: 'a' }]), envelope('☐ a', [archived('a', 'a\nb')])];
  for (const raw of bad) assert.throws(() => createShoppingDocument(raw), /買い物|アーカイブ/);
});

test('serialization validates changed archive entries, preserves known opaque archive fields by ID', () => {
  const doc = createShoppingDocument(envelope('☐ a', [archived('old', '卵', { future: { keep: true } })]));
  const saved = JSON.parse(doc.serialize(doc.text, doc.atts, [archived('old', '卵に変更')]));
  assert.deepEqual(saved.archive[0].future, { keep: true });
  for (const bad of [null, {}, [archived('a', 'a'), archived('a', 'b')], [archived('a', 'a\nb')]]) {
    assert.throws(() => doc.serialize(doc.text, doc.atts, bad), /アーカイブ/);
  }
  assert.throws(() => doc.serialize(null), /本文/);
  assert.throws(() => doc.serialize('☐ a\n[[att:new|a|text/plain]]'), /添付/);
});

test('size limits reject oversized input/output without truncating or changing the original', () => {
  assert(Number.isInteger(MAX_SHOPPING_BODY_LENGTH) && MAX_SHOPPING_BODY_LENGTH > 10000);
  assert.throws(() => createShoppingDocument(' '.repeat(MAX_SHOPPING_BODY_LENGTH + 1)), /サイズ|上限/);
  const raw = envelope('☐ 卵', [archived('a', '牛乳')]); const doc = createShoppingDocument(raw);
  assert.throws(() => doc.serialize('☐ ' + '品'.repeat(MAX_SHOPPING_BODY_LENGTH)), /サイズ|上限/);
  assert.equal(doc.serialize(), raw);
});
