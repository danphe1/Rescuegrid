// The build replaces the two values below. The file list holds the Responder app only.
const VERSION = '__VERSION__', FILES = __FILES__
const CACHE = 'rescuer-' + VERSION

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('rescuer-') && n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  // Requests to the rescue server are never cached: old data must not look like live data.
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/command')) return
  if (e.request.mode === 'navigate' && (u.pathname === '/' || u.pathname.startsWith('/rescuer'))) {
    // Newest version first. Without an answer in 4 seconds, open the saved one.
    e.respondWith(fetch(e.request, { signal: AbortSignal.timeout(4000) }).then((r) => (r.ok && !r.redirected ? r : Promise.reject())).catch(() => caches.match('/rescuer', { cacheName: CACHE }).then((r) => r || Response.error())))
  } else if (FILES.includes(u.pathname)) {
    e.respondWith(caches.match(u.pathname, { cacheName: CACHE }).then((r) => r || fetch(e.request)))
  }
})
self.addEventListener('push', (e) => {
  let d = {}
  try { d = e.data.json() } catch { /* show the default text */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Rescue Command', {
    body: d.body || 'Open the app.', icon: '/icon-192.png', badge: '/icon-192.png', tag: d.kind || 'message', renotify: true,
    requireInteraction: d.kind === 'urgent' || d.kind === 'safe_due', vibrate: [300, 150, 300, 150, 300],
  }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => {
    const open = all.find((c) => new URL(c.url).pathname.startsWith('/rescuer'))
    return open ? open.focus() : self.clients.openWindow('/rescuer')
  }))
})
