// Lets the app open without a connection, or on a poor one. The page asks the network first, so a new version is picked up
// at once; the version kept from last time opens instead when that fails or takes too long, and the new one is kept for next
// time. Nothing about the car (its location, stats or map) is ever kept here.
const CACHE = "brava-shell-v1";
/** How long the network has to bring the latest version, page and script, before the kept one opens. */
const PATIENCE_MS = 3000;
// Only the app's own files: never data, and never an address carrying something shared to the app.
const SHELL = /^\/[\w-]+(\.[\w-]+)*\.(html|js|png|jpg|glb|webmanifest)$/;
/** The app's script is named after its content, so one with the same name never changes. */
const SCRIPT = /\/app\.\w+\.js/g;
const scriptsOf = async (page) => (await page.clone().text()).match(SCRIPT) ?? [];

/** A full phone must not lose a good reply. */
async function keep(cache, name, response) {
	try { await cache.put(name, response); return true; } catch { return false; }
}

/** Scripts on their way, so one asked for by the page and by an update is only downloaded once. */
const coming = new Map();
function script(cache, name) {
	const found = coming.get(name) ?? (async () => {
		const kept = await cache.match(name);
		if (kept) return { response: kept, saved: true };
		const response = await fetch(name);
		return { response, saved: response.ok && await keep(cache, name, response.clone()) };
	})().finally(() => coming.delete(name));
	coming.set(name, found);
	return found;
}

/** Keeps a page that has just arrived, after its script, so that the copy on the phone is always one whole version. */
async function update(cache, page) {
	if (!page.ok) throw new Error(`The page answered ${page.status}`);
	const wanted = await scriptsOf(page);
	// The version before stays until next time: a page opened from it may still be about to ask for its script.
	const before = await cache.match("/");
	const used = [...wanted, ...(before ? await scriptsOf(before) : [])];
	for (const { url } of await cache.keys()) {
		const name = new URL(url).pathname;
		if (name.match(SCRIPT)?.[0] === name && !used.includes(name)) await cache.delete(name);
	}
	let whole = true;
	for (const name of wanted) {
		const { response, saved } = await script(cache, name);
		if (!response.ok) throw new Error(`${name} answered ${response.status}`);
		whole &&= saved;
	}
	if (whole) await keep(cache, "/", page.clone());
}

async function openPage(event) {
	const cache = await caches.open(CACHE);
	const latest = fetch("/", { cache: "no-cache" });
	const updated = latest.then((page) => update(cache, page.clone()));
	event.waitUntil(updated.catch(() => {}));
	const kept = await cache.match("/");
	const usable = kept && (await Promise.all((await scriptsOf(kept)).map((name) => cache.match(name)))).every(Boolean);
	let page;
	if (usable) {
		const patience = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS, kept));
		page = await Promise.race([updated.then(() => latest, () => kept), patience]);
	} else page = await latest.catch((error) => { if (kept) return kept; throw error; });
	// Made afresh, so the page keeps the address it was opened with, and with it whatever was shared to the app.
	return new Response(page.clone().body, page);
}

self.addEventListener("install", (event) => {
	self.skipWaiting();
	// The first visit loads before this file does, so what it needs to open again without a signal is kept now.
	event.waitUntil((async () => update(await caches.open(CACHE), await fetch("/", { cache: "no-cache" })))().catch(() => {}));
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
	const { request } = event;
	const url = new URL(request.url);
	if (request.method !== "GET" || url.origin !== self.location.origin) return;
	// A place shared to the app arrives as "/?title=…". The page reads that itself, so it is neither sent nor kept.
	if (url.pathname === "/" && (request.mode === "navigate" || !url.search)) { event.respondWith(openPage(event)); return; }
	if (url.search || !SHELL.test(url.pathname)) return;
	event.respondWith((async () => {
		const cache = await caches.open(CACHE);
		if (url.pathname.match(SCRIPT)?.[0] === url.pathname) return (await script(cache, url.pathname)).response.clone();
		let response;
		try { response = await fetch(request); } catch (error) {
			const kept = await cache.match(request);
			if (kept) return kept;
			throw error;
		}
		if (response.ok) await keep(cache, request, response.clone());
		return response;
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
