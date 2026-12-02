// Storage envelope validation is independent of the rendering format. Unknown
// JSON content fields survive round trips; unsupported values never get erased.
export function inkId(value) { return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value); }
export function cloneJson(value) {
  return JSON.parse(JSON.stringify(value, (_, part) => {
    if (typeof part === 'number' && !Number.isFinite(part) || ['undefined','function','symbol','bigint'].includes(typeof part)) throw new Error('保存できない手書きデータがあります。原本を保持して中止しました。');
    return part;
  }));
}
export function assertInkMetadata(document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)
      || !inkId(document.id) || !inkId(document.revision)
      || !['sketch','handwriting'].includes(document.kind)
      || typeof document.title !== 'string' || document.title.length > 1000
      || ['pinned','archived','deleted'].some(key => typeof document[key] !== 'boolean')
      || ['created_at','updated_at'].some(key => typeof document[key] !== 'string' || !Number.isFinite(Date.parse(document[key])))) throw new Error('手書き帳の保存情報を確認できません。原本を保持して中止しました。');
  return document;
}
export function assertInkDocument(document) {
  assertInkMetadata(document);
  if (!document.content || typeof document.content !== 'object' || Array.isArray(document.content) || document.content.version !== 1) throw new Error('手書き帳の本文を確認できません。原本を保持して中止しました。');
  return document;
}
export function metadataOf(document) { const {content,...metadata} = document; return cloneJson(metadata); }
export function notifyInkChange(id) {
  if (typeof globalThis.dispatchEvent === 'function' && typeof globalThis.CustomEvent === 'function') globalThis.dispatchEvent(new CustomEvent('ink-storage-change',{detail:{id}}));
}
