// Shared notebook tools. Paper choice is document metadata; tool-panel openness is not.
import { PAPER_STYLES, paperStyleOf } from './paper.js';

const paperNames = { plain:'白紙', ruled:'罫線', grid:'方眼', dots:'ドット' };
export function inkPaletteHTML({kind,useInfinite,paperStyle='plain'}={}) {
  return `<div class="ink-toolbar" role="toolbar" aria-label="筆記用具">
    <div class="ink-tool-group" data-ink-drawing-tools>
      <button id="ink-pen" type="button" class="ink-button" aria-pressed="true">ペン</button>
      <button id="ink-eraser" type="button" class="ink-button" aria-pressed="false">消す</button>
    </div>
    <button id="ink-add-text" type="button" class="ink-button">文字を置く</button>
    ${kind==='handwriting'?'<button id="ink-mode" type="button" class="ink-button">スクリブル入力</button>':''}
    <div class="ink-tool-group" data-ink-drawing-tools>
      <button id="ink-undo" type="button" class="ink-button ink-history" disabled aria-label="筆跡・紙の変更を元に戻す" title="筆跡・紙の変更を元に戻す">↶</button>
      <button id="ink-redo" type="button" class="ink-button ink-history" disabled aria-label="筆跡・紙の変更をやり直す" title="筆跡・紙の変更をやり直す">↷</button>
    </div>
    <label class="ink-paper-choice"><span class="sr-only">紙の種類</span><select id="ink-paper-style" aria-label="紙の種類">${PAPER_STYLES.map(style=>`<option value="${style}"${style===paperStyle?' selected':''}>${paperNames[style]}</option>`).join('')}</select></label>
    <button id="ink-options" type="button" class="ink-button" aria-expanded="false" aria-controls="ink-tool-panel">道具</button>
  </div>
  <div id="ink-tool-panel" class="ink-tool-panel" hidden>
    <label class="ink-color-label">インク<input id="ink-color" type="color" value="#172b4d" aria-label="ペンの色"></label>
    <label>太さ<select id="ink-width" aria-label="ペンの太さ"><option value="2">細い</option><option value="4" selected>標準</option><option value="8">太い</option></select></label>
    <button id="ink-finger" type="button" class="ink-button" aria-pressed="false">指で描く</button>
    ${useInfinite?'<button id="ink-fit" type="button" class="ink-button">全体表示</button><button id="ink-origin" type="button" class="ink-button">はじめの位置</button>':''}
    <button id="ink-clear" type="button" class="ink-button">筆跡を消す</button>
  </div>`;
}

export function applyInkPaperChoice(detail,drawing) {
  const style=paperStyleOf(drawing);
  const input=detail.querySelector('#ink-text');
  input.dataset.paperStyle=style;
  input.classList.toggle('ink-ruled-text',style==='ruled');
  detail.querySelector('#ink-paper-style').value=style;
}
