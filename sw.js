// CHUD Leveling service worker: makes the app work offline.
// Bump VERSION whenever you change any app file so installed copies pick up the update.
const VERSION = 'chud-v5';
const APP_FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/data.js',
  './js/audio.js',
  './js/core.js',
  './js/gearart.js',
  './js/heroart.js',
  './js/game.js',
  './js/siege-data.js',
  './js/siege.js',
  './js/ui.js',
  './lib/phaser.min.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './assets/hero.png',
  './assets/hero-forest.png', './assets/hero-frost.png', './assets/hero-shadow.png', './assets/hero-gold.png',
  './assets/atlas/hero.png', './assets/atlas/hero.json',
  './assets/atlas/tower1.png', './assets/atlas/tower1.json', './assets/atlas/tower2.png', './assets/atlas/tower2.json',
  './assets/siege-map.webp',
];

self.addEventListener('install', e => {
  // cache:'reload' skips the browser HTTP cache so a new version never mixes in stale files
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(APP_FILES.map(u => new Request(u, {cache:'reload'}))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // App files come from this version's cache so every file matches. A new VERSION replaces them all at once.
  if (url.origin === self.location.origin) {
    const key = req.mode === 'navigate' ? './index.html' : req;
    e.respondWith(caches.open(VERSION).then(c => c.match(key, {ignoreSearch: req.mode === 'navigate'}).then(hit => hit || fetch(req).then(res => {
      if (res.ok) c.put(req, res.clone());
      return res;
    }))).catch(() => caches.match('./index.html')));
    return;
  }

  // Google Fonts: serve from cache, refresh in the background.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(VERSION).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone()); return res; }).catch(() => hit);
      return hit || net;
    })));
  }
});
