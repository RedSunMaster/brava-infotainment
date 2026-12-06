/** A part of the route that is closed or disrupted. */
export interface RouteStretch { kind: "closure" | "incident"; coords: [number, number][]; description: string }

interface Route {
	coords: [number, number][];
	incidents?: { description: string; index: number; end?: number }[];
	closures?: { start: number; end: number }[];
}

/** The stretches not yet driven past. An incident known only as a point has a single coordinate. */
export function routeStretches(route: Route | null | undefined, position: number): RouteStretch[] {
	if (!route) return [];
	const stretch = (kind: RouteStretch["kind"], start: number, end: number, description: string): RouteStretch[] =>
		end < position || !route.coords[start] ? [] : [{ kind, description, coords: route.coords.slice(start, end + 1) }];
	return [
		...(route.incidents ?? []).flatMap(item => stretch("incident", item.index, item.end ?? item.index, item.description)),
		...(route.closures ?? []).flatMap(item => stretch("closure", item.start, item.end, "Road closure on route")),
	];
}
