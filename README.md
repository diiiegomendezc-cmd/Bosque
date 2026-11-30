# Bosque

Pomodoros que plantan un bosque 3D. Web app instalable (móvil y computador), con inicio de sesión de Google y sincronización entre dispositivos.

## Privacidad

- **Este repositorio no contiene datos personales.** Tus áreas, proyectos, árboles y ajustes viven en tu base de datos de Firebase, no aquí.
- **Solo tu cuenta lee y escribe lo tuyo.** Las reglas de `firestore.rules` limitan cada cuenta a su carpeta `users/<uid>/`. Probado con los emuladores: otra cuenta o un visitante sin sesión reciben 403 al leer, listar o escribir.
- **La configuración de Firebase de `src/firebase-config.js` es pública por diseño.** Solo identifica el proyecto; lo que protege los datos son las reglas y los dominios autorizados.
- **Sin terceros.** El motor 3D (three.js), Firebase y las fuentes van dentro de la web, sin CDNs, analítica ni rastreadores. Una política de seguridad (CSP) bloquea cualquier otro servidor.
- **Al cerrar sesión** se borra la copia local de ese dispositivo.

## Desarrollo

```bash
npm install
npm run build        # genera app.js, index.html y sw.js
npm run emuladores   # Auth + Firestore locales; abre http://localhost:<puerto>/?emu=1
```

El código fuente está en `src/`. `app.js`, `index.html` y `sw.js` se generan con `npm run build` y se suben ya construidos para que GitHub Pages los sirva tal cual.
