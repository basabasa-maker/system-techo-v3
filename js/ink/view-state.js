// Camera position is optional local UI state, never an authored ink document.
// Its failure must not block saving a drawing or touch any other storage key.
const PREFIX = 'sth_v3_ink_view_';
const validId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id);
function camera(value, stored = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const {x, y, scale} = value;
  if ((stored || value.version !== undefined) && value.version !== 1) return null;
  if (![x, y, scale].every(number => typeof number === 'number' && Number.isFinite(number))
      || Math.abs(x) > 1e12 || Math.abs(y) > 1e12 || scale < 1e-6 || scale > 16) return null;
  return {version: 1, x, y, scale};
}
export function createInkViewState(options = {}) {
  const configuration = options && typeof options === 'object' ? options : {};
  // Resolve the default inside each guarded call: localStorage itself may throw.
  const storage = () => configuration.storage === undefined ? globalThis.localStorage : configuration.storage;
  return {
    load(id) {
      if (!validId(id)) return null;
      try {
        const raw = storage()?.getItem(PREFIX + id);
        return raw == null ? null : camera(JSON.parse(raw), true);
      } catch (_) { return null; }
    },
    save(id, view) {
      if (!validId(id)) return false;
      try {
        const value = camera(view);
        if (!value) return false;
        const target = storage();
        if (typeof target?.setItem !== 'function') return false;
        target.setItem(PREFIX + id, JSON.stringify(value));
        return true;
      } catch (_) { return false; }
    },
  };
}
