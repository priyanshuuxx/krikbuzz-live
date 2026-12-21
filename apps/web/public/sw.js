const CACHE = 'krikbuzz-shell-v2';
self.addEventListener('install', (event) => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  const shell = await fetch('/', { cache: 'reload' });
  if (!shell.ok) throw new Error('Could not cache the match centre');
  const html = await shell.clone().text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
  await cache.addAll([...new Set([...assets, '/manifest.webmanifest', '/icon.svg'])]);
  await cache.put('/', shell);
  await self.skipWaiting();
})()));
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith('krikbuzz-shell-') && key !== CACHE) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(event.request);
      if (response.ok && url.pathname.startsWith('/assets/')) await cache.put(event.request, response.clone());
      return response;
    } catch {
      return await cache.match(event.request.mode === 'navigate' ? '/' : event.request) || Response.error();
    }
  })());
});
self.addEventListener('push', (event) => {
  let data = { title: 'Krikbuzz Live', body: 'A wicket just fell.' };
  try { if (event.data) data = { ...data, ...event.data.json() }; } catch { /* use safe fallback */ }
  event.waitUntil(self.registration.showNotification(data.title, { body: data.body, icon: '/icon.svg', tag: 'krikbuzz-wicket' }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    const existing = windows.find((client) => 'focus' in client);
    return existing ? existing.focus() : self.clients.openWindow('/');
  }));
});
