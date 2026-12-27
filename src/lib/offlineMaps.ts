/**
 * Offline maps for New Zealand: routing (Valhalla), the map itself (a Protomaps extract) and place search (Photon), all set up by
 * the car itself from Settings (see offlineMapsMain.ts). This file holds the parts with no Electron in them, so they can be tested.
 */

/** The area downloaded: mainland New Zealand and Stewart Island, west to east, south to north. */
export const NZ_BBOX: [number, number, number, number] = [166.3, -47.4, 178.7, -34.2];
export const OSM_URL = "https://download.geofabrik.de/australia-oceania/new-zealand-latest.osm.pbf";
/** Photon's New Zealand data, in the format Photon 1.x imports. */
export const PHOTON_DUMP_URL = "https://download1.graphhopper.com/public/australia-oceania/new-zealand/photon-dump-new-zealand-1.0-latest.jsonl.zst";
export const PHOTON_JAR_URL = "https://github.com/komoot/photon/releases/download/1.3.0/photon-1.3.0.jar";
export const PROTOMAPS_BUILDS_URL = "https://build-metadata.protomaps.dev/builds.json";
/** Zoom 14 is the most detail worth storing: the map draws closer views from it (zoom 15 doubles the size, to about 635 MB). */
export const MAP_MAX_ZOOM = 14;
/**
 * The app's own address for the offline map: bravamap://tiles/{z}/{x}/{y}.mvt from the downloaded map file, and the fonts and
 * icons it is drawn with (bravamap://fonts/..., bravamap://sprites/...), which come with the app.
 */
export const OFFLINE_MAP_SCHEME = "bravamap";
/** The tile address for a request, or null if it is not one ("tiles/14/16247/10203.mvt" → [14, 16247, 10203]). */
export function tileAddress(host: string, path: string): [number, number, number] | null {
	if (host !== "tiles") return null;
	const match = /^\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.mvt$/.exec(path);
	if (!match) return null;
	const [z, x, y] = match.slice(1).map(Number);
	return z <= 22 && x < 2 ** z && y < 2 ** z ? [z, x, y] : null;
}
export const VALHALLA_PORT = 8002;
export const PHOTON_PORT = 2322;
/** Free space needed to start: the downloads, the routing build's working files and Photon's import, with room to spare. */
export const NEEDED_BYTES = 5e9;

export type OfflinePart = "routing" | "map" | "search";
export const PARTS: readonly OfflinePart[] = ["routing", "map", "search"];
export interface PartStatus { ready: boolean; /** When its data was downloaded (epoch ms). */ updated?: number; bytes?: number }
export interface OfflineMapsStatus {
	supported: boolean;
	parts: Record<OfflinePart, PartStatus>;
	installing: boolean;
	/** The part being set up now, and what it is doing. */
	part?: OfflinePart;
	step: string;
	error: string;
	freeBytes?: number;
	routingRunning: boolean;
}

/** The pmtiles tool's release file for this computer, or undefined where it has none. */
export function pmtilesAsset(version: string, platform: string = process.platform, arch: string = process.arch): string | undefined {
	const cpu = arch === "x64" ? "x86_64" : arch === "arm64" ? "arm64" : undefined;
	const os = platform === "linux" ? "Linux" : platform === "win32" ? "Windows" : platform === "darwin" ? "Darwin" : undefined;
	if (!cpu || !os) return undefined;
	const bare = version.replace(/^v/, "");
	return `go-pmtiles_${bare}_${os}_${cpu}.${platform === "linux" ? "tar.gz" : "zip"}`;
}

/** The newest Protomaps world build named in its builds list (keys like "20261207.pmtiles"). */
export function latestProtomapsBuild(builds: unknown): string | undefined {
	if (!Array.isArray(builds)) return undefined;
	const keys = builds.map(item => (item as { key?: unknown })?.key).filter((key): key is string => typeof key === "string" && /^\d{8}\.pmtiles$/.test(key));
	return keys.sort().pop();
}

/** The major version from `java -version` output ("openjdk version \"25.0.5\"" → 25, "1.8.0_402" → 8). */
export function javaMajor(output: string): number | undefined {
	const match = /version "(\d+)(?:\.(\d+))?/.exec(output);
	if (!match) return undefined;
	const first = Number(match[1]);
	return first === 1 && match[2] ? Number(match[2]) : first;
}

/** Sizes for Settings: "820 MB", "1.4 GB". */
export function formatBytes(bytes: number): string {
	if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
	return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/**
 * Whether a failed online request should be tried again offline. Problems with the connection (no network, a timeout, the
 * service failing) should; an answer the service gave on purpose, such as there being no road to the place, should not, since
 * offline routing would only say the same with older data.
 */
export function worthTryingOffline(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return !/no drivable route/i.test(message);
}

/** Marks "no road" as said by the offline maps with Mapbox out of reach. Mapbox may know one: a newer road, or a gravel one to a place with no other. */
export function onlyOffline(error: unknown): unknown {
	return error instanceof Error ? Object.assign(error, { onlyOffline: true }) : error;
}

/** There is no road to the place, and asking again will not make one. Not so while only the offline maps have been asked. */
export function noRoadThere(error: unknown): boolean {
	return !worthTryingOffline(error) && !(error as { onlyOffline?: boolean } | null)?.onlyOffline;
}

/** Valhalla's options for the route preferences Mapbox takes as `exclude`. */
export function valhallaCosting(avoid: readonly string[] = []): { auto: Record<string, number | boolean> } | undefined {
	const auto: Record<string, number | boolean> = {};
	if (avoid.includes("toll")) auto.use_tolls = 0;
	if (avoid.includes("ferry")) auto.use_ferry = 0;
	if (avoid.includes("unpaved")) auto.exclude_unpaved = true;
	return Object.keys(auto).length ? { auto } : undefined;
}

/** The query string for a Photon search near a position, as the online Photon is asked (see locationSearch.ts). */
export function photonQuery(query: string, position: [number, number], limit = 5): string {
	return new URLSearchParams({ q: query.trim(), lon: String(position[0]), lat: String(position[1]), lang: "en", limit: String(limit) }).toString();
}

/** The query string for a Photon reverse lookup at a map coordinate. */
export function photonReverseQuery(coords: [number, number]): string {
	return new URLSearchParams({ lon: String(coords[0]), lat: String(coords[1]), lang: "en", limit: "1" }).toString();
}

/** Formats a Photon `/reverse` GeoJSON response into a readable place name and address, or null if empty. */
export function formatPhotonReverse(data: unknown): { placeName: string; address?: string } | null {
	const feature = (data as { features?: { properties?: Record<string, unknown> }[] } | null)?.features?.[0];
	const props = feature?.properties;
	if (!props || typeof props !== "object") return null;
	const str = (key: string) => (typeof props[key] === "string" ? props[key].trim() : "");
	const name = str("name");
	const street = [str("housenumber"), str("street")].filter(Boolean).join(" ");
	const area = str("district") || str("locality") || str("city") || str("county");
	const placeName = name || street || area;
	if (!placeName) return null;
	const addressParts = [name && street ? street : "", area && area !== placeName ? area : ""].filter(Boolean);
	return { placeName, address: addressParts.length ? addressParts.join(", ") : undefined };
}
