// Weekly Calendar is a read-only module. Existing daily/record APIs stay intact.
// getEvents uses an exclusive end and includes events crossing the window:
// https://developers.google.com/apps-script/reference/calendar/calendar#getEvents(Date,Date)
function weeklyWindow_(dateYmd) {
  if (typeof dateYmd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) {
    throw new Error('date required (YYYY-MM-DD)');
  }
  const target = new Date(dateYmd + 'T00:00:00+09:00');
  if (!Number.isFinite(target.getTime()) || Utilities.formatDate(target, 'Asia/Tokyo', 'yyyy-MM-dd') !== dateYmd) {
    throw new Error('Invalid date (YYYY-MM-DD)');
  }
  // Use the JST civil weekday, independent of the server's local timezone.
  const weekday = new Date(target.getTime() + 9 * 60 * 60 * 1000).getUTCDay();
  const start = new Date(target.getTime() - weekday * 86400000);
  return {start:start, end:new Date(start.getTime() + 7 * 86400000), week_start:Utilities.formatDate(start, 'Asia/Tokyo', 'yyyy-MM-dd')};
}

function pullCalendarWeek(dateYmd) {
  const window = weeklyWindow_(dateYmd);
  const events = [], status = [];
  for (let i = 0; i < CALENDAR_DEFS.length; i++) {
    const def = CALENDAR_DEFS[i];
    try {
      const calendar = CalendarApp.getCalendarById(def.id);
      if (!calendar) throw new Error('Calendar unavailable');
      // Fetch each calendar once for the whole week, rather than 7 daily calls.
      const raw = calendar.getEvents(window.start, window.end);
      const complete = [];
      for (let j = 0; j < raw.length; j++) {
        const event = raw[j], allDay = event.isAllDayEvent();
        const pattern = allDay ? 'yyyy-MM-dd' : 'yyyy-MM-dd HH:mm';
        const start = allDay ? event.getAllDayStartDate() : event.getStartTime();
        const end = allDay ? event.getAllDayEndDate() : event.getEndTime();
        complete.push({
          id:event.getId(), calendar_id:def.id, calendar_label:def.label,
          start:Utilities.formatDate(start, 'Asia/Tokyo', pattern),
          end:Utilities.formatDate(end, 'Asia/Tokyo', pattern),
          all_day:allDay, summary:event.getTitle() || '', location:event.getLocation() || '',
        });
      }
      // A failed event conversion must not masquerade as a complete calendar.
      for (let j = 0; j < complete.length; j++) events.push(complete[j]);
      status.push({calendar_id:def.id, label:def.label, ok:true});
    } catch (_) {
      status.push({calendar_id:def.id, label:def.label, ok:false});
      console.warn('Weekly calendar fetch failed: ' + def.id);
    }
  }
  events.sort((a,b) => {
    if (a.all_day !== b.all_day) return a.all_day ? -1 : 1;
    return String(a.start).localeCompare(String(b.start)) || String(a.end).localeCompare(String(b.end))
      || String(a.calendar_id).localeCompare(String(b.calendar_id)) || String(a.id).localeCompare(String(b.id));
  });
  return {week_start:window.week_start, events:events, calendar_status:status};
}
