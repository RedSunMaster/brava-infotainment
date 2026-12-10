/**
 * Which road the car is on when there is no route to hold it to. Each fix is matched to a nearby road, judged by how far
 * away it is, whether it runs the way the car is heading, and whether it carries on from the road matched last time (so
 * GPS wander does not hop the car onto a parallel street). The answer is a stretch of line to drive along: the road
 * behind and ahead of the car, followed round its bends. A car with no road near it (a car park, a farm track) gets none.
 *
 * Pure logic with no map or storage, so it can be tested on its own.
 */
import { bearingBetween, cumulativeMeters, metresBetween, pointAtDistance, type Point } from "./routeLocate";

/** A road further than this from the fix is not the one being driven... */
const MAX_OFFSET_M = 25;
/** ...though the road already matched is held a little further out than a new one is taken. */
const HOLD_OFFSET_M = 35;
/** A road more than this many degrees off the car's heading is not being driven along. */
const MAX_HEADING_DIFF = 50;
/** How many metres of distance a degree of heading difference counts as. */
const METRES_PER_DEGREE_OFF = 0.35;
/** What leaving the line matched last time costs, in metres: another road has to fit this much better. */
const SWITCH_PENALTY_M = 8;
const AHEAD_M = 150;
const BACK_M = 40;
/** Ends of two pieces of road this close are the same place (a tile edge, or a junction the tile leaves a gap at). */
const JOIN_M = 6;
/** The sharpest corner followed from one piece of road onto the next without a fix saying the car took it. */
const MAX_TURN_DEG = 60;
const CELL = 0.001;

interface Segment { way: number; index: number }

export interface RoadMatch {
	/** The road round the car, in the direction of travel. */
	path: Point[];
	/** Metres along `path` of the car. */
	along: number;
}

const angleBetween = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

function closestOnSegment(pos: Point, a: Point, b: Point): Point {
	const scale = Math.cos((pos[1] * Math.PI) / 180);
	const dx = (b[0] - a[0]) * scale, dy = b[1] - a[1];
	const lengthSquared = dx * dx + dy * dy;
	const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((pos[0] - a[0]) * scale * dx + (pos[1] - a[1]) * dy) / lengthSquared));
	return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export class RoadMatcher {
	private ways: Point[][] = [];
	private grid = new Map<string, Segment[]>();
	/** The path handed out last, to tell which roads carry on from it. */
	private last: Point[] | null = null;

	/** Replaces the roads; each a flat list: lng, lat, lng, lat, … */
	setRoads(roads: Iterable<readonly number[]>): void {
		this.ways = [];
		this.grid = new Map();
		for (const flat of roads) {
			const way: Point[] = [];
			for (let i = 0; i + 1 < flat.length; i += 2) way.push([flat[i], flat[i + 1]]);
			if (way.length < 2) continue;
			const id = this.ways.push(way) - 1;
			for (let index = 0; index + 1 < way.length; index++) {
				const a = way[index], b = way[index + 1];
				for (let x = Math.floor(Math.min(a[0], b[0]) / CELL); x <= Math.floor(Math.max(a[0], b[0]) / CELL); x++) {
					for (let y = Math.floor(Math.min(a[1], b[1]) / CELL); y <= Math.floor(Math.max(a[1], b[1]) / CELL); y++) {
						const key = `${x},${y}`, list = this.grid.get(key);
						if (list) list.push({ way: id, index }); else this.grid.set(key, [{ way: id, index }]);
					}
				}
			}
		}
	}

	reset(): void { this.last = null; }

	private near(pos: Point): Segment[] {
		const cx = Math.floor(pos[0] / CELL), cy = Math.floor(pos[1] / CELL);
		const out: Segment[] = [];
		for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) out.push(...(this.grid.get(`${x},${y}`) ?? []));
		return out;
	}

	private distanceToLast(pos: Point): number {
		let best = Infinity;
		const path = this.last!;
		for (let i = 0; i + 1 < path.length; i++) best = Math.min(best, metresBetween(pos, closestOnSegment(pos, path[i], path[i + 1])));
		return best;
	}

	/** The road a fix is on, or null if it is not on one. `heading` is the car's, in degrees. */
	match(pos: Point, heading: number): RoadMatch | null {
		let best: { segment: Segment; point: Point; forward: boolean; score: number } | null = null;
		for (const segment of this.near(pos)) {
			const way = this.ways[segment.way], a = way[segment.index], b = way[segment.index + 1];
			const point = closestOnSegment(pos, a, b);
			const offset = metresBetween(pos, point);
			if (offset > HOLD_OFFSET_M) continue;
			const bearing = bearingBetween(a, b);
			const forward = angleBetween(heading, bearing) <= 90;
			const off = angleBetween(heading, forward ? bearing : (bearing + 180) % 360);
			if (off > MAX_HEADING_DIFF) continue;
			const carriesOn = this.last !== null && this.distanceToLast(point) < 3;
			if (offset > MAX_OFFSET_M && !carriesOn) continue;
			const score = offset + off * METRES_PER_DEGREE_OFF + (this.last && !carriesOn ? SWITCH_PENALTY_M : 0);
			if (!best || score < best.score) best = { segment, point, forward, score };
		}
		if (!best) { this.last = null; return null; }
		const ahead = this.walk(best.segment, best.point, best.forward, AHEAD_M);
		const behind = this.walk(best.segment, best.point, !best.forward, BACK_M).reverse();
		const path = [...behind, best.point, ...ahead];
		if (path.length < 2) { this.last = null; return null; }
		this.last = path;
		return { path, along: cumulativeMeters(path)[behind.length] };
	}

	/** The points met going `metres` along the road from `from`, taking the straightest way on where one piece ends. */
	private walk(start: Segment, from: Point, forward: boolean, metres: number): Point[] {
		const out: Point[] = [];
		const used = new Set<number>([start.way]);
		let way = start.way, step = forward ? 1 : -1, index = forward ? start.index + 1 : start.index;
		let here = from, left = metres;
		// Which way the road is going: from the segment itself, since the car may be right at the end of it.
		const first = this.ways[start.way];
		let travel = bearingBetween(first[start.index + (forward ? 0 : 1)], first[start.index + (forward ? 1 : 0)]);
		while (left > 0) {
			const points = this.ways[way];
			if (index >= 0 && index < points.length) {
				const next = points[index], length = metresBetween(here, next);
				if (length > 0) {
					const t = Math.min(1, left / length);
					travel = bearingBetween(here, next);
					out.push(t === 1 ? next : [here[0] + (next[0] - here[0]) * t, here[1] + (next[1] - here[1]) * t]);
				}
				left -= length;
				here = next;
				index += step;
				continue;
			}
			// The end of this piece: carry on along whichever road leaves from here most nearly straight.
			let best: { way: number; index: number; step: number; turn: number } | null = null;
			for (const segment of this.near(here)) {
				if (used.has(segment.way)) continue;
				const other = this.ways[segment.way];
				const a = other[segment.index], b = other[segment.index + 1];
				if (metresBetween(here, closestOnSegment(here, a, b)) > JOIN_M) continue;
				for (const direction of [1, -1]) {
					const target = direction === 1 ? segment.index + 1 : segment.index;
					if (metresBetween(here, other[target]) <= JOIN_M) continue;
					const turn = angleBetween(travel, bearingBetween(here, other[target]));
					if (turn <= MAX_TURN_DEG && (!best || turn < best.turn)) best = { way: segment.way, index: target, step: direction, turn };
				}
			}
			if (!best) break;
			({ way, index, step } = best);
			used.add(way);
		}
		return out;
	}
}

/** Where the car is drawn on a matched road, `metres` further along than the match. */
export function alongRoad(match: RoadMatch, cumulative: number[], metres: number): { pos: Point; bearing: number } {
	return pointAtDistance(match.path, cumulative, match.along + metres);
}
