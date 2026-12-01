/* Family Calendar web app. Plain JS, no build step. */
(function () {
  'use strict';
  const C = window.FCcore;
  const S = window.FCservice;
  const api = window.FCapi;
  const $app = document.getElementById('app');
  const $sheet = document.getElementById('sheet-root');
  const $toasts = document.getElementById('toasts');

  const st = {
    me: null, gid: null, data: null, view: 'upcoming', filter: null,
    month: null, day: null, signin: 'signin', signinEmail: '', busy: false, error: '',
    sheet: null, // { type, ...}
    hidePushHint: false,
    photos: {}, photoVersions: null, photoKey: null,
  };

  /* ---------- helpers ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ICON = {
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    spark: '<path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M18 6L6 18M6 6l12 12"/>',
    left: '<path d="M15 18l-6-6 6-6"/>',
    right: '<path d="M9 18l6-6-6-6"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
    clip: '<path d="M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',
  };
  const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

  const isParent = () => st.data && st.data.me.role === 'parent';
  const tags = () => (st.data ? st.data.group.tags : []);
  const tag = (id) => tags().find((t) => t.id === id) || { id, label: id, color: '#888' };
  const tagLabel = (id) => (!isParent() && id === 'sabrina' ? 'Personal' : tag(id).label);
  const live = () => st.data.events.filter((e) => !e.deleted);
  const byId = (id) => st.data.events.find((e) => e.id === id);
  // The family's own time zone, whatever zone the phone is in.
  const nowLocal = () => S.localNow(Date.now(), (st.data && st.data.group.tz) || 'America/Chicago');
  const today = () => nowLocal().date;
  const canEdit = (ev) => isParent() || ev.createdBy === st.data.me.sub;
  const caregivers = () => st.data.members.filter((m) => m.role !== 'parent');
  const toMin = (hm) => { const [h, m] = String(hm || '0:0').split(':').map(Number); return h * 60 + m; };

  /* ---------- faces ---------- */
  const ASSETS = window.FC_ASSETS || {};
  function photoSrc(key) {
    if (st.photos[key]) return st.photos[key];
    if (key === 'sabrina') return ASSETS.sabrina || 'img/avatar-sabrina.svg';
    if (key === 'family') return st.photos.cover || null; // the photo across the top, until Family gets its own
    return null;
  }
  const initials = (label) => String(label).split(/[^A-Za-z]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  function av(key, size) {
    const t = tag(key);
    const src = photoSrc(key);
    const style = `--c:${esc(t.color)}` + (size ? `;--s:${size}px` : '');
    return `<span class="av" style="${style}">${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : esc(initials(tagLabel(key)))}</span>`;
  }
  // Faces for an event: its people, with "Both kids" shown as the two boys when there's no photo for it.
  function faces(ev, size) {
    let keys = [];
    for (const k of ev.tags) {
      if (k === 'kids' && !photoSrc('kids')) keys.push('jishu', 'bishu'); else keys.push(k);
    }
    keys = Array.from(new Set(keys)).slice(0, 3);
    return `<span class="avs" style="${size ? `--s:${size}px` : ''}">${keys.map((k) => av(k)).join('')}</span>`;
  }

  function readPhotoCache() { try { return JSON.parse(localStorage.getItem('fc.photos') || '{}') || {}; } catch (e) { return {}; } }
  function writePhotoCache(all) { try { localStorage.setItem('fc.photos', JSON.stringify(all)); } catch (e) { /* full or blocked: fetch again next time */ } }
  async function syncPhotos() {
    const want = st.data.photos || {};
    const sig = JSON.stringify(want);
    if (sig === st.photoVersions) return;
    const all = readPhotoCache();
    let have = all[st.gid] || {};
    const fresh = Object.keys(want).length === Object.keys(have).length && Object.keys(want).every((k) => have[k] && have[k].v === want[k]);
    if (!fresh) {
      try { have = (await api.photos(st.gid)).photos || {}; all[st.gid] = have; writePhotoCache(all); } catch (e) { return; }
    }
    st.photos = Object.fromEntries(Object.entries(have).map(([k, p]) => [k, p.data]));
    st.photoVersions = sig;
  }

  function toast(title, body, from) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = (from ? `<span class="from">${esc(from)}</span>` : '') + `<b>${esc(title)}</b>${body ? esc(body) : ''}`;
    $toasts.appendChild(el);
    setTimeout(() => el.remove(), from ? 6000 : 3500);
  }
  function fail(e) {
    if (e && e.status === 401) { st.me = null; st.data = null; render(); return; }
    toast((e && e.message) || 'Something went wrong');
  }

  /* ---------- loading ---------- */
  async function start() {
    try {
      const s = await api.session();
      if (!s.signedIn) { st.signinEmail = s.email || ''; return render(); }
      await loadAll();
    } catch (e) { fail(e); render(); }
  }
  async function loadAll() {
    st.me = await api.me();
    if (!st.me.groups.length) { st.data = null; return render(); }
    st.gid = st.gid && st.me.groups.some((g) => g.gid === st.gid) ? st.gid : st.me.groups[0].gid;
    await refresh();
    handleUrl();
  }
  async function refresh() {
    if (!st.gid) return;
    st.data = await api.load(st.gid);
    if (!st.month) st.month = today().slice(0, 7);
    await syncPhotos();
    render();
    if (!api.preview) maybeResubscribe();
  }
  function handleUrl() {
    const q = new URLSearchParams(location.search);
    const id = q.get('event');
    if (id && byId(id)) {
      api.seen(st.gid, [id]).then(refresh).catch(() => {});
      const ev = byId(id);
      if (!ev.deleted) openDetail(id, ev.changeDate || nextDate(ev));
    } else if (q.get('drafts')) openSheet({ type: 'drafts' });
    if (id || q.get('drafts')) history.replaceState(null, '', location.pathname);
  }
  function nextDate(ev) {
    const t = today();
    const inst = C.instances([ev], t, C.addDays(t, 400));
    return inst.length ? inst[0].date : ev.date;
  }

  /* ---------- render ---------- */
  function render() {
    if (!st.data) {
      $app.innerHTML = previewBar() + (st.me && !st.me.groups.length ? noGroup() : signIn());
      renderSheet();
      return;
    }
    const views = { upcoming: upcomingView, month: monthView, settings: settingsView };
    $app.innerHTML = previewBar() +
      hero() + (st.view === 'settings' ? '' : family()) +
      pushHint() + updatesBanner() + draftsBanner() + views[st.view]() + tabsBar() +
      (st.view !== 'settings' ? `<button class="fab" data-act="new" aria-label="Add event">${icon('plus')}</button>` : '');
    renderSheet();
  }

  function greeting() {
    const m = nowLocal().minutes;
    return m < 12 * 60 ? 'Good morning' : m < 17 * 60 ? 'Good afternoon' : 'Good evening';
  }
  function nextUp() {
    const n = nowLocal();
    return C.instances(live(), n.date, C.addDays(n.date, 30))
      .find((i) => i.date > n.date || (i.date === n.date && !i.ev.allDay && toMin(i.ev.start) >= n.minutes));
  }
  function whenShort(inst) {
    const n = nowLocal();
    const time = inst.ev.allDay ? 'all day' : S.fmtTime(inst.ev.start);
    if (inst.date === n.date) {
      const mins = toMin(inst.ev.start) - n.minutes;
      if (mins < 60) return 'in ' + Math.max(1, mins) + ' min';
      if (mins < 180) return 'in ' + Math.floor(mins / 60) + ' hr' + (mins % 60 >= 30 ? ' 30' : '');
      return time;
    }
    if (inst.date === C.addDays(n.date, 1)) return 'Tomorrow ' + time;
    return S.fmtDate(inst.date) + ', ' + time;
  }
  function heroPattern() {
    const c = tags().map((t) => t.color);
    return `--hero-pattern: radial-gradient(circle at 12% 18%, ${c[0] || '#2563eb'}cc, transparent 46%), radial-gradient(circle at 88% 12%, ${c[4] || '#db2777'}bb, transparent 44%), ` +
      `radial-gradient(circle at 70% 92%, ${c[1] || '#16a34a'}bb, transparent 48%), radial-gradient(circle at 20% 95%, ${c[3] || '#ea580c'}aa, transparent 42%), linear-gradient(135deg, #12372c, #1d4d6b)`;
  }
  function hero() {
    const cover = st.photos.cover;
    const nx = st.view === 'settings' ? null : nextUp();
    const next = nx ? `<button class="next" data-act="open" data-id="${esc(nx.ev.id)}" data-date="${esc(nx.date)}">
        ${faces(nx.ev, 38)}<span class="txt"><span class="lbl">Next up</span><span class="t">${esc(nx.ev.title)}</span></span><span class="when">${esc(whenShort(nx))}</span></button>` : '';
    return `<header class="hero top" style="${esc(heroPattern())}">
      <div class="bg ${cover ? '' : 'pattern'}">${cover ? `<img src="${esc(cover)}" alt="">` : ''}</div>
      <div class="hello">${esc(S.fmtDate(today(), true))}<span class="me">${esc(st.data.group.name)} · ${esc(st.data.me.name)}</span></div>
      <h1>${esc(greeting())}, ${esc(st.data.me.name)}</h1>${next}</header>`;
  }
  function family() {
    const all = `<button class="person" data-act="filter" data-tag="" aria-pressed="${!st.filter}"><span class="ring"><span class="all">${icon('users')}</span></span>Everyone</button>`;
    return `<div class="family" role="group" aria-label="Show events for">${all}${tags().map((t) =>
      `<button class="person" data-act="filter" data-tag="${esc(t.id)}" aria-pressed="${st.filter === t.id}" style="--c:${esc(t.color)}"><span class="ring">${t.id === 'kids' && !photoSrc('kids') ? faces({ tags: ['kids'] }, 52) : av(t.id, 52)}</span>${esc(tagLabel(t.id))}</button>`).join('')}</div>`;
  }

  function previewBar() {
    if (!api.preview) return '';
    const btns = api.users.map((u) => `<button class="chip" data-act="as" data-name="${esc(u.name)}" aria-pressed="${u.name === api.currentUser}">${esc(u.name)}${u.role === 'caregiver' ? ' (iPhone)' : ''}</button>`).join('');
    return `<div class="preview-bar"><div class="row"><b>Preview.</b> See it as: ${btns}</div>
      <div class="hint">Sample data, kept only on this page. Alerts show as pop-ups here; on the real app they arrive on each phone.</div></div>`;
  }

  function noGroup() {
    return `<div class="signin"><h1>Almost there</h1><p>You're signed in, but not added to a calendar yet. Ask Nil to add your email.</p>
      <button class="btn" data-act="signout">Sign out</button></div>`;
  }

  function signIn() {
    const m = st.signin;
    const err = st.error ? `<div class="error">${esc(st.error)}</div>` : '';
    const btn = (label) => `<div class="actions"><button class="btn primary" type="submit" ${st.busy ? 'disabled' : ''}>${st.busy ? '<span class="spinner"></span>' : ''}${label}</button></div>`;
    let body;
    if (m === 'newpw') {
      body = `<h1>Pick your password</h1><p>This replaces the temporary one from your email.</p>
        <form data-form="newpw"><div class="field"><label for="pw">New password</label><input class="input" id="pw" name="pw" type="password" autocomplete="new-password" required minlength="8"></div>
        <p class="who">At least 8 characters, with a number.</p>${err}${btn('Save and sign in')}</form>`;
    } else if (m === 'forgot') {
      body = `<h1>Reset password</h1><p>We'll email you a code.</p>
        <form data-form="forgot"><div class="field"><label for="em">Email</label><input class="input" id="em" name="email" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(st.signinEmail)}" required></div>${err}${btn('Email me a code')}</form>
        <div class="actions"><button class="btn" data-act="signin-mode" data-mode="signin">Back</button></div>`;
    } else if (m === 'reset') {
      body = `<h1>Enter the code</h1><p>Check your email for the code.</p>
        <form data-form="reset"><div class="field"><label for="code">Code</label><input class="input" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" required></div>
        <div class="field"><label for="pw2">New password</label><input class="input" id="pw2" name="pw" type="password" autocomplete="new-password" required minlength="8"></div>${err}${btn('Save password')}</form>`;
    } else {
      body = `<h1>Family calendar</h1><p>Sign in with the email or name and the password you were given.</p>
        <form data-form="signin"><div class="field"><label for="em">Email or name</label><input class="input" id="em" name="email" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(st.signinEmail)}" required></div>
        <div class="field"><label for="pw">Password</label><input class="input" id="pw" name="pw" type="password" autocomplete="current-password" required></div>${err}${btn('Sign in')}</form>
        <div class="actions"><button class="btn" data-act="signin-mode" data-mode="forgot">Forgot password</button></div>`;
    }
    return `<div class="signin">${body}</div>`;
  }

  function pushHint() {
    if (api.preview || st.hidePushHint || pushState() !== 'off') return '';
    return `<div class="banner"><h2>Turn on alerts</h2><div class="note">So changes and heads-ups reach this phone.</div>
      <div class="actions"><button class="btn primary small" data-act="push-on">Turn on</button><button class="btn small" data-act="push-later">Later</button></div></div>`;
  }

  function changeLine(ev) {
    if (ev.deleted) return 'Cancelled';
    if (/^Cancelled on/.test(ev.changeNote || '')) return ev.changeNote;
    if (ev.version === 1 && !ev.seriesId) return 'New';
    return 'Changed: ' + (ev.changeNote || 'updated');
  }

  function updatesBanner() {
    const ids = st.data.unseen.filter((id) => byId(id));
    if (!ids.length) return '';
    const evs = ids.map(byId);
    const items = evs.slice(0, 6).map((ev) => `<li><button class="link" data-act="open" data-id="${esc(ev.id)}" data-date="${esc(ev.changeDate || nextDate(ev))}" ${ev.deleted ? 'disabled' : ''}>
      ${faces(ev, 34)}<span><b>${esc(changeLine(ev))}:</b> ${esc(ev.title)}<div class="note">${esc(S.fmtWhen(ev, ev.changeDate || (ev.repeat ? undefined : ev.date)))} · ${esc(ev.updatedByName || ev.createdByName)}</div></span></button></li>`).join('');
    const more = evs.length > 6 ? `<div class="note">and ${evs.length - 6} more</div>` : '';
    return `<div class="banner warn"><h2><span class="count">${evs.length}</span> new or changed</h2><ul>${items}</ul>${more}
      <button class="btn primary small" data-act="gotit">Got it</button></div>`;
  }

  function draftsBanner() {
    if (!isParent()) return '';
    const d = live().filter((e) => e.draft);
    if (!d.length) return '';
    return `<div class="banner"><h2><span class="count">${d.length}</span> ${d.length === 1 ? 'draft from Claude' : 'drafts from Claude'} to review</h2>
      <div class="note">Already on everyone's calendar. Approve once you've checked them.</div>
      <div class="actions"><button class="btn primary small" data-act="drafts">Review</button></div></div>`;
  }

  // A person's filter also shows the group events they're part of: Both kids for each boy, Family for all four.
  const passes = (ev) => !st.filter || ev.tags.includes(st.filter) ||
    (ev.tags.includes('kids') && (st.filter === 'jishu' || st.filter === 'bishu')) ||
    (ev.tags.includes('family') && ['jishu', 'bishu', 'kids', 'parents'].includes(st.filter));

  function itemHtml(inst) {
    const ev = inst.ev;
    const n = nowLocal();
    const past = inst.date === n.date && !ev.allDay && toMin(ev.end || ev.start) + (ev.end ? 0 : 60) <= n.minutes;
    const badges = [];
    if (isParent() && ev.pendingDelete) badges.push('<span class="badge cancel">Cancel?</span>');
    else if (isParent() && ev.draft) badges.push('<span class="badge draft">Draft</span>');
    if (isParent()) {
      const sb = (st.data.seenBy || {})[ev.id] || {};
      for (const c of caregivers()) {
        if (sb[c.sub] === 'not-seen') badges.push(`<span class="badge unseen">${esc(c.name)} hasn't seen</span>`);
      }
    }
    const meta = [ev.tags.map(tagLabel).join(', '), ev.location || ''].filter(Boolean).map(esc).join(' · ');
    const time = ev.allDay ? '<span class="time">All day</span>'
      : `<span class="time">${esc(S.fmtTime(ev.start))}${ev.end ? `<span class="end">${esc(S.fmtTime(ev.end))}</span>` : ''}</span>`;
    return `<button class="item ${past ? 'past' : ''}" style="--c:${esc(tag(ev.tags[0]).color)}" data-act="open" data-id="${esc(ev.id)}" data-date="${esc(inst.date)}">
      ${faces(ev, 40)}<span class="main"><div class="title">${esc(ev.title)}</div><div class="meta"><span>${meta}</span>${badges.join('')}</div></span>${time}</button>`;
  }
  function dayHead(d) {
    const t = today();
    const label = d === t ? 'Today' : d === C.addDays(t, 1) ? 'Tomorrow' : null;
    return `<div class="day-head ${d === t ? 'today' : ''}"><span class="d">${esc(label || S.fmtDate(d, true))}</span>${label ? `<span class="sub">${esc(S.fmtDate(d, true))}</span>` : ''}</div>`;
  }

  function upcomingView() {
    const t = today();
    const insts = C.instances(live(), t, C.addDays(t, 60), passes);
    const days = new Map();
    for (const i of insts) {
      const d = i.date < t ? t : i.date;
      if (!days.has(d)) days.set(d, []);
      days.get(d).push(i);
    }
    let html = '';
    if (!days.size) html += `<div class="empty"><b>All clear</b>Nothing in the next two months${st.filter ? ' for ' + esc(tagLabel(st.filter)) : ''}. Tap + to add something.</div>`;
    for (const [d, list] of days) html += dayHead(d) + `<div class="card">${list.map(itemHtml).join('')}</div>`;
    return html;
  }

  function monthView() {
    const [y, m] = st.month.split('-').map(Number);
    const first = C.ymd(y, m, 1);
    const gridStart = C.addDays(first, -C.weekday(first));
    const gridEnd = C.addDays(gridStart, 41);
    const insts = C.instances(live(), gridStart, gridEnd, passes);
    const t = today();
    const sel = st.day || (st.month === t.slice(0, 7) ? t : first);
    let cells = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<div class="wd">${d}</div>`).join('');
    for (let i = 0; i < 42; i++) {
      const d = C.addDays(gridStart, i);
      const here = insts.filter((x) => C.covers(x, d));
      const pips = here.slice(0, 5).map((x) => `<span class="pip" style="background:${esc(tag(x.ev.tags[0]).color)}"></span>`).join('');
      const label = S.fmtDate(d, true) + (here.length ? ', ' + here.length + ' events' : '');
      cells += `<button class="cell ${d.slice(0, 7) !== st.month ? 'other' : ''} ${d === t ? 'today' : ''}" data-act="day" data-date="${d}" aria-pressed="${d === sel}" aria-label="${esc(label)}">
        <span class="n">${C.parts(d).d}</span><span class="pips">${pips}</span></button>`;
    }
    const dayList = insts.filter((x) => C.covers(x, sel));
    const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `<div class="month-nav"><button class="icon-btn" data-act="month" data-step="-1" aria-label="Previous month">${icon('left')}</button>
      <h2>${esc(monthName)}</h2><button class="btn small" data-act="month" data-step="0">Today</button>
      <button class="icon-btn" data-act="month" data-step="1" aria-label="Next month">${icon('right')}</button></div>
      <div class="grid">${cells}</div>
      ${dayHead(sel)}
      ${dayList.length ? `<div class="card">${dayList.map(itemHtml).join('')}</div>` : '<div class="empty">Nothing on this day.</div>'}`;
  }

  function settingsView() {
    const ps = pushState();
    const iosHint = isIOS() && !isStandalone();
    let push;
    if (api.preview) push = '<p>On the real app, each phone turns alerts on here once.</p>';
    else if (ps === 'on') push = '<p>Alerts are on for this phone.</p><button class="btn small" data-act="push-test">Send a test alert</button> <button class="btn small" data-act="push-off">Turn off</button>';
    else if (iosHint) push = `<p>On iPhone, alerts work once the app is on the home screen:</p><ol class="steps"><li>Open this page in Safari.</li><li>Tap the Share button, then <b>Add to Home Screen</b>.</li><li>Open Family from the home screen and turn alerts on here.</li></ol>`;
    else if (ps === 'blocked') push = '<p>Alerts are blocked for this site. Allow notifications for it in your browser or phone settings, then come back.</p>';
    else if (ps === 'unsupported') push = '<p>This browser cannot get alerts. On Android use Chrome; on iPhone add the app to the home screen from Safari.</p>';
    else push = '<button class="btn primary small" data-act="push-on">Turn on alerts</button>';

    let parent = '';
    if (isParent()) {
      const row = (key, thumb, name, who) => {
        const has = !!st.photos[key];
        return `<div class="photo-row">${thumb}<span class="name">${esc(name)}${who ? `<span class="who">${esc(who)}</span>` : ''}</span>
          <button class="btn small" data-act="photo-pick" data-key="${esc(key)}">${has ? 'Change' : 'Add photo'}</button>
          ${has ? `<button class="btn small danger" data-act="photo-remove" data-key="${esc(key)}" aria-label="Remove photo for ${esc(name)}">Remove</button>` : ''}</div>`;
      };
      const cover = `<span class="cover-thumb" style="${esc(heroPattern())}">${st.photos.cover ? `<img src="${esc(st.photos.cover)}" alt="">` : ''}</span>`;
      parent += `<div class="section"><h2>Photos</h2><p>Each face shows on that person's events. Everyone sees them; only you and ${esc(st.data.members.filter((m) => m.role === 'parent' && m.sub !== st.data.me.sub).map((m) => m.name).join(', ') || 'the other parent')} can change them.${api.preview ? ' In this preview, photos you add stay on this page only.' : ''}</p>
        <div class="card">${row('cover', cover, 'Across the top', 'A wide family photo works best')}
        ${tags().map((t) => row(t.id, t.id === 'kids' && !photoSrc('kids') ? faces({ tags: ['kids'] }, 48) : av(t.id, 48), tagLabel(t.id), t.id === 'sabrina' && !st.photos.sabrina ? 'Drawn avatar for now' : t.id === 'family' && !st.photos.family && st.photos.cover ? 'Using the photo across the top' : '')).join('')}</div>
        <input type="file" id="p-file" accept="image/*" hidden></div>`;
      const hu = (st.data.group.settings && st.data.group.settings.headsUp) || 60;
      parent += `<div class="section"><h2>Who events are for</h2><p>Claude reads these notes to file things under the right person.</p>
        <form data-form="tags"><div class="card">${tags().map((t) => `<div class="tag-edit"><div class="row2"><input class="input" name="label:${esc(t.id)}" value="${esc(t.label)}" aria-label="Name for ${esc(t.label)}" maxlength="40">
          <input class="input" type="color" name="color:${esc(t.id)}" value="${esc(t.color)}" aria-label="Color" style="max-width:64px;padding:4px"></div>
          <textarea class="input" name="note:${esc(t.id)}" aria-label="Note for Claude about ${esc(t.label)}" style="min-height:60px;margin-top:6px">${esc(t.note || '')}</textarea></div>`).join('')}</div>
        <div class="field"><label for="hu">Default heads-up for ${esc(caregivers().map((c) => c.name).join(', ') || 'Sabrina')}</label>
        <select class="input" id="hu" name="headsUp">${[15, 30, 45, 60, 90, 120].map((n) => `<option value="${n}" ${n === hu ? 'selected' : ''}>${S.fmtMinutes(n)} before</option>`).join('')}</select></div>
        <div class="actions"><button class="btn primary" type="submit">Save</button></div></form></div>`;
    }
    return `<div class="section"><h2>Alerts on this phone</h2>${push}</div>${parent}
      <div class="section"><h2>Account</h2><p>Signed in as ${esc(st.data.me.name)}${api.preview ? ' (preview)' : ''}.</p>${api.preview ? '' : '<button class="btn small" data-act="signout">Sign out</button>'}</div>`;
  }

  function tabsBar() {
    const tab = (v, label, ic) => `<button data-act="view" data-view="${v}" aria-current="${st.view === v ? 'page' : 'false'}">${icon(ic)}${label}</button>`;
    const ask = `<button data-act="ask">${icon('spark')}Ask Claude</button>`;
    return `<nav class="tabs"><div class="inner">${tab('upcoming', 'Upcoming', 'list')}${tab('month', 'Month', 'cal')}${ask}${tab('settings', 'Settings', 'gear')}</div></nav>`;
  }

  /* ---------- sheets ---------- */
  function openSheet(s) { st.sheet = s; renderSheet(); }
  function closeSheet() { st.sheet = null; renderSheet(); }
  function openDetail(id, date) { openSheet({ type: 'detail', id, date }); }

  function renderSheet() {
    const s = st.sheet;
    if (!s || !st.data) { $sheet.innerHTML = ''; return; }
    const body = { detail: detailSheet, edit: editSheet, ask: askSheet, drafts: draftsSheet, choose: chooseSheet }[s.type](s);
    if (body == null) { st.sheet = null; $sheet.innerHTML = ''; return; }
    $sheet.innerHTML = `<div class="scrim" data-act="scrim"><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${body}</div></div>`;
    const first = $sheet.querySelector('[autofocus]');
    if (first) first.focus();
  }
  const head = (title, lead) => `<div class="sheet-head">${lead || ''}<h2>${esc(title)}</h2><button class="icon-btn" data-act="close" aria-label="Close">${icon('close')}</button></div>`;

  function detailSheet(s) {
    const ev = byId(s.id);
    if (!ev || ev.deleted) return null;
    const kv = (k, v) => (v ? `<div class="kv"><span class="k">${esc(k)}</span><span class="v">${v}</span></div>` : '');
    const date = s.date || ev.date;
    let seen = '';
    if (isParent()) {
      const sb = (st.data.seenBy || {})[ev.id] || {};
      seen = caregivers().map((c) => sb[c.sub] === 'seen' ? `<span class="badge seen">${esc(c.name)} has seen this</span>` :
        sb[c.sub] === 'not-seen' ? `<span class="badge unseen">${esc(c.name)} hasn't seen this yet</span>` : '').join(' ');
    }
    const by = ev.createdByName + (ev.updatedByName && ev.updatedByName !== ev.createdByName ? ', changed by ' + ev.updatedByName : '');
    const actions = [];
    if (isParent() && ev.pendingDelete) {
      actions.push(`<button class="btn primary" data-act="approve" data-id="${esc(ev.id)}">Yes, cancel it</button>`, `<button class="btn" data-act="keep" data-id="${esc(ev.id)}">Keep it</button>`);
    } else if (isParent() && ev.draft) actions.push(`<button class="btn primary" data-act="approve" data-id="${esc(ev.id)}">Approve</button>`);
    if (canEdit(ev)) actions.push(`<button class="btn" data-act="edit" data-id="${esc(ev.id)}" data-date="${esc(date)}">Edit</button>`, `<button class="btn danger" data-act="delete" data-id="${esc(ev.id)}" data-date="${esc(date)}">Delete</button>`);
    const status = isParent() && ev.pendingDelete ? '<div class="banner warn" style="margin-top:0">Claude thinks this is cancelled. It stays on everyone\'s calendar until you say yes.</div>'
      : isParent() && ev.draft ? '<div class="banner" style="margin-top:0">Draft from Claude. Everyone already sees it; approve once it looks right.</div>' : '';
    const before = isParent() && ev.draft && ev.before ? kv('Was', esc(S.fmtWhen(Object.assign({}, ev, ev.before)))) : '';
    return head(ev.title, faces(ev)) + status +
      kv('When', esc(S.fmtWhen(ev, date))) +
      kv('Repeats', esc(S.fmtRepeat(ev))) + before +
      kv('For', ev.tags.map((t) => `<span class="chip">${av(t)}${esc(tagLabel(t))}</span>`).join(' ')) +
      kv('Where', esc(ev.location)) + kv('Notes', esc(ev.notes)) +
      kv('Heads-up', esc(ev.headsUp == null ? 'None' : (ev.allDay ? 'At 7 AM that day' : S.fmtMinutes(ev.headsUp) + ' before'))) +
      kv('Added by', esc(by) + (ev.source === 'claude' ? ' with Claude' : '')) +
      (seen ? `<div class="kv"><span class="k">Seen</span><span class="v">${seen}</span></div>` : '') +
      `<div class="actions">${actions.join('')}</div>`;
  }

  const HEADSUPS = [[null, 'None'], [0, 'At the start'], [15, '15 min before'], [30, '30 min before'], [60, '1 hr before'], [120, '2 hr before'], [1440, '1 day before']];

  function editSheet(s) {
    const ev = s.id ? byId(s.id) : null;
    const t = today();
    const d = s.draftValues || (ev ? Object.assign({}, ev, s.scope === 'one' ? { date: s.date, repeat: null } : {}) :
      { title: '', date: s.date || t, allDay: false, start: nextHalfHour(), end: '', tags: isParent() ? [] : [], repeat: null, location: '', notes: '',
        headsUp: (st.data.group.settings && st.data.group.settings.headsUp) || 60 });
    const allowed = tags().filter((x) => isParent() || x.forCaregiver);
    const tagChips = allowed.map((x) => `<button type="button" class="chip" data-act="tag" data-tag="${esc(x.id)}" aria-pressed="${(d.tags || []).includes(x.id)}">${av(x.id)}${esc(tagLabel(x.id))}</button>`).join('');
    const freq = (d.repeat && d.repeat.freq) || 'none';
    const freqOpts = [['none', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday'], ['weekly', 'Every week'], ['biweekly', 'Every other week'], ['monthly', 'Every month'], ['yearly', 'Every year']];
    const hu = d.headsUp === undefined ? 60 : d.headsUp;
    const huOpts = HEADSUPS.slice();
    if (hu != null && !huOpts.some((o) => o[0] === hu)) huOpts.push([hu, S.fmtMinutes(hu) + ' before']);
    const forLabel = isParent() ? 'Who is it for?' : 'Personal, or for the kids?';
    const title = s.id ? (s.scope === 'one' ? 'Change ' + S.fmtDate(s.date) + ' only' : 'Edit event') : 'Add event';
    return head(title) + `<form data-form="event">
      <div class="field"><label for="f-title">What</label><input class="input" id="f-title" name="title" value="${esc(d.title)}" maxlength="200" required ${s.id ? '' : 'autofocus'} placeholder="Swim class, early pickup, date night"></div>
      <div class="field"><span class="label">${forLabel}</span><div class="chips" id="f-tags">${tagChips}</div></div>
      <div class="field"><label class="switch"><input type="checkbox" name="allDay" ${d.allDay ? 'checked' : ''} data-act="allday"> All day</label></div>
      <div class="row2"><div class="field"><label for="f-date">${d.allDay ? 'From' : 'Date'}</label><input class="input" id="f-date" type="date" name="date" value="${esc(d.date)}" required></div>
        ${d.allDay ? `<div class="field"><label for="f-end-date">To (optional)</label><input class="input" id="f-end-date" type="date" name="endDate" value="${esc(d.endDate || '')}"></div>` : ''}</div>
      ${d.allDay ? '' : `<div class="row2"><div class="field"><label for="f-start">Starts</label><input class="input" id="f-start" type="time" name="start" value="${esc(d.start || '')}" required></div>
        <div class="field"><label for="f-end">Ends (optional)</label><input class="input" id="f-end" type="time" name="end" value="${esc(d.end || '')}"></div></div>`}
      ${s.scope === 'one' ? '' : `<div class="row2"><div class="field"><label for="f-rep">Repeats</label><select class="input" id="f-rep" name="freq" data-act="freq">${freqOpts.map(([v, l]) => `<option value="${v}" ${v === freq ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${freq !== 'none' ? `<div class="field"><label for="f-until">Until (optional)</label><input class="input" id="f-until" type="date" name="until" value="${esc((d.repeat && d.repeat.until) || '')}"></div>` : ''}</div>`}
      <div class="field"><label for="f-loc">Where (optional)</label><input class="input" id="f-loc" name="location" value="${esc(d.location || '')}" maxlength="300"></div>
      <div class="field"><label for="f-notes">Notes (optional)</label><textarea class="input" id="f-notes" name="notes" maxlength="3000" placeholder="What to pack, who's driving, pickup changes">${esc(d.notes || '')}</textarea></div>
      <div class="field"><label for="f-hu">Heads-up for ${esc(caregivers().map((c) => c.name).join(', ') || 'Sabrina')}</label><select class="input" id="f-hu" name="headsUp">${huOpts.map(([v, l]) => `<option value="${v == null ? 'none' : v}" ${v === hu ? 'selected' : ''}>${esc(d.allDay && v != null ? 'At 7 AM that day' : l)}</option>`).join('')}</select></div>
      <div class="error" id="f-err"></div>
      <div class="actions"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-act="close">Cancel</button></div></form>`;
  }
  function nextHalfHour() {
    let m = nowLocal().minutes; m = Math.min(23 * 60 + 30, Math.ceil((m + 1) / 30) * 30);
    return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  }

  function readEventForm(form) {
    const f = new FormData(form);
    const pressed = Array.from(form.querySelectorAll('#f-tags [aria-pressed="true"]')).map((b) => b.dataset.tag);
    const freq = f.get('freq') || 'none';
    const huRaw = f.get('headsUp');
    return {
      title: f.get('title') || '', date: f.get('date') || '', allDay: !!f.get('allDay'), endDate: f.get('endDate') || null,
      start: f.get('start') || null, end: f.get('end') || null, tags: pressed,
      repeat: freq === 'none' ? null : { freq, until: f.get('until') || null },
      location: f.get('location') || '', notes: f.get('notes') || '', headsUp: huRaw === 'none' ? null : Number(huRaw),
    };
  }

  function chooseSheet(s) {
    return head(s.title) + `<p class="who">${esc(s.text || '')}</p><div class="choice">${s.options.map((o, i) => `<button class="btn ${o.style || ''}" data-act="choose" data-i="${i}">${esc(o.label)}</button>`).join('')}
      <button class="btn" data-act="close">Never mind</button></div>`;
  }

  function draftsSheet() {
    const d = C.instances(live().filter((e) => e.draft), '1900-01-01', '2999-12-31').filter((x, i, a) => a.findIndex((y) => y.ev.id === x.ev.id) === i);
    if (!d.length) return head('Drafts') + '<div class="empty">All reviewed.</div>';
    return head(d.length === 1 ? '1 draft to review' : d.length + ' drafts to review') +
      '<p class="who">Everyone already sees these. Tap one to check or edit it.</p>' +
      `<div class="card">${d.map(itemHtml).join('')}</div>
      <div class="actions"><button class="btn primary" data-act="approve-all">Approve all</button></div>`;
  }

  function askSheet(s) {
    const files = s.files || [];
    const thumbs = files.map((f, i) => `<div class="thumb">${f.preview ? `<img src="${f.preview}" alt="">` : esc(f.name)}<button type="button" data-act="unattach" data-i="${i}" aria-label="Remove">×</button></div>`).join('');
    let result = '';
    if (s.busy) result = `<div class="result"><span class="spinner"></span>Claude is reading${files.length ? ' your ' + (files.length === 1 ? 'file' : 'files') : ''}. This can take a minute for a long PDF.</div>`;
    else if (s.result) {
      const r = s.result;
      const lines = r.applied.map((a) => a.error ? `<li>Couldn't add ${esc(a.title || 'one item')}: ${esc(a.error)}</li>` :
        `<li><button class="link" data-act="open" data-id="${esc(a.event.id)}" data-date="${esc(a.event.date)}"><b>${{ create: 'Added', update: 'Changed', delete: 'Suggested cancelling' }[a.action]}:</b> ${esc(a.event.title)}, ${esc(S.fmtWhen(a.event))}</button></li>`).join('');
      result = `<div class="result">${r.summary ? `<div>${esc(r.summary)}</div>` : ''}${r.question ? `<div><b>${esc(r.question)}</b></div>` : ''}
        ${lines ? `<ul>${lines}</ul><div class="who" style="margin-top:8px">${isParent() ? 'These are drafts: Sabrina sees them now, and you can approve them later.' : "They're on the calendar now, and Nil and Marian will check them."}</div>` : ''}</div>`;
    }
    return head('Ask Claude') + `<form data-form="ask">
      <div class="field"><label for="a-text" class="visually-hidden">What's happening</label>
      <textarea class="input" id="a-text" name="text" placeholder="e.g. Jishu has early release Friday at 12:30, and we're out for dinner Saturday from 7, back by 11" autofocus>${esc(s.text || '')}</textarea></div>
      <div class="thumbs">${thumbs}</div>
      <input type="file" id="a-file" accept="image/*,application/pdf" multiple hidden>
      <div class="actions"><button class="btn" type="button" data-act="attach">${icon('clip').replace('<svg', '<svg width="16" height="16" style="vertical-align:-3px;margin-right:4px"')}Photo or PDF</button>
      <button class="btn primary" type="submit" ${s.busy ? 'disabled' : ''}>Send</button></div></form>${result}
      <p class="who">Claude adds what it finds as drafts and can look things up, like a school's calendar.</p>`;
  }

  /* ---------- files for Claude ---------- */
  const MAX_TOTAL = 4.5 * 1024 * 1024;
  function readAsDataUrl(file) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
  }
  async function shrinkImage(file) {
    const url = await readAsDataUrl(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }
  async function addFiles(list) {
    const s = st.sheet;
    s.files = s.files || [];
    for (const f of list) {
      try {
        if (f.type === 'application/pdf') s.files.push({ name: f.name, type: f.type, data: await readAsDataUrl(f) });
        else if (f.type.startsWith('image/')) { const data = await shrinkImage(f); s.files.push({ name: f.name, type: 'image/jpeg', data, preview: data }); }
        else toast(f.name + ': only photos and PDFs');
      } catch (e) { toast("Couldn't read " + f.name); }
    }
    const total = s.files.reduce((n, f) => n + f.data.length, 0);
    if (total > MAX_TOTAL) { s.files.pop(); toast('That is too much at once. Send fewer or smaller files.'); }
    renderSheet();
  }

  // Crops to a square face (or a wide cover), small enough to keep on every phone.
  async function savePhoto(key, file) {
    if (!file.type.startsWith('image/')) { toast('Pick a photo'); return; }
    try {
      const img = await new Promise(async (res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = await readAsDataUrl(file); });
      const cover = key === 'cover';
      const W = cover ? 1200 : 320, H = cover ? 675 : 320;
      const k = Math.max(W / img.width, H / img.height);
      const w = W / k, h = H / k;
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      // Faces sit in the upper part of most photos, so crop portraits from a little above the middle.
      c.getContext('2d').drawImage(img, (img.width - w) / 2, (img.height - h) * (cover ? 0.4 : 0.3), w, h, 0, 0, W, H);
      let q = 0.82, data = c.toDataURL('image/jpeg', q);
      while (data.length > 340000 && q > 0.4) { q -= 0.1; data = c.toDataURL('image/jpeg', q); }
      await api.setPhoto(st.gid, key, data);
      toast('Photo saved');
      await refresh();
    } catch (e) { e && e.status ? fail(e) : toast("Couldn't read that photo"); }
  }

  /* ---------- alerts on this phone ---------- */
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  function pushState() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return isIOS() && !isStandalone() ? 'off' : 'unsupported';
    if (Notification.permission === 'denied') return 'blocked';
    return Notification.permission === 'granted' && localStorage.getItem('fc.push') === '1' ? 'on' : 'off';
  }
  function keyBytes(b64) {
    const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  }
  async function pushOn() {
    if (isIOS() && !isStandalone()) { st.view = 'settings'; render(); return; }
    if (pushState() === 'unsupported') { toast('This browser cannot get alerts'); return; }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Alerts were not allowed'); render(); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(st.data.vapidPublicKey) });
    await api.savePush(sub.toJSON());
    localStorage.setItem('fc.push', '1');
    toast('Alerts are on');
    render();
  }
  async function pushOff() {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) { await api.removePush(sub.endpoint).catch(() => {}); await sub.unsubscribe(); }
    localStorage.removeItem('fc.push');
    render();
  }
  let resubscribed = false;
  async function maybeResubscribe() {
    // Keeps the server's copy fresh if the phone rotated its push address.
    if (resubscribed || pushState() !== 'on') return;
    resubscribed = true;
    try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await api.savePush(sub.toJSON()); } catch (e) { /* next time */ }
  }

  // Moves the month view; 0 jumps back to today. A swipe slides the new month in from the side it came from.
  function shiftMonth(step) {
    if (!step) { st.month = today().slice(0, 7); st.day = today(); } else {
      const [y, m] = st.month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + step, 1));
      st.month = d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); st.day = null;
    }
    render();
    const g = document.querySelector('.grid');
    if (g && step) { g.classList.add(step > 0 ? 'slide-next' : 'slide-prev'); }
  }

  /* ---------- actions ---------- */
  async function act(name, el) {
    const s = st.sheet;
    switch (name) {
      case 'as': await api.switchUser(el.dataset.name); st.sheet = null; st.view = 'upcoming'; st.filter = null; await loadAll(); return;
      case 'view': st.view = el.dataset.view; render(); window.scrollTo(0, 0); return;
      case 'filter': st.filter = el.dataset.tag || null; render(); return;
      case 'month': shiftMonth(Number(el.dataset.step)); return;
      case 'day': st.day = el.dataset.date; render(); return;
      case 'new': openSheet({ type: 'edit', date: st.view === 'month' ? st.day || undefined : undefined }); return;
      case 'open': openDetail(el.dataset.id, el.dataset.date); return;
      case 'close': closeSheet(); return;
      case 'drafts': openSheet({ type: 'drafts' }); return;
      case 'ask': openSheet({ type: 'ask' }); return;
      case 'gotit': {
        const ids = st.data.unseen.slice();
        st.data.unseen = []; render();
        try { await api.seen(st.gid, ids); await refresh(); } catch (e) { fail(e); }
        return;
      }
      case 'approve': {
        const ev = byId(el.dataset.id);
        try { await api.approve(st.gid, [el.dataset.id]); toast(ev && ev.pendingDelete ? 'Cancelled' : 'Approved'); closeSheet(); await refresh(); } catch (e) { fail(e); }
        return;
      }
      case 'approve-all': {
        const ids = live().filter((e) => e.draft).map((e) => e.id);
        try { await api.approve(st.gid, ids); toast('All approved'); closeSheet(); await refresh(); } catch (e) { fail(e); }
        return;
      }
      case 'keep': try { await api.keep(st.gid, el.dataset.id); toast('Kept'); closeSheet(); await refresh(); } catch (e) { fail(e); } return;
      case 'edit': {
        const ev = byId(el.dataset.id); const date = el.dataset.date;
        if (ev.repeat) {
          openSheet({ type: 'choose', title: 'Change which?', text: ev.title + ' repeats.', options: [
            { label: S.fmtDate(date) + ' only', run: () => openSheet({ type: 'edit', id: ev.id, date, scope: 'one' }) },
            { label: 'Every time', run: () => openSheet({ type: 'edit', id: ev.id, date, scope: 'all' }) }] });
        } else openSheet({ type: 'edit', id: ev.id, date, scope: 'all' });
        return;
      }
      case 'delete': {
        const ev = byId(el.dataset.id); const date = el.dataset.date;
        const del = async (scope) => { try { await api.deleteEvent(st.gid, ev.id, scope, date); toast('Deleted'); closeSheet(); await refresh(); } catch (e) { fail(e); } };
        const opts = ev.repeat ? [{ label: 'Only ' + S.fmtDate(date), style: 'danger', run: () => del('one') }, { label: 'Every time', style: 'danger', run: () => del() }]
          : [{ label: 'Delete', style: 'danger', run: () => del() }];
        openSheet({ type: 'choose', title: 'Delete ' + ev.title + '?', text: 'Everyone gets told it is cancelled.', options: opts });
        return;
      }
      case 'choose': s.options[Number(el.dataset.i)].run(); return;
      case 'tag': el.setAttribute('aria-pressed', el.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); return;
      case 'attach': document.getElementById('a-file').click(); return;
      case 'photo-pick': st.photoKey = el.dataset.key; document.getElementById('p-file').click(); return;
      case 'photo-remove': {
        const key = el.dataset.key;
        openSheet({ type: 'choose', title: 'Remove this photo?', text: 'It goes for everyone. You can add another any time.', options: [
          { label: 'Remove', style: 'danger', run: async () => { closeSheet(); try { await api.setPhoto(st.gid, key, null); toast('Removed'); await refresh(); } catch (e) { fail(e); } } }] });
        return;
      }
      case 'unattach': s.files.splice(Number(el.dataset.i), 1); renderSheet(); return;
      case 'signin-mode': st.signin = el.dataset.mode; st.error = ''; render(); return;
      case 'signout': await api.signOut(); localStorage.removeItem('fc.push'); st.me = null; st.data = null; st.signin = 'signin'; render(); return;
      case 'push-on': try { await pushOn(); } catch (e) { toast("Couldn't turn on alerts: " + e.message); } return;
      case 'push-off': await pushOff(); return;
      case 'push-later': st.hidePushHint = true; render(); return;
      case 'push-test': {
        const reg = await navigator.serviceWorker.ready;
        reg.showNotification('Alerts work', { body: 'This is how changes and heads-ups will look.', icon: 'icons/icon-192.png' });
        return;
      }
      case 'scrim': if (el === event_target) closeSheet(); return;
      default:
    }
  }
  let event_target = null;

  // Re-render the edit form when a choice changes its shape (all day, repeats), keeping what was typed.
  function reshapeEdit(form) {
    const values = readEventForm(form);
    st.sheet.draftValues = values;
    renderSheet();
  }

  async function submit(name, form) {
    const f = new FormData(form);
    try {
      if (name === 'signin' || name === 'newpw' || name === 'forgot' || name === 'reset') {
        st.busy = true; st.error = ''; render();
        try {
          if (name === 'signin') {
            st.signinEmail = f.get('email');
            const r = await api.signIn(f.get('email'), f.get('pw'));
            if (r.challenge === 'NEW_PASSWORD') { st.signin = 'newpw'; return; }
            await loadAll();
          } else if (name === 'newpw') { await api.completeNewPassword(f.get('pw')); await loadAll(); }
          else if (name === 'forgot') { st.signinEmail = f.get('email'); await api.forgot(st.signinEmail); st.signin = 'reset'; }
          else { await api.confirmForgot(st.signinEmail, f.get('code'), f.get('pw')); st.signin = 'signin'; toast('Password saved. Sign in now.'); }
        } catch (e) { st.error = e.message; }
        finally { st.busy = false; render(); }
        return;
      }
      if (name === 'event') {
        const s = st.sheet;
        const input = readEventForm(form);
        const err = form.querySelector('#f-err');
        if (!input.tags.length) { err.textContent = isParent() ? 'Pick who it is for.' : 'Pick Personal or one of the kids.'; return; }
        form.querySelector('[type=submit]').disabled = true;
        try {
          if (s.id) await api.updateEvent(st.gid, s.id, input, s.scope, s.date);
          else await api.createEvent(st.gid, input);
          toast(s.id ? 'Saved. Everyone is told.' : 'Added. Everyone is told.');
          closeSheet(); await refresh();
        } catch (e) { err.textContent = e.message; form.querySelector('[type=submit]').disabled = false; }
        return;
      }
      if (name === 'ask') {
        const s = st.sheet;
        s.text = f.get('text');
        if (!s.text.trim() && !(s.files || []).length) return;
        s.busy = true; s.result = null; renderSheet();
        try {
          s.result = await api.assistant(st.gid, { text: s.text, files: (s.files || []).map((x) => ({ name: x.name, type: x.type, data: x.data })) });
          s.text = ''; s.files = [];
        } catch (e) { s.result = { summary: '', question: e.message, applied: [] }; }
        s.busy = false;
        await refresh();
        return;
      }
      if (name === 'tags') {
        const t = tags().map((x) => ({ id: x.id, label: f.get('label:' + x.id), color: f.get('color:' + x.id), note: f.get('note:' + x.id) }));
        await api.settings(st.gid, { tags: t, headsUp: Number(f.get('headsUp')) });
        toast('Saved'); await refresh();
      }
    } catch (e) { fail(e); }
  }

  /* ---------- wiring ---------- */
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type === 'checkbox')) return;
    event_target = e.target;
    if (el.dataset.act === 'scrim' && e.target !== el) return;
    e.preventDefault();
    act(el.dataset.act, el).catch(fail);
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'a-file') { addFiles(Array.from(e.target.files)); e.target.value = ''; return; }
    if (e.target.id === 'p-file') { const f = e.target.files[0]; e.target.value = ''; if (f && st.photoKey) savePhoto(st.photoKey, f); return; }
    if (e.target.dataset.act === 'allday' || e.target.dataset.act === 'freq') reshapeEdit(e.target.form);
  });
  document.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-form]');
    if (!form) return;
    e.preventDefault();
    submit(form.dataset.form, form);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st.sheet) closeSheet(); });

  // Swipe the month grid left or right to change month (fingers), or scroll sideways (trackpad).
  let swipe = null;
  document.addEventListener('touchstart', (e) => {
    if (st.view !== 'month' || st.sheet || e.touches.length !== 1 || !e.target.closest('.grid, .month-nav')) { swipe = null; return; }
    swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!swipe) return;
    const t = e.changedTouches[0]; const dx = t.clientX - swipe.x; const dy = t.clientY - swipe.y; swipe = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { e.preventDefault(); shiftMonth(dx < 0 ? 1 : -1); }
  });
  let wheelAt = 0, wheelX = 0, wheelLock = 0;
  document.addEventListener('wheel', (e) => {
    if (st.view !== 'month' || st.sheet || !e.target.closest('.grid') || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    const n = Date.now();
    if (n < wheelLock) return; // one month per flick, ignoring the trackpad's coasting
    if (n - wheelAt > 300) wheelX = 0;
    wheelAt = n; wheelX += e.deltaX;
    if (Math.abs(wheelX) > 80) { shiftMonth(wheelX > 0 ? 1 : -1); wheelX = 0; wheelLock = n + 600; }
  }, { passive: false });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && st.data) refresh().catch(() => {}); });
  setInterval(() => { if (document.visibilityState === 'visible' && st.data && !st.sheet) refresh().catch(() => {}); }, 60000);

  if (!api.preview && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'push' && st.data) refresh().catch(() => {});
      if (e.data && e.data.type === 'open' && e.data.url) { history.replaceState(null, '', e.data.url); handleUrl(); }
    });
  }
  if (api.preview) api.onAlert((who, p) => { if (st.data) toast(p.title, p.body, who + "'s phone"); refresh().catch(() => {}); });

  start();
})();
