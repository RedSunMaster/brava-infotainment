/**
 * Keeps the car on its road while there is no route line to hold it to: loads the roads round it, matches each fix to one
 * (see roadMatch.ts) and moves the drawn car smoothly along it between fixes.
 *
 * No map or Electron here (the roads come from whatever `fetchRoads` is given), so it can be tested on its own.
 */
import { RoadMatcher } from "./roadMatch";
import { cumulativeMeters, locateOnRoute, metresBetween, pointAtDistance, type Point } from "./routeLocate";
import { tileKey, tilesAround } from "./pacman";

/** Slower than this the receiver's heading cannot be trusted to choose a road: the car stays on the one it has. */
const REMATCH_SPEED_MS = 2;
/** Slower than this the car is standing, and GPS wander does not move it. */
const MOVING_SPEED_MS = 0.5;
/** A fix this far from where the car is drawn is somewhere else altogether. */
const JUMP_M = 60;
const LOAD_RADIUS_M = 300;
const RETRY_MS = 30_000;

export type FetchRoads = (tx: number, ty: number) => Promise<number[][] | null>;

export class RoadFollower {
	private matcher = new RoadMatcher();
	private tiles = new Map<string, number[][]>();
	private loading = false;
	private failedAt = -RETRY_MS;
	private road: { path: Point[]; cumulative: number[]; target: number; cursor: number; at: number } | null = null;
	/** How far the drawn car still is to the side of the road, eased away so changing roads is a glide and not a jump. */
	private offset: Point = [0, 0];

	constructor(private fetchRoads: FetchRoads) {}

	/** Whether the car is being held to a road. */
	get following(): boolean { return this.road !== null; }

	clear(): void {
		this.road = null;
		this.matcher.reset();
	}

	private async load(pos: Point, now: number): Promise<void> {
		const wanted = tilesAround(pos, LOAD_RADIUS_M, 4);
		if (this.loading || now - this.failedAt < RETRY_MS || wanted.every(([x, y]) => this.tiles.has(tileKey(x, y)))) return;
		this.loading = true;
		try {
			for (const [x, y] of wanted) {
				const key = tileKey(x, y);
				if (this.tiles.has(key)) continue;
				const ways = await this.fetchRoads(x, y).catch((): null => null);
				if (!ways) { this.failedAt = now; break; }
				this.tiles.set(key, ways);
			}
			const keep = new Set(wanted.map(([x, y]) => tileKey(x, y)));
			for (const key of this.tiles.keys()) if (!keep.has(key)) this.tiles.delete(key);
			this.matcher.setRoads([...this.tiles.values()].flat());
		} finally {
			this.loading = false;
		}
	}

	/** A GPS fix. `drawn` is where the car is on screen now; `now` is in milliseconds. */
	fix(pos: Point, heading: number, speedMs: number, drawn: Point, now: number): void {
		void this.load(pos, now);
		const road = this.road;
		if (road && metresBetween(pos, drawn) > JUMP_M) this.clear();
		if (speedMs <= REMATCH_SPEED_MS) {
			if (!this.road) return;
			// Standing: stay exactly where drawn. Crawling: follow the fix, but only along the road already matched.
			this.road.target = speedMs > MOVING_SPEED_MS ? locateOnRoute(this.road.path, this.road.cumulative, pos).along : this.road.cursor;
			this.road.at = now;
			return;
		}
		const match = this.matcher.match(pos, heading);
		if (!match) { this.road = null; return; }
		const cumulative = cumulativeMeters(match.path);
		let cursor = locateOnRoute(match.path, cumulative, drawn).along;
		let on = pointAtDistance(match.path, cumulative, cursor).pos;
		let from = drawn;
		if (metresBetween(drawn, pointAtDistance(match.path, cumulative, match.along).pos) > JUMP_M) {
			cursor = match.along;
			on = pointAtDistance(match.path, cumulative, cursor).pos;
			from = on;
		}
		this.offset = [from[0] - on[0], from[1] - on[1]];
		this.road = { path: match.path, cumulative, target: match.along, cursor, at: now };
	}

	/** Moves the car on by `dt` seconds. Null when it is not on a road. */
	step(dt: number, speedMs: number, now: number): { pos: Point; bearing: number; settling: boolean } | null {
		const road = this.road;
		if (!road) return null;
		const speed = speedMs > MOVING_SPEED_MS ? speedMs : 0;
		const predicted = road.target + speed * Math.min(3, (now - road.at) / 1000);
		road.cursor += speed * dt;
		road.cursor += (predicted - road.cursor) * (1 - Math.exp(-dt / (speed ? 0.9 : 0.25)));
		road.cursor = Math.max(0, Math.min(road.cumulative[road.cumulative.length - 1], road.cursor));
		const fade = Math.exp(-dt / 0.4);
		this.offset = [this.offset[0] * fade, this.offset[1] * fade];
		const here = pointAtDistance(road.path, road.cumulative, road.cursor);
		const pos: Point = [here.pos[0] + this.offset[0], here.pos[1] + this.offset[1]];
		const settling = Math.abs(predicted - road.cursor) > 0.05 || metresBetween(pos, here.pos) > 0.05;
		return { pos, bearing: here.bearing, settling };
	}
}
