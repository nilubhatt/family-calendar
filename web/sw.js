/* Service worker: shows alerts and keeps the app shell for flaky connections. */
const SHELL = 'fc-shell-v2';
const FILES = ['./', 'index.html', 'styles.css', 'js/core.js', 'js/service.js', 'js/prompt.js', 'js/api.js', 'js/app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'fonts/bricolage.woff2', 'fonts/figtree.woff2', 'img/avatar-sabrina.svg'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  // Network first, so updates show up; fall back to the saved copy when offline.
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(SHELL).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});

self.addEventListener('push', (e) => {
  let p = {};
  try { p = e.data.json(); } catch (err) { p = { title: 'Family calendar', body: e.data ? e.data.text() : '' }; }
  e.waitUntil((async () => {
    await self.registration.showNotification(p.title || 'Family calendar', {
      body: p.body || '', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png',
      tag: p.kind === 'heads-up' ? 'hu-' + p.eventId : (p.eventId || p.kind || 'fc'), renotify: true,
      data: { url: p.url || './' },
    });
    for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'push' });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data && e.notification.data.url || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { if ('focus' in w) { await w.focus(); w.postMessage({ type: 'open', url }); return; } }
    await self.clients.openWindow(url);
  })());
});
