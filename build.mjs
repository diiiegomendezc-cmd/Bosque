// Construye la web: app.js (todo el código en un archivo, sin CDNs), index.html y sw.js.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

await build({ entryPoints: ['src/main.js'], bundle: true, format: 'esm', minify: true, target: 'es2020', outfile: 'app.js', legalComments: 'external', logLevel: 'warning' });

const APPV = createHash('sha256').update(readFileSync('app.js')).update(readFileSync('src/app.css')).update(readFileSync('src/markup.html')).digest('hex').slice(0, 10);
const css = readFileSync('src/app.css', 'utf8'), markup = readFileSync('src/markup.html', 'utf8');
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://apis.google.com",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://apis.google.com https://tasks.googleapis.com https://oauth2.googleapis.com http://localhost:9099 http://localhost:8080 ws://localhost:8080",
  "frame-src https://*.firebaseapp.com https://accounts.google.com https://apis.google.com https://www.youtube-nocookie.com https://www.youtube.com http://localhost:9099",
  "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'none'"
].join('; ');
const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#000000">
<meta name="app-version" content="${APPV}">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Bosque">
<title>Bosque</title>
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" type="image/png" href="icons/favicon-v2.png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon-v2.png">
<link rel="stylesheet" href="fonts/fonts.css?v=${APPV}">
<style>
html,body{margin:0;padding:0;background:#000}
body{font:14px 'Inter',system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
${css}
</style>
</head>
<body>
${markup}
<script type="module" src="app.js?v=${APPV}"></script>
</body>
</html>
`;
writeFileSync('index.html', html);

const files = ['./', 'index.html', 'app.js?v=' + APPV, 'manifest.webmanifest', 'fonts/fonts.css?v=' + APPV, ...readFileSync('fonts/fonts.css', 'utf8').match(/[a-z0-9-]+\.woff2/g).map(f => 'fonts/' + f), 'icons/icon-192-v2.png', 'icons/icon-512-v2.png', 'icons/apple-touch-icon-v2.png', 'icons/favicon-v2.png', 'media/nosleep.mp4?v=' + APPV];
const version = APPV;
writeFileSync('sw.js', `/* Service worker: guarda la app en el dispositivo para abrirla sin conexión. Tus datos no pasan por aquí. */
const CACHE = 'bosque-${version}';
const FILES = ${JSON.stringify(files)};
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
const isVersioned = (u) => u.searchParams.has('v') || /\/(fonts|icons|media)\//.test(u.pathname);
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
`);
console.log('build ok · version', version);
