/** Changes to saved places and favourites made on the paired phone, applied to the active driver's lists on the car. */
import { addFavourite, removeFavourite } from "./favourites";
import { validCoordinates } from "./locationSearch";
import { forgetPlace, savePlace } from "./savedPlaces";

export interface PlaceEdit { id: string; profile: string; op: "home" | "work" | "favourite" | "remove"; target?: string; name?: string; lat?: number; lng?: number }

export function applyPlaceEdit(edit: PlaceEdit): void {
	if (edit.op === "remove") {
		if (edit.target === "home" || edit.target === "work") forgetPlace(edit.target);
		else if (edit.target) removeFavourite(edit.target);
		return;
	}
	const coords: [number, number] = [Number(edit.lng), Number(edit.lat)];
	if (typeof edit.name !== "string" || !validCoordinates(coords)) return;
	if (edit.op === "favourite") addFavourite(edit.name, coords);
	else if (edit.op === "home" || edit.op === "work") savePlace(edit.op, edit.name, coords);
}
