// Lume service worker: works offline, shows push notifications, opens the right tab when tapped.
const CACHE = "lume-v38";
const SHELL = ["./", "index.html", "month.html", "manifest.webmanifest", "icons/lume.svg", "icons/icon-192.png", "icons/apple-touch-icon.png", "scripts/score.mjs", "scripts/topics.mjs", "scripts/notes.mjs", "scripts/state.mjs", "scripts/health.mjs"];

self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())) });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// network first, so new results and new versions show up at once; the cache covers offline use
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  // "no-cache" asks GitHub Pages every time (a quick check) instead of trusting the
  // browser's copy for 10 minutes, so a new version shows up on the next open
  e.respondWith(fetch(u.href, { cache: "no-cache", credentials: "same-origin" }).then(r => {
    if (r.ok && !u.search) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)) }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("index.html"))));
});

self.addEventListener("push", e => {
  let m = {};
  try { m = e.data ? e.data.json() : {} } catch (_) { m = { title: "Lume", body: e.data && e.data.text() } }
  e.waitUntil((async () => {
    await self.registration.showNotification(m.title || "Lume", {
      body: m.body || "", tag: m.tag || "lume", data: { url: m.url || "./" },
      icon: "icons/icon-192.png", badge: "icons/icon-192.png",
    });
    if (self.navigator.setAppBadge) {
      const n = (await self.registration.getNotifications()).length;
      self.navigator.setAppBadge(n).catch(() => {});
    }
  })());
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL(e.notification.data && e.notification.data.url || "./", self.registration.scope).href;
  e.waitUntil((async () => {
    const all = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) if (c.url.startsWith(self.registration.scope)) { await c.focus(); return c.navigate(url) }
    return clients.openWindow(url);
  })());
});
