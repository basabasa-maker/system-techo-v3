// Vector ink is the source of truth. Canvas pixels are only a disposable view.
// No storage, account or network access belongs in this module.
import {paperStyleOf,checkedPaperStyle,paintPaperPattern} from './paper.js';
const MAX_BACKING_PIXELS = 8_000_000;
const MAX_BACKING_SIDE = 8192;
const HISTORY_LIMIT = 50;
const clone = value => JSON.parse(JSON.stringify(value));
const finite = value => typeof value === 'number' && Number.isFinite(value);
const uid = () => globalThis.crypto?.randomUUID?.() || `stroke-${Date.now()}-${Math.random().toString(36).slice(2)}`;

function readDocument(input) {
  const value = input || { version: 1, width: 768, height: 1152, ruled: false, strokes: [] };
  if ((value.version != null && value.version !== 1) || !finite(value.width) || !finite(value.height)
      || value.width < 64 || value.height < 64 || value.width > 16384 || value.height > 65536
      || !Array.isArray(value.strokes)) throw new Error('自由帳の描画形式を読み込めません。');
  for (const stroke of value.strokes) {
    if (!stroke || typeof stroke.id !== 'string' || typeof stroke.color !== 'string'
        || !finite(stroke.width) || stroke.width <= 0 || !Array.isArray(stroke.points)
        || !stroke.points.length || stroke.points.some(point => !finite(point?.x) || !finite(point?.y))) {
      throw new Error('自由帳の筆跡データが不正です。元のデータは変更していません。');
    }
  }
  // Newer clients may add paper metadata without changing the vector format.
  // Retain those fields when this client edits known strokes and settings.
  return { ...clone(value), version: 1, width: value.width, height: value.height, ruled: Boolean(value.ruled) };
}

function paintStroke(context, stroke) {
  context.strokeStyle = stroke.color; context.fillStyle = stroke.color;
  context.lineWidth = stroke.width; context.lineCap = 'round'; context.lineJoin = 'round';
  const first = stroke.points[0];
  if (!first) return;
  if (stroke.points.length === 1) {
    context.beginPath(); context.arc(first.x, first.y, stroke.width / 2, 0, Math.PI * 2); context.fill(); return;
  }
  context.beginPath(); context.moveTo(first.x, first.y);
  for (let i = 1; i < stroke.points.length; i++) context.lineTo(stroke.points[i].x, stroke.points[i].y);
  context.stroke();
}

function paintPage(context, document, activeStroke = null, scale = 1) {
  context.fillStyle = '#ffffff'; context.fillRect(0, 0, document.width, document.height);
  paintPaperPattern(context,paperStyleOf(document),{left:0,top:0,right:document.width,bottom:document.height},scale);
  for (const stroke of document.strokes) paintStroke(context, stroke);
  if (activeStroke) paintStroke(context, activeStroke);
}

function distanceToSegment(point, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const ratio = dx || dy ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(point.x - a.x - ratio * dx, point.y - a.y - ratio * dy);
}

function strokeTouches(stroke, point, radius) {
  if (stroke.points.length === 1) return Math.hypot(point.x - stroke.points[0].x, point.y - stroke.points[0].y) <= radius + stroke.width / 2;
  for (let i = 1; i < stroke.points.length; i++) {
    if (distanceToSegment(point, stroke.points[i - 1], stroke.points[i]) <= radius + stroke.width / 2) return true;
  }
  return false;
}

/**
 * Logical page coordinates survive resizing, scrolling and device pixel ratios.
 * Pen input draws. Finger input navigates unless fingerDrawing is explicitly on.
 * onChange runs once per completed operation, never once per pointer sample.
 */
export function createInkCanvas(host, options = {}) {
  if (!host?.ownerDocument) throw new TypeError('描画先が必要です。');
  let document = readDocument(options.document);
  const ownerDocument = host.ownerDocument, view = ownerDocument.defaultView;
  const page = ownerDocument.createElement('div'), canvas = ownerDocument.createElement('canvas');
  page.className = 'ink-canvas-page'; canvas.className = 'ink-canvas';
  canvas.setAttribute('aria-label', '手書きの描画面'); canvas.setAttribute('role', 'img');
  Object.assign(page.style, { position: 'relative', margin: '0 auto', flex: 'none' });
  Object.assign(canvas.style, { display: 'block', touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', cursor: 'crosshair' });
  const previousStyles = { overflow: host.style.overflow, overscrollBehavior: host.style.overscrollBehavior };
  host.style.overflow = 'auto'; host.style.overscrollBehavior = 'contain';
  page.append(canvas); host.append(page);
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) { page.remove(); throw new Error('このブラウザでは手書き描画を利用できません。'); }
  let tool = 'pen', color = '#243247', width = 3, fingerDrawing = Boolean(options.fingerDrawing);
  let disabled = Boolean(options.disabled), disposed = false, active = null, navigation = null;
  let undoStack = [], redoStack = [], scale = 1, backingScale = 1, renderFrame = 0, minimumContentHeight = 0;
  const listeners = [];
  const listen = (type, callback, opts) => { canvas.addEventListener(type, callback, opts); listeners.push([type, callback, opts]); };

  function state() {
    options.onStateChange?.({ canUndo: undoStack.length > 0, canRedo: redoStack.length > 0, drawing: Boolean(active), disabled, fingerDrawing, tool, paperStyle:paperStyleOf(document) });
  }
  function render() {
    if (disposed) return;
    context.setTransform(backingScale * scale, 0, 0, backingScale * scale, 0, 0);
    paintPage(context, document, active?.kind === 'pen' ? active.stroke : null,scale);
  }
  function requestRender() {
    if (!renderFrame) renderFrame = view.requestAnimationFrame(() => { renderFrame = 0; render(); });
  }
  function resize() {
    if (disposed) return;
    const available = host.clientWidth;
    if (!available) return;
    // A logical page fits the available width; height remains scrollable.
    scale = available / document.width;
    const cssWidth = document.width * scale, cssHeight = document.height * scale;
    backingScale = Math.min(view.devicePixelRatio || 1, 2, Math.sqrt(MAX_BACKING_PIXELS / (cssWidth * cssHeight)), MAX_BACKING_SIDE / cssWidth, MAX_BACKING_SIDE / cssHeight);
    page.style.width = `${cssWidth}px`; page.style.height = `${cssHeight}px`;
    canvas.style.width = `${cssWidth}px`; canvas.style.height = `${cssHeight}px`;
    canvas.width = Math.max(1, Math.round(cssWidth * backingScale));
    canvas.height = Math.max(1, Math.round(cssHeight * backingScale));
    render();
  }
  function pointFor(event) {
    const bounds = canvas.getBoundingClientRect();
    return { x: Math.max(0, Math.min(document.width, (event.clientX - bounds.left) / scale)), y: Math.max(0, Math.min(document.height, (event.clientY - bounds.top) / scale)) };
  }
  function capture(event) { try { canvas.setPointerCapture(event.pointerId); } catch { /* Synthetic events and older browsers may not capture. */ } }
  function release(id) { try { if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id); } catch { /* A cancelled pointer may already be released. */ } }
  function history(before) {
    undoStack.push(before); if (undoStack.length > HISTORY_LIMIT) undoStack.shift(); redoStack = [];
  }
  function changed() { render(); state(); options.onChange?.(getDocument()); }
  function erase(point) {
    const remaining = document.strokes.filter(stroke => !strokeTouches(stroke, point, 14 / scale));
    if (remaining.length !== document.strokes.length) { document = { ...document, strokes: remaining }; active.changed = true; requestRender(); }
  }
  function appendPoint(event) {
    if (active?.kind !== 'pen') return;
    let samples;
    try { samples = event.getCoalescedEvents?.(); } catch { samples = null; }
    if (!samples?.length) samples = [event];
    for (const sample of samples) {
      const point = pointFor(sample), last = active.stroke.points.at(-1);
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 0.15) active.stroke.points.push(point);
    }
    requestRender();
  }
  function finish() {
    if (!active) return false;
    const completed = active; active = null;
    release(completed.pointerId);
    if (completed.kind === 'pen') {
      history(document);
      document = { ...document, strokes: [...document.strokes, completed.stroke] };
      changed(); return true;
    }
    if (completed.changed) { history(completed.before); changed(); return true; }
    render(); state(); return false;
  }
  function down(event) {
    if (disposed || active || event.button > 0) return;
    const touch = event.pointerType === 'touch';
    if (touch && (!fingerDrawing || disabled)) {
      if (!navigation) { navigation = { pointerId: event.pointerId, x: event.clientX, y: event.clientY }; capture(event); }
      return;
    }
    if (disabled || (touch && event.isPrimary === false)) return;
    if (navigation) { release(navigation.pointerId); navigation = null; }
    event.preventDefault(); capture(event);
    if (tool === 'eraser') {
      active = { kind: 'eraser', pointerId: event.pointerId, before: document, changed: false }; erase(pointFor(event));
    } else {
      active = { kind: 'pen', pointerId: event.pointerId, stroke: { id: uid(), color, width, points: [pointFor(event)] } };
    }
    state(); requestRender();
  }
  function move(event) {
    if (navigation?.pointerId === event.pointerId) {
      host.scrollTop += navigation.y - event.clientY; host.scrollLeft += navigation.x - event.clientX;
      navigation.x = event.clientX; navigation.y = event.clientY; return;
    }
    if (active?.pointerId !== event.pointerId) return;
    event.preventDefault();
    if (active.kind === 'eraser') erase(pointFor(event)); else appendPoint(event);
  }
  function up(event) {
    if (navigation?.pointerId === event.pointerId) { navigation = null; release(event.pointerId); return; }
    if (active?.pointerId !== event.pointerId) return;
    if (event.type === 'pointerup' && active.kind === 'pen') appendPoint(event);
    // Keep already drawn ink when the OS interrupts a gesture.
    finish();
  }
  listen('pointerdown', down, { passive: false }); listen('pointermove', move, { passive: false });
  listen('pointerup', up); listen('pointercancel', up); listen('lostpointercapture', up);
  // Prevent iOS selection/context menus while drawing. Finger navigation is handled above.
  listen('contextmenu', event => event.preventDefault());
  const observer = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(resize) : null;
  observer?.observe(host); view.addEventListener('resize', resize); resize(); state();

  function getDocument() { return clone(document); }
  function finalize() { finish(); return getDocument(); }
  function setTool(next = {}) {
    finish();
    if (next.tool != null) { if (!['pen', 'eraser'].includes(next.tool)) throw new TypeError('描画ツールが不正です。'); tool = next.tool; }
    if (next.color != null) { if (typeof next.color !== 'string' || !view.CSS?.supports('color', next.color)) throw new TypeError('色が不正です。'); color = next.color; }
    if (next.width != null) { if (!finite(next.width) || next.width <= 0 || next.width > 64) throw new TypeError('線の太さが不正です。'); width = next.width; }
    if (next.fingerDrawing != null) fingerDrawing = Boolean(next.fingerDrawing);
    canvas.style.cursor = tool === 'eraser' ? 'cell' : 'crosshair'; state();
  }
  function setPaperStyle(value) {
    if (disabled) return;
    const style=checkedPaperStyle(value);
    finish(); if (paperStyleOf(document) === style) return;
    history(document); document = { ...document, paperStyle:style, ruled:style==='ruled' }; changed();
  }
  function setRuled(ruled) { setPaperStyle(ruled?'ruled':'plain'); }
  // Called only after an explicit text add/edit/move needs more paper. Reading
  // or resizing the viewport must never migrate the authored page dimensions.
  function ensureHeight(minHeight) {
    if (disabled) return false;
    if (!finite(minHeight) || minHeight <= 0 || minHeight > 65536) throw new TypeError('紙面の高さが範囲を超えています。元のページは変更していません。');
    const height = Math.ceil(minHeight / 32) * 32;
    minimumContentHeight = Math.max(minimumContentHeight, height);
    if (height <= document.height) return false;
    // Text has its own editing history. Paper extension must not become a
    // separate undo step that can hide that text after a pen/style undo.
    finish(); document = { ...document, height }; resize(); changed();
    return true;
  }
  const retainContentHeight = snapshot => snapshot.height < minimumContentHeight ? { ...snapshot, height: minimumContentHeight } : snapshot;
  function undo() {
    if (disabled) return; finish(); if (!undoStack.length) return;
    redoStack.push(document); document = retainContentHeight(undoStack.pop()); resize(); changed();
  }
  function redo() {
    if (disabled) return; finish(); if (!redoStack.length) return;
    undoStack.push(document); document = retainContentHeight(redoStack.pop()); resize(); changed();
  }
  function clear() {
    if (disabled) return; finish(); if (!document.strokes.length) return;
    history(document); document = { ...document, strokes: [] }; changed();
  }
  function setDisabled(value) { finish(); disabled = Boolean(value); state(); }
  async function exportPNG() {
    finish();
    const exported = ownerDocument.createElement('canvas');
    const factor = Math.min(1, Math.sqrt(MAX_BACKING_PIXELS / (document.width * document.height)), MAX_BACKING_SIDE / document.width, MAX_BACKING_SIDE / document.height);
    exported.width = Math.max(1, Math.round(document.width * factor)); exported.height = Math.max(1, Math.round(document.height * factor));
    const output = exported.getContext('2d', { alpha: false });
    output.scale(factor, factor); paintPage(output, document,null,factor);
    return new Promise((resolve, reject) => exported.toBlob(blob => { exported.width = 1; exported.height = 1; blob ? resolve(blob) : reject(new Error('画像を書き出せませんでした。')); }, 'image/png'));
  }
  function dispose() {
    if (disposed) return;
    finish(); disposed = true; observer?.disconnect(); view.removeEventListener('resize', resize);
    if (navigation) { release(navigation.pointerId); navigation = null; }
    for (const [type, callback, opts] of listeners) canvas.removeEventListener(type, callback, opts);
    if (renderFrame) view.cancelAnimationFrame(renderFrame);
    canvas.width = 1; canvas.height = 1; page.remove();
    Object.assign(host.style, previousStyles);
    undoStack = []; redoStack = [];
  }
  return { getDocument, finalize, setTool, setRuled, setPaperStyle, ensureHeight, undo, redo, clear, setDisabled, exportPNG, dispose };
}
