/* Preview API: the real calendar rules running inside the page with sample data,
   and a switch to see it as Nil, Marian or Sabrina. Claude answers through the
   viewer's own Claude account when the preview page allows it. */
(function () {
  'use strict';
  const S = window.FCservice;
  const C = window.FCcore;
  const P = window.FCprompt;
  const USERS = [
    { sub: 'p-nil', name: 'Nil', email: 'nil@preview', role: 'parent' },
    { sub: 'p-marian', name: 'Marian', email: 'marian@preview', role: 'parent' },
    { sub: 'p-sabrina', name: 'Sabrina', email: 'sabrina@preview', role: 'caregiver' },
  ];
  let current = USERS[0];
  const listeners = [];
  let seeding = true;
  let sampleFn; // Claude for the preview, if allowed

  const db = S.memoryDb();
  const notify = async (subs, payload) => {
    if (seeding) return;
    for (const sub of subs) {
      const u = USERS.find((x) => x.sub === sub);
      listeners.forEach((fn) => fn(u ? u.name : 'Someone', payload));
    }
  };

  const assistant = {
    async propose(ctx) {
      if (!sampleFn) throw Object.assign(new Error('Claude is not available in this preview. It works in the real app.'), { status: 503 });
      if ((ctx.files || []).some((f) => f.type === 'application/pdf')) {
        throw Object.assign(new Error('The preview can read photos but not PDFs. The real app reads PDFs; here, take a photo of the page instead.'), { status: 400 });
      }
      const images = (ctx.files || []).map((f) => dataUrlToBlob(f.data));
      const prompt = P.systemPrompt(ctx) + '\n\nIn this preview you cannot search the web; say so in summary if the note needed a lookup.\n\n' +
        'Reply with only one JSON object, no other text:\n' +
        '{"summary": string, "changes": [{"action": "create"|"update"|"delete", "eventId": string|null, "title": string|null, "date": "YYYY-MM-DD"|null, ' +
        '"endDate": string|null, "allDay": boolean|null, "start": "HH:MM"|null, "end": "HH:MM"|null, "tags": [tag ids], ' +
        '"repeatFreq": "keep"|"none"|"daily"|"weekdays"|"weekly"|"biweekly"|"monthly"|"yearly", "repeatUntil": string|null, ' +
        '"location": string|null, "notes": string|null, "headsUpMinutes": number|null}]}\n\n' +
        'From ' + ctx.userName + ': ' + (ctx.text || '(see the attached images)');
      let out;
      try {
        out = await sampleFn.json(prompt, Object.assign({ cache: false }, images.length ? { images } : {}));
      } catch (e) {
        const msg = { not_granted: 'Claude was not allowed for this preview.', rate_limited: 'Too many requests. Try again in a bit.',
          images_unavailable: "This preview can't send photos to Claude here.", invalid_json: "Claude's answer didn't come through. Try again." }[e.code] || 'Claude could not answer just now.';
        throw Object.assign(new Error(msg), { status: 502 });
      }
      return { summary: String((out && out.summary) || ''), changes: Array.isArray(out && out.changes) ? out.changes : [] };
    },
  };

  function dataUrlToBlob(url) {
    const [head, b64] = url.split(',');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg' });
  }

  const svc = S.createService({ db, notify, assistant });

  async function seed() {
    await svc.ensureSeed({ people: USERS.map((u) => ({ email: u.email, name: u.name, role: u.role })) });
    for (const u of USERS) await svc.me(u);
    const t = C.todayStr();
    const next = (wd) => C.addDays(t, ((wd - C.weekday(t) + 7) % 7) || 7); // next given weekday, not today
    const [nil, mar, sab] = USERS;
    const swim = await svc.createEvent(mar, 'home', { title: 'Swim class', date: next(2), start: '16:30', end: '17:30', tags: ['jishu'],
      repeat: { freq: 'weekly', until: null }, location: 'Rec center pool', notes: 'Goggles and towel in the blue bag.' });
    const pickup = await svc.createEvent(nil, 'home', { title: 'Montessori pickup', date: t, start: '15:00', tags: ['bishu'],
      repeat: { freq: 'weekdays', until: null }, headsUp: 30 });
    await svc.markSeen(sab, 'home', [swim.id, pickup.id]);
    await svc.createEvent(mar, 'home', { title: 'Date night', date: next(6), start: '19:00', end: '23:00', tags: ['parents'],
      notes: 'Kids in bed by 8:30.' });
    // One draft, as if Claude had read a school email.
    const draftSvc = S.createService({ db, notify, assistant: { propose: async () => ({ summary: '', changes: [{ action: 'create', title: 'Early release, pickup 12:30',
      date: next(3), allDay: false, start: '12:30', tags: ['jishu'], notes: 'From the school newsletter.', repeatFreq: 'none' }] }) } });
    await draftSvc.runAssistant(nil, 'home', { text: 'school newsletter' });
    for (const u of [nil, mar]) {
      const b = await svc.bootstrap(u, 'home');
      await svc.markSeen(u, 'home', b.unseen);
    }
    // Sabrina's own entry pops up for Nil and Marian.
    await svc.createEvent(sab, 'home', { title: 'Leaving at 3, need the car', date: next(5), start: '15:00', tags: ['sabrina'] });
    // Family photos, when this preview was built with them.
    for (const [key, data] of Object.entries(window.FC_PREVIEW_PHOTOS || {})) await svc.setPhoto(nil, 'home', key, data);
    seeding = false;
  }
  const ready = seed();

  // Mirror the live API's error shape.
  const wrap = (fn) => async (...a) => {
    await ready;
    try { return await fn(...a); } catch (e) { throw Object.assign(new Error(e.message || 'Something went wrong'), { status: e.status || 500 }); }
  };

  window.FCapi = {
    preview: true,
    users: USERS.map((u) => ({ name: u.name, role: u.role })),
    get currentUser() { return current.name; },
    async switchUser(name) { current = USERS.find((u) => u.name === name) || current; },
    onAlert(fn) { listeners.push(fn); },
    async session() { await ready; return { signedIn: true, email: current.email }; },
    async signOut() {},
    me: wrap(() => svc.me(current)),
    load: wrap((gid) => svc.bootstrap(current, gid)),
    createEvent: wrap((gid, input) => svc.createEvent(current, gid, input)),
    updateEvent: wrap((gid, id, input, scope, occurrence) => svc.updateEvent(current, gid, id, input, { scope, occurrence })),
    deleteEvent: wrap((gid, id, scope, occurrence) => svc.deleteEvent(current, gid, id, { scope, occurrence })),
    approve: wrap((gid, ids) => svc.approve(current, gid, ids)),
    keep: wrap((gid, id) => svc.keep(current, gid, id)),
    seen: wrap((gid, ids) => svc.markSeen(current, gid, ids)),
    settings: wrap((gid, input) => svc.updateSettings(current, gid, input)),
    assistant: wrap((gid, input) => svc.runAssistant(current, gid, input)),
    photos: wrap((gid) => svc.getPhotos(current, gid)),
    setPhoto: wrap((gid, key, data) => svc.setPhoto(current, gid, key, data || null)),
    savePush: async () => ({ ok: true }),
    removePush: async () => ({ ok: true }),
  };

  if (window.claude && window.claude.use) {
    window.claude.use('sample').then((s) => { sampleFn = s; }).catch(() => {});
  }
})();
