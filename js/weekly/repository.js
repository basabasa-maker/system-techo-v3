// A read-only Calendar cache. Never shares keys with authored records or daily.
import * as gas from '../gas-client.js';
import {weekStart} from './model.js';
const clone=value=>JSON.parse(JSON.stringify(value));
const PREFIX='sth_v3_calendar_week_';
function validate(value,start){
  if(!value||value.week_start!==start||!Array.isArray(value.events)||!Array.isArray(value.calendar_status)||!value.calendar_status.length)throw new Error('週間予定の取得結果を確認できません。');
  const ids=new Set();
  for(const calendar of value.calendar_status){if(!calendar||typeof calendar.calendar_id!=='string'||!calendar.calendar_id||typeof calendar.ok!=='boolean'||ids.has(calendar.calendar_id))throw new Error('カレンダーの取得状況を確認できません。');ids.add(calendar.calendar_id);}
  for(const event of value.events){if(!event||typeof event.id!=='string'||!ids.has(event.calendar_id)||typeof event.start!=='string'||typeof event.end!=='string'||typeof event.all_day!=='boolean')throw new Error('週間予定の形式を確認できません。');}
  return value;
}
export function createWeeklyRepository({storage=globalThis.localStorage,pull=date=>gas.pullCalendarWeek(date),now=()=>new Date()}={}){
  const generations=new Map();
  function load(date){const start=weekStart(date),raw=storage.getItem(PREFIX+start);if(!raw)return null;try{return clone(validate(JSON.parse(raw),start));}catch{throw new Error('保存済みの週間予定を確認できません。既存の記録は変更していません。');}}
  async function refresh(date){
    const start=weekStart(date),generation=(generations.get(start)||0)+1;generations.set(start,generation);
    const incoming=clone(validate(await pull(start),start));
    if(generations.get(start)!==generation)return load(start)||incoming;
    const previous=load(start),succeeded=new Set(incoming.calendar_status.filter(c=>c.ok).map(c=>c.calendar_id));
    const failed=new Set(incoming.calendar_status.filter(c=>!c.ok).map(c=>c.calendar_id));
    const cached=(previous?.events||[]).filter(event=>failed.has(event.calendar_id));
    const result={...incoming,events:[...incoming.events.filter(event=>succeeded.has(event.calendar_id)),...cached],updated_at:now().toISOString(),cached_calendars:incoming.calendar_status.filter(c=>!c.ok&&(previous?.calendar_status.some(p=>p.calendar_id===c.calendar_id&&p.ok)||previous?.cached_calendars?.includes(c.calendar_id))).map(c=>c.calendar_id)};
    storage.setItem(PREFIX+start,JSON.stringify(result));return clone(result);
  }
  return {load,refresh};
}
