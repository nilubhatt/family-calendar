/* Family Calendar service: all the rules (who can do what, drafts, alerts,
   heads-ups, reminders). Pure logic over a small async "db" interface, so the
   same code runs in AWS Lambda and in the in-browser preview. */
(function (root) {
  'use strict';

  const core = typeof module !== 'undefined' && module.exports ? require('./core.js') : root.FCcore;
  const { addDays, instances, FREQS, newId } = core;

  /* ---------------- defaults ---------------- */
  const DEFAULTS = {
    tz: 'America/Chicago',
    headsUp: 60, // minutes before a timed event
    allDayAlertTime: '07:00', // heads-up time for all-day events
    draftReminderHours: [9, 13, 18], // local time, to both parents, only when drafts exist
    unseenNudgeMinutes: 30, // tell parents if Sabrina hasn't seen a change after this long
    unseenNudgeWindowHours: 48, // ...and the event is this soon
    tombstoneDays: 14,
    maxPhotoChars: 350000, // about 260 KB; one DynamoDB item holds 400 KB
  };

  const DEFAULT_TAGS = [
    { id: 'jishu', label: 'Jishu', color: '#2563eb', forCaregiver: true, note: 'Jishu, grade 4 at ACM Arapahoe Public School.' },
    { id: 'bishu', label: 'Bishu', color: '#16a34a', forCaregiver: true, note: 'Kabir, called Bishu at home. Toddler classroom at Breckenridge Montessori.' },
    { id: 'kids', label: 'Both kids', color: '#7c3aed', forCaregiver: true, note: 'Both Jishu and Bishu.' },
    { id: 'sabrina', label: 'Sabrina', color: '#ea580c', forCaregiver: true, note: "Sabrina's own plans, like time off, leaving early or needing the car." },
    { id: 'parents', label: 'Nil & Marian', color: '#db2777', forCaregiver: false, note: 'Plans for the two parents, like date nights. Sabrina is with the kids.' },
    { id: 'family', label: 'Family', color: '#0d9488', forCaregiver: false, note: 'All four of us going somewhere together: Nil, Marian, Jishu and Bishu.' },
  ];

  class AppError extends Error {
    constructor(status, message) { super(message); this.status = status; }
  }
  const bad = (m) => new AppError(400, m);
  const forbidden = (m) => new AppError(403, m || 'Not allowed');
  const notFound = (m) => new AppError(404, m || 'Not found');

  /* ---------------- time zone helpers ---------------- */
  const fmtCache = {};
  function tzParts(ms, tz) {
    const f = fmtCache[tz] || (fmtCache[tz] = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
    const p = {};
    for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
  }
  /* Local wall time in tz -> UTC milliseconds. */
  function zonedToMs(date, time, tz) {
    const [y, mo, d] = date.split('-').map(Number);
    const [h, mi] = (time || '00:00').split(':').map(Number);
    const want = Date.UTC(y, mo - 1, d, h, mi);
    let guess = want;
    for (let i = 0; i < 3; i++) {
      const p = tzParts(guess, tz);
      const got = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
      if (got === want) return guess;
      guess += want - got;
    }
    return guess;
  }
  function localNow(ms, tz) {
    const p = tzParts(ms, tz);
    return { date: p.date, time: p.time, minutes: p.h * 60 + p.mi };
  }

  /* ---------------- formatting (shared with the web app) ---------------- */
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtTime(t) {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    return (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? ' AM' : ' PM');
  }
  function fmtDate(s, long) {
    const p = core.parts(s);
    return (long ? WDL : WD)[core.weekday(s)] + ', ' + MO[p.m - 1] + ' ' + p.d;
  }
  function fmtTimeRange(ev) {
    if (ev.allDay) return 'All day';
    return fmtTime(ev.start) + (ev.end ? ' to ' + fmtTime(ev.end) : '');
  }
  function fmtRepeat(ev) {
    const f = ev.repeat && ev.repeat.freq;
    if (!f || f === 'none') return '';
    const wd = WDL[core.weekday(ev.date)];
    const base = { daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every ' + wd, biweekly: 'Every other ' + wd,
      monthly: 'Monthly on the ' + core.parts(ev.date).d + ordinal(core.parts(ev.date).d), yearly: 'Every year' }[f];
    return base + (ev.repeat.until ? ' until ' + fmtDate(ev.repeat.until) : '');
  }
  function ordinal(n) { return n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'; }
  function fmtWhen(ev, date) {
    const rep = fmtRepeat(ev);
    const d = date || ev.date;
    let day = fmtDate(d);
    if (ev.allDay && ev.endDate && ev.endDate > ev.date) day += ' to ' + fmtDate(addDays(d, core.span(ev)));
    const time = ev.allDay ? '' : ', ' + fmtTimeRange(ev);
    if (rep && !date) return rep + time + ' (from ' + fmtDate(ev.date) + ')';
    return day + time;
  }

  /* What changed, in words, for alerts. */
  function describeChange(a, b) {
    const out = [];
    if (a.title !== b.title) out.push('now called "' + b.title + '"');
    if (a.date !== b.date || a.endDate !== b.endDate) out.push('moved to ' + fmtDate(b.date));
    if (a.allDay !== b.allDay || a.start !== b.start || a.end !== b.end) out.push(b.allDay ? 'now all day' : 'time now ' + fmtTimeRange(b));
    if (JSON.stringify(a.repeat || null) !== JSON.stringify(b.repeat || null)) out.push(fmtRepeat(b) ? 'repeats ' + fmtRepeat(b).toLowerCase() : 'no longer repeats');
    if ((a.location || '') !== (b.location || '')) out.push(b.location ? 'place: ' + b.location : 'place removed');
    if ((a.notes || '') !== (b.notes || '')) out.push('notes updated');
    if (JSON.stringify(a.tags) !== JSON.stringify(b.tags)) out.push('now for ' + b.tags.join(', '));
    if (a.headsUp !== b.headsUp) out.push(b.headsUp == null ? 'no heads-up' : 'heads-up ' + b.headsUp + ' min before');
    return out.length ? cap(out.join(', ')) : 'Updated';
  }
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  /* ---------------- validation ---------------- */
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const str = (v, max) => (v == null ? '' : String(v).trim().slice(0, max));

  function cleanInput(input, group, role, base) {
    const b = base || {};
    const v = Object.assign({}, b, input || {});
    const ev = {};
    ev.title = str(v.title, 200);
    if (!ev.title) throw bad('Add a title');
    if (!DATE_RE.test(v.date || '')) throw bad('Pick a date');
    ev.date = v.date;
    ev.allDay = !!v.allDay;
    if (ev.allDay) {
      ev.start = null; ev.end = null;
      ev.endDate = v.endDate && DATE_RE.test(v.endDate) && v.endDate > ev.date ? v.endDate : null;
    } else {
      if (!TIME_RE.test(v.start || '')) throw bad('Pick a start time');
      ev.start = v.start;
      ev.end = v.end && TIME_RE.test(v.end) && v.end > v.start ? v.end : null;
      ev.endDate = null;
    }
    const allowed = group.tags.filter((t) => role === 'parent' || t.forCaregiver).map((t) => t.id);
    ev.tags = Array.from(new Set((Array.isArray(v.tags) ? v.tags : []).filter((t) => allowed.includes(t))));
    if (!ev.tags.length) throw bad(role === 'parent' ? 'Pick who it is for' : 'Pick whether it is personal or for the kids');
    const freq = v.repeat && FREQS.includes(v.repeat.freq) ? v.repeat.freq : 'none';
    const until = freq !== 'none' && v.repeat.until && DATE_RE.test(v.repeat.until) && v.repeat.until >= ev.date ? v.repeat.until : null;
    ev.repeat = freq === 'none' ? null : { freq, until };
    ev.exdates = ev.repeat ? (b.exdates || []).filter((x) => x > ev.date) : [];
    ev.location = str(v.location, 300);
    ev.notes = str(v.notes, 3000);
    if (v.headsUp === null || v.headsUp === '' || v.headsUp === 'none') ev.headsUp = null;
    else {
      const n = v.headsUp === undefined ? (group.settings && group.settings.headsUp) || DEFAULTS.headsUp : Math.round(Number(v.headsUp));
      if (!Number.isFinite(n) || n < 0 || n > 7 * 24 * 60) throw bad('Heads-up must be between 0 minutes and 7 days');
      ev.headsUp = n;
    }
    return ev;
  }

  /* ---------------- in-memory db (preview and tests) ---------------- */
  function memoryDb() {
    const s = { sys: {}, groups: {}, members: {}, invites: {}, events: {}, seen: {}, push: {}, sent: {}, photos: {} };
    const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
    const k = (...a) => a.join('|');
    return {
      _state: s,
      async getSys(key) { return clone(s.sys[key]); },
      async putSys(key, val, ifAbsent) { if (ifAbsent && key in s.sys) return false; s.sys[key] = clone(val); return true; },
      async listGroups() { return Object.values(s.groups).map(clone); },
      async getGroup(gid) { return clone(s.groups[gid]); },
      async putGroup(g) { s.groups[g.gid] = clone(g); },
      async getMember(gid, sub) { return clone(s.members[k(gid, sub)]); },
      async putMember(m) { s.members[k(m.gid, m.sub)] = clone(m); },
      async listMembers(gid) { return Object.values(s.members).filter((m) => m.gid === gid).map(clone); },
      async listUserGroups(sub) { return Object.values(s.members).filter((m) => m.sub === sub).map((m) => m.gid); },
      async putInvite(inv) { s.invites[k(inv.email, inv.gid)] = clone(inv); },
      async listInvites(email) { return Object.values(s.invites).filter((i) => i.email === email).map(clone); },
      async deleteInvite(email, gid) { delete s.invites[k(email, gid)]; },
      async listEvents(gid) { return Object.values(s.events).filter((e) => e.groupId === gid).map(clone); },
      async getEvent(gid, id) { return clone(s.events[k(gid, id)]); },
      async putEvent(ev, prevRev) {
        const cur = s.events[k(ev.groupId, ev.id)];
        if ((cur ? cur.rev : 0) !== (prevRev || 0)) throw new AppError(409, 'Someone else just changed this. Refresh and try again.');
        s.events[k(ev.groupId, ev.id)] = clone(ev);
      },
      async deleteEventHard(gid, id) { delete s.events[k(gid, id)]; },
      async listSeen(gid) { return Object.values(s.seen).filter((r) => r.gid === gid).map(clone); },
      async putSeen(r) { s.seen[k(r.gid, r.eventId, r.sub)] = clone(r); },
      async listPush(sub) { return Object.values(s.push).filter((p) => p.owner === sub).map(clone); },
      async putPush(sub, rec) { s.push[k(sub, rec.id)] = clone(Object.assign({ owner: sub }, rec)); },
      async deletePush(sub, id) { delete s.push[k(sub, id)]; },
      async listPhotos(gid) { return Object.values(s.photos).filter((p) => p.gid === gid).map(clone); },
      async listPhotoVersions(gid) { return Object.values(s.photos).filter((p) => p.gid === gid).map((p) => ({ key: p.key, v: p.v })); },
      async putPhoto(p) { s.photos[k(p.gid, p.key)] = clone(p); },
      async deletePhoto(gid, key) { delete s.photos[k(gid, key)]; },
      async markSent(gid, key) { const kk = k(gid, key); if (s.sent[kk]) return false; s.sent[kk] = true; return true; },
    };
  }

  /* ---------------- the service ---------------- */
  function createService(opts) {
    const db = opts.db;
    const now = opts.now || (() => Date.now());
    const notify = opts.notify || (async () => {});
    const assistant = opts.assistant || null;
    const cfg = Object.assign({}, DEFAULTS, opts.config || {});

    async function memberOf(user, gid) {
      const m = await db.getMember(gid, user.sub);
      if (!m) throw forbidden('You are not in this calendar');
      const group = await db.getGroup(gid);
      if (!group) throw notFound('Calendar not found');
      return { m, group };
    }
    const isParent = (m) => m.role === 'parent';
    const iso = (ms) => new Date(ms).toISOString();

    function shape(ev, m) {
      if (isParent(m)) return ev;
      const out = Object.assign({}, ev);
      delete out.draft; delete out.pendingDelete; delete out.source; delete out.rev;
      return out;
    }

    async function send(gid, subs, payload) {
      const list = Array.from(new Set(subs)).filter(Boolean);
      if (!list.length) return;
      try { await notify(list, Object.assign({ gid }, payload)); } catch (e) { /* alerts never block the change itself */ }
    }

    /* Tell everyone except the person who made the change. Drafts: parents see "Draft", Sabrina sees a normal change. */
    async function alertChange(group, actor, ev, kind, extra) {
      const members = await db.listMembers(group.gid);
      const others = members.filter((x) => x.sub !== actor.sub);
      const when = extra && extra.date ? fmtWhen(ev, extra.date) : fmtWhen(ev);
      const by = actor.name || 'Someone';
      const base = { eventId: ev.id, version: ev.version, url: './?event=' + encodeURIComponent(ev.id) };
      const forCare = { created: 'New: ' + ev.title, updated: 'Changed: ' + ev.title, deleted: 'Cancelled: ' + ev.title }[kind];
      const careBody = kind === 'updated' ? (extra && extra.note ? extra.note + ' · ' : '') + when : when;
      for (const x of others) {
        let title = forCare;
        let body = careBody + ' · ' + by;
        if (isParent(x) && ev.draft && kind !== 'deleted') title = (ev.pendingDelete ? 'Claude suggests cancelling: ' : 'Draft to review: ') + ev.title;
        if (isParent(x) && ev.pendingDelete && kind === 'updated') body = when;
        if (!isParent(x) && extra && extra.parentsOnly) continue;
        await send(group.gid, [x.sub], Object.assign({ title, body, kind }, base));
      }
    }

    function baseEvent(group, actor, data) {
      const t = iso(now());
      return Object.assign({
        id: newId(), groupId: group.gid, draft: false, pendingDelete: false, source: 'manual',
        createdBy: actor.sub, createdByName: actor.name, createdAt: t,
        updatedBy: actor.sub, updatedByName: actor.name, updatedAt: t,
        changedBy: actor.sub, changedAt: t, changeNote: 'Added', changeDate: null,
        version: 1, rev: 1, deleted: false, seriesId: null,
      }, data);
    }

    async function getLive(gid, id) {
      const ev = await db.getEvent(gid, id);
      if (!ev || ev.deleted) throw notFound('That event is gone');
      return ev;
    }
    function canEdit(m, ev) { return isParent(m) || ev.createdBy === m.sub; }

    /* ---- claim invites / seed ---- */
    async function ensureSeed(seed) {
      if (!seed) return false;
      const gid = seed.gid || 'home';
      const fresh = await db.putSys('SEEDED', { at: iso(now()) }, true);
      if (fresh) {
        await db.putGroup({ gid, name: seed.name || 'Home', tz: seed.tz || cfg.tz, tags: seed.tags || DEFAULT_TAGS,
          settings: { headsUp: cfg.headsUp }, createdAt: iso(now()) });
      }
      // Invite anyone added to the setup since the last start (like Sabrina, added after the first deploy), once each.
      const done = (await db.getSys('SEEDED_PEOPLE')) || [];
      const add = seed.people.filter((p) => p.email && !done.includes(p.email.toLowerCase()));
      for (const p of add) await db.putInvite({ email: p.email.toLowerCase(), gid, role: p.role, name: p.name });
      if (add.length) await db.putSys('SEEDED_PEOPLE', done.concat(add.map((p) => p.email.toLowerCase())));
      // Add people that came with an update (like Family) to a calendar that already exists, once each,
      // so one removed later doesn't come back.
      const group = await db.getGroup(gid);
      if (group && !seed.tags) {
        const known = (await db.getSys('SEEDED_TAGS')) || ['jishu', 'bishu', 'kids', 'sabrina', 'parents'];
        const newTags = DEFAULT_TAGS.filter((t) => !known.includes(t.id) && !group.tags.some((g) => g.id === t.id));
        if (newTags.length) { group.tags = group.tags.concat(newTags); await db.putGroup(group); }
        const all = Array.from(new Set(known.concat(DEFAULT_TAGS.map((t) => t.id))));
        if (all.length !== known.length) await db.putSys('SEEDED_TAGS', all);
      }
      return fresh;
    }

    async function me(user) {
      if (user.email) {
        for (const inv of await db.listInvites(user.email.toLowerCase())) {
          if (!(await db.getMember(inv.gid, user.sub))) {
            await db.putMember({ gid: inv.gid, sub: user.sub, name: inv.name || user.name || user.email, email: user.email, role: inv.role, since: iso(now()) });
          }
          await db.deleteInvite(inv.email, inv.gid);
        }
      }
      const groups = [];
      for (const gid of await db.listUserGroups(user.sub)) {
        const g = await db.getGroup(gid);
        const m = await db.getMember(gid, user.sub);
        if (g && m) groups.push({ gid, name: g.name, role: m.role, myName: m.name });
      }
      return { sub: user.sub, groups };
    }

    async function seenMap(gid) {
      const map = {};
      for (const r of await db.listSeen(gid)) (map[r.eventId] = map[r.eventId] || {})[r.sub] = r.version;
      return map;
    }

    function isUnseen(ev, m, seen) {
      if (ev.changedBy === m.sub) return false;
      if (m.since && ev.changedAt < m.since) return false;
      if (isParent(m) && ev.draft && !ev.deleted) return false; // drafts have their own banner for parents
      return ((seen[ev.id] || {})[m.sub] || 0) < ev.version;
    }

    async function bootstrap(user, gid) {
      const { m, group } = await memberOf(user, gid);
      const members = await db.listMembers(gid);
      const all = await db.listEvents(gid);
      const seen = await seenMap(gid);
      const cutoff = iso(now() - cfg.tombstoneDays * 86400000);
      const events = all.filter((e) => !e.deleted || e.changedAt > cutoff);
      const out = {
        group: { gid, name: group.name, tz: group.tz, tags: isParent(m) ? group.tags : group.tags.map((t) => ({ id: t.id, label: t.label, color: t.color, forCaregiver: t.forCaregiver })), settings: group.settings },
        me: { sub: m.sub, name: m.name, role: m.role },
        members: members.map((x) => ({ sub: x.sub, name: x.name, role: x.role })),
        events: events.map((e) => shape(e, m)),
        unseen: events.filter((e) => isUnseen(e, m, seen)).map((e) => e.id),
        today: localNow(now(), group.tz).date,
        serverTime: iso(now()),
        vapidPublicKey: opts.vapidPublicKey || null,
        photos: Object.fromEntries((await db.listPhotoVersions(gid)).map((p) => [p.key, p.v])),
      };
      if (isParent(m)) {
        // Whether each caregiver has seen the latest version of each event.
        const carers = members.filter((x) => !isParent(x));
        out.seenBy = {};
        for (const e of events) {
          out.seenBy[e.id] = {};
          for (const c of carers) {
            if (e.changedBy === c.sub) continue;
            const v = (seen[e.id] || {})[c.sub] || 0;
            out.seenBy[e.id][c.sub] = v >= e.version ? 'seen' : (c.since && e.changedAt < c.since ? 'old' : 'not-seen');
          }
        }
      }
      return out;
    }

    async function createEvent(user, gid, input) {
      const { m, group } = await memberOf(user, gid);
      const data = cleanInput(input, group, m.role);
      const ev = baseEvent(group, m, data);
      await db.putEvent(ev, 0);
      await alertChange(group, m, ev, 'created');
      return shape(ev, m);
    }

    async function updateEvent(user, gid, id, input, o) {
      const { m, group } = await memberOf(user, gid);
      const cur = await getLive(gid, id);
      if (!canEdit(m, cur)) throw forbidden('Only the person who added this can change it');
      const scope = (o && o.scope) || 'all';
      const t = iso(now());
      if (scope === 'one' && cur.repeat) {
        const occ = o.occurrence;
        if (!DATE_RE.test(occ || '')) throw bad('Which day?');
        // Take that day out of the series and add a one-off copy with the changes.
        const data = cleanInput(Object.assign({}, input, { repeat: null }), group, m.role, Object.assign({}, cur, { date: occ, repeat: null, exdates: [] }));
        const note = describeChange(Object.assign({}, cur, { date: occ, repeat: null }), Object.assign({}, cur, data));
        const single = baseEvent(group, m, Object.assign(data, {
          seriesId: cur.id, createdBy: cur.createdBy, createdByName: cur.createdByName, changeNote: note + ' (' + fmtDate(occ) + ' only)',
        }));
        const series = Object.assign({}, cur, { exdates: Array.from(new Set((cur.exdates || []).concat(occ))).sort(), rev: cur.rev + 1, updatedBy: m.sub, updatedByName: m.name, updatedAt: t });
        await db.putEvent(series, cur.rev);
        await db.putEvent(single, 0);
        await alertChange(group, m, single, 'updated', { note: single.changeNote, date: single.date });
        return shape(single, m);
      }
      const data = cleanInput(input, group, m.role, cur);
      const note = describeChange(cur, Object.assign({}, cur, data));
      const ev = Object.assign({}, cur, data, {
        updatedBy: m.sub, updatedByName: m.name, updatedAt: t, changedBy: m.sub, changedAt: t,
        changeNote: note, changeDate: null, version: cur.version + 1, rev: cur.rev + 1,
      });
      if (isParent(m) && (input && input.approve)) { ev.draft = false; ev.pendingDelete = false; }
      await db.putEvent(ev, cur.rev);
      await alertChange(group, m, ev, 'updated', { note });
      return shape(ev, m);
    }

    async function deleteEvent(user, gid, id, o) {
      const { m, group } = await memberOf(user, gid);
      const cur = await getLive(gid, id);
      if (!canEdit(m, cur)) throw forbidden('Only the person who added this can remove it');
      return removeEvent(group, m, cur, o);
    }

    async function removeEvent(group, m, cur, o) {
      const t = iso(now());
      const common = { updatedBy: m.sub, updatedByName: m.name, updatedAt: t, changedBy: m.sub, changedAt: t, version: cur.version + 1, rev: cur.rev + 1 };
      if (o && o.scope === 'one' && cur.repeat && DATE_RE.test(o.occurrence || '')) {
        const ev = Object.assign({}, cur, common, { exdates: Array.from(new Set((cur.exdates || []).concat(o.occurrence))).sort(),
          changeNote: 'Cancelled on ' + fmtDate(o.occurrence), changeDate: o.occurrence });
        await db.putEvent(ev, cur.rev);
        await alertChange(group, m, Object.assign({}, ev), 'deleted', { date: o.occurrence });
        return { ok: true };
      }
      const ev = Object.assign({}, cur, common, { deleted: true, draft: false, pendingDelete: false, changeNote: 'Cancelled', changeDate: null });
      await db.putEvent(ev, cur.rev);
      await alertChange(group, m, ev, 'deleted');
      return { ok: true };
    }

    /* Parents: accept drafts. An accepted cancellation removes the event. */
    async function approve(user, gid, ids) {
      const { m, group } = await memberOf(user, gid);
      if (!isParent(m)) throw forbidden();
      const done = [];
      for (const id of [].concat(ids)) {
        const cur = await db.getEvent(gid, id);
        if (!cur || cur.deleted || !cur.draft) continue;
        if (cur.pendingDelete) { await removeEvent(group, m, cur); done.push(id); continue; }
        // No version bump: nothing Sabrina sees has changed.
        await db.putEvent(Object.assign({}, cur, { draft: false, rev: cur.rev + 1, approvedBy: m.sub, approvedAt: iso(now()) }), cur.rev);
        done.push(id);
      }
      return { approved: done };
    }

    /* Parents: say no to a cancellation Claude suggested; the event stays. */
    async function keep(user, gid, id) {
      const { m } = await memberOf(user, gid);
      if (!isParent(m)) throw forbidden();
      const cur = await getLive(gid, id);
      await db.putEvent(Object.assign({}, cur, { pendingDelete: false, draft: false, rev: cur.rev + 1 }), cur.rev);
      return { ok: true };
    }

    async function markSeen(user, gid, ids) {
      const { m } = await memberOf(user, gid);
      const t = iso(now());
      for (const id of [].concat(ids || [])) {
        const ev = await db.getEvent(gid, id);
        if (ev) await db.putSeen({ gid, eventId: id, sub: m.sub, version: ev.version, at: t });
      }
      return { ok: true };
    }

    async function updateSettings(user, gid, input) {
      const { m, group } = await memberOf(user, gid);
      if (!isParent(m)) throw forbidden();
      if (Array.isArray(input.tags)) {
        group.tags = group.tags.map((t) => {
          const n = input.tags.find((x) => x.id === t.id);
          if (!n) return t;
          return Object.assign({}, t, { label: str(n.label, 40) || t.label, note: str(n.note, 500), color: /^#[0-9a-f]{6}$/i.test(n.color || '') ? n.color : t.color });
        });
      }
      if (input.headsUp !== undefined) {
        const n = Math.round(Number(input.headsUp));
        if (Number.isFinite(n) && n >= 0 && n <= 1440) group.settings = Object.assign({}, group.settings, { headsUp: n });
      }
      await db.putGroup(group);
      return { group: { tags: group.tags, settings: group.settings } };
    }

    /* ---- photos: a face for each person, and a family photo across the top ---- */
    const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
    async function getPhotos(user, gid) {
      await memberOf(user, gid);
      return { photos: Object.fromEntries((await db.listPhotos(gid)).map((p) => [p.key, { v: p.v, data: p.data }])) };
    }
    async function setPhoto(user, gid, key, data) {
      const { m, group } = await memberOf(user, gid);
      if (!isParent(m)) throw forbidden('Only parents can change photos');
      if (key !== 'cover' && !group.tags.some((t) => t.id === key)) throw bad('Unknown photo');
      if (data == null) { await db.deletePhoto(gid, key); return { ok: true }; }
      if (typeof data !== 'string' || !PHOTO_RE.test(data)) throw bad('That is not a photo');
      if (data.length > cfg.maxPhotoChars) throw bad('That photo is too big');
      const v = hash(data + now());
      await db.putPhoto({ gid, key, v, data, by: m.sub, at: iso(now()) });
      return { ok: true, v };
    }

    async function savePush(user, rec) {
      if (!rec || !rec.endpoint || !rec.keys) throw bad('Bad subscription');
      const id = hash(rec.endpoint);
      await db.putPush(user.sub, { id, endpoint: rec.endpoint, keys: rec.keys, createdAt: iso(now()) });
      return { ok: true };
    }
    async function removePush(user, endpoint) { await db.deletePush(user.sub, hash(endpoint || '')); return { ok: true }; }

    /* ---- Claude ---- */
    async function runAssistant(user, gid, input) {
      const { m, group } = await memberOf(user, gid);
      if (!isParent(m)) throw forbidden('Only Nil and Marian can use Claude here for now');
      if (!assistant) throw new AppError(503, 'Claude is not set up yet');
      const text = str(input && input.text, 20000);
      const files = ((input && input.files) || []).slice(0, 8);
      if (!text && !files.length) throw bad('Type something or add a photo or PDF');
      const ln = localNow(now(), group.tz);
      const all = (await db.listEvents(gid)).filter((e) => !e.deleted);
      const horizon = addDays(ln.date, 180);
      const upcoming = all.filter((e) => e.repeat || (e.endDate || e.date) >= addDays(ln.date, -7))
        .filter((e) => e.date <= horizon).slice(0, 300)
        .map((e) => ({ id: e.id, title: e.title, date: e.date, endDate: e.endDate, allDay: e.allDay, start: e.start, end: e.end, tags: e.tags,
          repeat: e.repeat, location: e.location || null, draft: !!e.draft, addedBy: e.createdByName }));
      const res = await assistant.propose({
        text, files, today: ln.date, weekday: WDL[core.weekday(ln.date)], time: ln.time, tz: group.tz, userName: m.name,
        tags: group.tags.map((t) => ({ id: t.id, label: t.label, note: t.note })), events: upcoming,
        defaultHeadsUp: (group.settings && group.settings.headsUp) || cfg.headsUp,
      });
      const applied = await applyProposals(group, m, res.changes || []);
      return { summary: res.summary || '', question: res.question || null, applied };
    }

    async function applyProposals(group, m, changes) {
      const results = [];
      for (const c of changes) {
        try {
          if (c.action === 'create') {
            const data = cleanInput(fromProposal(c), group, 'parent');
            const ev = baseEvent(group, m, Object.assign(data, { draft: true, source: 'claude' }));
            await db.putEvent(ev, 0);
            await alertChange(group, m, ev, 'created');
            results.push({ action: 'create', event: ev });
          } else if (c.action === 'update') {
            const cur = await getLive(group.gid, c.eventId);
            const data = cleanInput(fromProposal(c, cur), group, 'parent', cur);
            const note = describeChange(cur, Object.assign({}, cur, data));
            const t = iso(now());
            const ev = Object.assign({}, cur, data, { draft: true, source: 'claude', updatedBy: m.sub, updatedByName: m.name, updatedAt: t,
              changedBy: m.sub, changedAt: t, changeNote: note, changeDate: null, version: cur.version + 1, rev: cur.rev + 1, before: pick(cur) });
            await db.putEvent(ev, cur.rev);
            await alertChange(group, m, ev, 'updated', { note });
            results.push({ action: 'update', event: ev, note });
          } else if (c.action === 'delete') {
            const cur = await getLive(group.gid, c.eventId);
            // Sabrina keeps seeing it until a parent accepts the cancellation.
            const ev = Object.assign({}, cur, { draft: true, pendingDelete: true, rev: cur.rev + 1, updatedAt: iso(now()) });
            await db.putEvent(ev, cur.rev);
            await alertChange(group, m, ev, 'updated', { parentsOnly: true, note: 'Suggested cancellation' });
            results.push({ action: 'delete', event: ev });
          }
        } catch (e) {
          results.push({ action: c.action, error: e.message, title: c.title || null });
        }
      }
      return results;
    }
    const pick = (e) => ({ title: e.title, date: e.date, endDate: e.endDate, allDay: e.allDay, start: e.start, end: e.end, tags: e.tags, repeat: e.repeat, location: e.location, notes: e.notes, headsUp: e.headsUp });

    function fromProposal(c, cur) {
      const keepOr = (v, k) => (v === null || v === undefined ? (cur ? cur[k] : undefined) : v);
      const out = {
        title: keepOr(c.title, 'title'), date: keepOr(c.date, 'date'), endDate: keepOr(c.endDate, 'endDate'),
        allDay: keepOr(c.allDay, 'allDay'), start: keepOr(c.start, 'start'), end: keepOr(c.end, 'end'),
        tags: c.tags && c.tags.length ? c.tags : cur ? cur.tags : [], location: keepOr(c.location, 'location'), notes: keepOr(c.notes, 'notes'),
      };
      if (c.repeatFreq && c.repeatFreq !== 'keep') out.repeat = c.repeatFreq === 'none' ? null : { freq: c.repeatFreq, until: c.repeatUntil || null };
      else if (cur) out.repeat = cur.repeat;
      if (c.headsUpMinutes !== null && c.headsUpMinutes !== undefined) out.headsUp = c.headsUpMinutes;
      else if (cur) out.headsUp = cur.headsUp;
      return out;
    }

    /* ---- the 5-minute clock: heads-ups, draft reminders, unseen nudges, cleanup ---- */
    async function tick() {
      const nowMs = now();
      const report = { headsUps: 0, draftReminders: 0, nudges: 0, cleaned: 0 };
      for (const group of await db.listGroups()) {
        const tz = group.tz || cfg.tz;
        const ln = localNow(nowMs, tz);
        const members = await db.listMembers(group.gid);
        const parents = members.filter(isParent).map((x) => x.sub);
        const carers = members.filter((x) => !isParent(x));
        const all = await db.listEvents(group.gid);
        const live = all.filter((e) => !e.deleted);

        // 1. Heads-up to Sabrina before each event.
        for (const inst of instances(live, addDays(ln.date, -1), addDays(ln.date, 1), (e) => e.headsUp != null)) {
          const ev = inst.ev;
          let alertAt; let until;
          if (ev.allDay) { alertAt = zonedToMs(inst.date, cfg.allDayAlertTime, tz); until = zonedToMs(inst.date, '12:00', tz); }
          else { const startMs = zonedToMs(inst.date, ev.start, tz); alertAt = startMs - ev.headsUp * 60000; until = startMs; }
          if (nowMs < alertAt || nowMs >= until) continue;
          if (!carers.length || !(await db.markSent(group.gid, 'HU#' + ev.id + '#' + inst.date, 3 * 86400))) continue;
          const mins = ev.allDay ? null : Math.max(0, Math.round((zonedToMs(inst.date, ev.start, tz) - nowMs) / 60000));
          await send(group.gid, carers.map((c) => c.sub), {
            kind: 'heads-up', eventId: ev.id, url: './?event=' + encodeURIComponent(ev.id),
            title: ev.allDay ? 'Today: ' + ev.title : ev.title + ' at ' + fmtTime(ev.start),
            body: ev.allDay ? fmtWhen(ev, inst.date) : 'In ' + fmtMinutes(mins) + (ev.location ? ' · ' + ev.location : ''),
          });
          report.headsUps++;
        }

        // 2. Draft reminders to both parents.
        const drafts = live.filter((e) => e.draft);
        for (const h of cfg.draftReminderHours) {
          if (!drafts.length || ln.minutes < h * 60 || ln.minutes >= h * 60 + 30) continue;
          if (!(await db.markSent(group.gid, 'DR#' + ln.date + '#' + h, 2 * 86400))) continue;
          await send(group.gid, parents, {
            kind: 'drafts', url: './?drafts=1',
            title: drafts.length === 1 ? '1 draft to review' : drafts.length + ' drafts to review',
            body: drafts.slice(0, 3).map((e) => e.title).join(', ') + (drafts.length > 3 ? ' and more' : ''),
          });
          report.draftReminders++;
        }

        // 3. Tell parents when Sabrina hasn't seen a change to something coming up soon.
        if (carers.length) {
          const seen = await seenMap(group.gid);
          const soonEnd = nowMs + cfg.unseenNudgeWindowHours * 3600000;
          for (const ev of all) {
            const changedMs = Date.parse(ev.changedAt);
            if (nowMs - changedMs < cfg.unseenNudgeMinutes * 60000 || nowMs - changedMs > 3 * 86400000) continue;
            for (const c of carers) {
              if (!isUnseen(Object.assign({}, ev, { draft: false }), c, seen)) continue;
              if (!isSoon(ev, tz, nowMs, soonEnd)) continue;
              if (!(await db.markSent(group.gid, 'UN#' + ev.id + '#' + ev.version + '#' + c.sub, 7 * 86400))) continue;
              const mins = Math.round((nowMs - changedMs) / 60000);
              await send(group.gid, parents, {
                kind: 'unseen', eventId: ev.id, url: './?event=' + encodeURIComponent(ev.id),
                title: c.name + " hasn't seen: " + ev.title,
                body: (ev.deleted ? 'Cancelled ' : 'Changed ') + fmtMinutes(mins) + ' ago · ' + fmtWhen(ev, ev.changeDate || undefined),
              });
              report.nudges++;
            }
          }
        }

        // 4. Forget cancelled events after two weeks.
        const cutoff = new Date(nowMs - cfg.tombstoneDays * 86400000).toISOString();
        for (const ev of all) {
          if (ev.deleted && ev.changedAt < cutoff) { await db.deleteEventHard(group.gid, ev.id); report.cleaned++; }
        }
      }
      return report;
    }

    function isSoon(ev, tz, fromMs, toMs) {
      const d0 = localNow(fromMs, tz).date;
      const d1 = localNow(toMs, tz).date;
      if (ev.changeDate) { const t = zonedToMs(ev.changeDate, ev.start || '23:59', tz); return t >= fromMs && t <= toMs + 86400000; }
      const probe = Object.assign({}, ev, { deleted: false });
      for (const inst of instances([probe], d0, d1)) {
        const t = zonedToMs(inst.date, ev.allDay ? '23:59' : ev.start, tz);
        if (t >= fromMs && t <= toMs) return true;
      }
      return false;
    }

    return { ensureSeed, me, bootstrap, createEvent, updateEvent, deleteEvent, approve, keep, markSeen, updateSettings, getPhotos, setPhoto,
      savePush, removePush, runAssistant, tick, cfg };
  }

  function fmtMinutes(n) {
    if (n < 60) return n + ' min';
    const h = Math.floor(n / 60); const m = n % 60;
    return h + ' hr' + (m ? ' ' + m + ' min' : '');
  }
  function hash(s) { // small stable hash for push endpoint ids
    let h1 = 0x811c9dc5; let h2 = 0x1234567;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822507); }
    return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
  }

  const api = { createService, memoryDb, cleanInput, describeChange, DEFAULTS, DEFAULT_TAGS, AppError,
    tzParts, zonedToMs, localNow, fmtTime, fmtDate, fmtTimeRange, fmtRepeat, fmtWhen, fmtMinutes, hash };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FCservice = api;
})(typeof window !== 'undefined' ? window : globalThis);
