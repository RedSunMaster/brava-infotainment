import { app, ipcMain } from "electron";
import { readFileSync } from "fs";
import { rm } from "fs/promises";
import { dirname, join } from "path";
import { syncFolder, writeDurable } from "./durableFile";
import { inTurn, readText } from "./savedFile";

/** Keeps the trip and the route being driven through a power cut (lib/savedTrip.ts and lib/savedRoute.ts check what is read). */
export function registerTripRouteIpc(): void {
	const file = () => join(app.getPath("userData"), "trip-route.json");
	const tripFile = () => join(app.getPath("userData"), "trip.json");
	// Asked for once, as the page starts, before anything can be drawn.
	ipcMain.on("trip:read", (event) => { try { event.returnValue = readFileSync(tripFile(), "utf8"); } catch { event.returnValue = null; } });
	ipcMain.handle("trip:save", (_event, text: unknown) => inTurn(tripFile(), async () => {
		if (typeof text === "string") await writeDurable(tripFile(), text, 0o600);
	}));
	ipcMain.handle("trip-route:read", () => inTurn(file(), () => readText(file())));
	ipcMain.handle("trip-route:save", (_event, text: unknown) => inTurn(file(), async () => {
		if (typeof text === "string") await writeDurable(file(), text, 0o600);
	}));
	ipcMain.handle("trip-route:clear", () => inTurn(file(), async () => {
		await rm(file(), { force: true });
		await syncFolder(dirname(file()));
	}));
}
