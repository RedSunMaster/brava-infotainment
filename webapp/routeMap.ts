/** Fitting a trip's line to a box the way a map does, so a picture of the map can sit behind it. Kept free of the page so it can be tested. */
export type LngLat = [number, number];

/** Past this the map behind a very short trip is only a corner of one street. */
const MAX_ZOOM = 16;
/** The world's width in pixels at zoom 0. */
const WORLD = 512;

/** A point on the flat map, as shares of the world's width. */
const flat = ([lng, lat]: LngLat): [number, number] => [(lng + 180) / 360, 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)];

export interface RouteView { center: LngLat; zoom: number; at: (point: LngLat) => [number, number] }

/** The view that shows all of `points` in a box, `pad` in from its edges. */
export function routeView(points: readonly LngLat[], width: number, height: number, pad: number): RouteView {
	const spots = points.map(flat);
	const xs = spots.map(([x]) => x), ys = spots.map(([, y]) => y);
	const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
	const fits = Math.min((width - pad * 2) / (x1 - x0 || 1e-12), (height - pad * 2) / (y1 - y0 || 1e-12));
	// The map picture's zoom is read to two places, and the line has to match it.
	const zoom = Math.max(0, Math.min(MAX_ZOOM, Math.floor(Math.log2(fits / WORLD) * 100) / 100));
	const scale = WORLD * 2 ** zoom, midX = (x0 + x1) / 2, midY = (y0 + y1) / 2;
	return {
		center: [midX * 360 - 180, (Math.atan(Math.sinh((0.5 - midY) * 2 * Math.PI)) * 180) / Math.PI],
		zoom,
		at: (point) => { const [x, y] = flat(point); return [width / 2 + (x - midX) * scale, height / 2 + (y - midY) * scale]; },
	};
}

/** A plain picture of the map for that view, with Mapbox's credit on it. */
export const mapPicture = ({ center: [lng, lat], zoom }: RouteView, width: number, height: number, token: string) =>
	`https://api.mapbox.com/styles/v1/mapbox/dark-v11/static/${lng.toFixed(6)},${lat.toFixed(6)},${zoom.toFixed(2)},0/${width}x${height}@2x?access_token=${encodeURIComponent(token)}`;
