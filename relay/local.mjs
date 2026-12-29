/** Runs the relay on this computer for testing, with the database in memory: node relay/local.mjs */
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { handle } from "./worker.mjs";
import { sweep } from "./notices.mjs";

const TYPES = { html: "text/html", js: "text/javascript", svg: "image/svg+xml", webmanifest: "application/manifest+json", glb: "model/gltf-binary", css: "text/css", json: "application/json", webp: "image/webp", woff2: "font/woff2", jpg: "image/jpeg", png: "image/png" };

/** The part of Cloudflare's D1 interface the worker uses. */
export function memoryDb() {
	const db = new DatabaseSync(":memory:");
	db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
	return {
		prepare: (sql) => ({
			bind: (...values) => ({
				now: () => db.prepare(sql).run(...values),
				run: async () => db.prepare(sql).run(...values),
				first: async () => db.prepare(sql).get(...values) ?? null,
				all: async () => ({ results: db.prepare(sql).all(...values) }),
			}),
		}),
		// As on Cloudflare: all of them, or none.
		batch: async (statements) => {
			db.exec("BEGIN");
			try { const results = statements.map((statement) => statement.now()); db.exec("COMMIT"); return results; } catch (error) { db.exec("ROLLBACK"); throw error; }
		},
	};
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const env = { DB: memoryDb(), MAPBOX_WEB_TOKEN: process.env.MAPBOX_WEB_TOKEN, VAPID_PUBLIC: process.env.VAPID_PUBLIC, VAPID_PRIVATE: process.env.VAPID_PRIVATE };
	const port = Number(process.env.PORT) || 8787;
	// What Cloudflare's cron does when deployed.
	setInterval(() => void sweep(env, Date.now()).catch(console.warn), 60000).unref();
	createServer(async (req, res) => {
		// The phone web app, if it has been built (Cloudflare serves these itself when deployed).
		const name = new URL(req.url, "http://localhost").pathname.slice(1).replace(/(^|\/)$/, "$1index.html");
		const file = new URL(`./public/${name}`, import.meta.url);
		if (req.method === "GET" && /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(name) && existsSync(file)) {
			res.writeHead(200, { "content-type": TYPES[name.split(".").pop()] ?? "application/octet-stream" });
			res.end(readFileSync(file));
			return;
		}
		const chunks = [];
		let size = 0;
		for await (const chunk of req) { size += chunk.length; if (size <= 2000000) chunks.push(chunk); }
		const body = ["GET", "HEAD"].includes(req.method) || !size ? undefined : Buffer.concat(chunks);
		const response = await handle(new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers, body }), env);
		res.writeHead(response.status, Object.fromEntries(response.headers));
		res.end(await response.text());
	}).listen(port, "127.0.0.1", () => console.log(`Brava relay on http://127.0.0.1:${port}`));
}
