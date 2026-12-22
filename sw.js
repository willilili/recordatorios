// Notificaciones y apertura sin conexión.
// GitHub Pages comparte dominio entre repositorios: aquí solo se tocan cachés con este prefijo.
const PREFIJO = "mis-tomas-";
const CACHE = PREFIJO + "v1";
const ARCHIVOS = ["./", "estilos.css", "config.js", "app.js", "manifest.webmanifest", "iconos/icono-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const n of await caches.keys()) {
      if (n.startsWith(PREFIJO) && n !== CACHE) await caches.delete(n);
    }
    await self.clients.claim();
  })());
});

// Primero la red, para tener siempre la última versión; la copia solo si no hay conexión.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const r = await fetch(e.request);
      if (r.ok) await cache.put(e.request, r.clone());
      return r;
    } catch (err) {
      const copia = await cache.match(e.request, { ignoreSearch: true });
      if (copia) return copia;
      throw err;
    }
  })());
});

self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* aviso sin contenido: se usa el texto general */ }
  // iOS exige mostrar siempre una notificación por cada aviso recibido.
  e.waitUntil(self.registration.showNotification(m.titulo || "Hora de tu toma", {
    body: m.cuerpo || "Abre la app para verla.",
    tag: m.etiqueta || "toma",
    renotify: true,
    icon: "iconos/icono-192.png",
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const abierta = ventanas.find((v) => v.url.startsWith(self.registration.scope));
    return abierta ? abierta.focus() : self.clients.openWindow(self.registration.scope);
  })());
});
