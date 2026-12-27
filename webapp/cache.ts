/**
 * The last thing loaded of the car's stats, location and lists, kept on this phone so the app still shows them with no
 * signal. All of it is forgotten on unpairing.
 */
import type { Api } from "./api";

const PREFIX = "brava-kept:";
const KEPT = ["/stats", "/location", "/tracks", "/logbook", "/places", "/history"];
/** Set on a reply that came from the phone's own copy, which must not be edited and saved back. */
export const KEPT_HEADER = "x-brava-kept";

export function keeping(request: Api, storage: Pick<Storage, "getItem" | "setItem"> = localStorage): Api {
	const keep = (path: string, body: string) => { try { storage.setItem(PREFIX + path, body); } catch { /* No room: it is only a convenience. */ } };
	return async (path, init = {}) => {
		// A save may say which copy it was made from: "/logbook?basedOn=…".
		const name = path.split("?")[0];
		if (!KEPT.includes(name)) return request(path, init);
		if (init.method && init.method !== "GET") {
			const response = await request(path, init);
			if (response.ok && init.method === "PUT" && typeof init.body === "string") keep(name, JSON.stringify({ value: JSON.parse(init.body) }));
			return response;
		}
		const copy = () => {
			let body: string | null = null;
			try { body = storage.getItem(PREFIX + name); } catch { /* None. */ }
			return body === null ? null : new Response(body, { headers: { "content-type": "application/json", [KEPT_HEADER]: "1" } });
		};
		try {
			const response = await request(path, init);
			if (response.ok) { keep(name, await response.clone().text()); return response; }
			return (response.status >= 500 && copy()) || response;
		} catch (error) {
			const kept = copy();
			if (kept) return kept;
			throw error;
		}
	};
}

export function forgetKept(storage: Pick<Storage, "removeItem"> = localStorage) {
	for (const path of KEPT) storage.removeItem(PREFIX + path);
}
