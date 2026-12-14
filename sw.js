// Permet d'ouvrir l'application même sans connexion.
const VERSION = 'recettes-v12';
const SHELL = ['./', 'index.html', 'app.js', 'config.js', 'supabase.js', 'manifest.webmanifest',
  'recettes-existantes.json', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== 'photos').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Photos : gardées sur l'appareil pour la cuisine hors connexion.
  if (url.pathname.includes('/storage/v1/object/sign/')) {
    const key = url.origin + url.pathname;
    e.respondWith(caches.open('photos').then(async c => {
      const hit = await c.match(key);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(key, res.clone());
      return res;
    }));
    return;
  }
  // L'application : d'abord le réseau (pour avoir la dernière version), sinon la copie.
  if (url.origin === location.origin) {
    e.respondWith(fetch(req, {cache: 'no-cache'}).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, {ignoreSearch: true}).then(r => r || caches.match('index.html'))));
  }
});
