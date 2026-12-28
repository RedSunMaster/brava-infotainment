/**
 * The basemap's settings (Mapbox Standard's colours and switches) have two owners: the app, which hides labels under the fog or turns
 * the trees on, and the map style, which takes some of them over while it is on (see mapLooks.ts). Both go through here, so neither
 * undoes the other: what the app asks for while a style holds a setting is remembered, and put on the map when the style lets go.
 */
import type { Map as MapboxMap } from "mapbox-gl";

type Value = unknown;
export type BasemapSettings = Record<string, Value>;
type ConfigMap = Pick<MapboxMap, "setConfigProperty"> & Partial<Pick<MapboxMap, "getConfigProperty" | "getSchema">>;

interface State { /** What the map has, or would have without the style. */ wanted: BasemapSettings; style: BasemapSettings }
const states = new WeakMap<object, State>();
function stateOf(map: object): State {
	let state = states.get(map);
	if (!state) states.set(map, state = { wanted: {}, style: {} });
	return state;
}

/** Changes a setting for the app. It waits if the map's style has taken that setting over. */
export function setBasemapSetting(map: ConfigMap, key: string, value: Value): void {
	const state = stateOf(map);
	if (!(key in state.style)) map.setConfigProperty("basemap", key, value);
	state.wanted[key] = value;
}

/**
 * The settings a style takes over (none: {}). Those of the style before it go back to what the app wants. Safe to call again, and
 * needed after the basemap has been swapped: the offline map does not have most of these settings, and quietly ignores them.
 */
export function setStyleSettings(map: ConfigMap, settings: BasemapSettings): void {
	const state = stateOf(map);
	const before = state.style;
	for (const key of Object.keys(settings)) {
		if (key in state.wanted) continue;
		// Null: this basemap has no such setting (or it has not loaded). Asked again next time.
		const current = map.getConfigProperty?.("basemap", key);
		if (current !== null && current !== undefined) state.wanted[key] = current;
	}
	state.style = settings;
	const set = (key: string, value: Value) => { try { map.setConfigProperty("basemap", key, value); } catch { /* Not in this version of the style. */ } };
	for (const key of Object.keys(before)) if (!(key in settings) && key in state.wanted) set(key, state.wanted[key]);
	for (const [key, value] of Object.entries(settings)) set(key, value);
}

/** The settings as they are without the style, for a basemap about to be put in. */
export const settingsWithoutStyle = (map: object): BasemapSettings => ({ ...states.get(map)?.wanted });
