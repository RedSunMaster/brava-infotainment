/**
 * The Minecraft map style: the world as the game draws it on a map you hold (blockMap.ts makes the pixels). It is one flat picture
 * laid over the whole basemap, made here tile by tile from street data: Mapbox's with a signal, the downloaded map's without.
 */
import { VectorTile } from "@mapbox/vector-tile";
import type { LayerSpecification, Map as MapboxMap, SourceSpecification } from "mapbox-gl";
import { PbfReader } from "pbf";
import { setStyleSettings, type BasemapSettings } from "./basemapSettings";
import { BLOCKS, COVER_BELOW, drawBlocks, sourceTile, type BlockTile, type TileAddress } from "./blockMap";
import { endFades } from "./drawnTiles";
import { lowestDrawing } from "./mapLooks";
import type { TimeOfDay } from "./mapStyle";
import { MAP_MAX_ZOOM, OFFLINE_MAP_SCHEME } from "./offlineMaps";

const PAPER = "brava-minecraft-paper", MAP = "brava-minecraft-map";
/** The game's maps have no names, icons or 3D, and nothing hidden should cost anything to draw. */
const LOOK: BasemapSettings = {
	showPlaceLabels: false, showRoadLabels: false, showTransitLabels: false, showPointOfInterestLabels: false, showLandmarkIcons: false, showLandmarkIconLabels: false,
	showAdminBoundaries: false, showPedestrianRoads: false, show3dObjects: false, show3dBuildings: false, show3dTrees: false, show3dLandmarks: false, show3dFacades: false,
};
/** The game's map paper, seen where the map has not been drawn yet. */
const PAPER_COLOUR = "#d6be96";
/** The picture gives off its own light, so it is dimmed by hand: white at night would glare in a dark car. */
const BRIGHTNESS: Record<TimeOfDay, number> = { day: 1, dawn: 0.85, dusk: 0.85, night: 0.5 };
/** Beyond this the blocks just grow. */
const CLOSEST = 17;

type Get<T> = (at: TileAddress) => Promise<T | null>;
interface Store { streets: Get<VectorTile>; cover: Get<VectorTile>; heights: Get<Heights> | null; deepest: number }
/** Ground heights in metres, `size` by `size` over a tile. */
interface Heights { size: number; metres: Float32Array }
const HEIGHTS_DEEPEST = 14;

/** Remembers the last `most` answers. One that failed is forgotten, so it is asked for again next time. */
export function remembered<T>(most: number, get: Get<T>): Get<T> {
	const kept = new Map<string, Promise<T | null>>();
	return at => {
		const key = named(at);
		const known = kept.get(key);
		const answer = known ?? get(at);
		kept.delete(key);
		kept.set(key, answer);
		if (!known) {
			answer.catch(() => { if (kept.get(key) === answer) kept.delete(key); });
			if (kept.size > most) kept.delete(kept.keys().next().value as string);
		}
		return answer;
	};
}

/** The tile's bytes, or null if there is no such tile. */
async function download(url: string): Promise<ArrayBuffer | null> {
	const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
	if (response.status === 404 || response.status === 204) return null;
	if (!response.ok) throw new Error(`Map tile: ${response.status}`);
	const bytes = await response.arrayBuffer();
	return bytes.byteLength ? bytes : null;
}
const vector = (url: (at: TileAddress) => string): Get<VectorTile> => remembered(24, async at => {
	const bytes = await download(url(at));
	return bytes && new VectorTile(new PbfReader(new Uint8Array(bytes)));
});
async function heights(url: string): Promise<Heights | null> {
	const bytes = await download(url);
	if (!bytes) return null;
	const picture = await createImageBitmap(new Blob([bytes]), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
	const size = picture.width, context = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true })!;
	context.drawImage(picture, 0, 0);
	picture.close();
	const { data } = context.getImageData(0, 0, size, size), metres = new Float32Array(size * size);
	for (let i = 0; i < metres.length; i++) metres[i] = -10_000 + (data[i * 4] * 65_536 + data[i * 4 + 1] * 256 + data[i * 4 + 2]) * 0.1;
	return { size, metres };
}

function mapboxStore(token = process.env.MAPBOX_TOKEN ?? ""): Store {
	const url = (tileset: string, kind: string) => ({ z, x, y }: TileAddress) => `https://api.mapbox.com/v4/${tileset}/${z}/${x}/${y}.${kind}?access_token=${encodeURIComponent(token)}`;
	const ground = url("mapbox.terrain-rgb", "pngraw");
	return { streets: vector(url("mapbox.mapbox-streets-v8", "vector.pbf")), cover: vector(url("mapbox.mapbox-terrain-v2", "vector.pbf")), heights: remembered(24, at => heights(ground(at))), deepest: 16 };
}
function downloadedStore(): Store {
	const tiles = vector(({ z, x, y }) => `${OFFLINE_MAP_SCHEME}://tiles/${z}/${x}/${y}.mvt`);
	return { streets: tiles, cover: tiles, heights: null, deepest: MAP_MAX_ZOOM };
}

/** The height at a point of a tile, from the heights of the tile it is in: evenly between the four nearest, and carried on past the edges. */
export function groundFrom({ size, metres }: Heights, address: TileAddress, from: TileAddress): (across: number, down: number) => number {
	const up = 2 ** (address.z - from.z), left = address.x - from.x * up, top = address.y - from.y * up;
	return (across, down) => {
		const px = ((left + across) / up) * size - 0.5, py = ((top + down) / up) * size - 0.5;
		const x = Math.max(0, Math.min(size - 2, Math.floor(px))), y = Math.max(0, Math.min(size - 2, Math.floor(py)));
		const fx = px - x, fy = py - y, at = y * size + x;
		return (metres[at] * (1 - fx) + metres[at + 1] * fx) * (1 - fy) + (metres[at + size] * (1 - fx) + metres[at + size + 1] * fx) * fy;
	};
}

const WORLD: TileAddress = { z: 0, x: 0, y: 0 };
async function gather(store: Store, address: TileAddress): Promise<BlockTile> {
	const find = async (get: Get<VectorTile>, deepest: number) => {
		const at = sourceTile(address, deepest), tile = await get(at);
		if (tile) return { tile, at };
		// The download has New Zealand, and one tile for the rest of the world.
		const world = await get(WORLD);
		return world ? { tile: world, at: WORLD } : undefined;
	};
	const high = sourceTile(address, HEIGHTS_DEEPEST);
	const [streets, cover, ground] = await Promise.all([
		find(store.streets, store.deepest),
		address.z < COVER_BELOW ? find(store.cover, store.deepest) : undefined,
		// The map is still a map without its hills.
		store.heights?.(high).catch((): null => null),
	]);
	return { streets, cover, ground: ground ? groundFrom(ground, address, high) : undefined };
}

interface Tiles { update?: () => void; clearTiles?: () => void }
/** Tries again this long after tiles could not be fetched, while there are any. */
const RETRY_MS = 5_000;

const named = ({ z, x, y }: TileAddress) => `${z}/${x}/${y}`;
/** Does jobs in order, this many at once, and drops those nobody wants any more when their turn comes. */
function queue(atOnce: number, wanted: (key: string) => boolean) {
	const waiting: { key: string; start: () => void; drop: () => void }[] = [];
	let running = 0;
	const next = () => {
		while (running < atOnce && waiting.length) {
			const job = waiting.shift()!;
			if (!wanted(job.key)) { job.drop(); continue; }
			running++;
			job.start();
		}
	};
	return <T>(key: string, work: () => Promise<T>) => new Promise<T>((resolve, reject) => {
		waiting.push({ key, start: () => void work().then(resolve, reject).finally(() => { running--; next(); }), drop: () => reject(new Error("No longer wanted")) });
		next();
	});
}

/**
 * The source the map asks for tiles. One is drawn at a time, with a pause between, so a screenful does not hold up the map or a tap.
 * A flight to or from the globe passes hundreds of tiles: those already behind it are neither fetched nor drawn.
 */
export function blockSource(store: Store) {
	const missing = new Map<string, TileAddress>(), wanted = new Map<string, number>();
	let retry: ReturnType<typeof setTimeout> | undefined, gone = false;
	const want = (key: string, by: 1 | -1) => { const left = (wanted.get(key) ?? 0) + by; if (left > 0) wanted.set(key, left); else wanted.delete(key); };
	const isWanted = (key: string) => !gone && wanted.has(key);
	const fetching = queue(8, isWanted), drawing = queue(1, isWanted);
	const picture = remembered<ImageData>(80, async address => {
		const key = named(address), data = await fetching(key, () => gather(store, address));
		return drawing(key, async () => {
			await new Promise(resolve => setTimeout(resolve, 4));
			return new ImageData(drawBlocks(address, data) as Uint8ClampedArray<ArrayBuffer>, BLOCKS, BLOCKS);
		});
	});
	const tryAgain = async () => {
		retry = undefined;
		const [first] = missing.values();
		if (!first || gone) return;
		const key = named(first);
		want(key, 1);
		try { await picture(first); } catch { plan(); return; } finally { want(key, -1); }
		if (gone) return;
		// The rest are asked for by the map itself. Those already drawn are remembered, so they are back at once.
		missing.clear();
		source.clearTiles?.();
		source.update?.();
	};
	const plan = () => { if (!gone) retry ??= setTimeout(() => void tryAgain(), RETRY_MS); };
	const source: Tiles & Record<string, unknown> = {
		type: "custom", dataType: "raster", tileSize: 512, minzoom: 0, maxzoom: CLOSEST,
		loadTile: async (address: TileAddress, { signal }: { signal: AbortSignal }) => {
			const key = named(address);
			let wants = true;
			const letGo = () => { if (wants) { wants = false; want(key, -1); } };
			want(key, 1);
			signal.addEventListener("abort", letGo);
			try {
				const drawn = await picture(address);
				missing.delete(key);
				return drawn;
			} catch {
				if (!signal.aborted) { missing.set(key, address); plan(); }
				return undefined; // The tile above it, if there is one, is shown larger.
			} finally { letGo(); signal.removeEventListener("abort", letGo); }
		},
		// Scrolled away: no longer missed.
		unloadTile: (address: TileAddress) => { missing.delete(named(address)); },
		onAdd: endFades.onAdd,
		onRemove: (map: MapboxMap) => { gone = true; clearTimeout(retry); endFades.onRemove(map); },
	};
	return source;
}

export const minecraftStyleOn = (map: MapboxMap): boolean => !!map.getLayer(MAP);
/** Which map each map's picture was made from. */
const madeOffline = new WeakMap<MapboxMap, boolean>();

/** Puts the map into the Minecraft look, or brings it up to date: the time of day, and which map it is drawn from. */
export function applyMinecraftStyle(map: MapboxMap, offline = false, period: TimeOfDay = "day"): void {
	try {
		if (map.getSource(MAP) && madeOffline.get(map) !== offline) removeMinecraftStyle(map);
		setStyleSettings(map, LOOK);
		const bright = BRIGHTNESS[period];
		if (!minecraftStyleOn(map)) {
			madeOffline.set(map, offline);
			const below = lowestDrawing(map);
			if (!map.getSource(MAP)) map.addSource(MAP, blockSource(offline ? downloadedStore() : mapboxStore()) as unknown as SourceSpecification);
			if (!map.getLayer(PAPER)) map.addLayer({ id: PAPER, type: "background", slot: "middle", paint: { "background-color": PAPER_COLOUR, "background-emissive-strength": 1 } } as LayerSpecification, below);
			map.addLayer({ id: MAP, type: "raster", slot: "middle", source: MAP, paint: { "raster-resampling": "nearest", "raster-fade-duration": 0, "raster-emissive-strength": 1 } } as LayerSpecification, below);
		}
		map.setPaintProperty(MAP, "raster-brightness-max", bright);
		map.setPaintProperty(PAPER, "background-color", `rgb(${[214, 190, 150].map(part => Math.round(part * bright)).join(",")})`);
	} catch (cause) { console.warn("Minecraft map look could not be applied:", cause); }
}

/** Takes the block map off. The basemap's settings are given back by whichever look comes next (see useMapStyle). */
export function removeMinecraftStyle(map: MapboxMap): void {
	try {
		for (const id of [MAP, PAPER]) if (map.getLayer(id)) map.removeLayer(id);
		if (map.getSource(MAP)) map.removeSource(MAP);
	} catch (cause) { console.warn("Minecraft map look could not be removed:", cause); }
}
