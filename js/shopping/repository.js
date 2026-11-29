// Shopping documents share the existing memo cache and durable recovery path.
import { LS_KEY_MEMO_ALL } from '../config.js';
import { createMemoRepository } from '../memo/repository.js';

const PENDING = '_shopping_pending';
let sequence = 0;
const newToken = () => globalThis.crypto?.randomUUID?.()
  || `${Date.now()}-${++sequence}-${Math.random().toString(36).slice(2)}`;
const invalidCache = () => new Error('メモの保存内容を確認できないため、買い物リストを変更しません。');
const invalidEntry = () => new Error('買い物リストの保存対象を確認できません。');
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validId = id => typeof id === 'string' && id.trim() === id && !!id && !/[\r\n]/.test(id);
const hasPending = entry => record(entry) && entry.entry_type === 'shopping' && Object.hasOwn(entry, PENDING);
function validateEntry(entry) {
  if (!record(entry) || entry.entry_type !== 'shopping' || !validId(entry.id) || typeof entry.body !== 'string') throw invalidEntry();
}
function payload(entry) {
  const { [PENDING]: localOnly, ...saved } = entry;
  return saved;
}

export function createShoppingRepository({ storage, queue }) {
  function loadAll() {
    const raw = storage.getItem(LS_KEY_MEMO_ALL);
    if (raw === null) return [];
    let rows;
    try { rows = JSON.parse(raw); } catch (_) { throw invalidCache(); }
    if (!Array.isArray(rows)) throw invalidCache();
    return rows;
  }
  function findById(rows, id) {
    const matches = rows.filter(entry => record(entry) && entry.id === id);
    if (matches.length > 1) throw invalidCache();
    return matches[0];
  }
  const memo = createMemoRepository({ storage, queue, loadMemo(id) {
    const entry = findById(loadAll(), id);
    return entry ? payload(entry) : null;
  } });
  function pendingEntries(rows) {
    return rows.filter(hasPending).map(entry => {
      validateEntry(entry);
      if (typeof entry[PENDING] !== 'string' || !entry[PENDING]) throw invalidCache();
      return entry;
    });
  }
  function clearIfCurrent(id, token) {
    const rows = loadAll(), current = findById(rows, id);
    if (current?.entry_type !== 'shopping' || current[PENDING] !== token) return;
    storage.setItem(LS_KEY_MEMO_ALL, JSON.stringify(rows.map(entry => entry === current ? payload(entry) : entry)));
  }
  function enqueue(entry) {
    let queued;
    // First cache persistence already succeeded. Marker/quota/queue exceptions
    // now reject asynchronously while the document's inline token remains.
    try { queued = memo.queue({ type: 'memo_upsert', payload: payload(entry) }, 1); }
    catch (error) { return Promise.reject(error); }
    return Promise.resolve(queued).then(result => {
      // A failed cleanup is safe: retaining this token requests another replay.
      try { clearIfCurrent(entry.id, entry[PENDING]); } catch (_) { /* keep protection */ }
      return result;
    });
  }
  function saveMany(entries) {
    if (!Array.isArray(entries)) throw invalidEntry();
    if (!entries.length) return Promise.resolve([]);
    const rows = loadAll(), updates = new Map();
    for (const entry of entries) {
      validateEntry(entry);
      if (updates.has(entry.id)) throw invalidEntry();
      const existing = findById(rows, entry.id);
      if (existing && existing.entry_type !== 'shopping') throw invalidEntry();
      updates.set(entry.id, { ...existing, ...entry, [PENDING]: newToken() });
    }
    const updated = rows.map(row => updates.get(row?.id) || row);
    for (const next of updates.values()) if (!findById(rows, next.id)) updated.push(next);
    // All local order changes succeed together before any enqueue is attempted.
    storage.setItem(LS_KEY_MEMO_ALL, JSON.stringify(updated));
    return Promise.all([...updates.values()].map(enqueue));
  }
  function save(entry) {
    // Validation/cache-write failures remain synchronous for the editor.
    return saveMany([entry]).then(results => results[0]);
  }
  async function replay() {
    const snapshot = pendingEntries(loadAll());
    // Validate shared markers before starting any recovery work.
    memo.getProtectedIds();
    for (const entry of snapshot) {
      const latest = findById(loadAll(), entry.id);
      if (!hasPending(latest) || latest[PENDING] !== entry[PENDING]) continue;
      validateEntry(latest);
      await enqueue(latest);
    }
    // Also recover ordinary memo operations without dropping their metadata.
    await memo.replay();
  }
  function getProtectedIds() {
    const ids = new Set(pendingEntries(loadAll()).map(entry => entry.id));
    for (const id of memo.getProtectedIds()) ids.add(id);
    return ids;
  }
  return { loadAll, save, saveMany, replay, getProtectedIds };
}
