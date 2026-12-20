// Service worker de Milky Track: notificaciones push y copia de la app para abrirla sin conexión.
const CACHE = 'mt-app-v1';
const CDN = ['https://cdn.jsdelivr.net/', 'https://cdnjs.cloudflare.com/'];

// Primero la red (así siempre llega la última versión); si no hay red, la copia guardada
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url), same = u.origin === self.location.origin;
  const key = same ? u.origin + u.pathname : r.url; // sin ?t=… para no acumular copias
  if (!same && !CDN.some((p) => r.url.startsWith(p))) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(r);
      if (res && res.ok) { const c = await caches.open(CACHE); c.put(key, res.clone()); }
      return res;
    } catch (x) {
      const hit = await caches.match(key);
      if (hit) return hit;
      throw x;
    }
  })());
});
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Milky Track', {
    body: d.body || '',
    icon: 'icons/icon-192.png',
    badge: 'icons/favicon-32.png',
    tag: d.tag || undefined,
    data: { url: d.url || './' }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow((e.notification.data && e.notification.data.url) || './');
  })());
});
