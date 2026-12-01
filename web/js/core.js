/* Family Calendar core: dates, recurring events, .ics export.
   No DOM access here, so it runs in the browser and in Node tests. */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const pad = (n) => String(n).padStart(2, '0');

  function toNum(s) {
    const [y, m, d] = s.split('-').map(Number);
    return Math.round(Date.UTC(y, m - 1, d) / DAY);
  }
  function fromNum(n) {
    const d = new Date(n * DAY);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
  function parts(s) {
    const [y, m, d] = s.split('-').map(Number);
    return { y, m, d };
  }
  const ymd = (y, m, d) => y + '-' + pad(m) + '-' + pad(d);
  const addDays = (s, n) => fromNum(toNum(s) + n);
  const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const weekday = (s) => (toNum(s) + 4) % 7; // 1970-01-01 was a Thursday; 0 = Sunday
  function todayStr(now) {
    const d = now || new Date();
    return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  const FREQS = ['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'yearly'];

  // How many days an event covers after its start day (0 for a one-day event).
  function span(ev) {
    if (ev.allDay && ev.endDate && ev.endDate > ev.date) return toNum(ev.endDate) - toNum(ev.date);
    return 0;
  }

  /* Start dates of every occurrence of ev that overlaps [from, to] (inclusive, 'YYYY-MM-DD'). */
  function occurrenceStarts(ev, from, to) {
    const freq = (ev.repeat && ev.repeat.freq) || 'none';
    const until = ev.repeat && ev.repeat.until;
    const ex = new Set(ev.exdates || []);
    const sp = span(ev);
    const start = toNum(ev.date);
    const lo = Math.max(start, toNum(from) - sp);
    let hi = toNum(to);
    if (until) hi = Math.min(hi, toNum(until));
    const out = [];
    if (hi < lo) return out;
    const push = (n) => {
      const s = fromNum(n);
      if (!ex.has(s)) out.push(s);
    };

    if (freq === 'none') {
      if (start >= lo && start <= hi) push(start);
    } else if (freq === 'daily' || freq === 'weekdays') {
      for (let n = lo; n <= hi; n++) {
        const wd = (n + 4) % 7;
        if (freq === 'weekdays' && (wd === 0 || wd === 6)) continue;
        push(n);
      }
    } else if (freq === 'weekly' || freq === 'biweekly') {
      const step = freq === 'weekly' ? 7 : 14;
      let n = start + Math.ceil((lo - start) / step) * step;
      for (; n <= hi; n += step) push(n);
    } else if (freq === 'monthly' || freq === 'yearly') {
      const p = parts(ev.date);
      const loP = parts(fromNum(lo));
      // Begin a step before lo's month/year so nothing is skipped, then filter.
      let y = freq === 'monthly' ? loP.y : loP.y - 1;
      let m = freq === 'monthly' ? loP.m - 1 : p.m;
      if (m < 1) { m = 12; y -= 1; }
      for (let i = 0; i < 2000; i++) {
        if (freq === 'monthly' && (y < p.y || (y === p.y && m < p.m))) { /* before series start */ }
        else if (p.d <= daysInMonth(y, m)) { // months without that day are skipped, like most calendars
          const n = toNum(ymd(y, m, p.d));
          if (n > hi) break;
          if (n >= lo) push(n);
        }
        if (freq === 'monthly') { m += 1; if (m > 12) { m = 1; y += 1; } }
        else y += 1;
        if (toNum(ymd(y, m, 1)) > hi) break;
      }
    }
    return out;
  }

  function sortKey(inst) {
    return inst.date + (inst.ev.allDay ? ' 00' : ' 1' + (inst.ev.start || '00:00')) + inst.ev.title;
  }

  /* All event occurrences overlapping [from, to], sorted. Each has ev, date (start), endDate. */
  function instances(events, from, to, filter) {
    const out = [];
    for (const ev of events) {
      if (filter && !filter(ev)) continue;
      const sp = span(ev);
      for (const d of occurrenceStarts(ev, from, to)) {
        out.push({ ev, date: d, endDate: addDays(d, sp), key: ev.id + '@' + d });
      }
    }
    out.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));
    return out;
  }

  /* Does this instance touch the day? (Multi-day all-day events cover each day.) */
  const covers = (inst, day) => inst.date <= day && inst.endDate >= day;

  /* ---------- .ics export (RFC 5545) ---------- */
  function icsEscape(s) {
    return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }
  function fold(line) {
    // Fold at 75 octets; continuation lines start with a space.
    const bytes = new TextEncoder().encode(line);
    if (bytes.length <= 75) return line;
    const out = [];
    let cur = '';
    let curLen = 0;
    for (const ch of line) {
      const l = new TextEncoder().encode(ch).length;
      if (curLen + l > (out.length ? 74 : 75)) { out.push(cur); cur = ''; curLen = 0; }
      cur += ch; curLen += l;
    }
    out.push(cur);
    return out.join('\r\n ');
  }
  const compact = (s) => s.replace(/-/g, '');
  const timeOf = (t) => t.replace(':', '') + '00';
  function stamp(now) {
    const d = now || new Date();
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' +
      pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
  }
  const RRULES = {
    daily: 'FREQ=DAILY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'FREQ=WEEKLY',
    biweekly: 'FREQ=WEEKLY;INTERVAL=2', monthly: 'FREQ=MONTHLY', yearly: 'FREQ=YEARLY',
  };

  function eventToIcs(ev, opts) {
    const o = opts || {};
    const L = ['BEGIN:VEVENT', 'UID:' + ev.id + '@family-calendar', 'DTSTAMP:' + stamp(o.now)];
    if (ev.allDay) {
      L.push('DTSTART;VALUE=DATE:' + compact(ev.date));
      L.push('DTEND;VALUE=DATE:' + compact(addDays(ev.endDate && ev.endDate > ev.date ? ev.endDate : ev.date, 1)));
    } else {
      // Floating local time: the phone shows it in its own time zone.
      L.push('DTSTART:' + compact(ev.date) + 'T' + timeOf(ev.start || '09:00'));
      const endT = ev.end && ev.end > (ev.start || '') ? ev.end : null;
      if (endT) L.push('DTEND:' + compact(ev.date) + 'T' + timeOf(endT));
      else L.push('DURATION:PT1H');
    }
    const freq = ev.repeat && ev.repeat.freq;
    if (freq && RRULES[freq]) {
      let r = 'RRULE:' + RRULES[freq];
      if (ev.repeat.until) r += ';UNTIL=' + compact(ev.repeat.until) + (ev.allDay ? '' : 'T235959');
      L.push(r);
      for (const x of ev.exdates || []) {
        L.push(ev.allDay ? 'EXDATE;VALUE=DATE:' + compact(x) : 'EXDATE:' + compact(x) + 'T' + timeOf(ev.start || '09:00'));
      }
    }
    L.push('SUMMARY:' + icsEscape(ev.title));
    if (ev.location) L.push('LOCATION:' + icsEscape(ev.location));
    const desc = [o.whoText ? 'For: ' + o.whoText : '', ev.notes || ''].filter(Boolean).join('\n');
    if (desc) L.push('DESCRIPTION:' + icsEscape(desc));
    if (ev.headsUp != null && ev.headsUp !== '') {
      L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(ev.title),
        'TRIGGER:-PT' + Number(ev.headsUp) + 'M', 'END:VALARM');
    }
    L.push('END:VEVENT');
    return L;
  }

  function toIcs(events, opts) {
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Family Calendar//EN', 'CALSCALE:GREGORIAN'];
    for (const ev of events) L.push(...eventToIcs(ev, opts && opts.whoFor ? Object.assign({}, opts, { whoText: opts.whoFor(ev) }) : opts));
    L.push('END:VCALENDAR');
    return L.map(fold).join('\r\n') + '\r\n';
  }

  function newId() {
    return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  const api = { toNum, fromNum, parts, ymd, addDays, daysInMonth, weekday, todayStr, span, FREQS,
    occurrenceStarts, instances, covers, toIcs, icsEscape, fold, newId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FCcore = api;
})(typeof window !== 'undefined' ? window : globalThis);
