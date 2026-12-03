'use strict';
// Read-only weekly Calendar handler in a synthetic VM: no Google or record access.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const code=fs.readFileSync(path.join(root,'gas/Code.gs'),'utf8');
function fixture({events={},fail=[],missing=[],serializeFailure=[]}={}){
 const calls=[],writes=[],warnings=[];
 const blocked=()=>{writes.push('forbidden');throw Error('weekly API must be read-only');};
 const format=(date,zone,pattern)=>{assert.equal(zone,'Asia/Tokyo');const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);const p=Object.fromEntries(parts.map(part=>[part.type,part.value]));return p.year+'-'+p.month+'-'+p.day+(pattern==='yyyy-MM-dd HH:mm'?' '+p.hour+':'+p.minute:'');};
 const event=source=>({isAllDayEvent:()=>!!source.all_day,getAllDayStartDate:()=>new Date(source.start+'T00:00:00+09:00'),getAllDayEndDate:()=>new Date(source.end+'T00:00:00+09:00'),getStartTime:()=>new Date(source.start),getEndTime:()=>new Date(source.end),getId:()=>source.id,getTitle:()=>{if(source.bad)throw Error('synthetic event access failure');return source.summary;},getLocation:()=>source.location});
 let definitions;
 const context={console:{warn:message=>warnings.push(String(message)),error:()=>{}},Utilities:{formatDate:format},CalendarApp:{getCalendarById(id){const index=definitions.findIndex(def=>def.id===id);calls.push({method:'getCalendarById',index});if(missing.includes(index))return null;return{getEvents(start,end){calls.push({method:'getEvents',index,start:new Date(start).toISOString(),end:new Date(end).toISOString()});if(fail.includes(index))throw Error('synthetic read denied');return(events[index]||[]).map(event);},getEventsForDay(){throw Error('weekly must not query 7 individual days');},createEvent:blocked,deleteEvent:blocked};}},SpreadsheetApp:{openById:blocked},DriveApp:{getFileById:blocked},ContentService:{MimeType:{JSON:'json'},createTextOutput(text){return{text,setMimeType(){return this;}};}}};
 vm.createContext(context);vm.runInContext(code,context);const modulePath=path.join(root,'gas/Weekly.gs');if(fs.existsSync(modulePath))vm.runInContext(fs.readFileSync(modulePath,'utf8'),context);definitions=vm.runInContext('CALENDAR_DEFS',context);
 const get=date=>JSON.parse(context.doGet({parameter:{type:'calendar_week',date}}).text);
 return{get,calls,writes,warnings,definitions};
}
const ok=result=>{assert.equal(result.ok,true,result.error);return result.data;};
test('weekly entry point queries each configured calendar once using a Sunday-to-Sunday JST window',()=>{
 const f=fixture();const data=ok(f.get('2026-12-03'));assert.equal(data.week_start,'2026-11-29');assert.deepEqual(data.events,[]);assert.equal(data.calendar_status.length,9);assert(data.calendar_status.every(status=>status.ok===true));
 assert.equal(f.calls.filter(call=>call.method==='getEvents').length,9);for(const call of f.calls.filter(call=>call.method==='getEvents')){assert.equal(call.start,'2026-11-28T15:00:00.000Z');assert.equal(call.end,'2026-12-05T15:00:00.000Z');}
 assert.deepEqual(f.writes,[]);
});
test('Sunday and Saturday stay in the same week while the next Sunday advances exactly one week',()=>{
 for(const [date,start]of[['2026-11-29','2026-11-29'],['2026-12-05','2026-11-29'],['2026-12-06','2026-12-06'],['2027-01-01','2026-12-27'],['2028-02-29','2028-02-27']])assert.equal(ok(fixture().get(date)).week_start,start);
});
test('invalid or nonexistent dates fail before any calendar or record access',()=>{
 for(const date of['','2026-02-29','2026-02-30','2026-13-01','2026-00-01','2026-01-00','2026-1-01','2026-01-01T00:00:00Z','not-a-date']){const f=fixture(),result=f.get(date);assert.equal(result.ok,false,date);assert.match(result.error,/YYYY-MM-DD|date/i);assert.deepEqual(f.calls,[]);assert.deepEqual(f.writes,[]);}
});
test('timed events keep JST timestamps, recurring occurrences and cross-week boundaries without flattening to the queried day',()=>{
 const seed=[{id:'series-id',start:'2026-11-29T23:30:00+09:00',end:'2026-11-30T01:15:00+09:00',summary:'Synthetic overnight',location:'Room A'},{id:'series-id',start:'2026-12-01T09:00:00+09:00',end:'2026-12-01T10:00:00+09:00',summary:'Synthetic recurrence'},{id:'across',start:'2026-11-28T22:00:00+09:00',end:'2026-12-07T01:00:00+09:00',summary:'Synthetic spanning week'}];
 const f=fixture({events:{0:seed}}),data=ok(f.get('2026-12-03'));assert.equal(data.events.length,3);assert.equal(data.events.filter(event=>event.id==='series-id').length,2);const night=data.events.find(event=>event.location==='Room A');assert.equal(night.start,'2026-11-29 23:30');assert.equal(night.end,'2026-11-30 01:15');assert.equal(night.calendar_id,f.definitions[0].id);assert.equal(night.calendar_label,f.definitions[0].label);assert.equal(data.events.find(event=>event.id==='across').start,'2026-11-28 22:00');assert.deepEqual(f.writes,[]);
});
test('multi-day all-day events retain their exclusive end and exact titles/location',()=>{
 const f=fixture({events:{1:[{id:'all-day',all_day:true,start:'2026-11-30',end:'2026-12-03',summary:'<Synthetic> & notes',location:'Synthetic place'}],0:[{id:'timed',start:'2026-12-01T09:00:00+09:00',end:'2026-12-01T09:30:00+09:00'}]}}),data=ok(f.get('2026-12-01'));const event=data.events[0];assert.equal(event.id,'all-day');assert.equal(event.start,'2026-11-30');assert.equal(event.end,'2026-12-03');assert.equal(event.all_day,true);assert.equal(event.summary,'<Synthetic> & notes');assert.equal(event.location,'Synthetic place');assert.equal(data.events[1].summary,'');assert.equal(data.events[1].location,'');
});
test('failed and inaccessible calendars are reported individually while successful calendars still return events',()=>{
 const f=fixture({fail:[2],missing:[4],events:{0:[{id:'good',start:'2026-12-01T09:00:00+09:00',end:'2026-12-01T10:00:00+09:00'}]}}),data=ok(f.get('2026-12-01'));assert.equal(data.events.length,1);assert.equal(data.calendar_status.length,9);assert.deepEqual(data.calendar_status.filter(status=>!status.ok).map(status=>status.calendar_id),[f.definitions[2].id,f.definitions[4].id]);assert(data.calendar_status.every(status=>typeof status.label==='string'));assert.deepEqual(f.writes,[]);
});
test('an event serialization error discards only that incomplete calendar result, and total failure is explicit',()=>{
 const f=fixture({events:{0:[{id:'partial',start:'2026-12-01T09:00:00+09:00',end:'2026-12-01T10:00:00+09:00'},{id:'bad',start:'2026-12-01T10:00:00+09:00',end:'2026-12-01T11:00:00+09:00',bad:true}]}}),data=ok(f.get('2026-12-01'));assert.equal(data.events.length,0);assert.equal(data.calendar_status[0].ok,false);
 const total=ok(fixture({fail:[0,1,2,3,4,5,6,7,8]}).get('2026-12-01'));assert.equal(total.calendar_status.filter(status=>!status.ok).length,9);assert.deepEqual(total.events,[]);
});
