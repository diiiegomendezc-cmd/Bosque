/* Service worker: guarda la app en el dispositivo para abrirla sin conexión. Tus datos no pasan por aquí. */
const CACHE = 'bosque-e4aa37af24';
const FILES = ["./","index.html","app.js?v=e4aa37af24","manifest.webmanifest","fonts/fonts.css?v=e4aa37af24","fonts/outfit-latin-200-normal.woff2","fonts/outfit-latin-300-normal.woff2","fonts/outfit-latin-500-normal.woff2","fonts/outfit-latin-600-normal.woff2","fonts/outfit-latin-700-normal.woff2","fonts/outfit-latin-800-normal.woff2","fonts/inter-latin-400-normal.woff2","fonts/inter-latin-500-normal.woff2","fonts/inter-latin-600-normal.woff2","fonts/inter-latin-700-normal.woff2","icons/icon-192.png","icons/icon-512.png","icons/apple-touch-icon.png"];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
/* Al tocar una notificación, abre la app en Foco */
self.addEventListener('notificationclick', (e) => { e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => { const c = cs[0]; if (c) { c.focus(); return; } return self.clients.openWindow('./#foco'); })); });
/* Notificaciones enviadas desde el servidor (para avisar con el teléfono bloqueado) */
self.addEventListener('push', (e) => { let d = {}; try { d = e.data ? e.data.json() : {}; } catch (err) {}
  e.waitUntil(self.registration.showNotification(d.title || 'Bosque', { body: d.body || 'Terminó tu bloque. Toca para elegir qué sigue.', tag: 'bosque-fase', renotify: true, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', vibrate: [300, 150, 300, 150, 300] })); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  /* Siempre pide la versión más reciente al servidor (sin la caché del navegador); sin conexión usa la copia guardada */
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
