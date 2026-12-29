// Retire this scope without touching preferences, other apps or open edits.
self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{
  await self.clients.claim();
  await self.registration.unregister();
})()));
