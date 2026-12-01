const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../web/js/core.js');

test('weekday and date math', () => {
  assert.equal(C.weekday('2026-12-01'), 2); // Tuesday
  assert.equal(C.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(C.daysInMonth(2028, 2), 29);
});

test('weekly repeat with exdate and until', () => {
  const ev = { id: 'a', date: '2026-12-01', repeat: { freq: 'weekly', until: '2026-12-29' }, exdates: ['2026-12-15'] };
  assert.deepEqual(C.occurrenceStarts(ev, '2026-11-01', '2027-02-01'), ['2026-12-01', '2026-12-08', '2026-12-22', '2026-12-29']);
});

test('weekdays, biweekly, monthly skip, yearly', () => {
  assert.deepEqual(C.occurrenceStarts({ date: '2026-12-04', repeat: { freq: 'weekdays' } }, '2026-12-04', '2026-12-08'), ['2026-12-04', '2026-12-07', '2026-12-08']);
  assert.deepEqual(C.occurrenceStarts({ date: '2026-12-01', repeat: { freq: 'biweekly' } }, '2026-12-10', '2027-01-01'), ['2026-12-15', '2026-12-29']);
  assert.deepEqual(C.occurrenceStarts({ date: '2027-01-31', repeat: { freq: 'monthly' } }, '2027-01-01', '2027-05-31'), ['2027-01-31', '2027-03-31', '2027-05-31']);
  assert.deepEqual(C.occurrenceStarts({ date: '2024-12-25', repeat: { freq: 'yearly' } }, '2026-01-01', '2027-12-31'), ['2026-12-25', '2027-12-25']);
});

test('multi-day all-day events overlap the range', () => {
  const ev = { id: 'b', title: 'Break', date: '2026-12-21', endDate: '2027-01-02', allDay: true };
  const inst = C.instances([ev], '2026-12-30', '2026-12-31');
  assert.equal(inst.length, 1);
  assert.ok(C.covers(inst[0], '2026-12-31'));
  assert.ok(!C.covers(inst[0], '2027-01-03'));
});

test('instances are sorted: all-day first, then by time', () => {
  const evs = [
    { id: '1', title: 'B', date: '2026-12-02', start: '15:00' },
    { id: '2', title: 'A', date: '2026-12-02', allDay: true },
    { id: '3', title: 'C', date: '2026-12-02', start: '08:30' },
  ];
  assert.deepEqual(C.instances(evs, '2026-12-02', '2026-12-02').map((i) => i.ev.id), ['2', '3', '1']);
});

test('ics export has rrule, exdate, alarm and folded lines', () => {
  const ics = C.toIcs([{ id: 'x', title: 'Swim, level 2; '.repeat(8), date: '2026-12-01', start: '16:00', end: '17:00',
    repeat: { freq: 'weekly', until: '2027-03-01' }, exdates: ['2026-12-22'], headsUp: 60 }]);
  assert.match(ics, /RRULE:FREQ=WEEKLY;UNTIL=20270301T235959/);
  assert.match(ics, /EXDATE:20261222T160000/);
  assert.match(ics, /TRIGGER:-PT60M/);
  assert.ok(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75));
});
