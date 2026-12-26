const cacheName = 'alhadeera-field-shell-1';
const shell = '/field-tasks.html';
const files = [shell,'/field-tasks.js','/operation-dialog.js','/owner-preview.css','/feed-preview.css'];
self.addEventListener('install',(event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(files)).then(() => self.skipWaiting()));
});
self.addEventListener('activate',(event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) =>
    key.startsWith('alhadeera-field-shell-') && key !== cacheName).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch',(event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !files.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).catch(async () => (await caches.open(cacheName)).match(url.pathname)));
});
