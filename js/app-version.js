// Public app versions use canonical MAJOR.MINOR.PATCH without labels or dates.
const CORE_VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
export function isValidAppVersion(value) {
  // JS's $ also matches before a final newline; require the entire input.
  return typeof value === 'string' && CORE_VERSION.exec(value)?.[0] === value;
}
export function compareAppVersions(left, right) {
  if (!isValidAppVersion(left) || !isValidAppVersion(right)) {
    throw new TypeError('アプリの版は MAJOR.MINOR.PATCH の形式で指定してください。');
  }
  const a = left.split('.'), b = right.split('.');
  for (let index = 0; index < 3; index++) {
    // Decimal length then lexicographic order compares integers without losing
    // precision for components larger than Number.MAX_SAFE_INTEGER.
    if (a[index].length !== b[index].length) return a[index].length < b[index].length ? -1 : 1;
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}
