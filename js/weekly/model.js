// Civil calendar arithmetic is independent of the browser timezone and DST.
const DAY=86400000;
function dayNumber(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw new Error('日付を確認してください。');
  const [y,m,d]=value.split('-').map(Number),date=new Date(0);date.setUTCHours(0,0,0,0);date.setUTCFullYear(y,m-1,d);
  if(date.getUTCFullYear()!==y||date.getUTCMonth()!==m-1||date.getUTCDate()!==d)throw new Error('日付を確認してください。');
  return date.getTime();
}
const ymd=time=>new Date(time).toISOString().slice(0,10);
export function weekStart(date){const day=dayNumber(date);return ymd(day-new Date(day).getUTCDay()*DAY);}
export function weekDates(date){const start=dayNumber(weekStart(date));return Array.from({length:7},(_,i)=>ymd(start+i*DAY));}
export function japanToday(date=new Date()){
  const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
  const fields=Object.fromEntries(parts.map(x=>[x.type,x.value]));return `${fields.year}-${fields.month}-${fields.day}`;
}
function minutes(value){
  const m=typeof value==='string'&&value.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?$/);
  if(!m||+m[2]>23||+m[3]>59)return null;
  try{return dayNumber(m[1])/60000+(+m[2])*60+(+m[3]);}catch{return null;}
}
function assignLanes(rows){
  rows.sort((a,b)=>a.startMinute-b.startMinute||b.endMinute-a.endMinute||String(a.calendar_id).localeCompare(String(b.calendar_id))||String(a.id).localeCompare(String(b.id)));
  let group=[],ends=[],groupEnd=-1;
  const finish=()=>{for(const row of group)row.lanes=ends.length;group=[];ends=[];groupEnd=-1;};
  for(const row of rows){
    if(group.length&&row.startMinute>=groupEnd)finish();
    const end=Math.min(1440,Math.max(row.endMinute,row.startMinute+22.5)); // matches the 18px readable block at 48px/hour
    let lane=ends.findIndex(time=>time<=row.startMinute);if(lane<0)lane=ends.length;
    row.lane=lane;ends[lane]=end;groupEnd=Math.max(groupEnd,end);group.push(row);
  }
  finish();return rows;
}
export function layoutWeek(events,date){
  const days=weekDates(date).map(date=>({date,allDay:[],timed:[]})),seen=new Set();
  for(const event of Array.isArray(events)?events:[]){
    if(!event||typeof event.calendar_id!=='string'||typeof event.id!=='string')continue;
    const key=JSON.stringify([event.calendar_id,event.id,event.start,event.end,!!event.all_day]);if(seen.has(key))continue;seen.add(key);
    if(event.all_day){
      let start,end;try{start=dayNumber(event.start);end=event.end?dayNumber(event.end):start+DAY;}catch{continue;}
      if(end<=start)continue;
      for(const day of days){const at=dayNumber(day.date);if(start<at+DAY&&end>at)day.allDay.push({...event});}
    }else{
      const start=minutes(event.start),end=event.end?minutes(event.end):start===null?null:start+30;
      if(start===null||end===null||end<=start)continue;
      for(const day of days){const at=dayNumber(day.date)/60000;if(start<at+1440&&end>at)day.timed.push({...event,startMinute:Math.max(0,start-at),endMinute:Math.min(1440,end-at)});}
    }
  }
  for(const day of days){assignLanes(day.timed);day.allDay.sort((a,b)=>String(a.calendar_label).localeCompare(String(b.calendar_label))||String(a.summary).localeCompare(String(b.summary)));}
  return days;
}
