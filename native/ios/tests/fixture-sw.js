// Test fixture only. Default narrow scope never controls the app or transfer page.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', () => {});
