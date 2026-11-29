// Transform both list bodies before the caller attempts to persist either one.
// Offsets refer to UTF-16 logical row starts in createShoppingDocument().text.
import { createShoppingDocument } from './document.js';

const EMPTY_CHECKLIST = '☐ ';
const invalidSelection = () => new Error('移動する品目の選択位置が正しくありません。買い物リストは変更していません。');

export function transferShoppingItems(sourceBody, targetBody, fromOffsets) {
  const source = createShoppingDocument(sourceBody);
  const target = createShoppingDocument(targetBody);
  if (!Array.isArray(fromOffsets)) throw invalidSelection();

  const lines = source.text.split('\n');
  const rows = new Map();
  let from = 0;
  for (let index = 0; index < lines.length; index++) {
    rows.set(from, { index, line: lines[index] });
    from += lines[index].length + 1;
  }
  const selected = new Set();
  for (const offset of fromOffsets) {
    if (!Number.isInteger(offset) || selected.has(offset) || !rows.has(offset)) throw invalidSelection();
    const row = rows.get(offset);
    if (!/^[☐☑]/.test(row.line)) throw invalidSelection();
    selected.add(offset);
  }

  const moved = [];
  const removed = new Set();
  for (const [offset, row] of rows) {
    if (!selected.has(offset)) continue;
    const label = row.line.replace(/^[☐☑] ?/, '');
    if (!label.trim()) continue;
    moved.push(EMPTY_CHECKLIST + label);
    removed.add(row.index);
  }
  if (!moved.length) return { sourceBody, targetBody, count: 0 };

  const sourceText = lines.filter((_, index) => !removed.has(index)).join('\n') || EMPTY_CHECKLIST;
  const appended = moved.join('\n');
  const targetText = target.text === EMPTY_CHECKLIST ? appended
    : target.text + (target.text.endsWith('\n') ? '' : '\n') + appended;
  const nextSourceBody = source.serialize(sourceText, source.atts, source.archived);
  const nextTargetBody = target.serialize(targetText, target.atts, target.archived);
  return { sourceBody: nextSourceBody, targetBody: nextTargetBody, count: moved.length };
}
