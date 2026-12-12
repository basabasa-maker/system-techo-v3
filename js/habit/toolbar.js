// View-only habit navigation. This module never reads or writes record stores.
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const modes=[['input','入力'],['chart','グラフ'],['hist','履歴']];

export function habitToolbarHTML({open=false,sub='input',date,dateLabel,editMode=false,ranges=[],rangeDays=30}={}){
  const input=sub==='input';
  const modeLabel=input&&editMode?'項目編集':modes.find(([id])=>id===sub)?.[1]||'入力';
  const rangeLabel=ranges.find(range=>range.days===rangeDays)?.label||`${rangeDays}日`;
  const context=input?dateLabel:rangeLabel;
  const subTabs=`<div class="habit-subtabs" role="group" aria-label="習慣の表示">${modes.map(([id,label])=>`<button type="button" class="habit-sub ${sub===id?'on':''}" data-sub="${id}" aria-pressed="${sub===id}">${label}</button>`).join('')}</div>`;
  const controls=input?`<div class="habit-nav">
    <button type="button" id="h-prev" class="habit-nav-btn" aria-label="前の日">‹</button>
    <div class="habit-date">${escapeHtml(dateLabel)}</div>
    <button type="button" id="h-next" class="habit-nav-btn" aria-label="次の日">›</button>
    <button type="button" id="h-today" class="habit-today">今日</button>
    <button type="button" id="h-edit" class="habit-edit-btn">${editMode?'完了':'編集'}</button>
  </div>`:`<div class="habit-ranges" role="group" aria-label="表示する期間">${ranges.map(range=>`<button type="button" class="habit-range ${rangeDays===range.days?'on':''}" data-days="${range.days}" aria-pressed="${rangeDays===range.days}">${escapeHtml(range.label)}</button>`).join('')}</div>`;
  return `<details class="habit-toolbar" ${open?'open':''}>
    <summary aria-label="${escapeHtml(modeLabel+' '+context+'・表示と日付の操作')}" aria-expanded="${open}"><span class="habit-toolbar-mode">${escapeHtml(modeLabel)}</span><span class="habit-toolbar-divider" aria-hidden="true">｜</span><span class="habit-toolbar-context">${input?`<time datetime="${escapeHtml(date)}">${escapeHtml(context)}</time>`:escapeHtml(context)}</span><span class="habit-toolbar-chevron" aria-hidden="true">⌄</span></summary>
    <div class="habit-toolbar-body">${subTabs}${controls}</div>
  </details>`;
}

export function bindHabitToolbar(container,{onOpenChange}={}){
  const details=container.querySelector('details.habit-toolbar');
  if(!details)return;
  const summary=details.querySelector(':scope > summary');
  const current=()=>details.isConnected&&container.isConnected&&container.querySelector('details.habit-toolbar')===details;
  const remember=()=>{
    if(!current())return;
    summary.setAttribute('aria-expanded',String(details.open));
    onOpenChange?.(details.open);
  };
  summary.addEventListener('click',event=>{
    // Capture immediately: native toggle events can arrive after a date repaint.
    // Opening/closing is view-only and keeps the original input DOM in place.
    event.preventDefault();
    if(!current())return;
    details.open=!details.open;
    remember();
  });
  details.addEventListener('toggle',remember);
}
