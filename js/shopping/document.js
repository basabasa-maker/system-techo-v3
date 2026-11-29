// Shopping lists keep active text and completed items in one existing memo body.
// Parsing never migrates/writes an entry; the memo adapter preserves attachments.
import { createMemoDocument } from '../memo/document.js';

export const MAX_SHOPPING_BODY_LENGTH = 50000;
const FORMAT = 'system-techo-shopping';
const VERSION = 1;
const EMPTY_CHECKLIST = '☐ ';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const invalid = () => new Error('買い物リストの保存形式を確認できないため、内容を変更しません。');
const archiveInvalid = () => new Error('アーカイブの内容を保持できないため、買い物リストを変更しません。');

function assertJson(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || (!Array.isArray(value) && !record(value)) || seen.has(value)) throw archiveInvalid();
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === 'symbol') throw archiveInvalid();
    assertJson(value[key], seen);
  }
  seen.delete(value);
}
function copy(value) { assertJson(value); return JSON.parse(JSON.stringify(value)); }
function assertSize(raw) {
  if (raw.length > MAX_SHOPPING_BODY_LENGTH) throw new Error('買い物リストの保存サイズが上限を超えています。内容を省略せず、保存を中止しました。');
}
function assertArchive(archive) {
  if (!Array.isArray(archive)) throw archiveInvalid();
  const ids = new Set();
  for (const item of archive) {
    if (!record(item) || typeof item.id !== 'string' || !item.id.trim() || /[\r\n]/.test(item.id)
      || ids.has(item.id) || typeof item.text !== 'string' || !item.text.trim() || /[\r\n]/.test(item.text)
      || typeof item.completed_at !== 'string' || !item.completed_at.trim() || /[\r\n]/.test(item.completed_at)) throw archiveInvalid();
    ids.add(item.id);
  }
  assertJson(archive);
}
function assertText(text) {
  if (typeof text !== 'string') throw new Error('買い物リストの本文を文字として保持できないため、変更しません。');
}

export function createShoppingDocument(rawBody = '') {
  if (typeof rawBody !== 'string') throw invalid();
  assertSize(rawBody);
  let original;
  if (rawBody === '') original = { format: FORMAT, version: VERSION, body: '', archive: [] };
  else {
    try { original = JSON.parse(rawBody); } catch (_) { throw invalid(); }
    if (!record(original) || original.format !== FORMAT || original.version !== VERSION || typeof original.body !== 'string') throw invalid();
    assertArchive(original.archive);
  }
  const memo = createMemoDocument(original.body);
  const displayText = memo.text === '' ? EMPTY_CHECKLIST : memo.text;
  const archiveById = new Map(original.archive.map(item => [item.id, item]));
  return {
    text: displayText,
    atts: copy(memo.atts),
    archived: copy(original.archive),
    serialize(text = displayText, atts = memo.atts, archivedItems = original.archive) {
      assertText(text);
      assertArchive(archivedItems);
      // Unknown fields on surviving archive IDs cannot disappear because a caller
      // reconstructed only the known fields. An explicit removal still removes it.
      const archive = archivedItems.map(item => ({ ...(archiveById.get(item.id) || {}), ...item }));
      assertArchive(archive);
      const body = memo.serialize(text === displayText ? memo.text : text, atts);
      if (body === original.body && JSON.stringify(archive) === JSON.stringify(original.archive)) return rawBody;
      const next = { ...original, body, archive };
      assertJson(next);
      const raw = JSON.stringify(next);
      assertSize(raw);
      return raw;
    },
  };
}

export function archiveShoppingLine(text, archivedItems, from, { id, completedAt } = {}) {
  assertText(text);
  assertArchive(archivedItems);
  const unchanged = () => ({ text, archived: archivedItems });
  if (!Number.isInteger(from) || from < 0 || from > text.length || (from > 0 && text[from - 1] !== '\n')) return unchanged();
  const end = text.indexOf('\n', from);
  const line = text.slice(from, end < 0 ? text.length : end);
  const prefix = line.match(/^[☐☑] ?/);
  if (!prefix) return unchanged();
  const label = line.slice(prefix[0].length);
  if (!label.trim()) return unchanged();
  const item = { id, text: label, completed_at: completedAt };
  assertArchive([...archivedItems, item]);
  const lines = text.split('\n');
  const index = text.slice(0, from).split('\n').length - 1;
  lines.splice(index, 1);
  const nextText = lines.join('\n');
  return { text: nextText === '' ? EMPTY_CHECKLIST : nextText, archived: [...archivedItems, item] };
}

export function restoreShoppingItem(text, archivedItems, id) {
  assertText(text);
  assertArchive(archivedItems);
  const item = archivedItems.find(item => item.id === id);
  if (!item) return { text, archived: archivedItems };
  const restored = EMPTY_CHECKLIST + item.text;
  const nextText = text === '' || text === EMPTY_CHECKLIST ? restored : text + (text.endsWith('\n') ? '' : '\n') + restored;
  return { text: nextText, archived: archivedItems.filter(item => item.id !== id) };
}
