/**
 * Moves the drawn car along the route line between GPS fixes, and decides when it is not on the line at all. The counterpart of
 * roadFollow.ts, which does the same for a car with no route.
 *
 * The car is only ever eased towards where the fixes say it is: the camera is fixed to it, so any step in its position is a jerk of the
 * whole map. Pure logic with no map, so a drive can be replayed through it.
 */
import { locateOnRoute, metresBetween, nextOffTrack, nextWrongWay, pointAtDistance, segmentAtDistance, WRONG_WAY_FIXES, type Point, type RouteBounds } from "./routeLocate";

/** A fix this far along the route from where the car is drawn is somewhere else altogether: go there at once. */
const JUMP_M = 300;
/** Joining the line from further off than this is a jump as well, not a glide. */
const JOIN_M = 60;
/** How long (s) it takes to ease out most of the distance between the car as drawn and as last reported. */
const EASE_S = 2;
/** The easing changes the car's speed by at most this share, so it never stops or goes backwards. */
const EASE_SHARE = 0.6;
/** Standing, a car drawn further than this from its place glides there, at this speed (m/s); closer, it stays put. */
const STANDING_M = 10;
const STANDING_GLIDE_MS = 2;
const MOVING_SPEED_MS = 0.5;
/** Slow frames still count in full, up to this long (s): the car would otherwise fall behind and be hopped forward at each fix. */
const MAX_STEP_S = 0.5;
const SIDE_FADE_S = 0.4;
/** With no fix, real or estimated, for this long (s) the car is not driven on: nothing says it has not stopped. */
const SILENT_S = 5;

export class RouteFollower {
	private coords: Point[] = [];
	private cumulative: number[] = [];
	/** Metres along the route of the car as drawn; negative before it has been placed. */
	private cursor = -1;
	/** Metres still to be eased in: how far ahead (or behind) the last fix put the car. */
	private pending = 0;
	/** How far the car is still drawn to the side of the line, eased away so joining it is a glide. */
	private side: Point = [0, 0];
	private offLine = false;
	private wrongWay = 0;
	/** Seconds since the last fix. */
	private silent = 0;

	/** Whether the car is on the line, and so moved along it. */
	get following(): boolean { return this.cursor >= 0 && !this.offLine && this.wrongWay < WRONG_WAY_FIXES; }
	/** Metres along the route. */
	get along(): number { return this.cursor; }

	/** No route. */
	clear(): void {
		this.coords = [];
		this.cumulative = [];
		this.cursor = -1;
		this.pending = 0;
		this.side = [0, 0];
		this.offLine = false;
		this.wrongWay = 0;
		this.silent = 0;
	}

	/** A new route, which starts about where the car is. It carries on from where it is `drawn`, not from the last fix, which may be a second old. */
	start(coords: Point[], cumulative: number[], drawn: Point, heading: number, speedMs: number, legEnd?: number): void {
		this.clear();
		if (coords.length < 2) return;
		this.coords = coords;
		this.cumulative = cumulative;
		const located = locateOnRoute(coords, cumulative, drawn, 0, speedMs, heading, legEnd);
		this.offLine = nextOffTrack(false, located.offsetM);
		this.join(located.along, located.along, drawn);
	}

	/** A GPS fix. */
	fix(pos: Point, heading: number, speedMs: number, drawn: Point, { legEnd, from: since }: RouteBounds = {}): void {
		if (this.cursor < 0) return;
		this.silent = 0;
		const { coords, cumulative } = this;
		const was = this.following;
		const located = locateOnRoute(coords, cumulative, pos, since ?? segmentAtDistance(cumulative, this.cursor), speedMs, heading, legEnd);
		this.offLine = nextOffTrack(this.offLine, located.offsetM);
		this.wrongWay = nextWrongWay(this.wrongWay, coords, located, heading, speedMs);
		// Off the line the cursor just follows the fixes, so the car joins the route again where it really is.
		if (!this.following) { this.cursor = located.along; this.pending = 0; return; }
		if (!was) {
			const from = locateOnRoute(coords, cumulative, drawn, located.segment, speedMs, heading, legEnd);
			this.join(from.along, located.along, drawn);
			return;
		}
		this.pending = located.along - this.cursor;
		if (Math.abs(this.pending) > JUMP_M) this.join(located.along, located.along, null);
	}

	/** Puts the car on the line at `from`, to be eased to `to`. */
	private join(from: number, to: number, drawn: Point | null): void {
		const on = pointAtDistance(this.coords, this.cumulative, from).pos;
		const glide = drawn !== null && !this.offLine && Math.abs(to - from) <= JUMP_M && metresBetween(on, drawn) <= JOIN_M;
		this.cursor = glide ? from : to;
		this.pending = glide ? to - from : 0;
		this.side = glide ? [drawn[0] - on[0], drawn[1] - on[1]] : [0, 0];
	}

	/** Moves the car on by `seconds`. Only while `following`. */
	step(seconds: number, reportedMs: number): { pos: Point; bearing: number; settling: boolean } {
		const dt = Math.min(seconds, MAX_STEP_S);
		this.silent += seconds;
		const speedMs = this.silent > SILENT_S ? 0 : reportedMs;
		const moving = speedMs > MOVING_SPEED_MS;
		const limit = (moving ? EASE_SHARE * speedMs : Math.abs(this.pending) > STANDING_M ? STANDING_GLIDE_MS : 0) * dt;
		const ease = Math.max(-limit, Math.min(limit, this.pending * (1 - Math.exp(-dt / EASE_S))));
		this.pending -= ease;
		this.cursor = Math.max(0, Math.min(this.cumulative[this.cumulative.length - 1], this.cursor + (moving ? speedMs * dt : 0) + ease));
		const fade = Math.exp(-dt / SIDE_FADE_S);
		this.side = [this.side[0] * fade, this.side[1] * fade];
		const here = pointAtDistance(this.coords, this.cumulative, this.cursor);
		const pos: Point = [here.pos[0] + this.side[0], here.pos[1] + this.side[1]];
		return { pos, bearing: here.bearing, settling: ease !== 0 || metresBetween(pos, here.pos) > 0.05 };
	}
}
