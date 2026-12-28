import type { Map as MapboxMap, MapSourceDataEvent } from "mapbox-gl";

/**
 * A layer that does not fade never tells its tiles that their fade is over (Mapbox 3.35), so the map goes on keeping the closer tiles
 * they replace, and draws those on top: zooming out leaves a square of the closer picture behind. This tells each tile as it comes in.
 */
export function endFade({ source, tile }: Pick<MapSourceDataEvent, "source" | "tile">): void {
	if (tile && (source as { type?: string } | undefined)?.type === "custom") (tile as unknown as { fadeEndTime?: number }).fadeEndTime ??= 0;
}
/** Part of a source whose tiles are drawn here (blocks, stars), for a layer that does not fade. */
export const endFades = {
	onAdd: (map: MapboxMap): void => { map.on("sourcedata", endFade); },
	onRemove: (map: MapboxMap): void => { map.off("sourcedata", endFade); },
};
