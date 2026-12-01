const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../web/js/service.js');

const NIL = { sub: 'u-nil', email: 'nil@example.com', name: 'Nil' };
const MAR = { sub: 'u-mar', email: 'marian@example.com', name: 'Marian' };
const SAB = { sub: 'u-sab', email: 'sabrina@example.com', name: 'Sabrina' };

// 2026-12-01 09:00 in Chicago (UTC-6) = 15:00Z
async function setup(startIso = '2026-12-01T15:00:00Z', assistant) {
  let t = Date.parse(startIso);
  const sent = [];
  const db = S.memoryDb();
  const svc = S.createService({ db, now: () => t, notify: async (subs, p) => sent.push({ subs, ...p }), assistant });
  await svc.ensureSeed({ people: [
    { email: NIL.email, name: 'Nil', role: 'parent' }, { email: MAR.email, name: 'Marian', role: 'parent' }, { email: SAB.email, name: 'Sabrina', role: 'caregiver' }] });
  for (const u of [NIL, MAR, SAB]) await svc.me(u);
  t += 60000;
  return { svc, db, sent, advance: (ms) => { t += ms; }, setTime: (iso) => { t = Date.parse(iso); } };
}
const swim = { title: 'Swim', date: '2026-12-02', start: '16:00', end: '17:00', tags: ['jishu'] };

test('seed claims invites into one household with roles', async () => {
  const { svc } = await setup();
  const me = await svc.me(SAB);
  assert.deepEqual(me.groups, [{ gid: 'home', name: 'Home', role: 'caregiver', myName: 'Sabrina' }]);
  const b = await svc.bootstrap(NIL, 'home');
  assert.equal(b.members.length, 3);
  await assert.rejects(svc.bootstrap({ sub: 'stranger' }, 'home'), /not in this calendar/);
});

test('someone added to the setup after the first start still gets invited, once', async () => {
  const db = S.memoryDb();
  const svc = S.createService({ db, now: () => Date.parse('2026-12-01T15:00:00Z'), notify: async () => {} });
  const two = [{ email: NIL.email, name: 'Nil', role: 'parent' }, { email: MAR.email, name: 'Marian', role: 'parent' }];
  assert.equal(await svc.ensureSeed({ people: two }), true);
  await svc.me(NIL);
  assert.deepEqual((await svc.me(SAB)).groups, []);
  assert.equal(await svc.ensureSeed({ people: [...two, { email: 'Sabrina@Example.com', name: 'Sabrina', role: 'caregiver' }] }), false);
  assert.deepEqual((await svc.me(SAB)).groups, [{ gid: 'home', name: 'Home', role: 'caregiver', myName: 'Sabrina' }]);
  assert.equal((await svc.bootstrap(NIL, 'home')).members.length, 2); // Nil and Sabrina; Marian hasn't signed in yet
  await svc.ensureSeed({ people: [...two, { email: SAB.email, name: 'Sabrina', role: 'caregiver' }] });
  assert.deepEqual(await db.listInvites(SAB.email), []); // not invited a second time
});

test('Family is added to a calendar made before it existed, once, and keeps the old people', async () => {
  const db = S.memoryDb();
  const svc = S.createService({ db, now: () => Date.parse('2026-12-01T15:00:00Z'), notify: async () => {} });
  const people = [{ email: NIL.email, name: 'Nil', role: 'parent' }];
  await db.putSys('SEEDED', { at: 'before' });
  await db.putGroup({ gid: 'home', name: 'Home', tz: 'America/Chicago', settings: {},
    tags: S.DEFAULT_TAGS.filter((t) => t.id !== 'family').map((t) => (t.id === 'jishu' ? { ...t, label: 'Jishu B' } : t)) });
  await svc.ensureSeed({ people });
  let tags = (await db.getGroup('home')).tags;
  assert.deepEqual(tags.map((t) => t.id), ['jishu', 'bishu', 'kids', 'sabrina', 'parents', 'family']);
  assert.equal(tags[0].label, 'Jishu B'); // edits kept
  await db.putGroup({ ...(await db.getGroup('home')), tags: tags.filter((t) => t.id !== 'family') });
  await svc.ensureSeed({ people });
  tags = (await db.getGroup('home')).tags;
  assert.equal(tags.some((t) => t.id === 'family'), false); // removed later: stays removed
  await svc.me(NIL);
  await svc.createEvent(NIL, 'home', { title: 'Zoo', date: '2026-12-05', allDay: true, tags: ['family'] }).then(
    () => assert.fail('family was removed'), (e) => assert.match(e.message, /Pick who it is for/));
});

test('Sabrina can ask Claude: her events are drafts for the parents, and she sees them as normal', async () => {
  const assistant = { propose: async (ctx) => {
    assert.equal(ctx.userName, 'Sabrina');
    return { summary: 'Added picture day', changes: [{ action: 'create', eventId: null, title: 'Picture day', date: '2026-12-09', endDate: null,
      allDay: true, start: null, end: null, tags: ['jishu'], repeatFreq: null, repeatUntil: null, location: null, notes: null, headsUpMinutes: null }] };
  } };
  const { svc, sent } = await setup(undefined, assistant);
  const r = await svc.runAssistant(SAB, 'home', { text: 'Jishu picture day Dec 9' });
  assert.equal(r.applied.length, 1);
  assert.equal(r.applied[0].event.draft, undefined); // shaped for Sabrina
  const id = r.applied[0].event.id;
  assert.equal((await svc.bootstrap(NIL, 'home')).events.find((e) => e.id === id).draft, true);
  assert.equal(sent.find((s) => s.subs[0] === 'u-nil').title, 'Draft to review: Picture day');
  assert.equal(sent.some((s) => s.subs[0] === 'u-sab'), false); // not alerted about her own note
});

test('parent adds event: others alerted, default heads-up 60', async () => {
  const { svc, sent } = await setup();
  const ev = await svc.createEvent(NIL, 'home', swim);
  assert.equal(ev.headsUp, 60);
  assert.deepEqual(sent.map((s) => s.subs[0]).sort(), ['u-mar', 'u-sab']);
  assert.equal(sent.find((s) => s.subs[0] === 'u-sab').title, 'New: Swim');
});

test('Sabrina adds personal or kids events only, no approval, parents alerted', async () => {
  const { svc, sent } = await setup();
  await assert.rejects(svc.createEvent(SAB, 'home', { ...swim, tags: ['parents'] }), /personal or for the kids/);
  const ev = await svc.createEvent(SAB, 'home', { title: 'Need the car', date: '2026-12-03', allDay: true, tags: ['sabrina'] });
  assert.equal(ev.draft, undefined); // shaped: Sabrina never sees draft fields
  const b = await svc.bootstrap(NIL, 'home');
  assert.equal(b.events[0].draft, false);
  assert.deepEqual(b.unseen, [ev.id]); // pops up for parents to review
  assert.deepEqual(sent.map((s) => s.subs[0]).sort(), ['u-mar', 'u-nil']);
});

test('Sabrina can only change her own entries', async () => {
  const { svc } = await setup();
  const p = await svc.createEvent(NIL, 'home', swim);
  await assert.rejects(svc.updateEvent(SAB, 'home', p.id, { title: 'x' }), /Only the person/);
  const own = await svc.createEvent(SAB, 'home', { title: 'Off early', date: '2026-12-04', start: '15:00', tags: ['sabrina'] });
  const up = await svc.updateEvent(SAB, 'home', own.id, { start: '14:00' });
  assert.equal(up.start, '14:00');
});

test('Claude drafts: parents see draft label, Sabrina sees a normal event with an alert', async () => {
  const assistant = { propose: async (ctx) => {
    assert.equal(ctx.tz, 'America/Chicago');
    assert.equal(ctx.today, '2026-12-01');
    return { summary: 'Added early release', changes: [{ action: 'create', eventId: null, title: 'Early release', date: '2026-12-11', endDate: null,
      allDay: false, start: '12:30', end: null, tags: ['jishu'], repeatFreq: null, repeatUntil: null, location: null, notes: null, headsUpMinutes: null }] };
  } };
  const { svc, sent } = await setup(undefined, assistant);
  const r = await svc.runAssistant(NIL, 'home', { text: 'Jishu early release Dec 11 12:30' });
  assert.equal(r.applied.length, 1);
  const id = r.applied[0].event.id;
  const sab = await svc.bootstrap(SAB, 'home');
  const sabEv = sab.events.find((e) => e.id === id);
  assert.equal(sabEv.draft, undefined);
  assert.deepEqual(sab.unseen, [id]);
  assert.equal(sent.find((s) => s.subs[0] === 'u-sab').title, 'New: Early release');
  assert.equal(sent.find((s) => s.subs[0] === 'u-mar').title, 'Draft to review: Early release');
  const nil = await svc.bootstrap(NIL, 'home');
  assert.equal(nil.events.find((e) => e.id === id).draft, true);
  // Approving does not re-alert Sabrina.
  const before = sent.length;
  await svc.approve(MAR, 'home', [id]);
  assert.equal(sent.length, before);
  assert.equal((await svc.bootstrap(NIL, 'home')).events.find((e) => e.id === id).draft, false);
});

test('Claude cancellation waits for a parent; Sabrina still sees the event', async () => {
  let target;
  const assistant = { propose: async () => ({ summary: '', changes: [{ action: 'delete', eventId: target }] }) };
  const { svc, sent } = await setup(undefined, assistant);
  target = (await svc.createEvent(NIL, 'home', swim)).id;
  sent.length = 0;
  await svc.runAssistant(NIL, 'home', { text: 'swim is cancelled' });
  assert.ok(sent.every((s) => s.subs[0] !== 'u-sab'));
  assert.ok((await svc.bootstrap(SAB, 'home')).events.some((e) => e.id === target && !e.deleted));
  await svc.approve(NIL, 'home', target);
  const ev = (await svc.bootstrap(SAB, 'home')).events.find((e) => e.id === target);
  assert.equal(ev.deleted, true);
  assert.ok(sent.some((s) => s.subs[0] === 'u-sab' && s.title === 'Cancelled: Swim'));
});

test('seen tracking: parents see whether Sabrina has seen a change', async () => {
  const { svc } = await setup();
  const ev = await svc.createEvent(NIL, 'home', swim);
  let b = await svc.bootstrap(MAR, 'home');
  assert.equal(b.seenBy[ev.id]['u-sab'], 'not-seen');
  await svc.markSeen(SAB, 'home', [ev.id]);
  b = await svc.bootstrap(MAR, 'home');
  assert.equal(b.seenBy[ev.id]['u-sab'], 'seen');
  await svc.updateEvent(NIL, 'home', ev.id, { start: '16:30', end: '17:30' });
  b = await svc.bootstrap(MAR, 'home');
  assert.equal(b.seenBy[ev.id]['u-sab'], 'not-seen');
  const s = await svc.bootstrap(SAB, 'home');
  assert.equal(s.events.find((e) => e.id === ev.id).changeNote, 'Time now 4:30 PM to 5:30 PM');
});

test('editing one day of a repeating class', async () => {
  const { svc } = await setup();
  const ev = await svc.createEvent(NIL, 'home', { ...swim, repeat: { freq: 'weekly', until: null } });
  const one = await svc.updateEvent(NIL, 'home', ev.id, { start: '17:00', end: '18:00' }, { scope: 'one', occurrence: '2026-12-09' });
  assert.equal(one.date, '2026-12-09');
  assert.equal(one.repeat, null);
  assert.match(one.changeNote, /Wed, Dec 9 only/);
  const b = await svc.bootstrap(NIL, 'home');
  assert.deepEqual(b.events.find((e) => e.id === ev.id).exdates, ['2026-12-09']);
  await svc.deleteEvent(NIL, 'home', ev.id, { scope: 'one', occurrence: '2026-12-16' });
  const after = (await svc.bootstrap(SAB, 'home')).events.find((e) => e.id === ev.id);
  assert.deepEqual(after.exdates, ['2026-12-09', '2026-12-16']);
  assert.equal(after.changeNote, 'Cancelled on Wed, Dec 16');
});

test('tick: heads-up to Sabrina once, 60 min before, in Chicago time', async () => {
  const { svc, sent, setTime } = await setup();
  await svc.createEvent(NIL, 'home', swim); // Dec 2 16:00 Chicago = 22:00Z
  sent.length = 0;
  setTime('2026-12-02T20:55:00Z'); await svc.tick();
  assert.equal(sent.filter((s) => s.kind === 'heads-up').length, 0);
  setTime('2026-12-02T21:00:00Z'); await svc.tick();
  setTime('2026-12-02T21:05:00Z'); await svc.tick();
  const hu = sent.filter((s) => s.kind === 'heads-up');
  assert.equal(hu.length, 1);
  assert.deepEqual(hu[0].subs, ['u-sab']);
  assert.equal(hu[0].title, 'Swim at 4 PM');
});

test('tick: all-day heads-up at 7 AM; none when heads-up is off', async () => {
  const { svc, sent, setTime } = await setup();
  await svc.createEvent(NIL, 'home', { title: 'No school', date: '2026-12-04', allDay: true, tags: ['kids'] });
  await svc.createEvent(NIL, 'home', { title: 'Quiet', date: '2026-12-04', start: '08:00', tags: ['kids'], headsUp: null });
  setTime('2026-12-04T13:00:00Z'); await svc.tick(); // 7:00 Chicago
  const hu = sent.filter((s) => s.kind === 'heads-up');
  assert.deepEqual(hu.map((h) => h.title), ['Today: No school']);
});

test('tick: draft reminders go to both parents at 9, 1 and 6 only when drafts exist', async () => {
  const assistant = { propose: async () => ({ changes: [{ action: 'create', title: 'Picture day', date: '2026-12-10', allDay: true, tags: ['jishu'] }] }) };
  const { svc, sent, setTime } = await setup('2026-12-01T14:00:00Z', assistant);
  setTime('2026-12-01T15:05:00Z'); await svc.tick();
  assert.equal(sent.filter((s) => s.kind === 'drafts').length, 0);
  await svc.runAssistant(NIL, 'home', { text: 'picture day' });
  setTime('2026-12-01T15:10:00Z'); await svc.tick(); // 9:10 Chicago
  setTime('2026-12-01T15:15:00Z'); await svc.tick();
  const dr = sent.filter((s) => s.kind === 'drafts');
  assert.equal(dr.length, 1);
  assert.deepEqual(dr[0].subs.sort(), ['u-mar', 'u-nil']);
});

test("tick: parents nudged when Sabrina hasn't seen a change to something soon", async () => {
  const { svc, sent, setTime } = await setup('2026-12-02T15:00:00Z');
  const ev = await svc.createEvent(NIL, 'home', swim); // today 4 PM
  await svc.createEvent(NIL, 'home', { ...swim, title: 'Far away', date: '2027-01-20' });
  setTime('2026-12-02T15:20:00Z'); await svc.tick();
  assert.equal(sent.filter((s) => s.kind === 'unseen').length, 0);
  setTime('2026-12-02T15:35:00Z'); await svc.tick();
  setTime('2026-12-02T15:40:00Z'); await svc.tick();
  const un = sent.filter((s) => s.kind === 'unseen');
  assert.equal(un.length, 1);
  assert.equal(un[0].eventId, ev.id);
  assert.equal(un[0].title, "Sabrina hasn't seen: Swim");
});

test('validation messages', async () => {
  const { svc } = await setup();
  await assert.rejects(svc.createEvent(NIL, 'home', { ...swim, title: ' ' }), /Add a title/);
  await assert.rejects(svc.createEvent(NIL, 'home', { ...swim, start: '25:00' }), /start time/);
  await assert.rejects(svc.createEvent(NIL, 'home', { ...swim, tags: [] }), /who it is for/);
});

test('zonedToMs handles daylight saving', () => {
  assert.equal(new Date(S.zonedToMs('2027-03-14', '09:00', 'America/Chicago')).toISOString(), '2027-03-14T14:00:00.000Z');
  assert.equal(new Date(S.zonedToMs('2026-12-01', '09:00', 'America/Chicago')).toISOString(), '2026-12-01T15:00:00.000Z');
});

test('photos: parents set faces and the family photo, everyone sees them', async () => {
  const { svc } = await setup();
  const jpg = 'data:image/jpeg;base64,' + 'A'.repeat(200);
  await assert.rejects(svc.setPhoto(SAB, 'home', 'jishu', jpg), /only/i);
  await assert.rejects(svc.setPhoto(NIL, 'home', 'nobody', jpg), /Unknown photo/);
  await assert.rejects(svc.setPhoto(NIL, 'home', 'jishu', 'data:text/html;base64,PGI+'), /not a photo/);
  await assert.rejects(svc.setPhoto(NIL, 'home', 'jishu', 'data:image/jpeg;base64,' + 'A'.repeat(400000)), /too big/);
  const r = await svc.setPhoto(NIL, 'home', 'jishu', jpg);
  await svc.setPhoto(MAR, 'home', 'cover', jpg);
  const b = await svc.bootstrap(SAB, 'home');
  assert.deepEqual(Object.keys(b.photos).sort(), ['cover', 'jishu']);
  assert.equal(b.photos.jishu, r.v);
  const p = await svc.getPhotos(SAB, 'home');
  assert.equal(p.photos.jishu.data, jpg);
  await svc.setPhoto(NIL, 'home', 'jishu', null);
  assert.deepEqual(Object.keys((await svc.bootstrap(NIL, 'home')).photos), ['cover']);
});
