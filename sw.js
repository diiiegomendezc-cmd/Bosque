/* Service worker: guarda la app en el dispositivo para abrirla sin conexión. Tus datos no pasan por aquí. */
const CACHE = 'bosque-7e8e64d94b';
const FILES = ["./","index.html","app.js?v=7e8e64d94b","manifest.webmanifest","fonts/fonts.css?v=7e8e64d94b","fonts/outfit-latin-200-normal.woff2","fonts/outfit-latin-300-normal.woff2","fonts/outfit-latin-500-normal.woff2","fonts/outfit-latin-600-normal.woff2","fonts/outfit-latin-700-normal.woff2","fonts/outfit-latin-800-normal.woff2","fonts/inter-latin-400-normal.woff2","fonts/inter-latin-500-normal.woff2","fonts/inter-latin-600-normal.woff2","fonts/inter-latin-700-normal.woff2","icons/icon-192-v2.png","icons/icon-512-v2.png","icons/apple-touch-icon-v2.png","icons/favicon-v2.png","media/nosleep.mp4?v=7e8e64d94b"];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
/* Al tocar una notificación, abre la app en Foco */
self.addEventListener('notificationclick', (e) => { e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => { const c = cs[0]; if (c) { c.focus(); return; } return self.clients.openWindow('./#foco'); })); });
/* Notificaciones enviadas desde el servidor (para avisar con el teléfono bloqueado) */
self.addEventListener('push', (e) => { let d = {}; try { d = e.data ? e.data.json() : {}; } catch (err) {}
  e.waitUntil(self.registration.showNotification(d.title || 'Bosque', { body: d.body || 'Terminó tu bloque. Toca para elegir qué sigue.', tag: 'bosque-fase', renotify: true, icon: 'icons/icon-192-v2.png', badge: 'icons/icon-192-v2.png', vibrate: [300, 150, 300, 150, 300] })); });
/* Estrategia de caché:
   - Archivos con versión (app, fuentes, iconos): se sirven desde el dispositivo al instante (no cambian nunca).
   - La página (index.html): se pide al servidor con un límite de 3 s; sin conexión o red lenta, se usa la copia guardada.
   - Nada de Google/Firebase pasa por aquí: tus datos no se guardan en esta caché. */
const isVersioned = (u) => u.searchParams.has('v') || //(fonts|icons|media)//.test(u.pathname);
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (isVersioned(u)) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); } return r; })));
    return;
  }
  const net = fetch(e.request, { cache: 'no-cache' }).then((r) => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request.mode === 'navigate' ? './' : e.request, cp)); } return r; });
  const fallback = () => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./') || caches.match('index.html'));
  e.respondWith(new Promise((res) => { let done = false;
    const t = setTimeout(() => fallback().then((r) => { if (r && !done) { done = true; res(r); } }), 3000);
    net.then((r) => { if (!done) { done = true; clearTimeout(t); res(r); } }).catch(() => fallback().then((r) => { if (!done) { done = true; clearTimeout(t); res(r || Response.error()); } })); }));
});
