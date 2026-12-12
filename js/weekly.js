// A read-only week view. Calendar transport/cache and event geometry live apart.
import { calendarColorFor } from './config.js';
import { addDaysYmd } from './date-util.js';
import { japanToday, weekStart, weekDates, layoutWeek } from './weekly/model.js';
import { createWeeklyRepository } from './weekly/repository.js';

const HOUR_HEIGHT = 48;
const repository = createWeeklyRepository();
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const shortDate = date => `${Number(date.slice(5,7))}/${Number(date.slice(8,10))}`;
const weekdays = ['日','月','火','水','木','金','土'];
let root = null, currentWeek = weekStart(japanToday()), sequence = 0, dialog = null;
let envelope = null, loading = false, message = '', eventLookup = [];

export function renderWeeklyTab(container) {
  disposeWeeklyTab();
  root = container;
  showWeek(currentWeek);
}

export function disposeWeeklyTab() {
  sequence++;
  closeDetail();
  root = null;
  return true;
}

function showWeek(start) {
  if (!root?.isConnected) return;
  currentWeek = weekStart(start);
  sequence++;
  closeDetail();
  loading = false;
  message = '';
  try { envelope = repository.load(currentWeek); }
  catch (error) { envelope = null; message = error.message; }
  root.innerHTML = `
    <section class="weekly-tab" aria-label="カレンダー">
      <div class="weekly-nav">
        <button id="weekly-prev" type="button" aria-label="前の週">〈</button>
        <span id="weekly-range"></span>
        <button id="weekly-next" type="button" aria-label="次の週">〉</button>
        <button id="weekly-today" type="button">今週</button>
      </div>
      <p id="weekly-status" class="weekly-status" role="status" aria-live="polite"></p>
      <div id="weekly-scroll" class="weekly-scroll" tabindex="0" aria-label="日曜から土曜の予定。横にスワイプで別の日、縦にスワイプで時刻を移動">
        <div id="weekly-grid" class="weekly-grid"></div>
      </div>
    </section>`;
  root.querySelector('#weekly-prev').addEventListener('click', () => showWeek(addDaysYmd(currentWeek, -7)));
  root.querySelector('#weekly-next').addEventListener('click', () => showWeek(addDaysYmd(currentWeek, 7)));
  root.querySelector('#weekly-today').addEventListener('click', () => showWeek(weekStart(japanToday())));
  paint();
  const scroller = root.querySelector('#weekly-scroll');
  // Set the initial time once; later network replies preserve the user's scroll.
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date());
  const nowMinutes = Number(parts.find(p => p.type === 'hour')?.value || 12) * 60 + Number(parts.find(p => p.type === 'minute')?.value || 0);
  scroller.scrollTop = Math.max(0, (currentWeek === weekStart(japanToday()) ? nowMinutes : 12*60) * HOUR_HEIGHT / 60 - scroller.clientHeight / 2);
  void pullAndRender(true);
}

function statusMessage() {
  if (message) return message;
  if (loading) return envelope ? '前回の予定を表示しながら更新しています…' : '1週間の予定を取得しています…';
  if (!envelope) return '予定はまだ取得されていません。右上の更新で再試行できます。';
  const status = envelope.calendar_status || [];
  const failed = status.filter(calendar => !calendar.ok).length;
  const cached = envelope.cached_calendars?.length || 0;
  if (failed) {
    if (failed === status.length) return cached ? 'カレンダーを取得できませんでした。前回の予定を表示しています。' : 'カレンダーを取得できませんでした。右上の更新で再試行できます。';
    return cached ? `一部のカレンダーを取得できませんでした。${cached}個のカレンダーは前回の予定を表示しています。` : '一部のカレンダーを取得できませんでした。取得できた予定を表示しています。';
  }
  return envelope.events.length ? 'Googleカレンダーの予定です。予定をタップすると詳細を確認できます。' : 'この週の予定はありません。';
}

function paint() {
  if (!root?.isConnected) return;
  const days = layoutWeek(envelope?.events || [], currentWeek);
  const range = `${shortDate(currentWeek)}（日）〜 ${shortDate(addDaysYmd(currentWeek, 6))}（土）`;
  root.querySelector('#weekly-range').textContent = range;
  root.querySelector('#weekly-range').setAttribute('aria-label', `${currentWeek}から${addDaysYmd(currentWeek,6)}`);
  root.querySelector('#weekly-status').textContent = statusMessage();
  const scroller = root.querySelector('#weekly-scroll');
  const top = scroller.scrollTop, left = scroller.scrollLeft;
  const today = japanToday();
  eventLookup = [];
  function eventButton(event, allDay) {
    const index = eventLookup.push(event)-1;
    const color = calendarColorFor(event.calendar_id);
    const title = event.summary || '（無題）';
    if (allDay) return `<button type="button" class="weekly-allday-event" data-weekly-event="${index}" style="background:${color}" aria-label="${escape(title)} 終日">${escape(title)}</button>`;
    const start = Math.max(0, Number(event.startMinute)), end = Math.min(1440, Number(event.endMinute));
    const lane = Number(event.lane) || 0, lanes = Math.max(1, Number(event.lanes) || 1);
    const time = `${minuteLabel(start)}〜${minuteLabel(end)}`;
    return `<button type="button" class="weekly-event" data-weekly-event="${index}" style="top:${start*HOUR_HEIGHT/60}px;height:${Math.max(18,(end-start)*HOUR_HEIGHT/60)}px;left:calc(${lane/lanes*100}% + 2px);width:calc(${100/lanes}% - 4px);background:${color}" aria-label="${escape(title)} ${time}"><strong>${escape(title)}</strong><span>${time}</span></button>`;
  }
  const headers = days.map((day,index) => `<div class="weekly-day-header${day.date===today?' is-today':''}${index===0?' is-sunday':index===6?' is-saturday':''}" data-date="${day.date}" style="grid-column:${index+2};grid-row:1"><span>${weekdays[index]}</span><strong>${shortDate(day.date)}</strong></div>`).join('');
  const allDay = days.map((day,index) => `<div class="weekly-allday-cell${day.date===today?' is-today':''}" data-date="${day.date}" style="grid-column:${index+2};grid-row:2">${day.allDay.map(event => eventButton(event,true)).join('')}</div>`).join('');
  const timed = days.map((day,index) => `<div class="weekly-day${day.date===today?' is-today':''}" data-date="${day.date}" style="grid-column:${index+2};grid-row:3">${day.timed.map(event => eventButton(event,false)).join('')}${day.date===today?nowLine():''}</div>`).join('');
  root.querySelector('#weekly-grid').innerHTML = `<div class="weekly-corner" aria-hidden="true"></div>${headers}<div class="weekly-allday-label">終日</div>${allDay}<div class="weekly-hour-axis" aria-hidden="true">${Array.from({length:25},(_,hour) => `<span class="weekly-hour-label" style="top:${hour*HOUR_HEIGHT}px">${String(hour).padStart(2,'0')}:00</span>`).join('')}</div>${timed}`;
  root.querySelectorAll('[data-weekly-event]').forEach(button => button.addEventListener('click', () => openDetail(eventLookup[Number(button.dataset.weeklyEvent)])));
  scroller.scrollTop = top; scroller.scrollLeft = left;
}

function minuteLabel(minutes) {
  return `${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(Math.floor(minutes%60)).padStart(2,'0')}`;
}
function nowLine() {
  const time = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date()).split(':');
  return `<div class="weekly-now-line" style="top:${(Number(time[0])*60+Number(time[1]))*HOUR_HEIGHT/60}px" aria-hidden="true"></div>`;
}

export async function pullAndRender(quiet=false) {
  if (!root?.isConnected) return;
  const view = root, start = currentWeek, request = ++sequence;
  loading = true; message = ''; paint();
  try {
    const result = await repository.refresh(start);
    if (request !== sequence || root !== view || currentWeek !== start || !view.isConnected) return;
    envelope = result;
  } catch (error) {
    if (request !== sequence || root !== view || currentWeek !== start || !view.isConnected) return;
    message = envelope ? '予定を取得できませんでした。前回の予定を表示しています。右上の更新で再試行できます。' : '予定を取得できませんでした。通信を確認して、右上の更新で再試行してください。';
  } finally {
    if (request === sequence && root === view && currentWeek === start && view.isConnected) { loading = false; paint(); }
  }
}

function closeDetail() { dialog?.remove(); dialog = null; }
function openDetail(event) {
  if (!event) return;
  closeDetail();
  const lastDay = event.end ? addDaysYmd(event.end, -1) : event.start;
  const time = event.all_day ? `${event.start}${lastDay !== event.start ? ' 〜 ' + lastDay : ''}（終日）` : `${event.start} 〜 ${event.end}`;
  dialog = document.createElement('div');
  dialog.className = 'modal-backdrop weekly-event-dialog';
  dialog.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-labelledby="weekly-detail-title"><header id="weekly-detail-title">${escape(event.summary || '（無題）')}</header><div class="modal-body"><p class="weekly-detail-time">${escape(time)}</p><p>${escape(event.calendar_label || '')}</p>${event.location?`<p>場所：${escape(event.location)}</p>`:''}</div><footer><button id="weekly-detail-close" class="btn-primary" type="button">閉じる</button></footer></section>`;
  document.body.append(dialog);
  dialog.querySelector('#weekly-detail-close').addEventListener('click', closeDetail);
  dialog.addEventListener('click', event => { if (event.target === dialog) closeDetail(); });
}

// The sibling pane may refresh this week's shared read-only cache.
export function refreshWeeklyFromCache(){
  if(!root?.isConnected||dialog)return false;
  try{const latest=repository.load(currentWeek);if(!latest)return false;envelope=latest;paint();return true;}
  catch{return false;}
}
