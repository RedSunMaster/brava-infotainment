// Lets the app open without a connection. Always the network first, so a new version is picked up at once; the copy kept
// from last time is only used when that fails. Nothing about the car (its location, stats or map) is ever kept here.
const CACHE = "brava-shell-v1";
const DATA = ["/destination", "/stats", "/location", "/fog", "/car", "/config"];

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
	const { request } = event;
	const url = new URL(request.url);
	if (request.method !== "GET" || url.origin !== self.location.origin || DATA.includes(url.pathname)) return;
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
