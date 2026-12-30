const CACHE_NAME = 'liftlog-v18';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './logic.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        ASSETS.map((url) =>
          fetch(new Request(url, { cache: 'reload' })).then((res) => {
            if (res && res.ok) return cache.put(url, res);
          })
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('liftlog-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isStaticMedia = /\.(png|svg|jpg|jpeg|webp|ico)$/i.test(url.pathname);
  if (isStaticMedia) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((response) => {
            if (response && response.status === 200 && response.type === 'basic') {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
            }
            return response;
          })
          .catch(() => undefined);
      })
    );
    return;
  }

  event.respondWith((async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await fetch(request, { cache: 'no-cache', signal: controller.signal });
      clearTimeout(timeoutId);
      if (response && response.status === 200 && response.type === 'basic') {
        const clone = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
      }
      return response;
    } catch {
      clearTimeout(timeoutId);
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') {
        return caches.match('./index.html');
      }
      return undefined;
    }
  })());
});

async function notifyClients(message) {
  const clientsList = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true
  });
  for (const client of clientsList) {
    client.postMessage(message);
  }
}

self.addEventListener('notificationclick', (event) => {
  const action = event.action || '';
  const phase = event.notification.data?.phase || '';
  event.notification.close();

  event.waitUntil((async () => {
    if (action === 'stop' || action === 'dismiss' || action === 'add30' || action === 'resume') {
      await notifyClients({ type: 'REST_TIMER_ACTION', action });
      return;
    }

    if (phase === 'alarm') {
      await notifyClients({ type: 'REST_TIMER_ACTION', action: 'stop' });
    }

    const clientsList = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    });
    for (const client of clientsList) {
      if ('focus' in client) {
        return client.focus();
      }
    }
    if (self.clients.openWindow) {
      return self.clients.openWindow('./');
    }
  })());
});

self.addEventListener('notificationclose', (event) => {
  if (event.notification.data?.phase === 'alarm') {
    event.waitUntil(notifyClients({ type: 'REST_TIMER_ACTION', action: 'stop' }));
  }
});
