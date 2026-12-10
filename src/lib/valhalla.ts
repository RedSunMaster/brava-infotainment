import * as http from "http";
import polyline from "@mapbox/polyline";
import type { NormalizedManeuver, NormalizedRoute } from "./routing";
import { VALHALLA_PORT, valhallaCosting } from "./offlineMaps";

export function valhallaPost(path: string, body: object): Promise<any> {
	return new Promise((resolve, reject) => {
		const data = JSON.stringify(body);
		const req = http.request(
			{
				// The offline routing server (offlineMapsMain.ts) listens on this address only; "localhost" can mean ::1 first.
				hostname: "127.0.0.1",
				port: VALHALLA_PORT,
				path,
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"Content-Length": Buffer.byteLength(data),
				},
			},
			(res) => {
				let raw = "";
				res.on("data", (c) => (raw += c));
				res.on("end", () => {
					try {
						if (res.statusCode !== 200) {
							// Valhalla answers 400 with its own code when it understood the request but found no road (442, 443) or
							// the place is too far from any road (171).
							let code: unknown;
							try { code = JSON.parse(raw)?.error_code; } catch { /* Not Valhalla's answer. */ }
							throw new Error(code === 442 || code === 443 || code === 171
								? "No drivable route was found for this location."
								: "Offline routing is unavailable. Check offline maps in Settings.");
						}
						resolve(JSON.parse(raw));
					} catch (error) {
						reject(error);
					}
				});
			},
		);
		req.on("error", reject);
		req.setTimeout(10000, () =>
			req.destroy(new Error("Local routing timed out. Try again.")),
		);
		req.write(data);
		req.end();
	});
}

export interface ValhallaOptions {
	/** Which way the car faces at the start, in degrees from north. */
	headingDeg?: number;
	/** Route preferences, as Mapbox takes them ("toll", "ferry", "unpaved"). */
	avoid?: readonly string[];
	/** How many other ways to offer besides the best one. */
	alternates?: number;
}

/** The best route, then any alternatives Valhalla found. */
export async function getValhallaRoutes(
	origin: [number, number],
	dest: [number, number],
	stops: [number, number][] = [],
	options: ValhallaOptions = {},
): Promise<NormalizedRoute[]> {
	const { headingDeg, avoid, alternates } = options;
	const costing = valhallaCosting(avoid);
	const data = await valhallaPost("/route", {
		locations: [origin, ...stops, dest].map(([lon, lat], index) => index === 0 && Number.isFinite(headingDeg)
			? { lon, lat, heading: Math.round(((headingDeg as number) % 360 + 360) % 360), heading_tolerance: 45 }
			: { lon, lat }),
		costing: "auto",
		...(costing ? { costing_options: costing } : {}),
		// Valhalla offers alternatives only for a route with no stops on the way.
		...(alternates && !stops.length ? { alternates } : {}),
		directions_options: { units: "kilometres" },
	});
	return [data.trip, ...(data.alternates ?? []).map((item: any) => item.trip)].filter(Boolean).map(readTrip);
}

export async function getValhallaRoute(
	origin: [number, number],
	dest: [number, number],
	stops: [number, number][] = [],
	options: ValhallaOptions = {},
): Promise<NormalizedRoute> {
	const [best] = await getValhallaRoutes(origin, dest, stops, { ...options, alternates: 0 });
	if (!best) throw new Error("No drivable route was found for this location.");
	return best;
}

function readTrip(trip: any): NormalizedRoute {
	let coords: [number, number][] = [];
	const maneuvers: NormalizedManeuver[] = [];

	for (const leg of trip.legs) {
		const legStartIndex = Math.max(0, coords.length - 1);
		const legCoords: [number, number][] = polyline
			.decode(leg.shape, 6)
			.map(([lat, lon]: [number, number]) => [lon, lat]);
		coords =
			coords.length > 0 ? [...coords, ...legCoords.slice(1)] : [...legCoords];

		maneuvers.push(
			...leg.maneuvers.map((m: any): NormalizedManeuver => ({
				instruction: m.instruction,
				length: m.length,
				time: m.time,
				begin_shape_index: legStartIndex + m.begin_shape_index,
				type: m.type,
			})),
		);
	}

	const legSeconds: number[] = trip.legs.map((leg: any) => leg.summary?.time).filter((value: unknown) => Number.isFinite(value));
	return { coords, maneuvers, ...(legSeconds.length === trip.legs.length ? { legSeconds } : {}), offline: true };
}

export async function snapToRoadValhalla(
	trail: [number, number][],
): Promise<[number, number]> {
	try {
		const data = await valhallaPost("/trace_attributes", {
			shape: trail.map((p) => ({ lat: p[1], lon: p[0] })),
			costing: "auto",
			shape_match: "map_snap",
			filters: { attributes: ["matched.point"], action: "include" },
		});
		const last = (data.matched_points ?? []).at(-1);
		return last?.type === "matched"
			? [last.lon, last.lat]
			: trail[trail.length - 1]!;
	} catch {
		return trail[trail.length - 1]!;
	}
}
