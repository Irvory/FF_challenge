'use strict';

self.addEventListener('push', (event) => {
  const payload = event.data?.json();
  if (!payload?.tag || !payload?.title || !payload?.body) return;
  event.waitUntil(self.registration.showNotification(payload.title, {
    body: payload.body,
    tag: payload.tag,
    icon: new URL('assets/logo.png', self.registration.scope).href,
    badge: new URL('assets/logo.png', self.registration.scope).href,
    renotify: true,
    requireInteraction: false,
    silent: false,
    vibrate: [180, 90, 180],
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => client.url.startsWith(scope));
    if (existing) return existing.focus();
    return self.clients.openWindow(scope);
  })());
});
