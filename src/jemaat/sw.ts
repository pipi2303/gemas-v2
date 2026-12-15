/// <reference lib="webworker" />
import { cleanupOutdatedCaches, precacheAndRoute, createHandlerBoundToURL } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';

declare const self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

registerRoute(
  new NavigationRoute(createHandlerBoundToURL('index.html'), {
    denylist: [/^\/api\//],
  }),
);

registerRoute(
  ({ url }) => url.pathname.startsWith('/icons/') || url.pathname.startsWith('/logo-'),
  new CacheFirst({
    cacheName: 'jemaat-static',
    plugins: [new ExpirationPlugin({ maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 30 })],
  }),
);

self.addEventListener('push', event => {
  const data = event.data?.json() ?? { title: 'GEMAS', body: '' };
  event.waitUntil(
    self.registration.showNotification(String(data.title ?? 'GEMAS'), {
      body: String(data.body ?? ''),
      icon: '/icons/icon-192x192.png',
      badge: '/icons/icon-192x192.png',
      data: { url: data.url ?? '/jemaat/' },
    }),
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url: string = (event.notification.data as any)?.url ?? '/jemaat/';
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(clients => {
        const existing = clients.find(c => c.url.includes('/jemaat/'));
        return existing ? existing.focus() : self.clients.openWindow(url);
      }),
  );
});
