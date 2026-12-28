/**
 * The circuit board's buildings as real parts: resistors, capacitors, chips with legs, processors, shield cans. Every building keeps its own
 * outline and is dressed by its kind and size. Mapbox lets a "tile provider" make a source's tiles inside its own workers: this one takes the
 * street tile the map has just fetched, works out the shapes, and answers with a tile of ready-made pieces (bodies, silver ends, lids, legs,
 * print). None of it runs on the main thread, and the pieces come, stay and go with the map's own tiles.
 */
export type Rings = number[][]; // The outer ring and then the holes, each as x, y, x, y...
/** What sort of building it is, which decides the parts it may be. */
export type Sort = "small" | "house" | "chip" | "gold" | "processor" | "shield" | "can" | "plain";
export type Part = "plain" | "resistor" | "capacitor" | "tantalum" | "electrolytic" | "coil" | "diode" | "glass" | "led" | "transistor" | "regulator" | "crystal" | "trimmer" | "fuse"
| "chip" | "controller" | "relay" | "terminal" | "module" | "header" | "switches" | "transformer" | "screen" | "gold" | "eprom" | "processor" | "fan" | "shield" | "heatsink" | "port" | "can" | "coin" | "buzzer" | "toroid";
interface Piece { rings: Rings; id: number; kind: string; metres: number }
interface Land { zone: string; rings: Rings; bounds: number[] }
interface Street { pieces: Piece[]; land: Land[] }
export interface Building extends Piece { area: number; seed: number; zone: string; /** Where it is on the Earth, in about metres (as they are in New Zealand, so that it is the same from every tile). */ place: number[]; /** Not all of it could be had. */ torn: boolean; /** The rest is in a tile that has not come, and may yet. */ late: boolean; /** What it is drawn with, near and from further off. */ made?: Made[][]; /** How high its part stands, in metres. */ top?: number; part?: Part; bounds: number[] }
/** `face`: a solid piece, standing from `b` to `h` metres above the board. `shade`: the shadow of one. `print`: a point with words, or a picture, `z` metres up. */
export interface Made { layer: "face" | "shade" | "print"; type: 1 | 3; rings: Rings; /** Too small to be worth drawing from further off. */ near: boolean; /** Print that a taller part stands before. */ covered?: boolean; tags: Record<string, string | number> }
interface Options { offline?: boolean; street: string }
interface Address { z: number; x: number; y: number }
type Point = number[];
type Shape = Point[][];

/**
 * Everything the worker needs, in one function: its text is what the worker is given (see `partsProgram`). So it may use nothing from outside
 * itself, and no `async` or object rest, which TypeScript turns into helpers that live outside it.
 */
export function partsWorker() {
	const E = 4096, SIDES = [[0, 0, -1, 0], [0, E, 1, 0], [1, 0, 0, -1], [1, E, 0, 1]]; // axis, where, tile over, tile down
	const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

	// ── Reading and writing vector tiles ─────────────────────────────────────
	const text = new TextDecoder(), letters = new TextEncoder();
	const reader = (bytes: Uint8Array, at = 0, end = bytes.length) => {
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const r = {
			more: () => at < end,
			int: () => { let value = 0, scale = 1, byte; do { byte = bytes[at++]; value += (byte & 127) * scale; scale *= 128; } while (byte > 127); return value; },
			part: () => { const length = r.int(), from = at; at += length; return [from, at] as const; },
			/** A field's number, or where its bytes start and end. */
			value: (wire: number): readonly [number, number] => wire === 0 ? [r.int(), 0] : wire === 2 ? r.part() : (at += wire === 1 ? 8 : 4, [0, 0]),
			at: () => at, view,
		};
		return r;
	};
	// ── Shapes in a tile ─────────────────────────────────────────────────────
	/** More than 0 for an outer ring. */
	const areaOf = (ring: number[]) => { let sum = 0; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) sum += ring[j] * ring[i + 1] - ring[i] * ring[j + 1]; return sum / 2; };
	/** Whether a point is in a shape: inside an odd number of its rings. */
	const holds = (rings: Rings, x: number, y: number) => { let within = false; for (const ring of rings) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) if ((ring[i + 1] > y) !== (ring[j + 1] > y) && x < (ring[j] - ring[i]) * (y - ring[i + 1]) / (ring[j + 1] - ring[i + 1]) + ring[i]) within = !within; return within; };
	/** The part of each ring where a * x + b * y <= c, one of a and b being 0 and the other 1 or -1. A crossing is exactly on the line, or it would not be known for a cut later (see `cuts`). */
	const cut = (rings: Rings, a: number, b: number, c: number): Rings => {
		const out: Rings = [];
		for (const ring of rings) {
			const kept: number[] = [];
			let px = ring[ring.length - 2], py = ring[ring.length - 1], pd = a * px + b * py - c;
			for (let i = 0; i < ring.length; i += 2) {
				const x = ring[i], y = ring[i + 1], d = a * x + b * y - c;
				if ((d < 0 && pd > 0) || (d > 0 && pd < 0)) { const t = pd / (pd - d); kept.push(a ? a * c : px + (x - px) * t, b ? b * c : py + (y - py) * t); }
				if (d <= 0) kept.push(x, y);
				px = x; py = y; pd = d;
			}
			if (kept.length > 5 && Math.abs(areaOf(kept)) > 0.5) out.push(kept); else if (!out.length) return [];
		}
		return out;
	};
	/** Whether a ring runs through itself. (A corner exactly on another wall only touches it, give or take what a sum is rounded by.) */
	const crossed = (ring: number[]) => {
		const n = ring.length, side = (a: number, b: number, c: number) => { const over = (ring[b] - ring[a]) * (ring[c + 1] - ring[a + 1]) - (ring[b + 1] - ring[a + 1]) * (ring[c] - ring[a]); return Math.abs(over) < 1e-6 ? 0 : over; };
		for (let a = 0; a < n; a += 2) for (let c = a + 4; c < n; c += 2) { const b = a + 2, d = (c + 2) % n; if (d !== a && side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true; }
		return false;
	};
	const clip = (rings: Rings, [x0, y0, x1, y1]: number[]) => cut(cut(cut(cut(rings, -1, 0, -x0), 1, 0, x1), 0, -1, -y0), 0, 1, y1);
	const boundsOf = (ring: number[]) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); y0 = Math.min(y0, ring[i + 1]); y1 = Math.max(y1, ring[i + 1]); } return [x0, y0, x1, y1]; };
	const ZONES: Record<string, string> = {
		school: "campus", university: "campus", college: "campus", kindergarten: "campus", hospital: "campus", industrial: "works", railway: "works", airport: "works", pier: "works", facility: "works",
		commercial_area: "trade", commercial: "trade", retail: "trade", residential: "homes", agriculture: "farm", farmland: "farm",
	};
	/** The buildings of a street tile, one piece for each separate shape, and the land that says what they are for, in 4096ths of the tile. */
	const decode = (bytes: Uint8Array): Street => {
		const street: Street = { pieces: [], land: [] }, file = reader(bytes);
		while (file.more()) {
			const tag = file.int(), found = file.value(tag & 7);
			if (tag !== 26) continue;
			const [from, to] = found, layer = reader(bytes, from, to);
			const features: (readonly [number, number])[] = [], keys: string[] = [], values: (string | number)[] = [];
			let name = "", extent = E;
			while (layer.more()) {
				const field = layer.int(), [a, b] = layer.value(field & 7);
				if (field === 10) { name = text.decode(bytes.subarray(a, b)); if (!/^(buildings?|landuse)$/.test(name)) { name = ""; break; } }
				else if (field === 18) features.push([a, b]);
				else if (field === 26) keys.push(text.decode(bytes.subarray(a, b)));
				else if (field === 34) {
					const value = reader(bytes, a, b), kind = value.int(), at = value.at();
					values.push(kind === 10 ? text.decode(bytes.subarray(...value.part())) : kind === 21 ? value.view.getFloat32(at, true) : kind === 25 ? value.view.getFloat64(at, true) : kind === 48 ? ((n: number) => n % 2 ? -(n + 1) / 2 : n / 2)(value.int()) : value.int());
				} else if (field === 40) extent = a;
			}
			if (!name) continue;
			const fit = E / extent, /** The heights of the separate parts of a building, by the whole one's id: a tower's own height is often not given. */ parts = new Map<number, number>();
			for (const [start, stop] of features) {
				const feature = reader(bytes, start, stop), props: Record<string, string | number> = {};
				let id = 0, type = 0, shape: readonly [number, number] = [0, 0];
				while (feature.more()) {
					const field = feature.int(), got = feature.value(field & 7);
					if (field === 8) id = got[0];
					else if (field === 18) { const tags = reader(bytes, ...got); while (tags.more()) { const key = keys[tags.int()]; props[key] = values[tags.int()]; } }
					else if (field === 24) type = got[0];
					else if (field === 34) shape = got;
				}
				if (type !== 3) continue;
				const kind = String(props.type ?? ""), metres = Number(props.height ?? 0), zone = name === "landuse" ? ZONES[String(props.class ?? props.kind)] : "";
				if (zone === undefined) continue;
				if (kind === "building:part") { const whole = Number(props.building_id ?? 0); parts.set(whole, Math.max(metres, parts.get(whole) ?? 0)); continue; }
				if (props.kind === "building_part" || props.underground === "true") continue;
				const geometry = reader(bytes, ...shape), rings: Rings = [];
				let x = 0, y = 0, ring: number[] = [];
				const step = () => { const n = geometry.int(); return n % 2 ? -(n + 1) / 2 : n / 2; };
				while (geometry.more()) {
					const command = geometry.int(), what = command & 7;
					if (what === 7) { if (ring.length > 5) rings.push(ring); ring = []; continue; }
					for (let n = command >> 3; n > 0; n--) { x += step(); y += step(); if (what === 1) ring = []; ring.push(x * fit, y * fit); }
				}
				if (zone) { if (rings.length) street.land.push({ zone, rings, bounds: boundsOf(rings.reduce((all, one) => all.concat(one), [])) }); continue; }
				let piece: Piece | undefined;
				for (const each of rings) {
					const area = areaOf(each);
					if (area > 0 || !piece) street.pieces.push(piece = { rings: [each], id, kind, metres }); else if (area < 0) piece.rings.push(each);
				}
			}
			if (parts.size) for (const piece of street.pieces) piece.metres = Math.max(piece.metres, parts.get(piece.id) ?? 0);
		}
		return street;
	};
	const encode = (made: Made[]): ArrayBuffer => {
		let buffer = new Uint8Array(1 << 16), at = 0;
		const room = (more: number) => { if (at + more > buffer.length) { const bigger = new Uint8Array(Math.max(buffer.length * 2, at + more)); bigger.set(buffer); buffer = bigger; } };
		const int = (value: number) => { room(8); while (value > 127) { buffer[at++] = (value % 128) | 128; value = Math.floor(value / 128); } buffer[at++] = value; };
		const signed = (n: number) => int(n < 0 ? -n * 2 - 1 : n * 2);
		/** What `write` writes, with its length before it (three bytes are kept for that, which is allowed to be more than it needs). */
		const inside = (field: number, write: () => void) => { int(field); room(4); const from = at; at += 3; write(); const length = at - from - 3; buffer[from] = (length & 127) | 128; buffer[from + 1] = ((length >> 7) & 127) | 128; buffer[from + 2] = (length >> 14) & 127; if (length >= 1 << 21) throw new Error("Too many buildings"); };
		const string = (field: number, value: string) => { const bytes = letters.encode(value); int(field); int(bytes.length); room(bytes.length); buffer.set(bytes, at); at += bytes.length; };
		for (const name of new Set(made.map(one => one.layer))) inside(26, () => {
			const keys: string[] = [], values: (string | number)[] = [], known = new Map<string | number, number>();
			string(10, name); int(120); int(2); int(40); int(E * 2);
			for (const one of made) if (one.layer === name) inside(18, () => {
				inside(18, () => { for (const [key, value] of Object.entries(one.tags)) {
					let k = keys.indexOf(key), v = known.get(value);
					if (k < 0) k = keys.push(key) - 1;
					if (v === undefined) known.set(value, v = values.push(value) - 1);
					int(k); int(v);
				} });
				int(24); int(one.type);
				inside(34, () => {
					let x = 0, y = 0;
					for (const ring of one.rings) for (let i = 0; i < ring.length; i += 2) {
						if (i === 0) int(9); else if (i === 2) int((ring.length / 2 - 1) * 8 + 2);
						const nx = Math.round(ring[i] * 2), ny = Math.round(ring[i + 1] * 2);
						signed(nx - x); signed(ny - y); x = nx; y = ny;
						if (i === ring.length - 2 && i) int(15);
					}
				});
			});
			for (const key of keys) string(26, key);
			for (const value of values) inside(34, () => { if (typeof value === "string") string(10, value); else if (Number.isInteger(value)) { int(48); signed(value); } else { int(25); room(8); new DataView(buffer.buffer).setFloat64(at, value, true); at += 8; } });
		});
		return buffer.slice(0, at).buffer;
	};

	// ── Buildings that a tile's edge runs through ────────────────────────────
	/** Where a piece was cut off along a side of its tile (or has a wall just there): the two ends of each cut. A cut leaves the arms of a building joined by a line there and back, which is no cut. */
	const cuts = (piece: Piece, [axis, where]: number[]): number[][] => {
		const ends: number[][] = [], found: number[][] = [];
		for (const ring of piece.rings) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) if (ring[i + axis] === where && ring[j + axis] === where) ends.push([ring[j + 1 - axis], 1], [ring[i + 1 - axis], -1]);
		if (!ends.length) return found;
		ends.sort((p, q) => p[0] - q[0]);
		let depth = 0, from = 0;
		for (const [at, step] of ends) { if (!depth) from = at; depth += step; if (!depth && at - from > 0.5) found.push([from, at]); }
		return found;
	};
	const NEAR = 3;
	/** Joins pieces cut from one building: edges that run both ways along a tile's side cancel out, and the rest are followed round. */
	const join = (pieces: Rings[]): Rings | undefined => {
		const edges: number[][] = [], lines: Record<string, number[]> = {};
		const lineOf = (a: number[]) => { for (const axis of [0, 1]) if (a[axis] === a[axis + 2] && a[axis] % E === 0) return axis + ":" + a[axis]; return ""; };
		for (const rings of pieces) for (const ring of rings) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) edges.push([ring[j], ring[j + 1], ring[i], ring[i + 1]]);
		const onLine = (at: number, line: string) => { const known = lines[line] ??= [], same = known.find(one => Math.abs(one - at) <= NEAR); if (same === undefined) known.push(at); return same ?? at; };
		// Both tiles round the place of a cut in their own way, so each is moved to the first one near it.
		const moved = new Map<string, number[]>(), key = (x: number, y: number) => x + "," + y;
		for (const edge of edges) { const line = lineOf(edge); if (line) for (const i of [0, 2]) { const across = line[0] === "0" ? 1 : 0, to = [edge[i], edge[i + 1]]; to[across] = onLine(edge[i + across], line); moved.set(key(edge[i], edge[i + 1]), to); } }
		const count = new Map<string, number>(), split: number[][] = [];
		for (const edge of edges) {
			const [ax, ay] = moved.get(key(edge[0], edge[1])) ?? edge, [bx, by] = moved.get(key(edge[2], edge[3])) ?? [edge[2], edge[3]], line = lineOf([ax, ay, bx, by]);
			if (ax === bx && ay === by) continue;
			if (!line) { split.push([ax, ay, bx, by]); continue; }
			const across = line[0] === "0" ? 1 : 0, from = across ? ay : ax, to = across ? by : bx, fixed = across ? ax : ay;
			const stops = [from, ...(lines[line] ?? []).filter(at => (at - from) * (at - to) < 0).sort((p, q) => (p - q) * Math.sign(to - from)), to];
			for (let i = 1; i < stops.length; i++) { const low = Math.min(stops[i - 1], stops[i]), high = Math.max(stops[i - 1], stops[i]), name = [across, fixed, low, high].join(); count.set(name, (count.get(name) ?? 0) + (stops[i] > stops[i - 1] ? 1 : -1)); }
		}
		for (const [name, times] of count) { if (!times) continue; const [across, fixed, low, high] = name.split(",").map(Number), [p, q] = times > 0 ? [low, high] : [high, low]; split.push(across ? [fixed, p, fixed, q] : [p, fixed, q, fixed]); }
		const starts = new Map<string, number[][]>();
		for (const edge of split) { const name = key(edge[0], edge[1]), here = starts.get(name); if (here) here.push(edge); else starts.set(name, [edge]); }
		const rings: Rings = [];
		for (const [, list] of starts) while (list.length) {
			const ring: number[] = [], first = list[0];
			let edge: number[] | undefined = list.pop();
			while (edge) { ring.push(edge[0], edge[1]); if (edge[2] === first[0] && edge[3] === first[1]) break; edge = starts.get(key(edge[2], edge[3]))?.pop(); }
			if (!edge) return undefined;
			// A corner left in a straight wall where it was cut is not a corner.
			const clean: number[] = [];
			for (let i = 0; i < ring.length; i += 2) {
				const a = (i + ring.length - 2) % ring.length, b = (i + 2) % ring.length, dx = ring[b] - ring[a], dy = ring[b + 1] - ring[a + 1];
				if ((ring[i] % E && ring[i + 1] % E) || Math.abs(dx * (ring[i + 1] - ring[a + 1]) - dy * (ring[i] - ring[a])) > 1.5 * Math.hypot(dx, dy)) clean.push(ring[i], ring[i + 1]);
			}
			if (clean.length > 5) rings.push(clean);
		}
		return rings.sort((p, q) => Math.abs(areaOf(q)) - Math.abs(areaOf(p)));
	};

	// ── Shapes in metres, x to the east and y to the north ───────────────────
	const inRing = (ring: Point[], x: number, y: number) => { let within = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > y) !== (ring[j][1] > y) && x < (ring[j][0] - ring[i][0]) * (y - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) within = !within; return within; };
	const sizeOf = (ring: Point[]) => { let sum = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]; return sum / 2; };
	/** The part of a shape where x * nx + y * ny <= d. The crossings along the cut are paired, so the arms of a U come out as two shapes with nothing between. */
	const slice = (shape: Shape, nx: number, ny: number, d: number): Shape[] => {
		const whole: Point[][] = [], chains: Point[][] = [];
		for (const ring of shape) {
			const off = ring.map(([x, y]) => { const by = x * nx + y * ny - d; return Math.abs(by) < 1e-6 ? 1e-6 : by; }), n = ring.length;
			if (off.every(by => by < 0)) { whole.push(ring); continue; }
			const cross = (i: number, j: number) => { const t = off[i] / (off[i] - off[j]); return [ring[i][0] + (ring[j][0] - ring[i][0]) * t, ring[i][1] + (ring[j][1] - ring[i][1]) * t]; };
			for (let i = 0; i < n; i++) {
				let k = (i + 1) % n;
				if (off[i] < 0 || off[k] > 0) continue;
				const chain = [cross(i, k)];
				while (off[k] < 0) { chain.push(ring[k]); const next = (k + 1) % n; if (off[next] > 0) chain.push(cross(k, next)); k = next; }
				chains.push(chain);
			}
		}
		const along = ([x, y]: Point) => y * nx - x * ny, ends: { t: number; i: number; start: boolean }[] = [], next = new Map<number, number>();
		chains.forEach((chain, i) => { ends.push({ t: along(chain[0]), i, start: true }, { t: along(chain[chain.length - 1]), i, start: false }); });
		ends.sort((a, b) => a.t - b.t);
		for (let i = 0; i + 1 < ends.length; i += 2) { const [a, b] = [ends[i], ends[i + 1]]; if (a.start !== b.start) next.set(a.start ? b.i : a.i, a.start ? a.i : b.i); }
		const out: Shape[] = whole[0] === shape[0] ? [[shape[0]]] : [], done = new Set<number>();
		for (let i = 0; i < chains.length; i++) {
			const ring: Point[] = [];
			for (let k: number | undefined = i; k !== undefined && !done.has(k); k = next.get(k)) { done.add(k); ring.push(...chains[k]); }
			if (ring.length > 2) out.push([ring]);
		}
		for (const hole of whole) if (hole !== shape[0]) out.find(one => inRing(one[0], hole[0][0], hole[0][1]))?.push(hole);
		return out;
	};
	/** A ring without the steps in its walls that are smaller than `least` metres: every corner costs, and there are thousands of buildings in view. */
	const plainer = (ring: Point[], least: number): Point[] => {
		const n = ring.length, keep = new Uint8Array(n);
		let far = 0, most = 0;
		for (let i = 1; i < n; i++) { const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]); if (d > most) { most = d; far = i; } }
		keep[0] = keep[far] = 1;
		for (const spans = [[0, far], [far, n]]; spans.length;) {
			const [from, till] = spans.pop()!, [ax, ay] = ring[from], [bx, by] = ring[till % n], dx = bx - ax, dy = by - ay, long = Math.hypot(dx, dy) || 1;
			let at = 0, off = least;
			for (let i = from + 1; i < till; i++) { const d = Math.abs((ring[i][0] - ax) * dy - (ring[i][1] - ay) * dx) / long; if (d > off) { off = d; at = i; } }
			if (at) { keep[at] = 1; spans.push([from, at], [at, till]); }
		}
		const out = ring.filter((_, i) => keep[i]);
		return out.length > 3 ? out : ring;
	};
	const N = 24;
	/** The box round a shape, turned the way its walls run; how much of the shape is in each of N slices along it; and the biggest rectangle inside the shape. */
	const frameOf = (shape: Shape) => {
		let c = 0, s = 0;
		// Walls count by their length, and the same for all four directions of a rectangle.
		for (let ring = shape[0], i = 0, j = ring.length - 1; i < ring.length; j = i++) { const dx = ring[i][0] - ring[j][0], dy = ring[i][1] - ring[j][1], square = dx * dx + dy * dy; if (!square) continue; const a = (dx * dx - dy * dy) / square, b = 2 * dx * dy / square; c += square * (a * a - b * b); s += square * 2 * a * b; }
		const turn = Math.atan2(s, c) / 4;
		let ux = Math.cos(turn), uy = Math.sin(turn), u0 = 0, u1 = 0, v0 = 0, v1 = 0;
		const measure = () => { u0 = v0 = Infinity; u1 = v1 = -Infinity; for (const [x, y] of shape[0]) { const u = x * ux + y * uy, v = y * ux - x * uy; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); } };
		measure();
		if (v1 - v0 > u1 - u0) { [ux, uy] = [-uy, ux]; measure(); }
		// The long way points east, so that print is the right way up when north is.
		if (ux < -1e-6 || (ux <= 1e-6 && uy < 0)) { ux = -ux; uy = -uy; measure(); }
		const long = u1 - u0, short = v1 - v0, full = new Uint8Array(N * N), slices = new Float32Array(N);
		let cells = 0;
		for (let j = 0; j < N; j++) {
			const v = v0 + (j + 0.5) / N * short, xs: number[] = [];
			for (const ring of shape) for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
				const va = ring[k][1] * ux - ring[k][0] * uy, vb = ring[i][1] * ux - ring[i][0] * uy;
				if ((va > v) !== (vb > v)) { const t = (v - va) / (vb - va); xs.push((ring[k][0] + (ring[i][0] - ring[k][0]) * t) * ux + (ring[k][1] + (ring[i][1] - ring[k][1]) * t) * uy); }
			}
			xs.sort((a, b) => a - b);
			for (let i = 0; i + 1 < xs.length; i += 2) for (let q = Math.max(0, Math.ceil((xs[i] - u0) / long * N - 0.5)); q < N && u0 + (q + 0.5) / N * long <= xs[i + 1]; q++) if (!full[j * N + q]) { full[j * N + q] = 1; slices[q]++; cells++; }
		}
		const high = new Int16Array(N);
		let best = 0, at = [0, 0, 0, 0];
		for (let j = 0; j < N; j++) {
			for (let q = 0; q < N; q++) high[q] = full[j * N + q] ? high[q] + 1 : 0;
			for (let q = 0; q < N; q++) for (let k = q, low = Infinity; k < N && high[k]; k++) { low = Math.min(low, high[k]); if (low * (k - q + 1) > best) { best = low * (k - q + 1); at = [q, k + 1, j - low + 1, j + 1]; } }
		}
		return { ux, uy, u0, u1, v0, v1, long, short, slices, cells, inner: [u0 + at[0] / N * long, u0 + at[1] / N * long, v0 + at[2] / N * short, v0 + at[3] / N * short] };
	};

	/** The biggest rectangle was found by squares of a 24th of the building. This takes in its sides until no wall runs through it, for what stands on a roof may not hang over the edge. */
	const trimmed = (shape: Shape, { ux, uy, inner }: { ux: number; uy: number; inner: number[] }) => {
		let [q0, q1, r0, r1] = inner;
		const walls = shape.flatMap(ring => ring.map(([x, y], i) => { const [ax, ay] = ring[i ? i - 1 : ring.length - 1]; return [ax * ux + ay * uy, ay * ux - ax * uy, x * ux + y * uy, y * ux - x * uy]; }));
		for (let again = true, tries = 0; again && tries < 400; tries++) {
			again = false;
			for (const [au, av, bu, bv] of walls) {
				// How much of the wall is within the rectangle.
				let from = 0, till = 1;
				for (const [at, by, low, high] of [[au, bu - au, q0, q1], [av, bv - av, r0, r1]]) {
					if (Math.abs(by) < 1e-9) { if (at <= low + 0.01 || at >= high - 0.01) till = -1; continue; }
					const a = (low + 0.01 - at) / by, b = (high - 0.01 - at) / by;
					from = Math.max(from, Math.min(a, b)); till = Math.min(till, Math.max(a, b));
				}
				if (till <= from) continue;
				const us = [au + (bu - au) * from, au + (bu - au) * till].sort((a, b) => a - b), vs = [av + (bv - av) * from, av + (bv - av) * till].sort((a, b) => a - b);
				const [kept] = [[us[1], q1, r0, r1], [q0, us[0], r0, r1], [q0, q1, vs[1], r1], [q0, q1, r0, vs[0]]].sort((a, b) => (b[1] - b[0]) * (b[3] - b[2]) - (a[1] - a[0]) * (a[3] - a[2]));
				[q0, q1, r0, r1] = kept;
				again = true;
				if (q1 - q0 < 0.1 || r1 - r0 < 0.1) again = false;
			}
		}
		const u = (q0 + q1) / 2, v = (r0 + r1) / 2, x = u * ux - v * uy, y = u * uy + v * ux;
		return inRing(shape[0], x, y) && !shape.slice(1).some(hole => inRing(hole, x, y)) ? [q0, q1, r0, r1] : [u, u, v, v];
	};

	// ── Which part a building is ─────────────────────────────────────────────
	const HOUSE = /^(house|detached|semidetached_house|semi|bungalow|residential|terrace|cabin|farm|hut|static_caravan|houseboat|villa|duplex|townhouse)$/;
	const SMALL = /^(garages?|shed|carport|shelter|service|toilets|kiosk|roof|outbuilding|boathouse|bridge|storage_tank|silo|tank|greenhouse|barn|farm_auxiliary|stable|sty|cowshed|transformer_tower|water_tower|bunker|pavilion|canopy|container)$/;
	const CAMPUS = /^(school|kindergarten|university|college|hospital|clinic)$/;
	const WORKS = /^(warehouse|industrial|hangar|factory|manufacture|depot|transportation|train_station|works)$/;
	const TRADE = /^(retail|commercial|office|hotel|hostel|supermarket|parking|civic|government|public|apartments|dormitory|church|cathedral|chapel|religious|mosque|temple|synagogue|fire_station|station|theatre|stadium|grandstand|sports_centre|sports_hall|library|museum|mall|shop)$/;
	interface Measure { kind: string; zone: string; /** 0: not known. */ metres: number; area: number; long: number; short: number; /** How much of its box it fills. */ fill: number; round: boolean; offline: boolean }
	/**
	 * The rules, the first that fits. They were tried on 60,000 real buildings: Mapbox says no more than "building" for four in five, so mostly size and
	 * the land they stand on decide. The download says nothing but a height now and then, has no sheds, and joins neighbours into one shape.
	 */
	const partOf = ({ kind, zone, metres, area, long, short, fill, round, offline }: Measure): Sort => {
		const small = "house", slim = long / short > 4;
		if (offline) {
			if (short < 2.5 || area < 60) return "plain";
			if (round) return "can";
			if (zone === "campus") return "gold";
			if (metres >= 20 && area >= 300 && short >= 14 && fill >= 0.55) return "processor";
			if (metres >= 10 && area >= 300) return "chip";
			if (zone === "works") return area >= 300 ? "shield" : "chip";
			if (zone === "farm" && area >= 200) return "shield";
			if (zone === "trade") return area >= 5000 ? "shield" : area >= 220 ? "chip" : small;
			if (area <= (zone === "homes" ? 520 : 400) && !slim && fill >= 0.45) return small;
			return zone !== "homes" && area >= 4000 ? "shield" : "chip";
		}
		if (area < 4 || short < 1.6) return "plain";
		if (HOUSE.test(kind)) return area < 60 ? "small" : area <= 450 && !slim ? small : "chip";
		if (round) return area < 12 ? "plain" : "can";
		if (SMALL.test(kind)) return area < 150 ? "small" : "shield";
		if (area < 60) return "small";
		const trade = TRADE.test(kind), works = WORKS.test(kind);
		if (CAMPUS.test(kind) || (zone === "campus" && !trade && !works)) return area < 140 ? small : "gold";
		if (works) return "shield";
		if (metres >= 18 && area >= 250 && short >= 12 && fill >= 0.55 && !/^(church|cathedral|parking|stadium)$/.test(kind)) return "processor";
		if (trade) return area >= 5000 && metres < 9 ? "shield" : "chip";
		if (metres >= 9) return "chip";
		if (zone === "works") return area >= 300 ? "shield" : area >= 130 ? "chip" : small;
		if (zone === "trade") return area >= 5000 ? "shield" : area >= 130 ? "chip" : small;
		if (zone === "farm" && area >= 200) return "shield";
		if (area <= 450 && !slim) return small;
		return area >= 4000 ? "shield" : "chip";
	};

	/** Picks by weight, always the same for the same `share` (0 to 1). */
	const choose = (from: (readonly [part: Part, weight: number, fits?: boolean])[], share: number): Part => {
		let left = 0;
		for (const [, weight, fits = true] of from) if (fits) left += weight;
		left *= share;
		for (const [part, weight, fits = true] of from) if (fits && (left -= weight) < 0) return part;
		return from[0][0];
	};
	/** The part itself: one that is right for the sort of building, and that its shape will take. `bank`: capacitors come in rows here. */
	const varied = (sort: Sort, { kind, metres, area, long, short, fill }: Measure, share: number, bank: boolean): Part => {
		const ratio = long / short, neat = fill > 0.72, square = neat && ratio < 1.45;
		if (sort === "small") return choose([["resistor", 34], ["capacitor", 40], ["diode", 9, ratio > 1.2], ["glass", 7, ratio > 1.4], ["led", 10]], share);
		if (sort === "house") return choose([
			["resistor", bank ? 14 : 27], ["capacitor", bank ? 45 : 11], ["electrolytic", bank ? 40 : 22, fill > 0.6 && ratio < 1.6], ["coil", 9, square], ["diode", 7, ratio > 1.15], ["glass", 5, ratio > 1.3 && neat], ["led", 8, neat],
			["transistor", 7, neat], ["regulator", 6, neat], ["crystal", 6, neat && ratio > 1.25], ["trimmer", 5, square], ["tantalum", 5, neat && ratio < 2.4], ["fuse", 4, ratio > 1.5],
		], share);
		if (sort === "chip") {
			if (kind === "parking") return "switches";
			if (/station$|^transportation$/.test(kind)) return kind === "fire_station" ? "relay" : "port";
			if (/^(library|museum|theatre|cinema|stadium)$/.test(kind)) return "screen";
			if (kind === "supermarket" && neat) return "transformer";
			return choose([
				["chip", 24], ["controller", 28, fill > 0.6], ["relay", 20, neat && ratio < 2.3 && area < 1600], ["terminal", 11, neat && ratio > 1.7 && short < 26], ["module", 10, neat && ratio > 1.15 && ratio < 2.6],
				["header", 9, neat && ratio > 2.8 && short < 20], ["switches", 6, neat && ratio > 2 && short < 24], ["regulator", 6, neat && area < 700], ["transformer", 6, neat && ratio < 2.2 && area > 250], ["screen", 4, neat && ratio > 1.3 && area > 300],
			], share);
		}
		if (sort === "gold") return ratio > 1.6 && fill > 0.6 && share < 0.55 ? "eprom" : "gold";
		if (sort === "processor") return choose([["processor", 72], ["fan", 28, neat && ratio < 1.35]], share);
		if (sort === "shield") return /station$|^transportation$/.test(kind) ? "port" : choose([["shield", 38], ["heatsink", 32, fill > 0.6], ["transformer", 14, neat && ratio < 2.4 && metres < 40], ["relay", 8, neat && ratio < 2.2 && area < 2500], ["port", 8, neat && ratio < 2.4]], share);
		return sort === "can" ? choose([["can", 50], ["toroid", 20], ["coin", 18, area > 40], ["buzzer", 12]], share) : "plain";
	};

	// ── What it is drawn with ────────────────────────────────────────────────
	const CODES = ["103", "472", "101", "220", "104", "4R7", "331", "102", "681", "R10", "153", "0", "222", "473", "1R0", "334"], CHIPS = ["74HC595", "NE555", "LM358", "74HC04", "TL072", "LM317", "24C256", "MAX232", "CD4017", "74LS138", "ULN2003", "DS1307"];
	/** Many resistors in one body, for a row of houses the download has joined. */
	const ARRAYS = ["4609X-103", "4816P-472", "EXB-101J", "CAT16-220"], GOLD = ["8086", "6502", "Z80", "4004", "68000"], PROCESSORS = ["BRV 64", "K7-32", "XR 900", "T-800"], LEDS = ["red", "green", "amber"];
	const LONG_CONTROLLERS = ["ATMEGA328P", "PIC16F877A", "ATTINY85", "8051", "Z8671"], CONTROLLERS = ["STM32\nF103", "RP2040", "ATMEGA\n2560", "SAMD21", "ESP32\nS3", "NRF\n52840"];
	/** A number from 0 to 1 that is always the same for the same two numbers. */
	const chance = (a: number, b: number) => { let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
	const pick = (from: readonly string[], share: number) => from[Math.floor(share * from.length) % from.length];

	/**
	 * The pieces a building is drawn with, in 4096ths of its tile. `unit` is how many metres one is, `far` that it is for a tile seen from further off, `taken` which other building stands at a point of
	 * the tile. Its own outline is always the body. What goes on it is measured from the box round it, and from the biggest rectangle inside it, so that
	 * a lid or a number never hangs over the edge of an L.
	 */
	const dress = (building: Building, unit: number, offline: boolean, far: boolean, taken: (x: number, y: number, but: Building) => Building | undefined): Made[] => {
		const { rings, seed, bounds, zone } = building, midX = (bounds[0] + bounds[2]) / 2, midY = (bounds[1] + bounds[3]) / 2, out: Made[] = [];
		let shape: Shape = rings.map(ring => { const points: Point[] = []; for (let i = 0; i < ring.length; i += 2) points.push([(ring[i] - midX) * unit, (midY - ring[i + 1]) * unit]); return points; });
		/** Back to the tile's own measure, the outer ring one way round and the holes the other: Mapbox builds a wall's outside by that. */
		const flat = (points: Point[], hole = 0) => { const ring: number[] = [], back = (sizeOf(points) > 0) === !hole; for (let i = 0; i < points.length; i++) { const [x, y] = points[back ? points.length - 1 - i : i]; ring.push(midX + x / unit, midY - y / unit); } return ring; };
		const tenth = (metres: number) => Math.round(metres * 10) / 10;
		let small = false;
		/** Solid pieces that stand from `b` to `h` metres above the board. Two must never share a wall or a top, or they would flicker. */
		const solid = (shapes: Shape[], c: string, b: number, h: number, near = small) => { for (const one of shapes) if (Math.abs(sizeOf(one[0])) > 0.4) out.push({ layer: "face", type: 3, rings: one.map(flat), near, tags: { c, b: tenth(b), h: tenth(h) } }); };
		/** Little things on a body, which nobody can see from further off. */
		const fine = (shapes: Shape[], c: string, b: number, h: number) => solid(shapes, c, b, h, true);
		/** Where the edges of the street tile are, for a building that ends before them: the tile beyond does not know it, so its shadow has to end here too, and is a little short rather than cut off. */
		const east = bounds[2] > E ? Infinity : (E - midX) * unit, south = bounds[3] > E ? -Infinity : (midY - E) * unit;
		/** The shadow of something `h` metres high: the ground each wall sweeps on its way to where the top falls. (As one outline it would cross itself in the notch of a U.) The light comes from the west and a little north, as in `partsLayers`. */
		const shadow = (of: Shape, h: number) => {
			let [sx, sy] = [h * 0.62, h * -0.2];
			const room = Math.min(1, ...of[0].map(([x, y]) => Math.min((east - x) / sx, (south - y) / sy))), swept: Rings = [];
			if (!(room > 0)) return;
			sx *= room; sy *= room;
			of.forEach((ring, hole) => {
				const way = (sizeOf(ring) > 0) === !hole ? 1 : -1;
				for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
					const [ax, ay] = ring[j], [bx, by] = ring[i], over = ((by - ay) * sx - (bx - ax) * sy) * way;
					if (over > 0.05) swept.push(flat([[ax, ay], [bx, by], [bx + sx, by + sy], [ax + sx, ay + sy]]));
				}
			});
			if (swept.length) out.push({ layer: "shade", type: 3, rings: swept, near: small, tags: {} });
		};
		if (building.torn) { building.part = "plain"; shadow(shape, 4); solid([shape], "ic", 0, 4); return out; }

		const frame = frameOf(shape), { ux, uy, u0, u1, v0, v1, long, short } = frame, area = building.area * unit * unit, fill = area / (long * short);
		const to = (u: number, v: number): Point => [u * ux - v * uy, u * uy + v * ux], uMid = (u0 + u1) / 2, vMid = (v0 + v1) / 2;
		let round = shape.length === 1 && shape[0].length >= 8 && long / short <= 1.18 && fill > 0.68 && fill < 0.87;
		if (round) { const [x, y] = to(uMid, vMid), far = shape[0].map(point => Math.hypot(point[0] - x, point[1] - y)); round = Math.min(...far) > Math.max(...far) * 0.86; }
		const measure: Measure = { kind: building.kind, zone, metres: building.metres, area, long, short, fill, round, offline }, sort = partOf(measure);
		const h1 = chance(seed, 1), h2 = chance(seed, 2), h3 = chance(seed, 3);
		// Capacitors stand in banks here and there, as on a real board.
		const part = varied(sort, measure, h1, chance(Math.floor(building.place[0] / 90), Math.floor(building.place[1] / 90)) < 0.22);
		small = sort === "small";
		building.part = part;
		shape = shape.map(ring => plainer(ring, (far ? 1.6 : 0.5) * (round ? 0.2 : 1)));
		const [q0, q1, r0, r1] = trimmed(shape, frame), ql = q1 - q0, qw = r1 - r0, qu = (q0 + q1) / 2, qv = (r0 + r1) / 2, least = Math.min(ql, qw);

		/** A height that suits how wide the part is. A tall building's part stands taller, but never so tall that it hides the road behind it. */
		const thick = (share: number, low: number, high: number) => tenth(clamp(Math.max(least * share, Math.min(building.metres, 60) * share * 0.7), low, high));
		/** How far one thing stands out on another: enough that Mapbox never draws the lower one through it. */
		const ON = 0.4;
		/** The end of the building: as much of it as `share` of its area, so that a building with a wing still has two ends, `min` to `max` metres deep. */
		const end = (share: number, min: number, max: number, far: boolean): number => {
			const want = share * frame.cells;
			let sum = 0, deep = long / 2;
			for (let i = 0; i < N; i++) { const here = frame.slices[far ? N - 1 - i : i]; if (here && sum + here >= want) { deep = (i + (want - sum) / here) / N * long; break; } sum += here; }
			return clamp(deep, min, Math.min(max, long * 0.38));
		};
		/** (Nothing, where there is no room for it.) */
		const box = (a: number, b: number, c: number, d: number): Shape => a >= b || c >= d ? [[]] : [[to(a, c), to(b, c), to(b, d), to(a, d)]];
		const circle = (u: number, v: number, r: number, most: number) => { const ring: Point[] = [], corners = far ? Math.min(most, r < 12 ? 8 : 14) : most; for (let i = 0; i < corners; i++) { const at = (i + 0.5) / corners * 2 * Math.PI; ring.push(to(u + r * Math.cos(at), v + r * Math.sin(at))); } return ring; };
		const disc = (u: number, v: number, r: number, corners = 14): Shape => [circle(u, v, r, corners)];
		const tube = (u: number, v: number, r: number, within: number, corners = 16): Shape => [circle(u, v, r, corners), circle(u, v, within, corners)];
		/** The part of a shape between two places along the building. */
		const between = (from: number, till: number, of = shape): Shape[] => { const out: Shape[] = []; for (const one of slice(of, ux, uy, till)) out.push(...slice(one, -ux, -uy, -from)); return out; };
		/** The building cut across into pieces that stand side by side: [colour, how high, where it ends], the last one going on to the end. */
		const cutUp = (b: number, ...pieces: (readonly [c: string, h: number, till: number])[]) => {
			let from = u0 - 1;
			for (const [c, h, till] of pieces) { if (till > from) { solid(between(from, till), c, b, h); from = till; } }
		};
		/** A body between two metal ends. */
		const capped = (c: string, h: number, ends: number, share: number, min: number, max: number, b = 0) => cutUp(b, ["tin", ends, u0 + end(share, min, max, false)], [c, h, u1 - end(share, min, max, true)], ["tin", ends, u1 + 1]);
		/** `many` even places over a length, by their middles. */
		const spread = (many: number, from: number, length: number) => Array.from({ length: many }, (_, i) => from + (i + 0.5) / many * length);
		/** One leg out of a long side, if nothing stands there. */
		const leg = (u: number, side: number, wide: number, h: number) => { const v = side < 0 ? v0 : v1, tip = v + side * 2, [x, y] = flat([to(u, tip)]); if (!taken(x, y, building)) fine([box(u - wide / 2, u + wide / 2, Math.min(qv, tip), Math.max(qv, tip))], "leg", 0, h); };
		/** A flat top with a slanted band of light across it, if there is room for one. */
		const top = (inset: number, c: string, light: string, b: number, h: number) => {
			const a = q0 + inset, z = q1 - inset, d = r0 + inset, e = r1 - inset;
			if (z - a < 1 || e - d < 1) return false;
			solid([box(a, z, d, e)], c, b, h);
			const size = Math.hypot(1, 0.5), nx = (ux + 0.5 * uy) / size, ny = (uy - 0.5 * ux) / size, [x, y] = to(qu, qv), at = x * nx + y * ny, band: Shape[] = [], i = Math.min(0.3, inset / 4);
			for (const one of slice(box(a + i, z - i, d + i, e - i), nx, ny, at + (z - a) * 0.02)) band.push(...slice(one, -nx, -ny, (z - a) * 0.3 - at));
			fine(band, light, h, h + 0.2);
			return true;
		};
		const angle = -Math.atan2(uy, ux) * 180 / Math.PI;
		/** Words `z` metres up that fit a space of `wide` by `high` metres, along the building, or across it if there is more room that way. */
		const print = (words: string, c: string, z: number, wide: number, high: number, u = qu, v = qv) => {
			const across = u === qu && qw > ql * 1.35, rows = words.split("\n"), most = Math.max(...rows.map(row => row.length));
			const size = Math.min(8, (across ? wide * qw / ql : wide) / (most * 0.6), (across ? high * ql / qw : high) / (rows.length * 1.15));
			if (size > 1.1) out.push({ layer: "print", type: 1, rings: [flat([to(u, v)])], near: true, tags: { t: words, c, z: tenth(z + 0.1), s: Math.round(size * 4) / 4, a: Math.round(angle + (across ? 90 : 0)) } });
		};
		/** Legs `h` metres high along the walls that face out to the sides, or out all round. Always whole ones, and none where a neighbour stands against the wall. */
		const legs = (c: string, pitch: number, all: boolean, h: number) => {
			const ring = shape[0], n = ring.length, way = sizeOf(ring) > 0 ? 1 : -1;
			for (let i = 0; i < n; i++) {
				const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % n], wall = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / wall, dy = (by - ay) / wall;
				if (!(wall >= pitch * 2.1) || (!all && Math.abs(dx * ux + dy * uy) < 0.94)) continue;
				let against = 0;
				for (const t of [0.2, 0.5, 0.8]) { const [x, y] = flat([[ax + dx * wall * t + dy * way * 1.4, ay + dy * wall * t - dx * way * 1.4]]); if (taken(x, y, building)) against++; }
				if (against > 1) continue;
				const many = Math.max(2, Math.round(wall / pitch - 0.6)), each = wall / (many + 0.6), from = (wall - (many - 0.5) * each) / 2, reach = clamp(each * 0.5, 1.1, 1.9);
				// One comb for the whole wall, its back inside the body.
				const on = (along: number, over: number): Point => [ax + dx * along + dy * way * over, ay + dy * along - dx * way * over], comb: Point[] = [on(from, -0.4)];
				for (let k = 0; k < many; k++) { const at = from + k * each; comb.push(on(at, -0.2), on(at, reach), on(at + each / 2, reach), on(at + each / 2, -0.2)); }
				comb.push(on(from + (many - 0.5) * each, -0.4));
				fine([[comb]], c, 0, h);
			}
		};
		/** A round can standing up: the dark stripe goes down its side. */
		const can = (u: number, v: number, r: number, b: number, h: number, corners: number, of = disc(u, v, r, corners)) => {
			solid(slice(of, -ux, -uy, r * 0.42 - u), "alu", b, h); solid(slice(of, ux, uy, u - r * 0.42), "stripe", b, h);
			fine([disc(u + r * 0.16, v, r * 0.66, corners)], "alutop", h, h + ON);
		};

		if (part === "plain") { small = area < 60; const h = thick(0.4, 2.4, 6); shadow(shape, h); solid([shape], "res", 0, h); }
		else if (part === "resistor") {
			const h = thick(0.42, 2.8, 6); shadow(shape, h);
			capped("res", h, h + ON, 0.17, 0.9, 4.5);
			if (!small) print(pick(CODES, h3), "white", h, ql * 0.56, qw * 0.62);
		} else if (part === "capacitor") {
			const h = thick(0.62, 3.6, 9); shadow(shape, h);
			capped("cap", h, h + ON, 0.2, 0.9, 4.5);
		} else if (part === "tantalum") {
			const h = thick(0.66, 4.2, 9), from = u0 + clamp(long * 0.11, 1.2, 2.4), till = u0 + end(0.3, 2, 6, false); shadow(shape, h);
			cutUp(0, ["tin", h * 0.45, u0 + end(0.07, 0.8, 1.2, false)], ["tant", h, from], ["bar", h, till], ["tant", h, u1 - end(0.07, 0.8, 1.6, true)], ["tin", h * 0.45, u1 + 1]);
			print(pick(["107", "226", "476"], h3), "dark", h, ql * 0.5, qw * 0.5, qu + ql * 0.12);
		} else if (part === "electrolytic") {
			const r = least * 0.47, h = thick(1.15, 8, 15); shadow(shape, 1.8); shadow([circle(qu, qv, r, 12)], h);
			solid([shape], "base", 0, 1.8); can(qu, qv, r, 1.8, h, 18);
			if (!small) print(`${pick(["100", "47", "220", "10"], h3)}\n16V`, "dark", h + ON, r, r * 0.8, qu + r * 0.16, qv);
		} else if (part === "coil") {
			const r = least * 0.45, low = thick(0.2, 1.6, 3), h = low + thick(0.45, 3.6, 7); shadow(shape, low); shadow([circle(qu, qv, r, 12)], h);
			capped("ferrite", low, low + ON, 0.08, 0.7, 1.6);
			solid([disc(qu, qv, r, 16)], "copper", low, h); fine([tube(qu, qv, r * 0.86, r * 0.72)], "winding", h, h + ON); fine([tube(qu, qv, r * 0.58, r * 0.46)], "winding", h, h + ON); solid([disc(qu, qv, r * 0.34, 12)], "ferrite", h, h + 1.4);
		} else if (part === "diode" || part === "glass") {
			const h = thick(0.48, 3, 7), diode = part === "diode", share = diode ? 0.12 : 0.15; shadow(shape, h);
			cutUp(0, ["tin", diode ? h * 0.5 : h + ON, u0 + end(share, 0.8, 3, false)], [diode ? "res" : "glass", h, u1 - long * 0.36], [diode ? "band" : "stripe", h, u1 - long * 0.24], [diode ? "res" : "glass", h, u1 - end(share, 0.8, 3, true)], ["tin", diode ? h * 0.5 : h + ON, u1 + 1]);
			if (diode && !small) print(pick(["M7", "SS14", "1N4007", "SS34"], h3), "white", h, ql * 0.42, qw * 0.5, qu - ql * 0.08);
		} else if (part === "led") {
			const c = pick(LEDS, h3), r = least * 0.4, low = thick(0.24, 1.8, 3.5), h = low + r * 0.5; shadow(shape, low); shadow([circle(qu, qv, r, 12)], h + r * 0.3);
			capped("cream", low, low + ON, 0.15, 0.8, 3);
			// A dome, in three steps.
			solid([disc(qu, qv, r, 16)], c, low, h); solid([disc(qu, qv, r * 0.8, 14)], c, h, h + r * 0.28); solid([disc(qu, qv, r * 0.5, 10)], `${c}lit`, h + r * 0.28, h + r * 0.5);
		} else if (part === "transistor") {
			const wide = clamp(long * 0.17, 1.2, 3), h = thick(0.5, 3.4, 7); shadow(shape, h);
			leg(u0 + long * 0.22, -1, wide, h * 0.4); leg(u1 - long * 0.22, -1, wide, h * 0.4); leg(uMid, 1, wide, h * 0.4);
			solid([shape], "res", 0, h); print(pick(["2N3904", "1AM", "BC547", "J3Y"], h3), "white", h, ql * 0.72, qw * 0.5);
		} else if (part === "regulator") {
			const wide = clamp(long * 0.13, 1.1, 3), tab = v1 - short * 0.3, h = thick(0.45, 3.6, 8), low = tenth(h * 0.4); shadow(shape, h);
			for (const share of [0.2, 0.5, 0.8]) leg(u0 + long * share, -1, wide, low);
			solid(slice(shape, -uy, ux, tab), "res", 0, h); solid(slice(shape, uy, -ux, -tab), "tin", 0, low); const screw = circle(qu, v1 - short * 0.15, Math.min(short * 0.08, 1.6), 10);
			if (screw.every(([x, y]) => inRing(shape[0], x, y) && !shape.slice(1).some(hole => inRing(hole, x, y)))) fine([[screw]], "hole", low, low + ON / 2);
			print(pick(["7805", "LM317", "AMS1117", "7812"], h3), "white", h, ql * 0.7, short * 0.3, qu, qv - qw * 0.14);
		} else if (part === "crystal") {
			const i = clamp(least * 0.1, 0.6, 1.6), c = (qw - 2 * i) * 0.32, a = q0 + i, b = q1 - i, d = r0 + i, e = r1 - i, h = thick(0.45, 3.6, 7); shadow(shape, 1.2); shadow(box(a, b, d, e), h);
			solid([shape], "can", 0, 1.2); solid([[[to(a + c, d), to(b - c, d), to(b, d + c), to(b, e - c), to(b - c, e), to(a + c, e), to(a, e - c), to(a, d + c)]]], "steel", 1.2, h);
			print(pick(["16.000", "8.000", "32.768", "12.000"], h3), "etch", h, ql * 0.62, qw * 0.45);
		} else if (part === "trimmer") {
			const r = least * 0.34, w = r * 0.19, h = thick(0.55, 4.4, 9), up = h + 1.2; shadow(shape, h);
			solid([shape], "blue", 0, h); solid([disc(qu, qv, r, 16)], "brass", h, up); fine([box(qu - r * 0.75, qu + r * 0.75, qv - w, qv + w)], "slot", up, up + 0.2); fine([box(qu - w, qu + w, qv - r * 0.75, qv - w), box(qu - w, qu + w, qv + w, qv + r * 0.75)], "slot", up, up + 0.2);
		} else if (part === "fuse") {
			const h = thick(0.5, 3.2, 7); shadow(shape, h);
			capped("cream", h, h + ON * 1.5, 0.2, 1, 5); print(pick(["T2A", "F500", "T10A", "F1A"], h3), "dark", h, ql * 0.5, qw * 0.55);
		} else if (part === "controller") {
			const h = thick(0.22, 3.6, 9); shadow(shape, h);
			solid([shape], "ic", 0, h);
			if (long / short > 1.7) {
				const r = Math.min(qw * 0.16, 3);
				legs("leg", clamp(short * 0.17, 2.4, 3.8), false, h * 0.55); fine(slice(disc(q0 + 0.3, qv, r, 16), -ux, -uy, -q0 - 0.3), "dot", h, h + 0.2);
				print(pick(LONG_CONTROLLERS, h3), "white", h, ql * 0.74, qw * 0.36, qu + r * 0.6);
			} else {
				const r = clamp(least * 0.045, 0.5, 1.3);
				legs("leg", clamp(short * 0.09, 1.9, 3), true, h * 0.45); fine([disc(q0 + r * 3, r0 + r * 3, r, 10)], "dot", h, h + 0.2);
				print(pick(CONTROLLERS, h3), "white", h, ql * 0.66, qw * 0.5);
			}
		} else if (part === "relay") {
			const i = clamp(least * 0.08, 0.7, 2), h = thick(0.8, 8, 17); shadow(shape, h);
			solid([shape], "blue", 0, h); solid([box(q0 + i, q1 - i, r0 + i, r1 - i)], "bluetop", h, h + ON);
			print(pick(["SRD-05V\n10A 250V", "G5LE-1\n12VDC", "JQC-3FF\n7A 240V"], h3), "white", h + ON, ql * 0.72, qw * 0.5);
		} else if (part === "terminal") {
			const many = clamp(Math.round(ql / Math.max(4, qw * 0.55)), 2, 8), each = ql / many, r = Math.min(each * 0.32, qw * 0.24), h = thick(0.7, 6.5, 12), low = tenth(h * 0.62), step = r0 + qw * 0.3; shadow(shape, h);
			// Lower in front, where the wires go in.
			solid(slice(shape, uy, -ux, -step), "green", 0, h); solid(slice(shape, -uy, ux, step), "green", 0, low);
			for (const u of spread(many, q0, ql)) { const v = (step + r1) / 2; fine([disc(u, v, r, 10)], "tin", h, h + ON); fine([box(u - r * 0.7, u + r * 0.7, v - r * 0.18, v + r * 0.18)], "slot", h + ON, h + ON + 0.2); fine([box(u - each * 0.3, u + each * 0.3, r0 + qw * 0.06, step - qw * 0.06)], "slot", low, low + 0.2); }
		} else if (part === "module") {
			const till = q0 + ql * 0.7, i = clamp(least * 0.08, 0.7, 2.4), w = clamp(qw * 0.05, 0.5, 1.2), a = till + i, room = q1 - i - a, bars = spread(4, a, room), low = r0 + i * 1.5, high = r1 - i * 1.5, h = 1.6 + thick(0.22, 3, 7); shadow(shape, 1.6); shadow(box(q0 + i, till, r0 + i, r1 - i), h);
			legs("pad", clamp(short * 0.12, 2.2, 3.6), false, 0.9);
			solid([shape], "mod", 0, 1.6); solid([box(q0 + i, till, r0 + i, r1 - i)], "can", 1.6, h); solid([box(q0 + i * 1.7, till - i * 0.7, r0 + i * 1.7, r1 - i * 1.7)], "steel", h, h + ON);
			// The aerial goes up and down the end of the board in one line.
			bars.forEach((u, k) => { fine([box(u - w / 2, u + w / 2, low, high)], "pin", 1.6, 1.6 + ON); const v = k % 2 ? low + w / 2 : high - w / 2; if (k < 3) fine([box(u + w / 2, bars[k + 1] - w / 2, v - w / 2, v + w / 2)], "pin", 1.6, 1.6 + ON); });
			print(pick(["ESP32", "ESP-12F", "RFM95", "HC-05"], h3), "etch", h + ON, ql * 0.5, qw * 0.4, (q0 + till) / 2 + i / 2);
		} else if (part === "header") {
			const rows = qw > 7 ? 2 : 1, many = clamp(Math.round(ql / Math.max(3, qw / rows * 0.9)), 3, 12), half = Math.min(ql / many, qw / rows) * 0.19, h = thick(0.32, 2.6, 5), up = h + thick(0.6, 5, 9); shadow(shape, h);
			solid([shape], "res", 0, h);
			for (const v of spread(rows, r0, qw)) for (const u of spread(many, q0, ql)) solid([box(u - half, u + half, v - half, v + half)], "pin", h, up);
		} else if (part === "switches") {
			const many = clamp(Math.round(ql / Math.max(3.4, qw * 0.36)), 3, 9), half = ql / many * 0.27, low = r0 + qw * 0.2, high = r1 - qw * 0.2, middle = (low + high) / 2, h = thick(0.42, 4, 8); shadow(shape, h);
			legs("leg", clamp(short * 0.14, 2.6, 4.2), false, h * 0.45);
			solid([shape], "brick", 0, h);
			spread(many, q0, ql).forEach((u, k) => { const on = chance(seed, 10 + k) < 0.5; fine([box(u - half, u + half, on ? low : middle, on ? middle : high)], "slot", h, h + 0.2); solid([box(u - half, u + half, on ? middle : low, on ? high : middle)], "cream", h, h + 1.6); });
		} else if (part === "transformer") {
			const h = thick(0.5, 6, 13), up = h + 2, a = u0 + long * 0.22, b = u1 - long * 0.22; shadow(shape, h);
			legs("leg", clamp(short * 0.16, 3, 5), false, h * 0.25);
			cutUp(0, ["core", h, a], ["tape", up, b], ["core", h, u1 + 1]);
			print(pick(["EI-48\n230V", "EE25\n12V 2A", "PQ32\n400V"], h3), "dark", up, Math.min(ql, long * 0.56) * 0.62, qw * 0.45, clamp(uMid, q0, q1));
		} else if (part === "screen") {
			const i = Math.min(clamp(least * 0.09, 1, 3), least / 6), h = 1.6 + thick(0.14, 2.6, 6); shadow(shape, 1.6); shadow(box(q0 + i, q1 - i, r0 + i, r1 - i), h);
			solid([shape], "pcb", 0, 1.6); solid([box(q0 + i, q1 - i, r0 + i, r1 - i)], "base", 1.6, h); solid([box(q0 + i * 2, q1 - i * 2, r0 + i * 2, r1 - i * 2)], "lcd", h, h + 0.2);
			print(pick(["HELLO\nWORLD", "READY.", "12:45", "BRAVA"], h3), "dark", h + 0.2, (ql - i * 4) * 0.8, (qw - i * 4) * 0.75);
		} else if (part === "eprom") {
			const r = Math.min(qw * 0.32, ql * 0.2), h = thick(0.3, 4, 8); shadow(shape, h);
			solid([shape], "ceramic", 0, h); legs("leg", clamp(short * 0.14, 2.6, 4.2), false, h * 0.5);
			fine([disc(qu, qv, r, 18)], "window", h, h + ON); fine([box(qu - r * 0.42, qu + r * 0.42, qv - r * 0.42, qv + r * 0.42)], "goldlid", h + ON, h + ON + 0.2);
			print(pick(["27C256", "2716", "27C64"], h3), "grey", h, ql / 2 - r * 1.5, qw * 0.3, (qu + r + q1) / 2);
		} else if (part === "fan") {
			const r = least * 0.45, h = thick(0.3, 5, 12), low = tenth(h * 0.45); shadow(shape, h);
			// A frame with a real hole, and the blades down in it.
			solid([[shape[0], circle(qu, qv, r, 24), ...shape.slice(1)]], "frame", 0, h); solid([disc(qu, qv, r * 1.02, 16)], "hole", 0, 0.6);
			for (let k = 0; k < 7; k++) { const at = (k / 7 + h3) * 2 * Math.PI, on = (turn: number, far: number) => to(qu + r * far * Math.cos(at + turn), qv + r * far * Math.sin(at + turn)); solid([[[on(0, 0.25), on(-0.02, 0.62), on(0.18, 0.94), on(0.72, 0.94), on(0.62, 0.6), on(0.6, 0.25)]]], "blade", low, low + 1); }
			solid([disc(qu, qv, r * 0.34)], "steel", 0.6, h * 0.8); print("12V", "etch", h * 0.8, r * 0.42, r * 0.3);
		} else if (part === "heatsink") {
			const i = clamp(least * 0.05, 0.6, 2), many = clamp(Math.round(qw / 4.5), 4, 9), high = (qw - 2 * i) / many, h = thick(0.36, 8, 16), low = tenth(h * 0.25); shadow(shape, low); shadow(box(q0 + i, q1 - i, r0 + i, r1 - i), h);
			solid([shape], "can", 0, low);
			for (const v of spread(many, r0 + i, qw - 2 * i)) solid([box(q0 + i, q1 - i, v - high * 0.22, v + high * 0.22)], "fin", low, h);
		} else if (part === "port") {
			const i = clamp(least * 0.1, 0.9, 4), h = thick(0.42, 6, 14), wall = tenth(h * 0.3); shadow(shape, h);
			// A socket seen from its open side: steel all round, and the tongue with its contacts inside.
			const open = box(q0 + i, q1 - i, r0 + i, r1 - i)[0], d = r0 + qw * 0.42, e = r1 - i * 1.8;
			if (least < 4) solid([shape], "steel", 0, h);
			else {
				solid([[shape[0], open, ...shape.slice(1)]], "steel", 0, h); solid([[open]], "hole", 0, wall); solid([box(q0 + i * 2, q1 - i * 2, d, e)], "cream", wall, h * 0.7);
				for (const u of spread(4, q0 + i * 2, ql - i * 4)) fine([box(u - ql * 0.045, u + ql * 0.045, d + 0.2, d + (e - d) * 0.6)], "pin", h * 0.7, h * 0.7 + ON);
			}
		} else if (part === "coin") {
			const r = (long + short) / 4, h = thick(0.14, 2.4, 5); shadow(shape, h);
			solid([shape], "can", 0, h); solid([disc(uMid, vMid, r * 0.86, 24)], "steel", h, h + 1.2); print("+\nCR2032\n3V", "etch", h + 1.2, r * 1.2, r * 1.1, uMid, vMid);
		} else if (part === "buzzer") {
			const r = (long + short) / 4, h = thick(0.6, 5, 14); shadow(shape, h);
			solid([shape], "res", 0, h); solid([tube(uMid, vMid, r * 0.62, r * 0.17, 18)], "ic", h, h + ON); print("+", "white", h, r * 0.5, r * 0.5, uMid - r * 0.6, vMid + r * 0.4);
		} else if (part === "toroid") {
			const r = (long + short) / 4, h = thick(0.36, 4.5, 10), ring: Shape = [shape[0], circle(uMid, vMid, r * 0.42, 14)]; shadow(ring, h);
			solid([ring], "ferrite", 0, h);
			// Every turn of the wire goes over the ring and down its outside.
			for (let k = 0; k < 16; k++) { const at = k / 8 * Math.PI, on = (turn: number, far: number) => to(uMid + r * far * Math.cos(at + turn), vMid + r * far * Math.sin(at + turn)); solid([[[on(-0.16, 0.36), on(-0.11, 1.07), on(0.11, 1.07), on(0.16, 0.36)]]], "copper", 0, h + 0.7); }
		} else if (part === "chip") {
			const h = thick(0.24, 3.6, 9); shadow(shape, h);
			solid([shape], "ic", 0, h);
			legs("leg", clamp(short * 0.14, 2.6, 4.2), fill < 0.55 || (long / short < 1.4 && area >= 500 && fill >= 0.7), h * 0.55);
			const r = clamp(least * 0.055, 0.5, 1.5);
			fine([disc(q0 + r * 2.6, r0 + r * 2.6, r, 10)], "dot", h, h + 0.2);
			const rows = offline && zone === "homes" && !building.metres;
			print(pick(rows ? ARRAYS : CHIPS, h3) + (qw > 13 ? `\n${10 + Math.floor(h2 * 17)}${10 + Math.floor(h1 * 42)}` : ""), "grey", h, ql * 0.72, Math.min(qw * 0.42, ql * 0.3));
		} else if (part === "gold") {
			const h = thick(0.2, 3.6, 10), lid = least * 0.56; shadow(shape, h);
			solid([shape], "ceramic", 0, h);
			legs("pad", clamp(short * 0.12, 2.4, 4.4), true, h * 0.3);
			if (lid > 5) { solid([box(qu - lid / 2, qu + lid / 2, qv - lid / 2, qv + lid / 2)], "goldlid", h, h + 1); print(pick(GOLD, h3), "dark", h + 1, lid * 0.8, lid * 0.3); }
		} else if (part === "processor") {
			const inset = clamp(least * 0.13, 1.2, 4), corner = Math.min(inset * 0.9, 2.4), speck = clamp(inset * 0.5, 0.9, 1.6), low = 2, h = low + thick(0.24, 4, 18); shadow(shape, low); shadow(box(q0 + inset, q1 - inset, r0 + inset, r1 - inset), h);
			solid([shape], "pcb", 0, low);
			if (least > inset * 2 + 1) solid([box(q0 + inset, q1 - inset, r0 + inset, r1 - inset)], "lid", low, h);
			top(inset * 1.9, "lidtop", "lidsheen", h, h + 1);
			fine([[[to(q0 + 0.2, r0 + 0.2), to(q0 + corner, r0 + 0.2), to(q0 + 0.2, r0 + corner)]]], "pin", low, low + ON);
			// The tiny parts beside the lid, where the board under it is wide enough for them.
			let many = 0;
			for (const side of [-1, 1]) for (const along of [0.2, 0.35, 0.65, 0.8]) {
				const u = q0 + ql * along, v = side < 0 ? r0 - speck * 1.6 : r1 + speck * 1.6;
				if (many > 5 || ![[-1, -1], [-1, 1], [1, -1], [1, 1]].every(([a, b]) => { const [x, y] = to(u + a * speck * 1.6, v + b * speck); return inRing(shape[0], x, y) && !shape.slice(1).some(hole => inRing(hole, x, y)); })) continue;
				many++;
				fine([box(u - speck * 1.3, u + speck * 1.3, v - speck * 0.6, v + speck * 0.6)], "tin", low, low + 1); fine([box(u - speck * 0.7, u + speck * 0.7, v - speck * 0.7, v + speck * 0.7)], "cap", low, low + 1.4);
			}
			print(`${pick(PROCESSORS, h3)}\n${10 + Math.floor(h2 * 89)}A${Math.floor(h1 * 9)}`, "etch", h + 1.2, (ql - 4 * inset) * 0.7, (qw - 4 * inset) * 0.5);
		} else if (part === "shield") {
			const h = thick(0.2, 5, 14); shadow(shape, h);
			solid([shape], "can", 0, h);
			if (top(clamp(least * 0.05, 0.9, 2.2), "cantop", "cansheen", h, h + 0.6)) out.push({ layer: "print", type: 1, rings: [flat([to(qu, qv)])], near: true, tags: { t: "", c: "holes", z: tenth(h + 0.9), s: Math.round(Math.min(36, qw * 0.62, ql * 0.45) * 4) / 4, a: Math.round(angle) } });
		} else {
			const r = (long + short) / 4, e = r * 1.08, c = r * 0.45, h = thick(0.95, 7, 24), foot: Shape = [[to(uMid - e, vMid - e), to(uMid + e - c, vMid - e), to(uMid + e, vMid - e + c), to(uMid + e, vMid + e - c), to(uMid + e - c, vMid + e), to(uMid - e, vMid + e)]];
			shadow(foot, 1.6); shadow(shape, h);
			solid([foot], "base", 0, 1.6); solid([box(uMid - e - r * 0.22, uMid + e + r * 0.22, vMid - r * 0.2, vMid + r * 0.2)], "leg", 0, 0.8);
			can(uMid, vMid, r, 1.6, h, 18, shape);
			print(`${pick(["100", "47", "220"], h3)}\n16V`, "dark", h + ON, r, r * 0.8, uMid + r * 0.16, vMid);
		}
		return out;
	};

	// ── Tiles ────────────────────────────────────────────────────────────────
	/** Remembers the last `most` answers. One that failed, or that is not `good`, is forgotten, so it is asked for again. */
	const kept = <T>(most: number, get: (at: Address) => Promise<T>, good: (answer: T) => boolean = () => true) => {
		const known = new Map<string, Promise<T>>();
		return (at: Address) => {
			const name = [at.z, at.x, at.y].join("/"), old = known.get(name), answer = old ?? get(at);
			known.delete(name); known.set(name, answer);
			if (!old) {
				const forget = () => { if (known.get(name) === answer) known.delete(name); };
				answer.then(value => { if (!good(value)) forget(); }, forget);
				if (known.size > most) known.delete(known.keys().next().value as string);
			}
			return answer;
		};
	};
	/** Makes tiles of parts. `street` gets a street tile's bytes, or null if there is none. */
	const maker = (street: (at: Address) => Promise<ArrayBuffer | null>, offline: boolean) => {
		const AROUND = 40_075_017 * 0.74, REACH = 3, PATIENCE = 1500;
		/** The deepest zoom there are street tiles for. */
		const deepest = offline ? 14 : 16;
		const streets = kept<Street>(offline ? 12 : 24, at => street(at).then(bytes => {
			if (!bytes) return { pieces: [], land: [] };
			const { pieces, land } = decode(new Uint8Array(bytes)), own: Piece[] = [];
			// Cut to the tile itself: how far past its edge a building goes on is different in every tile.
			for (const piece of pieces) { const [x0, y0, x1, y1] = boundsOf(piece.rings[0]); if (x0 >= 0 && y0 >= 0 && x1 <= E && y1 <= E) own.push(piece); else { const rings = clip(piece.rings, [0, 0, E, E]); if (rings.length) own.push({ id: piece.id, kind: piece.kind, metres: piece.metres, rings }); } }
			return { pieces: own, land };
		}));
		/** Every building of a tile, whole, also where it goes on into the next tile. */
		const buildings = kept<Building[]>(offline ? 4 : 12, at => streets(at).then(own => {
			const near = new Map<string, Street | null>([["0,0", own]]);
			// A tile that is slow to come, or fails, does not hold this one back: what goes on into it is a plain body for now.
			const get = (sides: number[][]) => Promise.all(sides.filter(([dx, dy]) => !near.has(dx + "," + dy)).map(([dx, dy]) => Promise.race([streets({ z: at.z, x: at.x + dx, y: at.y + dy }), new Promise<null>(done => setTimeout(done, PATIENCE, null))]).catch((): null => null).then(list => { near.set(dx + "," + dy, list); })));
			const attempt = (tries: number): Building[] | Promise<Building[]> => {
				const out: Building[] = [], missing: number[][] = [], used = new Set<Piece>();
				for (const piece of own.pieces) {
					if (used.has(piece)) continue;
					const group: { piece: Piece; dx: number; dy: number }[] = [{ piece, dx: 0, dy: 0 }];
					let torn = false, late = false;
					for (const { piece: one, dx, dy } of group) {
						if (!dx && !dy) used.add(one);
						for (const side of SIDES) for (const [from, to] of cuts(one, side)) {
							const [axis, where, over, down] = side, nx = dx + over, ny = dy + down, there = near.get(nx + "," + ny);
							// The longest halls go on through three tiles or more.
							if (Math.abs(nx) > REACH || Math.abs(ny) > REACH) { torn = true; continue; }
							if (there === undefined) { if (tries < 2 * REACH) missing.push([nx, ny]); else torn = true; continue; }
							if (!there) { torn = late = true; continue; }
							const other = there.pieces.find(next => (offline || !one.id || next.id === one.id) && cuts(next, [axis, E - where]).some(([a, b]) => Math.min(b, to) - Math.max(a, from) > 0 && (Math.abs(a - from) <= NEAR || Math.abs(b - to) <= NEAR)));
							// (None there: a wall that happens to stand on the edge.)
							if (other && !group.some(({ piece: has }) => has === other)) group.push({ piece: other, dx: nx, dy: ny });
						}
					}
					let rings = piece.rings;
					if (group.length > 1) {
						// Always in the same order, so that both tiles come to exactly the same building.
						const whole = join(group.sort((p, q) => p.dy - q.dy || p.dx - q.dx).map(({ piece: one, dx, dy }) => one.rings.map(ring => ring.map((value, i) => value + E * (i % 2 ? dy : dx)))));
						// (Neighbours joined in one tile and apart in the next come out as two shapes, one over the other.)
						if (whole?.length && whole.every((ring, i) => (areaOf(ring) > 0) === !i) && !crossed(whole[0])) rings = whole;
						// Refused, each is drawn by itself: the others in this tile get their turn too.
						else { torn = true; for (const { piece: one, dx, dy } of group) if (!dx && !dy && one !== piece) used.delete(one); }
					}
					let area = 0;
					for (const ring of rings) area += areaOf(ring);
					const bounds = boundsOf(rings[0]), x = (bounds[0] + bounds[2]) / 2, y = (bounds[1] + bounds[3]) / 2;
					const place = [(at.x + x / E) * AROUND / 2 ** at.z, (at.y + y / E) * AROUND / 2 ** at.z], over = Math.floor(x / E), down = Math.floor(y / E), here = near.get(over + "," + down)?.land ?? [], px = x - over * E, py = y - down * E;
					let zone = "";
					for (const name of ["campus", "works", "trade", "homes", "farm"]) if (!zone && here.some(land => land.zone === name && px >= land.bounds[0] && py >= land.bounds[1] && px <= land.bounds[2] && py <= land.bounds[3] && holds(land.rings, px, py))) zone = name;
					// Something to choose by that is the same in every tile. The download files all plain buildings under one number, so there it is the place, to 4 metres.
					const seed = offline ? Math.imul(Math.round(place[0] / 4), 31) + Math.imul(Math.round(place[1] / 4), 17) : piece.id;
					out.push({ id: piece.id, kind: piece.kind, metres: Math.max(...group.map(({ piece: each }) => each.metres)), rings, torn, late, area, zone, place, bounds, seed: Math.imul(seed % 4294967296, 2654435761) >>> 8 });
				}
				return missing.length ? get(missing).then(() => attempt(tries + 1)) : out;
			};
			return attempt(0);
		}), list => !list.some(({ late }) => late));
		const CELL = 128;
		/** Which buildings stand near each place of a tile. */
		const index = (all: Building[]) => {
			const cells = new Map<number, Building[]>(), cell = (x: number, y: number) => Math.floor(x / CELL) * 4096 + Math.floor(y / CELL);
			for (const one of all) { const [x0, y0, x1, y1] = one.bounds; for (let x = Math.floor(x0 / CELL); x <= x1 / CELL; x++) for (let y = Math.floor(y0 / CELL); y <= y1 / CELL; y++) { const name = x * 4096 + y, list = cells.get(name); if (list) list.push(one); else cells.set(name, [one]); } }
			return (x: number, y: number, but: Building) => (cells.get(cell(x, y)) ?? []).find(one => one !== but && x > one.bounds[0] && x < one.bounds[2] && y > one.bounds[1] && y < one.bounds[3] && holds(one.rings, x, y));
		};
		const indexes = new WeakMap<Building[], ReturnType<typeof index>>();
		/** The parts of one tile, which may be a piece of a street tile, in 4096ths of it. */
		const piece = (at: Address): Promise<{ made: Made[]; late: boolean }> => {
			const up = 2 ** Math.max(0, at.z - deepest), from = { z: Math.min(at.z, deepest), x: Math.floor(at.x / up), y: Math.floor(at.y / up) };
			return buildings(from).then(all => {
				const size = E / up, left = (at.x - from.x * up) * size, top = (at.y - from.y * up) * size, over = 64 / up, window = [left - over, top - over, left + size + over, top + size + over];
				const unit = 40_075_017 / Math.cosh(Math.PI * (1 - (2 * (from.y + 0.5)) / 2 ** from.z)) / 2 ** from.z / E, out: Made[] = [];
				const far = at.z < 16;
				let late = false, taken = indexes.get(all);
				if (!taken) indexes.set(all, taken = index(all));
				const by = taken, drawn = (building: Building, off = far) => (building.made ??= [])[+off] ??= dress(building, unit, offline, off, by).filter(({ near }) => !near || !off);
				/** Whether a taller part next door would stand before some words, for a camera that looks down at 45 degrees from any side. Mapbox draws words over whatever is in front of them. */
				const covered = (building: Building, { rings: [[x, y]], tags: { z } }: Made) => {
					for (let way = 0; way < 16; way++) for (let metres = 2; metres < 17; metres += 1.5) {
						const other = by(x + Math.cos(way * Math.PI / 8) * metres / unit, y + Math.sin(way * Math.PI / 8) * metres / unit, building);
						if (other && (other.top ??= Math.max(0, ...drawn(other).map(({ tags: { h } }) => Number(h ?? 0)))) - Number(z) > metres) return true;
					}
					return false;
				};
				for (const building of all) {
					// (Legs, shadows, and the foot of a round can, reach out past the wall.)
					const [x0, y0, x1, y1] = building.bounds, past = 16 / unit + (x1 - x0) * 0.2;
					if (x1 + past < window[0] || y1 + past < window[1] || x0 - past > window[2] || y0 - past > window[3]) continue;
					late ||= building.late;
					for (const one of drawn(building)) {
						const [a, b, c, d] = boundsOf(one.rings[0]);
						let rings = one.rings;
						// Print belongs to the tile its middle is in, or it would be written twice.
						if (one.type === 1) { if (a < left || b < top || a >= left + size || b >= top + size || (one.covered ??= covered(building, one))) continue; }
						else if (one.layer === "shade") rings = rings.flatMap(ring => clip([ring], window));
						else if (c < window[0] || d < window[1] || a > window[2] || b > window[3]) continue;
						else if ((a < window[0] || b < window[1] || c > window[2] || d > window[3])) rings = clip(rings, window);
						rings = rings.map(ring => ring.map((value, i) => (value - (i % 2 ? top : left)) * up));
						// A sliver may turn over when it is rounded (see `encode`), and Mapbox would take the rest of the shadow for holes in it.
						if (one.layer === "shade") rings = rings.filter(ring => areaOf(ring.map(value => Math.round(value * 2))) > 0);
						if (rings.length) out.push({ layer: one.layer, type: one.type, near: one.near, tags: one.tags, rings });
					}
				}
				return { made: out, late };
			});
		};
		return { parts: (at: Address) => piece(at).then(({ made }) => made), buildings, tile: (at: Address) => piece(at).then(({ made, late }) => ({ data: made.length ? encode(made) : null, late })) };
	};
	/** Mapbox keeps the street tiles it has fetched here, by their address without the part after the "?", and not where `fetch` looks. */
	const fetched = (url: string): Promise<Response | undefined> => { const none = Promise.resolve(undefined); try { return url.startsWith("https") ? caches.open("mapbox-tiles").then(store => store.match(url.replace(/\?.*/, ""))).catch((): undefined => undefined) : none; } catch { return none; } };
	/** (With no signal a request may never be answered at all, and would be waited for by every tile that needs it.) */
	const download = (url: string) => fetched(url).then(had => had?.ok ? had : fetch(url, { signal: AbortSignal.timeout(15_000) })).then(response => {
		if (response.status === 404 || response.status === 204) return null;
		if (!response.ok) throw new Error(`Map tile: ${response.status}`);
		return response.arrayBuffer().then(bytes => bytes.byteLength ? bytes : null);
	});

	/** What Mapbox makes one of in each of its workers. */
	class Provider {
		private readonly street: string;
		private address = "";
		private readonly make: ReturnType<typeof maker>;
		constructor({ offline = false, street }: Options) {
			this.street = street;
			// A tile no longer wanted may still be wanted as the neighbour of another, so its request is let finish.
			this.make = maker(at => download(this.address.replace("{z}", String(at.z)).replace("{x}", String(at.x)).replace("{y}", String(at.y))), offline);
		}
		/** Mapbox does not ask again for a tile that failed while it stays in view, so that is done here, until the tile is no longer wanted. */
		private again(at: Address, signal?: AbortSignal): ReturnType<ReturnType<typeof maker>["tile"]> {
			return this.make.tile(at).catch(cause => {
				if (signal?.aborted || /^Map tile: 4(?!29)/.test((cause as Error)?.message)) throw cause;
				return new Promise<void>(done => setTimeout(done, 4000)).then(() => { if (signal?.aborted) throw cause; return this.again(at, signal); });
			});
		}
		load() { return Promise.resolve({ tiles: [this.street], minzoom: 15, maxzoom: 16 }); }
		loadTile(at: Address, { request, signal }: { request: { url: string }; signal?: AbortSignal }) {
			// The very address the map asks for its own street tile, so that one answers from the cache.
			this.address = request.url.replace(`/${at.z}/${at.x}/${at.y}.`, "/{z}/{x}/{y}.");
			// Mapbox asks again when a tile is out of date: soon if part of it is still to come. (Without a date the one that then comes would count as old too.)
			return at.z < 15 ? Promise.resolve({ data: null }) : this.again(at, signal).then(({ data, late }) => ({ data, expires: new Date(Date.now() + (late ? 10_000 : 86_400_000)).toUTCString() }));
		}
	}
	return { Provider, maker, decode, encode, partOf, slice };
}

/** The worker's program, as the text of a file it can load. */
export const partsProgram = (): string => `export default (${partsWorker.toString()})().Provider;`;
