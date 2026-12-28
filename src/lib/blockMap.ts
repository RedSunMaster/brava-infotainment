/**
 * The Minecraft map style's picture: the world as the game draws it on a map you hold. One flat pixel per block, in the colour of the
 * topmost block, and shaded the game's way: a block higher than the one north of it is lighter, a lower one darker, and water darkens
 * with depth through a checked pattern. This file turns street data into those pixels, with no map, canvas or network in it.
 */
import type { VectorTile, VectorTileLayer } from "@mapbox/vector-tile";

/** Blocks along each side of a tile. */
export const BLOCKS = 128;
/** Extra blocks worked out all round, so shading and water depth agree with the next tile's. */
const MARGIN = 5;
const SIZE = BLOCKS + 2 * MARGIN;

const COLOURS = {
	grass: [127, 178, 56], sand: [247, 233, 163], leaves: [0, 124, 0], water: [64, 64, 255], snow: [255, 255, 255], stone: [112, 112, 112],
	dirt: [151, 109, 77], concrete: [76, 76, 76], planks: [143, 119, 72], darkPlanks: [102, 76, 51], bricks: [153, 51, 51], quartz: [255, 252, 245],
	paleStone: [167, 167, 167], lime: [127, 204, 25],
} as const;
export type Block = keyof typeof COLOURS;
const NAMES = Object.keys(COLOURS) as Block[];
const NUMBER = Object.fromEntries(NAMES.map((name, i) => [name, i])) as Record<Block, number>;
/** How bright each of the three shades is, out of 255. */
const DARK = 180, NORMAL = 220, LIGHT = 255;

export interface TileAddress { z: number; x: number; y: number }
/** The tile a picture is drawn from: the one above it, which reaches well past the picture's edges, or the deepest there is. */
export function sourceTile({ z, x, y }: TileAddress, deepest: number): TileAddress {
	const from = Math.max(0, Math.min(deepest, z - 1)), up = 2 ** (z - from);
	return { z: from, x: Math.floor(x / up), y: Math.floor(y / up) };
}
/** Metres across one block of a tile. */
export function blockMetres({ z, y }: TileAddress): number {
	const north = Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z);
	return 40_075_017 / 2 ** z / BLOCKS / Math.cosh(north);
}

type Point = { x: number; y: number };
type Props = Record<string, string | number | boolean | undefined>;

/** A layer's shape, in its tile's own units, each ring as x, y, x, y... */
interface Shape { type: number; id: number; props: Props; rings: Int16Array[]; left: number; top: number; right: number; bottom: number }
/**
 * A layer's lines and areas, decoded once and kept as long as the tile is: many pictures come from one tile (64 of the closest from
 * each of the downloaded map's), and in a city decoding takes longer than drawing.
 */
const decoded = new WeakMap<VectorTileLayer, Shape[]>();
function shapes(layer: VectorTileLayer): Shape[] {
	const known = decoded.get(layer);
	if (known) return known;
	const list: Shape[] = [];
	for (let i = 0; i < layer.length; i++) {
		const feature = layer.feature(i);
		if (feature.type === 1) continue;
		const shape: Shape = { type: feature.type, id: feature.id ?? i, props: feature.properties as Props, rings: [], left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
		for (const points of feature.loadGeometry()) {
			const ring = new Int16Array(points.length * 2);
			points.forEach(({ x, y }, at) => {
				ring[at * 2] = x; ring[at * 2 + 1] = y;
				if (x < shape.left) shape.left = x; if (x > shape.right) shape.right = x;
				if (y < shape.top) shape.top = y; if (y > shape.bottom) shape.bottom = y;
			});
			shape.rings.push(ring);
		}
		list.push(shape);
	}
	decoded.set(layer, list);
	return list;
}
/** How far outside the picture a shape can be and still show on it, in blocks: half the widest road at the closest zoom, and a beach. */
const REACH = 12;

/** The blocks being laid: what each is, and how high. */
class Grid {
	readonly block = new Uint8Array(SIZE * SIZE);
	readonly height = new Float32Array(SIZE * SIZE);
	/** Where the shape being filled crosses each row. */
	private readonly crossings: number[][] = Array.from({ length: SIZE }, (): number[] => []);

	/** Calls `lay` for every block whose middle is inside the rings (holes and all). */
	fill(rings: Point[][], lay: (at: number) => void): void {
		let first = SIZE, last = -1;
		for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
			const a = ring[i], b = ring[j];
			// The rows whose middle this edge passes: each edge looks only at its own, as a city's shapes have thousands.
			const from = Math.max(0, Math.ceil(Math.min(a.y, b.y) - 0.5)), to = Math.min(SIZE, Math.ceil(Math.max(a.y, b.y) - 0.5));
			if (from >= to) continue;
			const slope = (b.x - a.x) / (b.y - a.y);
			for (let row = from; row < to; row++) this.crossings[row].push(a.x + (row + 0.5 - a.y) * slope);
			if (from < first) first = from;
			if (to > last) last = to;
		}
		for (let row = first; row < last; row++) {
			const crossings = this.crossings[row].sort((a, b) => a - b);
			for (let i = 0; i + 1 < crossings.length; i += 2) {
				const end = Math.min(SIZE - 1, Math.ceil(crossings[i + 1] - 0.5) - 1);
				for (let column = Math.max(0, Math.ceil(crossings[i] - 0.5)); column <= end; column++) lay(row * SIZE + column);
			}
			crossings.length = 0;
		}
	}

	/** Calls `lay` for the blocks along a line this many blocks wide, and never fewer than one. */
	line(points: Point[], width: number, lay: (at: number) => void): void {
		const reach = Math.max(0, width / 2);
		for (let i = 1; i < points.length; i++) {
			const a = points[i - 1], b = points[i], dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
			if (Math.max(a.x, b.x) < -reach || Math.max(a.y, b.y) < -reach || Math.min(a.x, b.x) > SIZE + reach || Math.min(a.y, b.y) > SIZE + reach) continue;
			if (width < 1.5) {
				const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
				for (let s = 0; s <= steps; s++) {
					const column = Math.floor(a.x + (dx * s) / steps), row = Math.floor(a.y + (dy * s) / steps);
					if (column >= 0 && row >= 0 && column < SIZE && row < SIZE) lay(row * SIZE + column);
				}
				continue;
			}
			const left = Math.max(0, Math.floor(Math.min(a.x, b.x) - reach)), right = Math.min(SIZE - 1, Math.ceil(Math.max(a.x, b.x) + reach));
			const last = Math.min(SIZE - 1, Math.ceil(Math.max(a.y, b.y) + reach));
			for (let row = Math.max(0, Math.floor(Math.min(a.y, b.y) - reach)); row <= last; row++) for (let column = left; column <= right; column++) {
				const px = column + 0.5 - a.x, py = row + 0.5 - a.y;
				const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
				if ((px - t * dx) ** 2 + (py - t * dy) ** 2 <= reach * reach) lay(row * SIZE + column);
			}
		}
	}
}

/** A repeatable random number (0 to 1) for a block of the world, the same in whichever tile it is worked out. */
function chance(x: number, y: number): number {
	let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** What the land is made of, by the kinds both maps' data use. What is not here stays grass. */
const LAND: Record<string, Block> = {
	wood: "leaves", forest: "leaves", scrub: "leaves", sand: "sand", beach: "sand", glacier: "snow", snow: "snow", rock: "stone", bare_rock: "stone", scree: "stone", quarry: "stone",
	agriculture: "lime", farmland: "lime", orchard: "lime", vineyard: "lime", allotments: "lime", pitch: "lime", golf_course: "lime", playground: "lime",
	industrial: "dirt", parking: "paleStone", pedestrian: "paleStone", pier: "planks", runway: "concrete",
};
/** And seen from far off, where the ground is desert unless something covers it. */
const COVER: Record<string, Block> = { wood: "leaves", forest: "leaves", scrub: "grass", grass: "grass", grassland: "grass", crop: "grass", farmland: "grass", urban_area: "grass", snow: "snow", glacier: "snow" };
/** Below this zoom the land is drawn from the cover data. */
export const COVER_BELOW = 6;

interface Road { block: Block; metres: number; /** The zoom it is drawn from. */ from: number; rank: number }
const ROADS: Record<string, Road> = {
	motorway: { block: "concrete", metres: 20, from: 6, rank: 6 }, trunk: { block: "concrete", metres: 17, from: 6, rank: 5 }, primary: { block: "concrete", metres: 14, from: 9, rank: 4 },
	secondary: { block: "stone", metres: 12, from: 10, rank: 3 }, tertiary: { block: "stone", metres: 11, from: 11, rank: 2 }, street: { block: "stone", metres: 8, from: 13, rank: 1 },
	service: { block: "stone", metres: 4, from: 15, rank: 0 }, path: { block: "dirt", metres: 2, from: 15, rank: -1 }, rail: { block: "darkPlanks", metres: 4, from: 13, rank: -2 },
};
const SAME_ROAD: Record<string, string> = {
	motorway_link: "tertiary", trunk_link: "tertiary", primary_link: "tertiary", secondary_link: "tertiary", tertiary_link: "tertiary", street_limited: "street", residential: "street", unclassified: "street", living_street: "street", road: "street",
	pedestrian: "path", track: "path", footway: "path", cycleway: "path", steps: "path", bridleway: "path", major_rail: "rail",
};
const roadFor = (props: Props): Road | undefined => {
	// The downloaded map says the kind of road in kind_detail, Mapbox in class. Tunnels are underground, so not on a map of the surface.
	if (props.structure === "tunnel" || props.is_tunnel) return undefined;
	const kind = String(props.class ?? props.kind_detail ?? props.kind);
	return ROADS[SAME_ROAD[kind] ?? kind] ?? (props.kind === "minor_road" ? ROADS.street : undefined);
};

/** A building's roof: homes of wood or brick, bigger ones paler. The same building always gets the same one. */
function roof(metres: number, id: number): Block {
	if (metres >= 25) return "quartz";
	const choices: Block[] = metres >= 9 ? ["paleStone", "bricks", "quartz"] : ["planks", "darkPlanks", "bricks", "planks"];
	return choices[Math.abs(id) % choices.length];
}

export interface BlockTile {
	/** Streets, water, buildings and land use, and the tile they come from. */
	streets?: { tile: VectorTile; at: TileAddress };
	/** Land cover, for tiles below COVER_BELOW. */
	cover?: { tile: VectorTile; at: TileAddress };
	/** The height of the ground in metres at a point of the tile (0 to 1 across and down). Flat without it. */
	ground?: (across: number, down: number) => number;
}

/** Draws one tile: BLOCKS by BLOCKS pixels of red, green, blue and alpha. */
export function drawBlocks(address: TileAddress, data: BlockTile): Uint8ClampedArray {
	const grid = new Grid(), { z, x, y } = address, metres = blockMetres(address);
	// Heights are counted in blocks, as wide as they are tall; far out they would all be the same, so there they are less than that.
	const step = Math.max(1, Math.min(60, metres * 0.5));
	const worldX = x * BLOCKS - MARGIN, worldY = y * BLOCKS - MARGIN;
	if (data.ground) for (let row = 0; row < SIZE; row++) for (let column = 0; column < SIZE; column++) grid.height[row * SIZE + column] = Math.floor(data.ground((column + 0.5 - MARGIN) / BLOCKS, (row + 0.5 - MARGIN) / BLOCKS) / step);

	/** Every shape of a layer, moved from its own tile onto the grid. */
	const each = (from: { tile: VectorTile; at: TileAddress } | undefined, name: string, draw: (rings: Point[][], props: Props, type: number, id: number) => void) => {
		const layer = from?.tile.layers[name];
		if (!layer || !from) return;
		const up = 2 ** (z - from.at.z), scale = (up * BLOCKS) / layer.extent, left = (x - from.at.x * up) * BLOCKS - MARGIN, top = (y - from.at.y * up) * BLOCKS - MARGIN;
		for (const shape of shapes(layer)) {
			if (shape.right * scale - left < -REACH || shape.bottom * scale - top < -REACH || shape.left * scale - left > SIZE + REACH || shape.top * scale - top > SIZE + REACH) continue;
			const rings = shape.rings.map(ring => {
				const points: Point[] = new Array(ring.length / 2);
				for (let i = 0; i < points.length; i++) points[i] = { x: ring[i * 2] * scale - left, y: ring[i * 2 + 1] * scale - top };
				return points;
			});
			draw(rings, shape.props, shape.type, shape.id);
		}
	};
	const paint = (block: Block) => { const number = NUMBER[block]; return (at: number) => { grid.block[at] = number; }; };

	const far = z < COVER_BELOW;
	grid.block.fill(NUMBER[far ? "sand" : "grass"]);
	/** Woods are bumpy: treetops of different heights, which the shading then speckles. */
	const land = (table: Record<string, Block>, bumpy: boolean) => (rings: Point[][], props: Props, type: number) => {
		const block = table[String(props.class ?? props.kind)];
		if (!block || type !== 3) return;
		grid.fill(rings, at => {
			grid.block[at] = NUMBER[block];
			if (bumpy && block === "leaves") tree[at] = 1 + Math.floor(chance(worldX + (at % SIZE), worldY + Math.floor(at / SIZE)) * 3);
		});
	};
	const tree = new Uint8Array(SIZE * SIZE);
	if (far) each(data.cover, "landcover", land(COVER, false));
	else each(data.streets, "landuse", land(LAND, z >= 11));

	const wet: Point[][][] = [];
	each(data.streets, "water", (rings, _props, type) => { if (type === 3) wet.push(rings); else for (const ring of rings) if (z >= 11) grid.line(ring, 8 / metres, paint("water")); });
	each(data.streets, "waterway", rings => { if (z >= 11) for (const ring of rings) grid.line(ring, 8 / metres, paint("water")); });
	// A beach a block or two wide along every shore, then the water.
	if (z >= 11) for (const rings of wet) for (const ring of rings) grid.line([...ring, ring[0]], Math.min(4, Math.max(2, 14 / metres)), paint("sand"));
	for (const rings of wet) grid.fill(rings, paint("water"));

	const roads: { rings: Point[][]; road: Road }[] = [];
	const collect = (rings: Point[][], props: Props, type: number) => { const road = type === 2 ? roadFor(props) : undefined; if (road && z >= road.from) roads.push({ rings, road }); };
	each(data.streets, "road", collect);
	each(data.streets, "roads", collect);
	roads.sort((a, b) => a.road.rank - b.road.rank);
	for (const { rings, road } of roads) for (const ring of rings) grid.line(ring, road.metres / metres, at => { grid.block[at] = NUMBER[road.block]; tree[at] = 0; });

	if (z >= 15) {
		const build = (rings: Point[][], props: Props, type: number, id: number) => {
			if (type !== 3 || props.underground === "true" || props.underground === true || props.extrude === "false" || props.kind === "building_part" || props.kind === "address") return;
			const tall = Number(props.height) || 4, block = NUMBER[roof(tall, id)], blocks = Math.max(1, Math.round(tall / metres));
			grid.fill(rings, at => { grid.block[at] = block; tree[at] = blocks; });
		};
		each(data.streets, "building", build);
		each(data.streets, "buildings", build);
	}

	// How far each block of water is from the shore, which stands in for how deep it is.
	const water = NUMBER.water, depth = new Uint8Array(SIZE * SIZE);
	for (let at = 0; at < depth.length; at++) depth[at] = grid.block[at] === water ? MARGIN + 1 : 0;
	const nearest = (at: number, other: number) => { if (depth[other] + 1 < depth[at]) depth[at] = depth[other] + 1; };
	for (let row = 1; row < SIZE; row++) for (let column = 1; column < SIZE; column++) { const at = row * SIZE + column; if (depth[at]) { nearest(at, at - 1); nearest(at, at - SIZE); } }
	for (let row = SIZE - 2; row >= 0; row--) for (let column = SIZE - 2; column >= 0; column--) { const at = row * SIZE + column; if (depth[at]) { nearest(at, at + 1); nearest(at, at + SIZE); } }

	const out = new Uint8ClampedArray(BLOCKS * BLOCKS * 4);
	for (let row = 0; row < BLOCKS; row++) for (let column = 0; column < BLOCKS; column++) {
		const at = (row + MARGIN) * SIZE + column + MARGIN, checked = (row + column) & 1;
		let shade = NORMAL;
		if (grid.block[at] === water) {
			const deep = depth[at] * 0.2 + checked * 0.2;
			shade = deep < 0.5 ? LIGHT : deep > 0.9 ? DARK : NORMAL;
		} else {
			const north = at - SIZE, onWater = grid.block[north] === water;
			const rise = onWater ? 0 : grid.height[at] + tree[at] - grid.height[north] - tree[north];
			const slope = rise * 0.8 + (checked - 0.5) * 0.4;
			shade = slope > 0.6 ? LIGHT : slope < -0.6 ? DARK : NORMAL;
		}
		const colour = COLOURS[NAMES[grid.block[at]]], to = (row * BLOCKS + column) * 4;
		for (let i = 0; i < 3; i++) out[to + i] = (colour[i] * shade) / 255;
		out[to + 3] = 255;
	}
	return out;
}
