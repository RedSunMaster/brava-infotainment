// Lets the app open without a connection. Always the network first, so a new version is picked up at once; the copy kept
// from last time is only used when that fails. Nothing about the car (its location, stats or map) is ever kept here.
const CACHE = "brava-shell-v1";
// Only the app's own files: never data, and never an address carrying something shared to the app.
const SHELL = /^\/($|[\w-]+(\.[\w-]+)*\.(html|js|png|jpg|glb|webmanifest)$)/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
	const { request } = event;
	const url = new URL(request.url);
	if (request.method !== "GET" || url.origin !== self.location.origin || url.search || !SHELL.test(url.pathname)) return;
	event.respondWith((async () => {
		const cache = await caches.open(CACHE);
		try {
			const response = await fetch(request);
			if (response.ok) await cache.put(request, response.clone());
			return response;
		} catch (error) {
			const kept = await cache.match(request);
			if (kept) return kept;
			throw error;
		}
	})());
});

self.addEventListener("push", (event) => {
	let message = {};
	try { message = event.data.json(); } catch { /* A plain notification is still shown. */ }
	event.waitUntil(self.registration.showNotification(message.title ?? "Brava", { body: message.body, tag: message.tag, icon: "/icon-192.png" }));
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	event.waitUntil((async () => {
		const [open] = await self.clients.matchAll({ type: "window" });
		return open ? open.focus() : self.clients.openWindow("/");
	})());
});
